// Leagues: teams, weekly series bowled at any time, handicaps and standings.
const crypto = require('node:crypto');
const Rules = require('../shared/rules.js');
const { HttpError } = require('./errors.js');

const WEEK = 7 * 864e5;
const code = () => crypto.randomBytes(5).toString('hex').toUpperCase();

function name(v, what) {
  if (typeof v !== 'string' || !/^[\p{L}\p{N} '_.-]{2,30}$/u.test(v.trim())) throw new HttpError(400, `${what}: 2-30 letters, numbers or spaces`);
  return v.trim();
}
function setting(body, key, fallback, min, max) {
  const v = body[key] ?? fallback;
  if (!Number.isInteger(v) || v < min || v > max) throw new HttpError(400, `${key} must be a whole number from ${min} to ${max}`);
  return v;
}

const handicapFor = (settings, average) => Math.max(0, Math.floor((settings.base - average) * settings.percent / 100));
const average = (games) => games.length ? Math.floor(games.reduce((n, g) => n + g.score, 0) / games.length) : null;

// completed games only; an unfinished game never affects an average
const finished = (games, userId, lastWeek) => games.filter(g => g.user_id === userId && g.score != null && g.week <= lastWeek);

// the handicap a player carries in one week
function weekHandicap(settings, games, userId, week) {
  const stored = games.find(g => g.user_id === userId && g.week === week && g.handicap != null);
  if (stored) return stored.handicap;
  const before = finished(games, userId, week - 1);
  // until a full series is on the books, the current series counts toward its own handicap
  const basis = before.length >= settings.games ? before : finished(games, userId, week);
  return basis.length ? handicapFor(settings, average(basis)) : 0;
}

const currentWeek = (league, now) => league.started == null ? 0 : Math.floor((now - league.started) / WEEK) + 1;

// circle method round robin; null is a bye
function pairings(teamIds, week) {
  const ids = teamIds.length % 2 ? [...teamIds, null] : [...teamIds];
  const rest = ids.slice(1);
  const turn = (week - 1) % rest.length;
  const order = [ids[0], ...rest.slice(turn), ...rest.slice(0, turn)];
  const out = [];
  for (let i = 0; i < order.length / 2; i++) out.push([order[i], order[order.length - 1 - i]]);
  return out;
}

function create(db, userId, body) {
  const leagueName = name(body.name, 'League name'), teamName = name(body.teamName, 'Team name');
  const settings = {
    games: setting(body, 'games', 3, 1, 5),
    teamSize: setting(body, 'teamSize', 1, 1, 5),
    weeks: setting(body, 'weeks', 8, 1, 30),
    base: setting(body, 'base', 220, 100, 300),
    percent: setting(body, 'percent', 90, 0, 100),
  };
  return db.transaction(() => {
    const id = db.addLeague(leagueName, code(), userId, settings);
    db.addMember(id, userId, db.addTeam(id, teamName));
    return { id };
  });
}

// join by code: onto an existing team with room, or a new one
function join(db, userId, body) {
  const teamName = name(body.teamName, 'Team name');
  return db.transaction(() => {
    const league = db.leagueByCode(String(body.code || '').trim().toUpperCase());
    if (!league) throw new HttpError(404, 'No league has that code');
    if (league.started != null) throw new HttpError(409, 'That season has already started');
    if (db.member(league.id, userId)) throw new HttpError(409, 'You are already in this league');
    const team = db.teamByName(league.id, teamName);
    if (team && db.members(league.id).filter(m => m.team_id === team.id).length >= JSON.parse(league.settings).teamSize) throw new HttpError(409, 'That team is full');
    db.addMember(league.id, userId, team ? team.id : db.addTeam(league.id, teamName));
    return { id: league.id };
  });
}

function mustBelong(db, userId, leagueId) {
  const league = db.league(leagueId);
  if (!league || !db.member(leagueId, userId)) throw new HttpError(404, 'No such league');
  return league;
}

function start(db, userId, leagueId, now) {
  return db.transaction(() => {
    const league = mustBelong(db, userId, leagueId);
    if (league.owner_id !== userId) throw new HttpError(403, 'Only the commissioner can start the season');
    if (league.started != null) throw new HttpError(409, 'The season has already started');
    const { teamSize } = JSON.parse(league.settings);
    const teams = db.teams(leagueId), members = db.members(leagueId);
    if (teams.length < 2) throw new HttpError(409, 'At least two teams are needed');
    const short = teams.filter(t => members.filter(m => m.team_id === t.id).length !== teamSize);
    if (short.length) throw new HttpError(409, `Every team needs ${teamSize} bowlers: ${short.map(t => t.name).join(', ')}`);
    db.startLeague(leagueId, now);
    return { id: leagueId };
  });
}

// what a new series in this league should look like right now
function seriesContext(db, userId, leagueId, now) {
  const league = mustBelong(db, userId, leagueId);
  const settings = JSON.parse(league.settings);
  const week = currentWeek(league, now);
  if (!week) throw new HttpError(409, 'The season has not started');
  if (week > settings.weeks) throw new HttpError(409, 'The season is over');
  const before = finished(db.leagueGames(leagueId), userId, week - 1);
  const handicap = before.length >= settings.games ? handicapFor(settings, average(before)) : null;
  return { leagueId, week, handicap, games: settings.games };
}

function view(db, userId, leagueId, now) {
  const league = mustBelong(db, userId, leagueId);
  const settings = JSON.parse(league.settings);
  const teams = db.teams(leagueId), members = db.members(leagueId);
  const games = db.leagueGames(leagueId).map(g => ({ ...g, state: JSON.parse(g.state) }));
  const week = currentWeek(league, now);
  const standings = teams.map(t => ({ teamId: t.id, name: t.name, points: 0, pins: 0 }));
  const weeks = [];

  for (let w = 1; w <= Math.min(week, settings.weeks); w++) {
    const bowlers = members.map(m => {
      const mine = games.filter(g => g.user_id === m.user_id && g.week === w);
      const handicap = weekHandicap(settings, games, m.user_id, w);
      const scores = Array.from({ length: settings.games }, (_, i) => {
        const g = mine.find(x => x.number === i + 1);
        if (!g || !g.state.seq) return null;                     // not bowled at all
        return g.score ?? Rules.partialScore(g.state.frames);
      });
      const bowled = scores.filter(s => s != null);
      return {
        userId: m.user_id, name: m.username, teamId: m.team_id, handicap, scores,
        total: bowled.reduce((n, s) => n + s + handicap, 0),
        done: mine.length === settings.games && mine.every(g => g.state.over),
        gameIds: mine.map(g => g.id),
      };
    });
    const closed = now >= league.started + w * WEEK;
    const matchups = pairings(teams.map(t => t.id), w).filter(p => p.every(id => id != null)).map(pair => {
      const sides = pair.map(id => bowlers.filter(b => b.teamId === id));
      const perGame = Array.from({ length: settings.games }, (_, i) =>
        sides.map(side => side.reduce((n, b) => n + (b.scores[i] == null ? 0 : b.scores[i] + b.handicap), 0)));
      const series = sides.map(side => side.reduce((n, b) => n + b.total, 0));
      const final = closed || sides.flat().every(b => b.done);
      const points = [0, 0];
      // one point per game and one for the series; ties split it
      if (final) for (const [a, b] of [...perGame, series]) {
        if (!a && !b) continue;
        points[0] += a > b ? 1 : a === b ? 0.5 : 0;
        points[1] += b > a ? 1 : a === b ? 0.5 : 0;
      }
      pair.forEach((id, i) => {
        const row = standings.find(s => s.teamId === id);
        row.points += points[i]; row.pins += series[i];
      });
      return { teams: pair, series, points, final };
    });
    weeks.push({ week: w, closed, matchups, bowlers });
  }
  standings.sort((a, b) => b.points - a.points || b.pins - a.pins);

  return {
    id: league.id, name: league.name, code: league.code, commissioner: league.owner_id === userId, you: userId,
    settings, started: league.started != null, week, over: week > settings.weeks,
    weekEnds: week && week <= settings.weeks ? league.started + week * WEEK : null,
    teams: teams.map(t => ({
      id: t.id, name: t.name,
      members: members.filter(m => m.team_id === t.id).map(m => {
        const done = finished(games, m.user_id, settings.weeks);
        return { userId: m.user_id, name: m.username, average: average(done), handicap: done.length ? handicapFor(settings, average(done)) : null };
      }),
    })),
    standings, weeks,
  };
}

// league mates may watch each other once it can no longer help them copy a line
function canWatch(db, userId, roll, now) {
  if (!roll.league_id || !db.member(roll.league_id, userId)) return false;
  const league = db.league(roll.league_id);
  if (now >= league.started + roll.week * WEEK) return true;
  const mine = db.leagueGames(roll.league_id).filter(g => g.user_id === userId && g.week === roll.week);
  return mine.length === JSON.parse(league.settings).games && mine.every(g => JSON.parse(g.state).over);
}

module.exports = { create, join, start, view, seriesContext, canWatch, handicapFor, average, finished, currentWeek, pairings, WEEK };
