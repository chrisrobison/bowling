// Saved games: casual series, league weeks and matches. Oil carries across a series.
const Rules = require('../shared/rules.js');
const { simulate, PHYSICS_VERSION } = require('./sim.js');
const League = require('./league.js');
const Match = require('./match.js');
const { HttpError } = require('./errors.js');

const CASUAL_GAMES = 3;
const newState = () => ({ frames: [], splits: [], frame: 0, roll: 0, seq: 0, pins: null, over: false });
const view = (game, state, extra) => ({ gameId: game.id, number: game.number, ...state, ...extra });

function startGame(db, userId, context, seriesId, number = 1) {
  const fresh = newState();
  const id = db.addGame(seriesId ?? db.addSeries(userId, context), number, fresh);
  return view({ id, number }, fresh);
}

// the unfinished game, or the next one to bowl, for casual play or a league week
function currentGame(db, userId, body = {}, now = Date.now()) {
  return db.transaction(() => {
    const context = body.leagueId == null ? { games: CASUAL_GAMES } : League.seriesContext(db, userId, +body.leagueId, now);
    const game = db.latestGame(userId, context);
    const extra = context.leagueId ? { league: { id: context.leagueId, week: context.week, games: context.games } } : {};
    const state = game && JSON.parse(game.state);
    if (game && !state.over) return view(game, state, extra);
    if (game && game.number < context.games) return { ...startGame(db, userId, context, game.series_id, game.number + 1), ...extra };
    if (game && context.leagueId) throw new HttpError(409, 'You have bowled your series for this week');
    return { ...startGame(db, userId, context), ...extra };
  });
}

function parseInput(body) {
  const num = (name, min, max) => {
    const v = body[name];
    if (typeof v !== 'number' || !(v >= min && v <= max)) throw new HttpError(400, `${name} must be between ${min} and ${max}`);
    return v;
  };
  const whole = (name, min, max) => {
    if (!Number.isInteger(body[name])) throw new HttpError(400, `${name} must be a whole number`);
    return num(name, min, max);
  };
  return {
    seq: whole('seq', 0, 30),
    input: { stance: whole('stance', 3, 37), aim: num('aim', -0.085, 0.085), power: num('power', 0, 1), hook: num('hook', -1, 1), ball: whole('ball', 0, 4) },
  };
}

const reply = (row) => ({ ...JSON.parse(row.result), motion: Buffer.from(row.motion).toString('base64') });

function bowl(db, userId, gameId, body, now = Date.now()) {
  const { seq, input } = parseInput(body);
  return db.transaction(() => {
    const game = db.ownGame(gameId, userId);
    if (!game) throw new HttpError(404, 'No such game');
    const state = JSON.parse(game.state);
    // a retry of the last roll (lost connection) gets the original result, never a new throw
    if (seq === state.seq - 1) return reply(db.rollBySeq(game.id, seq));
    if (seq !== state.seq || state.over) throw new HttpError(409, 'This game has moved on');

    if (game.league_id) {
      const league = db.league(game.league_id);
      if (now >= league.started + game.week * League.WEEK) throw new HttpError(409, 'That week has closed');
    }
    const match = game.match_id ? Match.mustPlay(db, userId, game.match_id) : null;
    if (match && match.turn !== userId) throw new HttpError(409, match.status === 'done' ? 'The match is over' : 'It is not your turn');

    const sim = simulate({ pins: state.pins, oil: game.oil, input });
    const f = state.frame, b = state.roll;
    const before = state.pins ? state.pins.length : 10;
    const knocked = before - sim.standing.length;
    const fr = state.frames[f] = state.frames[f] || [];
    state.splits[f] = state.splits[f] || [];
    fr[b] = knocked;
    const fresh = f < 9 ? b === 0 : Rules.freshRack10(fr, b);
    state.splits[f][b] = fresh && knocked < 10 && Rules.isSplit(sim.standing.map(p => p.i + 1).sort((a, c) => a - c));

    const next = Rules.nextTurn(fr, f, b, knocked);
    state.seq++;
    if (next.over) state.over = true;
    else {
      state.frame = next.frame; state.roll = next.roll;
      state.pins = next.rack === 'keep' ? sim.standing : null;
    }
    db.saveGame(game.id, state, state.over ? Rules.computeScores(state.frames)[9] : null);
    db.saveOil(game.series_id, sim.oil);

    const extra = {};
    if (match) {
      Match.advance(db, match, userId, f, state, now);
      extra.match = { id: match.id, yourTurn: match.turn === userId };
    }
    if (game.league_id) extra.league = { id: game.league_id, week: game.week, games: JSON.parse(db.league(game.league_id).settings).games };
    const result = { ...sim.result, knocked, state: view(game, state, extra) };
    db.addRoll({ gameId: game.id, seq, frame: f, roll: b, knocked, input, released: sim.released, result, motion: sim.motion, physicsVersion: PHYSICS_VERSION });
    return reply({ result: JSON.stringify(result), motion: sim.motion });
  });
}

module.exports = { currentGame, startGame, bowl, reply, CASUAL_GAMES };
