// Username + password accounts with cookie sessions.
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { HttpError } = require('./errors.js');

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 30;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function checkUsername(username) {
  if (typeof username !== 'string' || !/^[A-Za-z0-9_-]{3,24}$/.test(username)) throw new HttpError(400, 'Username: 3-24 letters, numbers, _ or -');
}
function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw new HttpError(400, 'Password must be 8-200 characters');
}
// '' means none. The pattern also keeps line breaks and lists of addresses out of mail headers.
function cleanEmail(value) {
  const email = typeof value === 'string' ? value.trim() : '';
  if (email && (email.length > 254 || !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(email))) throw new HttpError(400, "That email address doesn't look right");
  return email;
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return { salt, hash: await scrypt(password, salt, 64) };
}

async function register(db, body) {
  checkUsername(body.username);
  checkPassword(body.password);
  const email = cleanEmail(body.email);
  const { salt, hash } = await hashPassword(body.password);
  if (db.userByName(body.username)) throw new HttpError(409, 'That username is taken');
  return db.addUser(body.username, salt, hash, email);
}

async function login(db, body) {
  checkUsername(body.username);
  checkPassword(body.password);
  const user = db.userByName(body.username);
  const hash = await scrypt(body.password, user ? user.salt : crypto.randomBytes(16), 64);
  if (!user || !crypto.timingSafeEqual(hash, user.hash)) throw new HttpError(401, 'Wrong username or password');
  return user.id;
}

// asks a signed-in user for their password again before a sensitive change
async function verify(db, userId, password) {
  checkPassword(password);
  const user = db.userById(userId);
  if (!crypto.timingSafeEqual(await scrypt(password, user.salt, 64), user.hash)) throw new HttpError(403, 'Your current password is wrong');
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
// signs out everywhere except the browser making this request
function endOtherSessions(db, userId, req) {
  db.dropSessions(userId, sha(token(req) || ''));
}
const userFor = (db, req) => { const t = token(req); return t ? db.sessionUser(sha(t)) : undefined; };

module.exports = { sha, checkUsername, checkPassword, cleanEmail, hashPassword, register, login, verify, startSession, endSession, endOtherSessions, userFor };
