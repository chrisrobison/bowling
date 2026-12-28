const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const openDb = require('../server/db.js');
const createServer = require('../server/server.js');
const Rules = require('../shared/rules.js');

test('scoring and splits', () => {
  assert.equal(Rules.computeScores([...Array(9).fill([10]), [10, 10, 10]])[9], 300);
  assert.equal(Rules.computeScores([...Array(9).fill([5, 5]), [5, 5, 5]])[9], 150);
  assert.equal(Rules.isSplit([7, 10]), true);
  assert.equal(Rules.isSplit([2, 8]), false);
  assert.equal(Rules.isSplit([3, 9]), false);
});

test('accounts and a saved series', async (t) => {
  const db = openDb(':memory:');
  const server = createServer(db).listen(0, '127.0.0.1');
  t.after(() => { server.close(); db.close(); });
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const client = () => {
    let jar = '';
    return async (method, url, body) => {
      const res = await fetch(base + url, { method, headers: { cookie: jar, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
      if (res.headers.get('set-cookie')) jar = res.headers.get('set-cookie').split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  };
  const call = client(), other = client();
  const password = crypto.randomBytes(12).toString('hex');

  assert.equal((await call('POST', '/api/play', {})).status, 401);
  assert.equal((await call('POST', '/api/register', { username: 'tester', password })).status, 200);
  assert.equal((await other('POST', '/api/register', { username: 'TESTER', password })).status, 409);
  assert.equal((await other('POST', '/api/login', { username: 'tester', password: password + 'x' })).status, 401);
  assert.equal((await fetch(base + '/server/db.js')).status, 401);

  let { state } = (await call('POST', '/api/play', {})).body;
  const shot = (seq) => ({ seq, stance: 12, aim: 0.0085, power: 0.75, hook: -0.45, ball: 0 });
  assert.equal((await call('POST', `/api/games/${state.gameId}/rolls`, { ...shot(0), power: 9 })).status, 400);

  const first = (await call('POST', `/api/games/${state.gameId}/rolls`, shot(0))).body;
  const retry = (await call('POST', `/api/games/${state.gameId}/rolls`, shot(0))).body;
  assert.deepEqual(retry, first, 'a retry returns the original roll');
  const motion = zlib.gunzipSync(Buffer.from(first.motion, 'base64'));
  assert.equal(motion.length % (88 * 4), 0);

  await other('POST', '/api/register', { username: 'rival', password });
  assert.equal((await other('POST', `/api/games/${state.gameId}/rolls`, shot(1))).status, 404);

  const ids = [];
  for (let game = 1; game <= 3; game++) {
    ({ state } = (await call('POST', '/api/play', {})).body);
    assert.equal(state.number, game);
    ids.push(state.gameId);
    while (!state.over) state = (await call('POST', `/api/games/${state.gameId}/rolls`, shot(state.seq))).body.state;
  }
  const { games } = (await call('GET', '/api/games')).body;
  assert.equal(new Set(games.map(g => g.seriesId)).size, 1);
  for (const g of games) assert.ok(g.score >= 0 && g.score <= 300);
  const { rolls } = (await call('GET', `/api/games/${ids[0]}/rolls`)).body;
  assert.equal((await call('GET', `/api/rolls/${rolls[0].id}`)).body.motion, first.motion);
  assert.equal((await call('POST', '/api/play', {})).body.state.number, 1, 'a new series follows the third game');
});
