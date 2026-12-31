// Changing account details, and password reset by email.
const crypto = require('node:crypto');
const auth = require('./auth.js');
const { HttpError } = require('./errors.js');

const RESET_MINUTES = 60;
const RESEND_AFTER = 2 * 6e4;                 // at most one reset email per account in this time

// a failed notice must not undo or delay the change it reports
function notify(mail, to, subject, text) {
  if (mail && to) mail({ to, subject, text }).catch(e => console.error('mail:', e.message));
}

const view = (db, userId) => { const u = db.userById(userId); return { username: u.username, email: u.email || '' }; };

async function changeUsername(db, userId, body) {
  auth.checkUsername(body.username);
  await auth.verify(db, userId, body.password);
  const other = db.userByName(body.username);
  if (other && other.id !== userId) throw new HttpError(409, 'That username is taken');
  db.setUsername(userId, body.username);
  return view(db, userId);
}

async function changeEmail(db, userId, body, mail) {
  const email = auth.cleanEmail(body.email);
  await auth.verify(db, userId, body.password);
  const before = db.userById(userId);
  db.transaction(() => { db.setEmail(userId, email); db.dropResets(userId); });
  if (before.email && before.email !== email) {
    notify(mail, before.email, 'Your Lane 12 email address was changed',
      `The email address on the Lane 12 account "${before.username}" was ${email ? 'changed' : 'removed'}.\n\nIf this wasn't you, contact whoever runs your league.`);
  }
  return view(db, userId);
}

// signs out every session; the caller starts a new one for this visitor
async function changePassword(db, userId, body, mail) {
  auth.checkPassword(body.newPassword);
  await auth.verify(db, userId, body.password);
  await setPassword(db, userId, body.newPassword, mail);
}

async function setPassword(db, userId, password, mail, claim = () => {}) {
  const { salt, hash } = await auth.hashPassword(password);
  db.transaction(() => {
    claim();
    db.setPassword(userId, salt, hash);
    db.dropSessions(userId);
    db.dropResets(userId);
  });
  const user = db.userById(userId);
  notify(mail, user.email, 'Your Lane 12 password was changed',
    `The password for the Lane 12 account "${user.username}" was just changed.\n\nIf this wasn't you, use "Forgot my password" on the sign-in screen.`);
}

// Takes a username or an email address. Says nothing about whether an account exists,
// and doesn't wait for the mail, so the reply time gives nothing away either.
function forgot(db, body, { mail, publicUrl, now }) {
  if (!mail || !publicUrl) throw new HttpError(503, "Password reset by email isn't set up on this server");
  const login = typeof body.login === 'string' ? body.login.trim() : '';
  if (!login || login.length > 254) throw new HttpError(400, 'Enter your username or email address');
  const users = login.includes('@') ? db.usersByEmail(login) : [db.userByName(login)].filter(Boolean);
  for (const user of users) {
    if (!user.email || db.resetSince(user.id, now - RESEND_AFTER)) continue;
    const token = crypto.randomBytes(32).toString('hex');
    db.transaction(() => { db.dropResets(user.id); db.addReset(auth.sha(token), user.id, now + RESET_MINUTES * 6e4, now); });
    // the token goes after #, which browsers don't send, so it stays out of access logs
    notify(mail, user.email, 'Reset your Lane 12 password',
      `Someone asked to reset the password for the Lane 12 account "${user.username}".\n\nChoose a new password here:\n${publicUrl}#reset=${token}\n\nThe link works once, for ${RESET_MINUTES} minutes. If you didn't ask for it, ignore this message.`);
  }
}

// spends a reset link; returns the account it belonged to
async function reset(db, body, { mail, now }) {
  auth.checkPassword(body.password);
  const tokenHash = auth.sha(String(body.token || ''));
  const expired = () => new HttpError(400, 'That reset link has expired or was already used. Ask for a new one.');
  const row = db.reset(tokenHash, now);
  if (!row) throw expired();
  // checked again inside the transaction, so two requests can't both spend the link
  await setPassword(db, row.user_id, body.password, mail, () => { if (!db.reset(tokenHash, now)) throw expired(); });
  return row.user_id;
}

module.exports = { view, changeUsername, changeEmail, changePassword, forgot, reset };
