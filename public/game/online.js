// Game: server rolls, playback and sign-in
// ------------------------------------------------------------ online play
// Motion is one record per 1/60 s: the ball then 10 pins, each [active, x, y, z, qx, qy, qz, qw].
async function api(method, path, body) {
  // a relative address, because the game may live in a subfolder
  const res = await fetch(path.slice(1), { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status });
  return data;
}

async function decodeMotion(b64) {
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Float32Array(await new Response(stream).arrayBuffer());
}

async function sendRoll() {
  const request = net = { reply: null };
  const input = { seq: S.online.seq, stance: S.stance, aim: S.aim, power: S.power, hook: S.hook, ball: S.ballIdx };
  try {
    const reply = await api('POST', `/api/games/${S.online.gameId}/rolls`, input);
    reply.frames = await decodeMotion(reply.motion);
    if (net === request) request.reply = reply;
  } catch (e) {
    enterAim();                               // throwing again resends the same roll number
    if (e.status === 409) window.Lobby.moved();   // closed week, not your turn, or another tab got there first
    showMsg('NOT SENT', e.message, 'dim');
  }
}

function playFrames(dt) {
  const { frames, events } = net.reply;
  const STRIDE = 88, count = frames.length / STRIDE;
  net.clock += dt;
  const target = Math.min(count, Math.floor(net.clock * 60) + 1);
  for (; net.i < target; net.i++) {
    const at = net.i * STRIDE;
    [world.ball, ...world.pins].forEach((body, k) => {
      const o = at + k * 8;
      body.active = !!frames[o];
      for (let n = 0; n < 3; n++) { body.v[n] = net.i ? (frames[o + 1 + n] - body.p[n]) * 60 : 0; body.p[n] = frames[o + 1 + n]; }
      for (let n = 0; n < 4; n++) body.q[n] = frames[o + 4 + n];
      body.update();
    });
    for (const e of events[net.i] || []) world.events.push(e);
    if (S.contactT == null && net.i >= net.reply.contactFrame && net.reply.contactFrame >= 0) S.contactT = net.i / 60;
  }
  return net.i >= count;
}

function applyServerPins() {
  const { standing } = net.reply;
  S.standing = new Set(standing.map(p => p.i));
  for (const p of standing) world.placePin(world.pins[p.i], p.x, p.z, true);
  S.online.seq++;
  S.online.state = net.reply.state;
}

// put the table back the way the server has it
function loadGame(state) {
  newGame();
  S.watching = null;
  S.online = { gameId: state.gameId, seq: state.seq, state };
  S.frames = state.frames; S.splits = state.splits; S.frame = state.frame; S.roll = state.roll;
  if (state.pins) {
    for (const p of world.pins) p.active = false;
    for (const p of state.pins) world.placePin(world.pins[p.i], p.x, p.z, true);
  }
  S.standingBefore = standingPins().length;
  updatePinmap(new Set(standingPins().map(p => p.index + 1)));
  $('restart').hidden = true;                 // saved games can't be thrown away
  if (state.over || (state.match && !state.match.yourTurn)) waitTurn();
  updateScoreboard();
}

// nothing to throw right now: watching, or the other bowler's turn
function waitTurn() {
  S.phase = 'waiting'; S.charging = false;
  $('meter').classList.remove('on'); $('controls').classList.add('dim');
  enterAimCameraOnly();
}

async function play(context = {}) {
  const { state } = await api('POST', '/api/play', context);
  $('intro').classList.remove('show'); $('over').classList.remove('show');
  loadGame(state);
}

// play back a recorded roll; calls done() when the ball has finished
async function watch(roll, done) {
  const frames = await decodeMotion(roll.motion);
  enterAim();
  S.contactT = null; world.events.length = 0;
  S.watching = done; S.ballBefore = S.ballIdx; S.ballIdx = roll.ball;
  net = { reply: { ...roll, frames }, i: 0, clock: 0 };
  $('controls').classList.add('dim');
  S.phase = 'rolling';
  Sound.release();
}

async function signIn(path) {
  $('autherr').textContent = '';
  try {
    await api('POST', path, { username: $('username').value, password: $('password').value, email: $('email').value });
    $('password').value = '';
    Sound.init();
    $('login').hidden = true; $('continue').hidden = false; $('menu').hidden = false;
    $('intro').classList.remove('show');
    window.Lobby.open();
  } catch (e) { $('autherr').textContent = e.message; }
}
