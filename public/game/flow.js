// Game: aim, throw, score and game over
// ------------------------------------------------------------ flow
function newGame(keepOil = false) {
  if (!keepOil) world.resetOil();
  S.contactT = null;
  S.frames = []; S.splits = []; S.frame = 0; S.roll = 0; S.strikeRun = 0;
  world.resetRack();
  world.ball.active = false;
  S.standingBefore = 10;
  updatePinmap(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
  $('over').classList.remove('show');
  S.phase = 'aim';
  enterAim();
  updateScoreboard();
}

function enterAim() {
  S.phase = 'aim';
  S.power = 0; S.charging = false; S.chargeT = 0;
  S.standing = null; net = null;
  $('meter').classList.remove('on');
  $('fill').style.width = '0%';
  $('msg').classList.remove('show');
  const x0 = boardX(S.stance);
  const portrait = innerWidth < innerHeight;
  S.camEye = [x0 * 0.6, portrait ? 1.5 : 1.32, 3.0];
  S.camTgt = [x0 * 0.15, portrait ? -2.2 : -0.5, -18];
  $('controls').classList.remove('dim');
}

function startCharge() {
  if (S.phase !== 'aim' || S.charging) return;
  Sound.init();
  S.charging = true; S.chargeT = 0;
  $('meter').classList.add('on');
}

function releaseBall() {
  if (S.phase !== 'aim' || !S.charging) return;
  S.charging = false;
  S.speed = 5.4 + S.power * 4.3;
  if (S.online) sendRoll();
  S.phase = 'release'; S.releaseT = 0;
  S.releaseFrom = heldBallPos();
  $('controls').classList.add('dim');
  $('hint').classList.add('gone');
  $('speed').textContent = (S.speed * MPS_TO_MPH).toFixed(1) + ' mph';
}

let tracker = null;   // practice: local simulation
let net = null;       // signed in: the server's answer and how far we've played it

function launch() {
  world.events.length = 0;
  if (S.online) {
    if (!net || !net.reply) return;          // still waiting for the server
    net.i = 0; net.clock = 0;
  } else {
    const r = release(PH, { stance: S.stance, aim: S.aim, power: S.power, hook: S.hook });
    world.launch(r.x, r.aim, r.speed, r.hook);
    tracker = rollTracker(PH, world);
  }
  S.phase = 'rolling';
  Sound.release();
}

function heldBallPos() {
  const x0 = boardX(S.stance);
  const p = S.power * (S.charging ? 1 : 0);
  const bob = Math.sin(S.holdBob * 2.2) * 0.008;
  return [x0, 0.46 + 0.2 * p + bob, 0.42 + 0.3 * p];
}

function standingPins() {
  if (S.standing) return world.pins.filter(p => S.standing.has(p.index));   // the server's call
  return world.pins.filter(p => p.active && !world.isPinDown(p));
}

function finishRoll(wentGutter) {
  const standing = standingPins();
  const knocked = S.standingBefore - standing.length;
  const f = S.frame, b = S.roll;
  S.frames[f] = S.frames[f] || []; S.splits[f] = S.splits[f] || [];
  S.frames[f][b] = knocked;
  const fr = S.frames[f];
  const standNums = standing.map(p => p.index + 1).sort((a, c) => a - c);
  const fresh = f < 9 ? b === 0 : freshRack10(fr, b);
  const split = fresh && knocked < 10 && isSplit(standNums);
  S.splits[f][b] = split;
  updatePinmap(new Set(standNums));

  // message
  let spare = false;
  if (!fresh && standing.length === 0) spare = true;
  if (fresh && knocked === 10) {
    S.strikeRun++;
    const names = ['STRIKE!', 'DOUBLE!', 'TURKEY!', 'HAMBONE!', 'FIVE-BAGGER!', 'SIX-PACK!', 'SEVEN-BAGGER!', 'EIGHT-BAGGER!', 'NINE IN A ROW!', 'TEN IN A ROW!', 'ELEVEN!', 'PERFECT GAME!'];
    showMsg(names[Math.min(S.strikeRun - 1, names.length - 1)], S.strikeRun > 1 ? `${S.strikeRun} strikes in a row` : '', 'strike');
  } else {
    S.strikeRun = 0;
    if (spare) showMsg('SPARE!', '', 'spare');
    else if (knocked === 0 && wentGutter) showMsg('GUTTER BALL', '', 'dim');
    else if (knocked === 0) showMsg('MISS', '', 'dim');
    else if (split) {
      const key = standNums.join('-');
      const named = { '7-10': 'BEDPOSTS', '4-6-7-10': 'BIG FOUR', '4-6-7-9-10': 'GREEK CHURCH', '4-6-7-8-10': 'GREEK CHURCH' }[key];
      showMsg(`${key} SPLIT`, named ? named.toLowerCase() : `${knocked} pins`, 'split');
    } else showMsg(`${knocked}`, knocked === 1 ? 'pin' : 'pins', 'count');
  }

  S.next = nextTurn(S.frames[f], f, b, knocked);
  S.phase = 'result'; S.msgT = 0;
  updateScoreboard();
}
function gameOver() {
  S.phase = 'over';
  const scores = computeScores(S.frames);
  const total = scores[9] || 0;
  let best = 0;
  try { best = +(localStorage.getItem('bowl.best') || 0); if (total > best) { localStorage.setItem('bowl.best', total); } } catch (e) { /* storage unavailable */ }
  $('finalscore').textContent = total;
  const strikes = S.frames.reduce((n, fr, f) => n + fr.filter((v, i) => v === 10 && (f < 9 ? i === 0 : freshRack10(fr, i))).length, 0);
  $('finalnote').textContent = (total > best && best > 0 ? 'New personal best! ' : best ? `Best: ${Math.max(best, total)} · ` : '') + `${strikes} strike${strikes === 1 ? '' : 's'}`;
  $('over').classList.add('show');
  updateScoreboard();
  enterAimCameraOnly();
}
function enterAimCameraOnly() {
  const x0 = boardX(S.stance);
  const portrait = innerWidth < innerHeight;
  S.camEye = [x0 * 0.6, portrait ? 1.5 : 1.32, 3.0]; S.camTgt = [x0 * 0.15, portrait ? -2.2 : -0.5, -18];
}
