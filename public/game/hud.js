// Game: scoreboard, pin map and messages
// ------------------------------------------------------------ scoring
function frameMarks(f) {
  const fr = S.frames[f] || [];
  const sp = S.splits[f] || [];
  const cell = (v, split) => ({ t: v, split });
  if (f < 9) {
    if (fr[0] === 10) return [cell(''), cell('X')];
    const a = fr[0] == null ? '' : fr[0] === 0 ? '-' : String(fr[0]);
    const b = fr[1] == null ? '' : fr[0] + fr[1] === 10 ? '/' : fr[1] === 0 ? '-' : String(fr[1]);
    return [cell(a, sp[0]), cell(b)];
  }
  const m = [];
  for (let i = 0; i < 3; i++) {
    const v = fr[i];
    if (v == null) { m.push(cell('')); continue; }
    if (freshRack10(fr, i)) m.push(cell(v === 10 ? 'X' : v === 0 ? '-' : String(v), sp[i]));
    else m.push(cell(fr[i - 1] + v === 10 ? '/' : v === 0 ? '-' : String(v)));
  }
  return m;
}

// ------------------------------------------------------------ HUD
function buildScoreboard() {
  const fr = $('frames');
  fr.innerHTML = '';
  for (let f = 0; f < 10; f++) {
    const d = document.createElement('div');
    d.className = 'frame' + (f === 9 ? ' tenth' : '');
    d.innerHTML = `<div class="fnum">${f + 1}</div><div class="balls">${'<span></span>'.repeat(f === 9 ? 3 : 2)}</div><div class="fscore"></div>`;
    fr.appendChild(d);
  }
  const pm = $('pinmap');
  pm.innerHTML = '';
  for (const row of [[7, 8, 9, 10], [4, 5, 6], [2, 3], [1]]) {
    const r = document.createElement('div'); r.className = 'pinrow';
    for (const p of row) { const s = document.createElement('i'); s.dataset.pin = p; r.appendChild(s); }
    pm.appendChild(r);
  }
}

function updateScoreboard() {
  const scores = computeScores(S.frames);
  const els = $('frames').children;
  for (let f = 0; f < 10; f++) {
    const el = els[f];
    const marks = frameMarks(f);
    const spans = el.querySelectorAll('.balls span');
    marks.forEach((m, i) => { spans[i].textContent = m.t; spans[i].classList.toggle('split', !!m.split); spans[i].classList.toggle('x', m.t === 'X'); });
    el.querySelector('.fscore').textContent = scores[f] != null ? scores[f] : '';
    el.classList.toggle('cur', f === S.frame && S.phase !== 'over');
  }
  const last = scores.length ? scores[scores.length - 1] : 0;
  $('total').textContent = last;
  // max possible
  $('frameinfo').textContent = S.phase === 'over' ? 'Final' : `Frame ${S.frame + 1} · Ball ${S.roll + 1}`;
}

function updatePinmap(standingSet) {
  for (const el of $('pinmap').querySelectorAll('i')) el.classList.toggle('up', standingSet.has(+el.dataset.pin));
}

function showMsg(big, small = '', cls = '') {
  const m = $('msg');
  m.innerHTML = `<div class="big ${cls}">${big}</div>${small ? `<div class="small">${small}</div>` : ''}`;
  m.classList.remove('show'); void m.offsetWidth; m.classList.add('show');
}

function hookLabel(h) {
  const a = Math.abs(h);
  if (a < 0.08) return 'Straight';
  const s = a < 0.35 ? 'Light' : a < 0.7 ? 'Medium' : 'Big';
  return `${s} ${h < 0 ? '↰ left' : '↱ right'}`;
}

function syncControls() {
  $('board').textContent = `Board ${S.stance}`;
  $('hook').value = Math.round(S.hook * 100);
  $('hookval').textContent = hookLabel(S.hook);
}
