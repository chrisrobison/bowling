// Menus: leagues, teams, standings, live matches and replays. Names are only ever set as text.
(() => {
  if (!window.Game) return;                       // the renderer failed to start
  const G = window.Game;
  const $ = (id) => document.getElementById(id);

  function h(tag, props = {}, ...kids) {
    const el = Object.assign(document.createElement(tag), props);
    for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : String(k));
    return el;
  }
  const say = (text) => { const m = document.querySelector('#lobbybody .msg'); if (m) m.textContent = text; };
  const button = (label, run) => h('button', { className: 'btn', type: 'button', textContent: label, onclick: () => Promise.resolve(run()).catch(e => say(e.message)) });
  const table = (head, rows) => h('table', {}, h('tr', {}, head.map(x => h('th', {}, x))), rows.map(r => h('tr', {}, r.map(x => h('td', {}, x)))));
  const close = () => $('lobby').classList.remove('show');

  function screen(title, ...content) {
    $('lobbybody').replaceChildren(h('h2', {}, title), h('p', { className: 'msg' }), ...content.flat(Infinity).filter(Boolean));
    $('lobby').classList.add('show');
  }
  function form(fields, label, run) {
    const inputs = fields.map(([key, text, value]) => [key, h('input', { type: typeof value === 'number' ? 'number' : 'text', value, maxLength: 30, required: true }), text]);
    return h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const body = Object.fromEntries(inputs.map(([key, el]) => [key, el.type === 'number' ? +el.value : el.value]));
        run(body).catch(err => say(err.message));
      },
    }, inputs.map(([, el, text]) => h('label', {}, text, el)), h('button', { className: 'btn', textContent: label }));
  }

  // ------------------------------------------------------------ home
  async function home() {
    const [{ leagues }, { matches }, { games }] = await Promise.all([G.api('GET', '/api/leagues'), G.api('GET', '/api/matches'), G.api('GET', '/api/games')]);
    screen('Lane 12',
      button('Play a casual series', async () => { leaveMatch(); await G.play({}); close(); }),
      G.current() && button('Back to the lane', close),
      button('Account', () => Account.open()),
      button('Sign out', async () => { await G.api('POST', '/api/logout', {}); location.reload(); }),
      h('h3', {}, 'Your leagues'),
      leagues.map(l => button(l.name, () => league(l.id))),
      h('h3', {}, 'Start a league'),
      form([['name', 'League name', ''], ['teamName', 'Your team', ''], ['teamSize', 'Bowlers per team', 1], ['weeks', 'Weeks', 8], ['games', 'Games a week', 3], ['base', 'Handicap base', 220], ['percent', 'Handicap %', 90]],
        'Create', async (body) => league((await G.api('POST', '/api/leagues', body)).id)),
      h('h3', {}, 'Join a league'),
      form([['code', 'League code', ''], ['teamName', 'Team (new or existing)', '']], 'Join', async (body) => league((await G.api('POST', '/api/leagues/join', body)).id)),
      h('h3', {}, 'Live matches'),
      button('New match', async () => openMatch((await G.api('POST', '/api/matches', {})).id)),
      form([['code', 'Match code', '']], 'Join match', async (body) => openMatch((await G.api('POST', '/api/matches/join', body)).id)),
      matches.length > 0 && table(['Players', 'Score', 'Status', ''], matches.map(m => [
        m.players.map(p => p.name).join(' v '), m.players.map(p => p.total).join(' - '), m.status, button('Open', () => openMatch(m.id))])),
      h('h3', {}, 'Your games'),
      table(['Date', 'Game', 'Score', ''], games.slice(0, 12).map(g => [new Date(g.created).toLocaleDateString(), g.number, g.score ?? 'in progress', button('Replay', () => replay(g.id, home))])));
  }

  // ------------------------------------------------------------ leagues
  async function league(id) {
    const L = await G.api('GET', `/api/leagues/${id}`);
    const teamName = (t) => L.teams.find(x => x.id === t).name;
    const latest = L.weeks[L.weeks.length - 1];
    const playable = L.started && !L.over;
    screen(L.name,
      button('← Menu', home),
      !L.started && h('p', {}, `Join code: ${L.code} · ${L.settings.teamSize} per team`),
      !L.started && L.commissioner && button('Start the season', async () => { await G.api('POST', `/api/leagues/${id}/start`, {}); await league(id); }),
      !L.started && L.commissioner && button('Refresh', () => league(id)),
      playable && h('p', {}, `Week ${L.week} of ${L.settings.weeks}, closes ${new Date(L.weekEnds).toLocaleString()}`),
      playable && button(`Bowl week ${L.week}`, async () => { leaveMatch(); await G.play({ leagueId: id }); close(); }),
      L.over && h('p', {}, 'Season complete.'),
      button('New league match', async () => openMatch((await G.api('POST', '/api/matches', { leagueId: id })).id)),

      h('h3', {}, 'Standings'),
      table(['Team', 'Points', 'Pins + handicap'], L.standings.map(s => [s.name, s.points, s.pins])),
      h('h3', {}, 'Teams'),
      table(['Team', 'Bowler', 'Average', 'Handicap'], L.teams.flatMap(t => t.members.map(m => [t.name, m.name, m.average ?? '—', m.handicap ?? '—']))),

      L.weeks.slice().reverse().map(w => [
        h('h3', {}, `Week ${w.week}${w === latest && !w.closed ? ' (open)' : ''}`),
        table(['Match', 'Totals', 'Points'], w.matchups.map(m => [m.teams.map(teamName).join(' v '), m.series.join(' - '), m.final ? m.points.join(' - ') : 'pending'])),
        table(['Bowler', 'Games', 'Handicap', 'Total', 'Replay'], w.bowlers.map(b => [
          b.name, b.scores.map(s => s ?? '·').join('  '), b.handicap, b.total,
          h('span', {}, b.gameIds.map((g, i) => button(`G${i + 1}`, () => replay(g, () => league(id)))))])),
      ]));
  }

  // ------------------------------------------------------------ replays
  async function replay(gameId, back) {
    const { rolls } = await G.api('GET', `/api/games/${gameId}/rolls`);
    if (!rolls.length) return say('Nothing to replay yet');
    leaveMatch(); G.forget();
    screen('Replay', button('← Back', back),
      table(['Frame', 'Ball', 'Pins', ''], rolls.map(r => [r.frame + 1, r.roll + 1, r.knocked,
        button('Watch', async () => {
          const shot = await G.api('GET', `/api/rolls/${r.id}`);
          close();
          await G.watch(shot, () => replay(gameId, back).catch(e => say(e.message)));
        })])));
  }

  // ------------------------------------------------------------ live matches
  let live = null;   // { id, stream, seen, busy, timer }

  function leaveMatch() {
    if (!live) return;
    live.stream.close(); clearInterval(live.poll); clearTimeout(live.timer); live = null;
    $('matchbar').hidden = true;
  }

  async function openMatch(id) {
    leaveMatch();
    const first = await G.api('GET', `/api/matches/${id}`);
    // rolls already thrown before we arrived are not replayed
    live = { id, seen: new Set(first.rolls.map(r => r.id)), busy: false, loaded: false };
    const stream = live.stream = new EventSource(`api/matches/${id}/events`);
    stream.onmessage = () => refresh();
    // hosts that can't stream (the PHP front door) refuse it: check every 2 seconds instead
    const mine = live;
    stream.onerror = () => { if (stream.readyState === EventSource.CLOSED && !mine.poll) mine.poll = setInterval(refresh, 2000); };
    close();
    await refresh();
  }

  // bring the table up to date with the server, showing the other bowler's rolls first
  async function refresh() {
    const mine = live;
    if (!mine) return;
    clearTimeout(mine.timer);
    const later = () => { mine.timer = setTimeout(refresh, 600); };
    if (mine.busy) return later();
    // never interrupt our own throw or an animation in progress
    const idle = () => ['intro', 'aim', 'waiting', 'over'].includes(G.phase());
    if (mine.loaded && !idle()) return later();
    mine.busy = true;
    try {
      const m = await G.api('GET', `/api/matches/${mine.id}`);
      if (live !== mine) return;
      bar(m);
      const unseen = m.rolls.find(r => r.userId !== m.you && !mine.seen.has(r.id));
      if (unseen && mine.loaded) {
        const shot = await G.api('GET', `/api/rolls/${unseen.id}`);
        mine.seen.add(unseen.id);
        const them = m.players.find(p => p.userId === unseen.userId);
        await G.watch(shot, () => { G.show(them); mine.timer = setTimeout(refresh, 1500); });
        return;
      }
      if (m.game) {
        const current = G.current();
        const stale = !mine.loaded || !current || current.gameId !== m.game.gameId || G.phase() === 'waiting' && (m.game.match.yourTurn || G.seq() !== m.game.seq);
        if (stale && idle()) { G.load(m.game); mine.loaded = true; }
        else if (G.phase() === 'waiting') G.show(m.players.find(p => p.userId === m.you));
      }
    } catch (e) { later(); }
    finally { mine.busy = false; }
  }

  function bar(m) {
    const el = $('matchbar');
    el.hidden = false;
    const score = m.players.map(p => `${p.name} ${p.total}${p.handicap ? ` (hcp ${p.handicap})` : ''}`).join('  ·  ');
    let status;
    if (m.status === 'waiting') status = `Waiting for an opponent. Code: ${m.code}`;
    else if (m.status === 'done') status = m.winner == null ? `Tie. ${score}` : `${m.winner === m.you ? 'You win!' : 'You lose.'} ${score}`;
    else status = `${m.turn === m.you ? 'Your turn' : "Opponent's turn"}  ·  ${score}`;
    el.replaceChildren(status, m.canClaim ? h('button', { className: 'btn', textContent: 'Claim win', onclick: () => G.api('POST', `/api/matches/${m.id}/claim`, {}).then(refresh, () => {}) }) : '');
    // the claim button appears after a silence, so look again even without news
    if (live && m.status === 'active' && m.turn !== m.you) { clearTimeout(live.timer); live.timer = setTimeout(refresh, 30000); }
  }

  window.Lobby = {
    open: () => home().catch(e => screen('Lane 12', h('p', {}, e.message), button('Close', close))),
    say,
    moved: () => { if (live) { live.loaded = false; refresh(); } else window.Lobby.open(); },
  };
})();
