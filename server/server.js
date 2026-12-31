const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const openDb = require('./db.js');
const auth = require('./auth.js');
const Account = require('./account.js');
const sendmail = require('./mail.js');
const { currentGame, startGame, bowl, reply } = require('./game.js');
const League = require('./league.js');
const Match = require('./match.js');
const { HttpError } = require('./errors.js');

const root = path.join(__dirname, '..');
// only these files are ever served: the page, its stylesheet and the scripts it names
const FILES = { '/': 'public/index.html', '/index.html': 'public/index.html', '/style.css': 'public/style.css' };
for (const [, src] of fs.readFileSync(path.join(root, 'public/index.html'), 'utf8').matchAll(/<script src="([^"]+)"/g)) {
  if (src.startsWith('../')) FILES[src.slice(2)] = src.slice(3);
  else FILES[`/${src}`] = `public/${src}`;
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript' };

function readJson(req) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Send JSON');
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 4096) { reject(new HttpError(413, 'Too large')); req.destroy(); } });
    req.on('end', () => {
      try {
        const v = JSON.parse(data || '{}');
        if (!v || typeof v !== 'object') throw 0;
        resolve(v);
      } catch { reject(new HttpError(400, 'Bad JSON')); }
    });
    req.on('error', reject);
  });
}

// mail and publicUrl (the address of the page, ending in /) are both needed for password reset
function createServer(db, { now = Date.now, trustProxy = false, mail = null, publicUrl = null } = {}) {
  // live match updates (server-sent events): match id -> open responses
  const watchers = new Map();
  const notify = (matchId) => { for (const res of watchers.get(matchId) || []) res.write('data: changed\n\n'); };
  function subscribe(req, res, userId, matchId) {
    Match.mustPlay(db, userId, matchId);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('data: hello\n\n');
    const set = watchers.get(matchId) || new Set();
    watchers.set(matchId, set.add(res));
    const beat = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(beat); set.delete(res); if (!set.size) watchers.delete(matchId); });
  }

  // slows down password guessing: 20 sign-in attempts per address per 10 minutes
  const attempts = new Map();
  const limit = (req, kind = 'auth') => {
    const from = trustProxy ? req.headers['x-forwarded-for'] : req.socket.remoteAddress;
    const key = `${kind}:${from}`, now = Date.now();
    let a = attempts.get(key);
    if (!a || now > a.reset) attempts.set(key, a = { n: 0, reset: now + 6e5 });
    if (++a.n > 20) throw new HttpError(429, 'Too many attempts, try again later');
  };

  async function route(req, url, res) {
    const at = `${req.method} ${url}`;
    if (at === 'GET /api/me') return { body: { user: auth.userFor(db, req)?.username || null } };
    if (at === 'POST /api/register' || at === 'POST /api/login') {
      limit(req);
      const body = await readJson(req);
      const id = await (url === '/api/register' ? auth.register : auth.login)(db, body);
      return { body: { ok: true }, cookie: auth.startSession(db, id) };
    }
    if (at === 'POST /api/forgot') {
      limit(req, 'forgot');
      Account.forgot(db, await readJson(req), { mail, publicUrl, now: now() });
      return { body: { ok: true } };
    }
    if (at === 'POST /api/reset') {
      limit(req, 'reset');
      const id = await Account.reset(db, await readJson(req), { mail, now: now() });
      return { body: { user: db.userName(id) }, cookie: auth.startSession(db, id) };
    }
    const user = auth.userFor(db, req);
    if (!user) throw new HttpError(401, 'Please sign in');
    let m;
    if (at === 'POST /api/logout') { await readJson(req); return { body: { ok: true }, cookie: auth.endSession(db, req) }; }
    if (at === 'GET /api/account') return { body: Account.view(db, user.id) };
    if (at === 'POST /api/account/username') { limit(req); return { body: await Account.changeUsername(db, user.id, await readJson(req)) }; }
    if (at === 'POST /api/account/email') { limit(req); return { body: await Account.changeEmail(db, user.id, await readJson(req), mail) }; }
    if (at === 'POST /api/account/password') {
      limit(req);
      await Account.changePassword(db, user.id, await readJson(req), mail);
      return { body: { ok: true }, cookie: auth.startSession(db, user.id) };
    }
    if (at === 'POST /api/account/signout-others') { await readJson(req); auth.endOtherSessions(db, user.id, req); return { body: { ok: true } }; }
    if (at === 'POST /api/play') return { body: { state: currentGame(db, user.id, await readJson(req), now()) } };

    if (at === 'GET /api/leagues') return { body: { leagues: db.myLeagues(user.id) } };
    if (at === 'POST /api/leagues') return { body: League.create(db, user.id, await readJson(req)) };
    if (at === 'POST /api/leagues/join') { limit(req, 'code'); return { body: League.join(db, user.id, await readJson(req)) }; }
    if ((m = /^GET \/api\/leagues\/(\d+)$/.exec(at))) return { body: League.view(db, user.id, +m[1], now()) };
    if ((m = /^POST \/api\/leagues\/(\d+)\/start$/.exec(at))) { await readJson(req); return { body: League.start(db, user.id, +m[1], now()) }; }

    if (at === 'GET /api/matches') return { body: { matches: db.myMatches(user.id).map(r => Match.view(db, user.id, r.id, now())).map(({ id, code, status, winner, you, players }) => ({ id, code, status, winner, you, players: players.map(p => ({ userId: p.userId, name: p.name, total: p.total })) })) } };
    if (at === 'POST /api/matches') return { body: Match.create(db, user.id, await readJson(req), now()) };
    if (at === 'POST /api/matches/join') {
      limit(req, 'code');
      const body = Match.join(db, user.id, await readJson(req), now(), (player, context) => startGame(db, player, context));
      notify(body.id);
      return { body };
    }
    if ((m = /^GET \/api\/matches\/(\d+)$/.exec(at))) return { body: Match.view(db, user.id, +m[1], now()) };
    if ((m = /^GET \/api\/matches\/(\d+)\/events$/.exec(at))) { subscribe(req, res, user.id, +m[1]); return null; }
    if ((m = /^POST \/api\/matches\/(\d+)\/claim$/.exec(at))) {
      await readJson(req);
      const body = Match.claim(db, user.id, +m[1], now());
      notify(body.id);
      return { body };
    }
    if (at === 'GET /api/games') return { body: { games: db.listGames(user.id) } };
    if ((m = /^POST \/api\/games\/(\d+)\/rolls$/.exec(at))) {
      const body = bowl(db, user.id, +m[1], await readJson(req), now());
      if (body.state.match) notify(body.state.match.id);
      return { body };
    }
    if ((m = /^GET \/api\/games\/(\d+)\/rolls$/.exec(at))) {
      const own = !!db.ownGame(+m[1], user.id);
      const rolls = db.listRolls(+m[1]);
      if (!own && !(rolls.length && mayWatch(user.id, rolls[0].id))) throw new HttpError(404, 'No such game, or you cannot watch it yet');
      // other players' aim and power stay private
      return { body: { rolls: rolls.map(({ input, ...r }) => own ? { ...r, input: JSON.parse(input) } : r) } };
    }
    if ((m = /^GET \/api\/rolls\/(\d+)$/.exec(at))) {
      if (!mayWatch(user.id, +m[1])) throw new HttpError(404, 'No such roll, or you cannot watch it yet');
      const row = db.rollWithSeries(+m[1]);
      const { state, ...shot } = reply(row);
      const ball = JSON.parse(row.input).ball;
      return { body: { ...shot, ball, frame: row.frame, roll: row.roll } };
    }
    throw new HttpError(404, 'Not found');
  }

  function mayWatch(userId, rollId) {
    const roll = db.rollWithSeries(rollId);
    if (!roll) return false;
    if (roll.user_id === userId) return true;
    if (roll.match_id) { const match = db.match(roll.match_id); return match.p1 === userId || match.p2 === userId; }
    return League.canWatch(db, userId, roll, now());
  }

  return http.createServer(async (req, res) => {
    const url = req.url.split('?')[0];
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (req.method === 'GET' && Object.hasOwn(FILES, url)) {
        const file = path.join(root, FILES[url]);
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] });
        return res.end(fs.readFileSync(file));
      }
      const out = await route(req, url, res);
      if (!out) return;                       // a stream that stays open
      const { body, cookie } = out;
      if (cookie) res.setHeader('Set-Cookie', cookie);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    } catch (e) {
      if (!e.status) console.error(e);
      res.writeHead(e.status || 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.status ? e.message : 'Server error' }));
    }
  });
}

module.exports = createServer;

if (require.main === module) {
  const db = openDb(process.env.DB_FILE || path.join(root, 'data/bowling.db'));
  // SOCKET: listen on a local socket file, behind the PHP front door (which reports the visitor's address)
  const socket = process.env.SOCKET;
  const port = +process.env.PORT || 3000, host = process.env.HOST || '127.0.0.1';
  const { PUBLIC_URL, MAIL_FROM, SENDMAIL } = process.env;
  const server = createServer(db, {
    trustProxy: !!socket,
    publicUrl: PUBLIC_URL && PUBLIC_URL.replace(/\/*$/, '/'),
    mail: MAIL_FROM ? sendmail({ from: MAIL_FROM, command: SENDMAIL }) : null,
  });
  const ready = () => console.log(`Lane 12 on ${socket || `http://${host}:${port}`}`);
  if (socket) server.listen(socket, ready);
  else server.listen(port, host, ready);
}
