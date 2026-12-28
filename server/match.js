// Live head-to-head: one game each, taking turns by frame, each on their own lane.
const crypto = require('node:crypto');
const Rules = require('../shared/rules.js');
const League = require('./league.js');
const { HttpError } = require('./errors.js');

const IDLE_MS = 5 * 60 * 1000;   // after this the waiting player may claim the match

function create(db, userId, body, now) {
  const leagueId = body.leagueId ?? null;
  if (leagueId != null && (!Number.isInteger(leagueId) || !db.member(leagueId, userId))) throw new HttpError(404, 'No such league');
  return { id: db.addMatch(crypto.randomBytes(5).toString('hex').toUpperCase(), leagueId, userId, now) };
}

// league matches use each player's league handicap, fixed when the match begins
function handicap(db, leagueId, userId) {
  if (!leagueId) return 0;
  const league = db.league(leagueId);
  const done = League.finished(db.leagueGames(leagueId), userId, Infinity);
  return done.length ? League.handicapFor(JSON.parse(league.settings), League.average(done)) : 0;
}

function join(db, userId, body, now, startGame) {
  return db.transaction(() => {
    const m = db.matchByCode(String(body.code || '').trim().toUpperCase());
    if (!m) throw new HttpError(404, 'No match has that code');
    if (m.p1 === userId || m.p2 === userId) return { id: m.id };
    if (m.status !== 'waiting') throw new HttpError(409, 'That match is full');
    if (m.league_id && !db.member(m.league_id, userId)) throw new HttpError(403, 'That match is for league members');
    for (const player of [m.p1, userId]) startGame(player, { matchId: m.id, handicap: handicap(db, m.league_id, player) });
    Object.assign(m, { p2: userId, turn: m.p1, status: 'active', updated: now });
    db.saveMatch(m);
    return { id: m.id };
  });
}

function mustPlay(db, userId, matchId) {
  const m = db.match(matchId);
  if (!m || (m.p1 !== userId && m.p2 !== userId)) throw new HttpError(404, 'No such match');
  return m;
}

const gameOf = (db, m, userId) => {
  const g = db.latestGame(userId, { matchId: m.id });
  return g && { ...db.ownGame(g.id, userId), state: JSON.parse(g.state) };
};

// after a roll: pass the turn at the end of a frame, and settle the match when both are done
function advance(db, m, userId, before, state, now) {
  const otherId = userId === m.p1 ? m.p2 : m.p1;
  const other = gameOf(db, m, otherId);
  m.updated = now;
  if (state.over && other.state.over) {
    const total = (id, frames) => Rules.partialScore(frames) + (db.ownGame(db.latestGame(id, { matchId: m.id }).id, id).handicap || 0);
    const a = total(userId, state.frames), b = total(otherId, other.state.frames);
    Object.assign(m, { status: 'done', turn: null, winner: a > b ? userId : b > a ? otherId : null });
  } else if ((state.over || state.frame !== before) && !other.state.over) m.turn = otherId;
  db.saveMatch(m);
}

function view(db, userId, matchId, now) {
  const m = mustPlay(db, userId, matchId);
  const players = [m.p1, m.p2].filter(id => id != null).map(id => {
    const g = gameOf(db, m, id);
    const hcp = g ? g.handicap || 0 : 0;
    return {
      userId: id, name: db.userName(id), handicap: hcp,
      frames: g ? g.state.frames : [], splits: g ? g.state.splits : [],
      total: g ? Rules.partialScore(g.state.frames) + hcp : 0,
    };
  });
  const g = m.p2 != null ? gameOf(db, m, userId) : null;
  return {
    id: m.id, code: m.code, status: m.status, you: userId, turn: m.turn, winner: m.winner, players,
    canClaim: m.status === 'active' && m.turn !== userId && now - m.updated > IDLE_MS,
    game: g ? { gameId: g.id, number: g.number, ...g.state, match: { id: m.id, yourTurn: m.turn === userId } } : null,
    rolls: db.matchRolls(m.id).map(r => ({ id: r.id, userId: r.user_id })),
  };
}

function claim(db, userId, matchId, now) {
  return db.transaction(() => {
    const m = mustPlay(db, userId, matchId);
    if (m.status !== 'active' || m.turn === userId || now - m.updated <= IDLE_MS) throw new HttpError(409, 'Nothing to claim yet');
    db.saveMatch(Object.assign(m, { status: 'done', turn: null, winner: userId, updated: now }));
    return { id: m.id };
  });
}

module.exports = { create, join, view, claim, advance, mustPlay, IDLE_MS };
