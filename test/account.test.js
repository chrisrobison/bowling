const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const openDb = require('../server/db.js');
const createServer = require('../server/server.js');

const secret = () => crypto.randomBytes(12).toString('hex');

async function start(t, options) {
  const db = openDb(':memory:');
  const server = createServer(db, options).listen(0, '127.0.0.1');
  t.after(() => { server.close(); db.close(); });
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return () => {
    let jar = '';
    return async (method, url, body) => {
      const res = await fetch(base + url, { method, headers: { cookie: jar, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
      if (res.headers.get('set-cookie')) jar = res.headers.get('set-cookie').split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  };
}

test('changing account details', async (t) => {
  const sent = [];
  const client = await start(t, { mail: async (m) => sent.push(m), publicUrl: 'https://example.test/bowling/' });
  const me = client(), phone = client();
  const password = secret(), next = secret();

  await me('POST', '/api/register', { username: 'first', password });
  await client()('POST', '/api/register', { username: 'taken', password });
  await phone('POST', '/api/login', { username: 'first', password });

  assert.equal((await me('POST', '/api/account/username', { username: 'taken', password })).status, 409);
  assert.equal((await me('POST', '/api/account/username', { username: 'second', password: next })).status, 403);
  assert.equal((await me('POST', '/api/account/username', { username: 'First', password })).status, 200, 'changing only the case is allowed');
  assert.equal((await me('POST', '/api/account/email', { email: 'a@example.test\nBcc: b@example.test', password })).status, 400);
  assert.equal((await me('POST', '/api/account/email', { email: 'a@example.test', password })).status, 200);
  assert.deepEqual((await me('GET', '/api/account')).body, { username: 'First', email: 'a@example.test' });

  assert.equal((await me('POST', '/api/account/password', { password, newPassword: 'short' })).status, 400);
  assert.equal((await me('POST', '/api/account/password', { password, newPassword: next })).status, 200);
  assert.equal((await me('GET', '/api/account')).status, 200, 'this browser stays signed in');
  assert.equal((await phone('GET', '/api/account')).status, 401, 'others are signed out');
  assert.equal(sent.at(-1).to, 'a@example.test');

  await phone('POST', '/api/login', { username: 'first', password: next });
  assert.equal((await me('POST', '/api/account/signout-others', {})).status, 200);
  assert.equal((await me('GET', '/api/account')).status, 200);
  assert.equal((await phone('GET', '/api/account')).status, 401);
});

test('password reset by email', async (t) => {
  const sent = [];
  let clock = Date.now();
  const client = await start(t, { now: () => clock, mail: async (m) => sent.push(m), publicUrl: 'https://example.test/bowling/' });
  const me = client(), visitor = client();
  const password = secret(), next = secret();
  await me('POST', '/api/register', { username: 'forgetful', password, email: 'f@example.test' });
  const link = () => /https:\/\/example\.test\/bowling\/#reset=([a-f0-9]{64})/.exec(sent.at(-1).text)[1];

  const unknown = await visitor('POST', '/api/forgot', { login: 'nobody' });
  assert.equal(sent.length, 0);
  assert.deepEqual(await visitor('POST', '/api/forgot', { login: 'F@EXAMPLE.TEST' }), unknown, 'the reply does not reveal accounts');
  assert.equal(sent.length, 1);
  await visitor('POST', '/api/forgot', { login: 'forgetful' });
  assert.equal(sent.length, 1, 'no second email straight away');

  const old = link();
  clock += 61 * 6e4;
  assert.equal((await visitor('POST', '/api/reset', { token: old, password: next })).status, 400, 'expired');
  await visitor('POST', '/api/forgot', { login: 'forgetful' });
  const token = link();
  const both = await Promise.all([1, 2].map(() => client()('POST', '/api/reset', { token, password: next })));
  assert.deepEqual(both.map(r => r.status).sort(), [200, 400], 'a link works once');
  assert.equal((await me('GET', '/api/account')).status, 401, 'old sessions end');
  assert.equal((await visitor('POST', '/api/login', { username: 'forgetful', password })).status, 401);
  assert.equal((await visitor('POST', '/api/login', { username: 'forgetful', password: next })).status, 200);
});

test('password reset is off until mail is configured', async (t) => {
  const visitor = (await start(t))();
  assert.equal((await visitor('POST', '/api/forgot', { login: 'anyone' })).status, 503);
});
