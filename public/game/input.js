// Game: mouse, touch, keyboard and buttons
// ------------------------------------------------------------ input
let pointerAiming = false;
function aimFromPointer(e) {
  if (S.phase !== 'aim') return;
  R.setCamera(S.camEye, S.camTgt);
  const hit = R.pickLane(e.clientX, e.clientY);
  if (!hit) return;
  const x0 = boardX(S.stance);
  const hz = Math.min(hit[2], RELEASE_Z - 2.0);
  S.aim = clamp(Math.atan2(hit[0] - x0, -(hz - RELEASE_Z)), -0.085, 0.085);
}
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' || pointerAiming) aimFromPointer(e);
});
canvas.addEventListener('pointerdown', (e) => {
  Sound.init();
  if (e.button !== 0 || S.phase !== 'aim') return;
  pointerAiming = true;
  canvas.setPointerCapture(e.pointerId);
  aimFromPointer(e);
  startCharge();
});
const up = (e) => { if (pointerAiming) { pointerAiming = false; releaseBall(); } };
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', () => { pointerAiming = false; S.charging = false; $('meter').classList.remove('on'); });

function moveStance(d) {
  if (S.phase !== 'aim' || S.charging) return;
  S.stance = clamp(S.stance + d, 3, 37);
  syncControls(); enterAim();
}
window.addEventListener('keydown', (e) => {
  if (e.target && ['INPUT', 'SELECT'].includes(e.target.tagName) && (e.key !== ' ' || e.target.type !== 'range')) return;
  if (S.phase === 'intro' || $('lobby').classList.contains('show') || $('dialog').open) return;
  switch (e.key) {
    case 'ArrowLeft': moveStance(1); e.preventDefault(); break;
    case 'ArrowRight': moveStance(-1); e.preventDefault(); break;
    case 'a': case 'A': if (S.phase === 'aim') S.aim = clamp(S.aim - 0.002, -0.085, 0.085); break;
    case 'd': case 'D': if (S.phase === 'aim') S.aim = clamp(S.aim + 0.002, -0.085, 0.085); break;
    case 'q': case 'Q': S.hook = clamp(Math.round((S.hook - 0.05) * 100) / 100, -1, 1); syncControls(); break;
    case 'e': case 'E': S.hook = clamp(Math.round((S.hook + 0.05) * 100) / 100, -1, 1); syncControls(); break;
    case 'm': case 'M': toggleMute(); break;
    case ' ': if (!e.repeat) { Sound.init(); startCharge(); } e.preventDefault(); break;
  }
});
window.addEventListener('keyup', (e) => { if (e.key === ' ' && S.phase !== 'intro' && !$('lobby').classList.contains('show') && !$('dialog').open) { releaseBall(); e.preventDefault(); } });

$('left').addEventListener('click', () => moveStance(1));
$('right').addEventListener('click', () => moveStance(-1));
$('hook').addEventListener('input', (e) => { S.hook = e.target.value / 100; $('hookval').textContent = hookLabel(S.hook); });
$('hook').addEventListener('change', (e) => e.target.blur());
$('hook').addEventListener('pointerup', (e) => e.target.blur());
function toggleMute() { Sound.setOn(!Sound.on); $('mute').textContent = Sound.on ? '🔊' : '🔇'; }
$('mute').addEventListener('click', toggleMute);
$('again').addEventListener('click', () => {
  if (!S.online) { newGame(true); return; }
  const league = S.online.state.league;
  play(league ? { leagueId: league.id } : {}).catch(e => window.Lobby.open().then(() => window.Lobby.say(e.message)));
});
$('restart').addEventListener('click', () => { if (S.phase === 'aim' || S.phase === 'over') newGame(); });
$('start').addEventListener('click', () => { Sound.init(); $('intro').classList.remove('show'); S.online = null; $('restart').hidden = false; newGame(); });
$('signin').addEventListener('click', () => signIn('/api/login'));
$('register').addEventListener('click', () => signIn('/api/register'));
// accounts only exist when the page comes from the game server
api('GET', '/api/me').then(({ user }) => {
  $('account').hidden = false;
  if (user) { $('autherr').textContent = `Signed in as ${user}`; $('login').hidden = true; $('continue').hidden = false; $('menu').hidden = false; }
}).catch(() => {});
$('continue').addEventListener('click', () => { Sound.init(); $('intro').classList.remove('show'); window.Lobby.open(); });
$('menu').addEventListener('click', () => { if (['aim', 'over', 'waiting', 'intro'].includes(S.phase)) window.Lobby.open(); });
const sw = $('swatches');
BALLS.forEach((b, i) => {
  const d = document.createElement('button');
  d.className = 'sw' + (i === 0 ? ' sel' : '');
  d.title = b.name;
  const c = (v) => `rgb(${v.map(x => Math.round(Math.pow(x, 1 / 1.6) * 255)).join(',')})`;
  d.style.background = `radial-gradient(circle at 35% 30%, ${c(b.c2)}, ${c(b.c1)} 70%)`;
  d.addEventListener('click', () => { S.ballIdx = i; [...sw.children].forEach((x, j) => x.classList.toggle('sel', j === i)); });
  sw.appendChild(d);
});
