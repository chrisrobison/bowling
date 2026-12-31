# Lane 12

3D bowling with saved games, leagues with handicaps, and live matches.

    npm start    # http://127.0.0.1:3000  (Node 22.13 or later, nothing to install)
    npm test

## Layout
- `public/`  browser code: `renderer/`, `game/`, and `lobby.js` for the menus
- `shared/`  physics and rules, used by both browser and server
- `server/`  accounts, saved games, leagues, matches; all SQL is in `db.js`
- `data/`    the SQLite database (back this up)

## Rules as built
- The server decides every saved roll. Practice mode runs in the browser and saves nothing.
- League: one series per week, bowled any time. Each week lasts 7 days from when the season starts.
- Handicap: percent x (base - average), never below 0. Until a full series is on record, the current one counts.
- Unfinished games score what was bowled and do not count toward averages.
- A point for each game and one for the series; ties split. Rosters lock when the season starts.
- Match: one game each, alternating frames. After 5 idle minutes the waiting player can claim the win.
- League mates can watch a week's replays once it closes or once they have finished it.

## Accounts
- The Account button in the menu changes username, email and password, and signs out other devices.
- "Forgot my password" emails a one-use link that lasts 60 minutes. It only works for accounts with an email address.
- Email needs `PUBLIC_URL` (the page's full address), `MAIL_FROM` and a working `sendmail`.
  With Apache + PHP, set `url` and `mail_from` in `config.php` instead. Without them, reset is turned off.
- Email addresses are not verified.

## Tuning
- Oil wear: `OIL_WEAR` in `shared/physics/lane.js`
- Release variation: `VARIATION` in `shared/rules.js`

## Before putting it online
- Serve over HTTPS and set `SECURE_COOKIE=1`. `HOST`, `PORT` and `DB_FILE` are also settable.
- Sign-in attempts are limited per connecting address. Behind a reverse proxy every user shares one
  address, so the limit in `server/server.js` must be changed to read the forwarded address.
- Live updates use server-sent events held in memory, so run a single server process.

## Not built
Email verification, deleting an account, leaving or removing members from a league, substitutes, team-versus-team live finals.

## Apache + PHP hosting

PHP starts the Node service when a request needs it, so nothing has to be kept running by hand.
The host needs Node 22.13+, PHP 8.1+ with curl and `exec` enabled, and Apache with `mod_rewrite` and `.htaccess` allowed.

1. Clone the project **outside** the web root, so the database can't be downloaded.
2. Copy `deploy/php/index.php` and `.htaccess` into a web folder (any path, such as `/bowling/`).
3. Copy `config.sample.php` there as `config.php` and set the two paths.
4. Let the web server user write to `data/` and `dist/` in the project: `mkdir -p data dist && sudo chown www-data data dist`.

To update, `git pull`; the service restarts and the page rebuilds on the next visit.

Back up the database nightly with a cron job for a user who can read `data/`:

    10 3 * * * /path/to/project/deploy/backup.sh /path/outside/the/web/root

It writes one dated copy per day and never deletes old ones. To restore, stop the service
(`kill` the process in `data/node.pid`), move `data/bowling.db`, `-wal` and `-shm` aside,
copy a backup to `data/bowling.db`, and make `www-data` its owner.
If something fails, look in the PHP error log and `data/server.log`.

## Single-file build

`npm run build` writes `dist/index.html`, one file holding the page, styles and all scripts.
It reads the script order from the tags in `public/index.html`, so add new files there.
There is no transpiling or minifying, and development needs no build.

Opened on its own, the file offers practice only. Accounts, leagues and live matches need the game server.
