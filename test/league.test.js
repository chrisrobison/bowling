const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const openDb = require('../server/db.js');
const createServer = require('../server/server.js');
const League = require('../server/league.js');
const Rules = require('../shared/rules.js');

async function setup(t) {
  const clock = { at: 1_000_000 };
  const db = openDb(':memory:');
  const server = createServer(db, { now: () => clock.at }).listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); db.close(); });
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const user = async (username) => {
    let jar = '';
    const call = async (method, url, body) => {
      const res = await fetch(base + url, { method, headers: { cookie: jar, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
      if (res.headers.get('set-cookie')) jar = res.headers.get('set-cookie').split(';')[0];
      return { status: res.status, body: await res.json() };
    };
    assert.equal((await call('POST', '/api/register', { username, password: crypto.randomBytes(12).toString('hex') })).status, 200);
    return call;
  };
  return { clock, db, user };
}

const shot = (seq) => ({ seq, stance: 12, aim: 0.0085, power: 0.75, hook: -0.45, ball: 0 });
const roll = async (call, state) => (await call('POST', `/api/games/${state.gameId}/rolls`, shot(state.seq))).body.state;
async function bowlSeries(call, leagueId) {
  for (;;) {
    const res = await call('POST', '/api/play', { leagueId });
    if (res.status !== 200) return res;
    let state = res.body.state;
    while (!state.over) state = await roll(call, state);
  }
}

test('round robin and partial scores', () => {
  const met = new Set();
  for (let week = 1; week <= 3; week++) for (const pair of League.pairings([1, 2, 3, 4], week)) met.add([...pair].sort().join('-'));
  assert.equal(met.size, 6);
  assert.equal(Rules.partialScore([[10]]), 10);
  assert.equal(Rules.partialScore([[10], [3, 4]]), 24);
  assert.equal(League.handicapFor({ base: 220, percent: 90 }, 160), 54);
  assert.equal(League.handicapFor({ base: 220, percent: 90 }, 250), 0);
});

test('a league season', async (t) => {
  const { clock, user } = await setup(t);
  const ann = await user('ann'), bob = await user('bob'), eve = await user('eve');
  const { id } = (await ann('POST', '/api/leagues', { name: 'Tuesday', teamName: 'Pins', weeks: 2 })).body;
  assert.equal((await ann('POST', `/api/leagues/${id}/start`, {})).status, 409, 'needs two teams');
  const { code } = (await ann('GET', `/api/leagues/${id}`)).body;
  assert.equal((await bob('POST', '/api/leagues/join', { code, teamName: 'Pins' })).status, 409, 'team full');
  assert.equal((await bob('POST', '/api/leagues/join', { code, teamName: 'Splits' })).status, 200);
  assert.equal((await eve('GET', `/api/leagues/${id}`)).status, 404);
  assert.equal((await ann('POST', '/api/play', { leagueId: id })).status, 409, 'not started');
  assert.equal((await bob('POST', `/api/leagues/${id}/start`, {})).status, 403);
  assert.equal((await ann('POST', `/api/leagues/${id}/start`, {})).status, 200);

  assert.equal((await bowlSeries(ann, id)).status, 409, 'one series a week');
  let view = (await ann('GET', `/api/leagues/${id}`)).body;
  const annWeek = view.weeks[0].bowlers.find(b => b.name === 'ann');
  assert.ok(annWeek.done);
  const avg = Math.floor(annWeek.scores.reduce((a, b) => a + b) / 3);
  assert.equal(annWeek.handicap, League.handicapFor(view.settings, avg), 'first series sets its own handicap');
  assert.equal(view.weeks[0].matchups[0].final, false);

  // bob cannot watch ann until he has bowled
  assert.equal((await bob('GET', `/api/games/${annWeek.gameIds[0]}/rolls`)).status, 404);
  let state = (await bob('POST', '/api/play', { leagueId: id })).body.state;
  state = await roll(bob, state);

  clock.at += League.WEEK;
  assert.equal((await bob('POST', `/api/games/${state.gameId}/rolls`, shot(state.seq))).status, 409, 'week closed');
  const watched = await bob('GET', `/api/games/${annWeek.gameIds[0]}/rolls`);
  assert.equal(watched.status, 200);
  assert.equal(watched.body.rolls[0].input, undefined);
  assert.equal((await eve('GET', `/api/rolls/${watched.body.rolls[0].id}`)).status, 404);

  view = (await ann('GET', `/api/leagues/${id}`)).body;
  assert.equal(view.week, 2);
  const [matchup] = view.weeks[0].matchups;
  assert.ok(matchup.final);
  assert.equal(matchup.points[0] + matchup.points[1], 4);
  assert.equal(view.standings[0].name, 'Pins');

  state = (await ann('POST', '/api/play', { leagueId: id })).body.state;
  assert.equal(state.league.week, 2);
  assert.equal(state.number, 1);
  clock.at += League.WEEK;
  assert.equal((await ann('POST', '/api/play', { leagueId: id })).status, 409, 'season over');
});

test('a live match', async (t) => {
  const { clock, user } = await setup(t);
  const ann = await user('ann'), bob = await user('bob'), eve = await user('eve');
  const { id } = (await ann('POST', '/api/matches', {})).body;
  const { code } = (await ann('GET', `/api/matches/${id}`)).body;
  assert.equal((await bob('POST', '/api/matches/join', { code })).status, 200);
  assert.equal((await eve('POST', '/api/matches/join', { code })).status, 409);
  assert.equal((await eve('GET', `/api/matches/${id}`)).status, 404);

  const view = async (who) => (await who('GET', `/api/matches/${id}`)).body;
  let a = await view(ann), b = await view(bob);
  assert.equal((await bob('POST', `/api/games/${b.game.gameId}/rolls`, shot(0))).status, 409, 'not your turn');
  assert.equal((await bob('POST', `/api/matches/${id}/claim`, {})).status, 409);

  for (let turns = 0; a.status === 'active' && turns < 60; turns++) {
    const who = a.turn === a.you ? ann : bob;
    const before = (await view(who)).game;
    let state = before;
    do state = await roll(who, state); while (state.match.yourTurn && !state.over);
    a = await view(ann);
  }
  assert.equal(a.status, 'done');
  const [p1, p2] = a.players;
  assert.equal(a.winner, p1.total > p2.total ? p1.userId : p2.total > p1.total ? p2.userId : null);
  assert.equal((await bob('GET', `/api/rolls/${a.rolls[0].id}`)).status, 200);

  const second = (await ann('POST', '/api/matches', {})).body.id;
  await bob('POST', '/api/matches/join', { code: (await ann('GET', `/api/matches/${second}`)).body.code });
  clock.at += 6 * 60 * 1000;
  assert.equal((await bob('POST', `/api/matches/${second}/claim`, {})).status, 200);
});
