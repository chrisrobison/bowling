// Game: start-up, main loop and hooks
// ------------------------------------------------------------ main loop
buildScoreboard();
buildStatic();
syncControls();
updateScoreboard();
enterAimCameraOnly();
updatePinmap(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));

function renderFrame(dt) {
  R.setCamera(S.camEye, S.camTgt, 0.62);
  R.render(buildScene(), dt);
}

// adaptive resolution: drop render scale if the GPU can't keep up
let last = performance.now(), perfAcc = 0, perfN = 0, perfSkip = 30;
function loop(now) {
  const raw = (now - last) / 1000; last = now;
  const dt = Math.min(0.05, raw);
  update(dt);
  renderFrame(dt);
  if (perfSkip > 0) perfSkip--;
  else if (!document.hidden && raw < 0.25) {
    perfAcc += raw; perfN++;
    if (perfN >= 90) {
      if (perfAcc / perfN > 0.026 && R.quality > 0.5) { R.quality -= 0.25; perfSkip = 30; }
      perfAcc = 0; perfN = 0;
    }
  }
  requestAnimationFrame(loop);
}
if (!TEST) { $('intro').classList.add('show'); requestAnimationFrame(loop); }

// what the menus need from the game
window.Game = {
  api, play, watch,
  load: (state) => { $('over').classList.remove('show'); loadGame(state); },
  phase: () => S.phase,
  current: () => S.online && S.online.state,
  seq: () => S.online && S.online.seq,
  show: (player) => { S.frames = player.frames; S.splits = player.splits; updateScoreboard(); },
  forget: () => { S.online = null; },
  signedIn: () => { $('menu').hidden = false; },
};

// hooks for automated testing
window.__bowl = {
  S, world, R, computeScores, frameMarks, isSplit,
  tick(dt, n = 1) { for (let i = 0; i < n; i++) update(dt); },
  render(dt = 1 / 60) { renderFrame(dt); },
  start() { $('intro').classList.remove('show'); newGame(); },
  throwBall(stance, aim, power, hook) {
    S.stance = stance; S.aim = aim; S.hook = hook; enterAim();
    S.charging = true; S.power = power; releaseBall();
  },
};
