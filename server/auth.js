// Username + password accounts with cookie sessions.
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { HttpError } = require('./errors.js');

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 30;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function check({ username, password }) {
  if (typeof username !== 'string' || !/^[A-Za-z0-9_-]{3,24}$/.test(username)) throw new HttpError(400, 'Username: 3-24 letters, numbers, _ or -');
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw new HttpError(400, 'Password must be 8-200 characters');
}

async function register(db, body) {
  check(body);
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(body.password, salt, 64);
  if (db.userByName(body.username)) throw new HttpError(409, 'That username is taken');
  return db.addUser(body.username, salt, hash);
}

async function login(db, body) {
  check(body);
  const user = db.userByName(body.username);
  const hash = await scrypt(body.password, user ? user.salt : crypto.randomBytes(16), 64);
  if (!user || !crypto.timingSafeEqual(hash, user.hash)) throw new HttpError(401, 'Wrong username or password');
  return user.id;
}

const token = (req) => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
const cookie = (value, maxAge) => `sid=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${process.env.SECURE_COOKIE ? '; Secure' : ''}`;

function startSession(db, userId) {
  const t = crypto.randomBytes(32).toString('hex');
  db.addSession(sha(t), userId, Date.now() + SESSION_DAYS * 864e5);
  return cookie(t, SESSION_DAYS * 86400);
}
function endSession(db, req) {
  const t = token(req);
  if (t) db.dropSession(sha(t));
  return cookie('', 0);
}
const userFor = (db, req) => { const t = token(req); return t ? db.sessionUser(sha(t)) : undefined; };

module.exports = { register, login, startSession, endSession, userFor };
