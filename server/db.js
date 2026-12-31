// All SQL lives here, so moving to Postgres later means rewriting only this file.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

module.exports = function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      salt BLOB NOT NULL, hash BLOB NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS resets (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS series (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
      oil BLOB, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS games (
      id INTEGER PRIMARY KEY, series_id INTEGER NOT NULL REFERENCES series(id), number INTEGER NOT NULL,
      state TEXT NOT NULL, score INTEGER, UNIQUE (series_id, number));
    CREATE TABLE IF NOT EXISTS rolls (
      id INTEGER PRIMARY KEY, game_id INTEGER NOT NULL REFERENCES games(id), seq INTEGER NOT NULL,
      frame INTEGER NOT NULL, roll INTEGER NOT NULL, knocked INTEGER NOT NULL,
      input TEXT NOT NULL, released TEXT NOT NULL, result TEXT NOT NULL, motion BLOB NOT NULL,
      physics_version TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE (game_id, seq));
    CREATE TABLE IF NOT EXISTS leagues (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, owner_id INTEGER NOT NULL REFERENCES users(id),
      settings TEXT NOT NULL, started INTEGER);
    CREATE TABLE IF NOT EXISTS teams (
      id INTEGER PRIMARY KEY, league_id INTEGER NOT NULL REFERENCES leagues(id), name TEXT NOT NULL COLLATE NOCASE,
      UNIQUE (league_id, name));
    CREATE TABLE IF NOT EXISTS members (
      league_id INTEGER NOT NULL REFERENCES leagues(id), user_id INTEGER NOT NULL REFERENCES users(id),
      team_id INTEGER NOT NULL REFERENCES teams(id), PRIMARY KEY (league_id, user_id));
    CREATE TABLE IF NOT EXISTS matches (
      id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, league_id INTEGER REFERENCES leagues(id),
      p1 INTEGER NOT NULL REFERENCES users(id), p2 INTEGER REFERENCES users(id),
      turn INTEGER, status TEXT NOT NULL, winner INTEGER, updated INTEGER NOT NULL);
  `);
  // columns added after the first release
  if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  const have = new Set(db.prepare('PRAGMA table_info(series)').all().map(c => c.name));
  for (const col of ['league_id', 'week', 'match_id', 'handicap']) if (!have.has(col)) db.exec(`ALTER TABLE series ADD COLUMN ${col} INTEGER`);

  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);

  return {
    close: () => db.close(),
    transaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try { const out = fn(); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },

    userByName: (name) => get('SELECT * FROM users WHERE username = ?', name),
    userById: (id) => get('SELECT * FROM users WHERE id = ?', id),
    usersByEmail: (email) => all('SELECT * FROM users WHERE email = ? COLLATE NOCASE LIMIT 5', email),
    addUser: (name, salt, hash, email) => Number(run('INSERT INTO users (username, salt, hash, email, created) VALUES (?, ?, ?, ?, ?)', name, salt, hash, email || null, Date.now()).lastInsertRowid),
    setUsername: (id, name) => run('UPDATE users SET username = ? WHERE id = ?', name, id),
    setEmail: (id, email) => run('UPDATE users SET email = ? WHERE id = ?', email || null, id),
    setPassword: (id, salt, hash) => run('UPDATE users SET salt = ?, hash = ? WHERE id = ?', salt, hash, id),
    dropSessions: (userId, keep = '') => run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', userId, keep),
    addReset: (tokenHash, userId, expires, created) => run('INSERT INTO resets VALUES (?, ?, ?, ?)', tokenHash, userId, expires, created),
    reset: (tokenHash, now) => get('SELECT * FROM resets WHERE token_hash = ? AND expires > ?', tokenHash, now),
    resetSince: (userId, since) => get('SELECT 1 FROM resets WHERE user_id = ? AND created > ?', userId, since),
    dropResets: (userId) => run('DELETE FROM resets WHERE user_id = ?', userId),
    addSession: (tokenHash, userId, expires) => run('INSERT INTO sessions VALUES (?, ?, ?)', tokenHash, userId, expires),
    dropSession: (tokenHash) => run('DELETE FROM sessions WHERE token_hash = ?', tokenHash),
    sessionUser: (tokenHash) => get('SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?', tokenHash, Date.now()),

    // the newest game in one context: casual play, one league week, or one match
    latestGame: (userId, { leagueId = null, week = null, matchId = null } = {}) => get('SELECT g.* FROM games g JOIN series s ON s.id = g.series_id WHERE s.user_id = ? AND s.league_id IS ? AND s.week IS ? AND s.match_id IS ? ORDER BY g.id DESC LIMIT 1', userId, leagueId, week, matchId),
    ownGame: (gameId, userId) => get('SELECT g.*, s.oil, s.league_id, s.week, s.match_id FROM games g JOIN series s ON s.id = g.series_id WHERE g.id = ? AND s.user_id = ?', gameId, userId),
    addSeries: (userId, { leagueId = null, week = null, matchId = null, handicap = null } = {}) => Number(run('INSERT INTO series (user_id, created, league_id, week, match_id, handicap) VALUES (?, ?, ?, ?, ?, ?)', userId, Date.now(), leagueId, week, matchId, handicap).lastInsertRowid),

    userName: (id) => get('SELECT username FROM users WHERE id = ?', id)?.username,
    addLeague: (name, code, ownerId, settings) => Number(run('INSERT INTO leagues (name, code, owner_id, settings) VALUES (?, ?, ?, ?)', name, code, ownerId, JSON.stringify(settings)).lastInsertRowid),
    league: (id) => get('SELECT * FROM leagues WHERE id = ?', id),
    leagueByCode: (code) => get('SELECT * FROM leagues WHERE code = ?', code),
    startLeague: (id, at) => run('UPDATE leagues SET started = ? WHERE id = ?', at, id),
    myLeagues: (userId) => all('SELECT l.id, l.name FROM leagues l JOIN members m ON m.league_id = l.id WHERE m.user_id = ? ORDER BY l.id DESC', userId),
    addTeam: (leagueId, name) => Number(run('INSERT INTO teams (league_id, name) VALUES (?, ?)', leagueId, name).lastInsertRowid),
    teams: (leagueId) => all('SELECT * FROM teams WHERE league_id = ? ORDER BY id', leagueId),
    teamByName: (leagueId, name) => get('SELECT * FROM teams WHERE league_id = ? AND name = ?', leagueId, name),
    addMember: (leagueId, userId, teamId) => run('INSERT INTO members VALUES (?, ?, ?)', leagueId, userId, teamId),
    member: (leagueId, userId) => get('SELECT * FROM members WHERE league_id = ? AND user_id = ?', leagueId, userId),
    members: (leagueId) => all('SELECT m.user_id, m.team_id, u.username FROM members m JOIN users u ON u.id = m.user_id WHERE m.league_id = ? ORDER BY u.username', leagueId),
    leagueGames: (leagueId) => all('SELECT g.id, g.number, g.state, g.score, s.user_id, s.week, s.handicap FROM games g JOIN series s ON s.id = g.series_id WHERE s.league_id = ? ORDER BY g.id', leagueId),

    addMatch: (code, leagueId, p1, at) => Number(run("INSERT INTO matches (code, league_id, p1, status, updated) VALUES (?, ?, ?, 'waiting', ?)", code, leagueId, p1, at).lastInsertRowid),
    match: (id) => get('SELECT * FROM matches WHERE id = ?', id),
    matchByCode: (code) => get('SELECT * FROM matches WHERE code = ?', code),
    saveMatch: (m) => run('UPDATE matches SET p2 = ?, turn = ?, status = ?, winner = ?, updated = ? WHERE id = ?', m.p2, m.turn, m.status, m.winner, m.updated, m.id),
    myMatches: (userId) => all('SELECT id FROM matches WHERE p1 = ? OR p2 = ? ORDER BY id DESC LIMIT 20', userId, userId),
    matchRolls: (matchId) => all('SELECT r.id, s.user_id, r.seq FROM rolls r JOIN games g ON g.id = r.game_id JOIN series s ON s.id = g.series_id WHERE s.match_id = ? ORDER BY r.id', matchId),
    rollWithSeries: (rollId) => get('SELECT r.*, s.user_id, s.league_id, s.week, s.match_id FROM rolls r JOIN games g ON g.id = r.game_id JOIN series s ON s.id = g.series_id WHERE r.id = ?', rollId),
    addGame: (seriesId, number, state) => Number(run('INSERT INTO games (series_id, number, state) VALUES (?, ?, ?)', seriesId, number, JSON.stringify(state)).lastInsertRowid),
    saveGame: (id, state, score) => run('UPDATE games SET state = ?, score = ? WHERE id = ?', JSON.stringify(state), score, id),
    saveOil: (seriesId, oil) => run('UPDATE series SET oil = ? WHERE id = ?', oil, seriesId),
    listGames: (userId) => all('SELECT g.id, g.series_id AS seriesId, g.number, g.score, s.created FROM games g JOIN series s ON s.id = g.series_id WHERE s.user_id = ? ORDER BY g.id DESC LIMIT 100', userId),

    rollBySeq: (gameId, seq) => get('SELECT * FROM rolls WHERE game_id = ? AND seq = ?', gameId, seq),
    listRolls: (gameId) => all('SELECT id, seq, frame, roll, knocked, input, created FROM rolls WHERE game_id = ? ORDER BY seq', gameId),
    addRoll: (r) => run('INSERT INTO rolls (game_id, seq, frame, roll, knocked, input, released, result, motion, physics_version, created) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      r.gameId, r.seq, r.frame, r.roll, r.knocked, JSON.stringify(r.input), JSON.stringify(r.released), JSON.stringify(r.result), r.motion, r.physicsVersion, Date.now()),
  };
};
