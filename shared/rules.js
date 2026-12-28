// Ten-pin rules, release variation and roll timing, shared by the browser and the server.
const BowlingRules = (() => {
  function computeScores(frames) {
    const rolls = frames.flat();
    const out = [];
    let ri = 0, total = 0;
    for (let f = 0; f < 10; f++) {
      const fr = frames[f];
      if (!fr || !fr.length) break;
      if (f < 9) {
        if (fr[0] === 10) {
          if (rolls.length < ri + 3) break;
          total += 10 + rolls[ri + 1] + rolls[ri + 2]; ri += 1;
        } else {
          if (fr.length < 2) break;
          if (fr[0] + fr[1] === 10) { if (rolls.length < ri + 3) break; total += 10 + rolls[ri + 2]; }
          else total += fr[0] + fr[1];
          ri += 2;
        }
      } else {
        const done = fr.length === 3 || (fr.length === 2 && fr[0] + fr[1] < 10);
        if (!done) break;
        total += fr.reduce((a, b) => a + b, 0);
      }
      out[f] = total;
    }
    return out;
  }

  function freshRack10(fr, i) {
    if (i === 0) return true;
    if (i === 1) return fr[0] === 10;
    return (fr[0] === 10 && fr[1] === 10) || (fr[0] < 10 && fr[0] + fr[1] === 10);
  }

  // split = head pin down, and standing pins are not connected
  const DIAG = [[1, 2], [1, 3], [2, 4], [2, 5], [3, 5], [3, 6], [4, 7], [4, 8], [5, 8], [5, 9], [6, 9], [6, 10], [2, 8], [3, 9]];
  const ROWN = [[2, 3, 1], [4, 5, 2], [5, 6, 3], [7, 8, 4], [8, 9, 5], [9, 10, 6]];
  function isSplit(standing) {
    const st = new Set(standing);
    if (st.has(1) || st.size < 2) return false;
    const adj = new Map([...st].map(p => [p, []]));
    for (const [a, b] of DIAG) if (st.has(a) && st.has(b)) { adj.get(a).push(b); adj.get(b).push(a); }
    for (const [a, b, ahead] of ROWN) if (st.has(a) && st.has(b) && st.has(ahead)) { adj.get(a).push(b); adj.get(b).push(a); }
    const start = standing[0], seen = new Set([start]), q = [start];
    while (q.length) for (const n of adj.get(q.pop())) if (!seen.has(n)) { seen.add(n); q.push(n); }
    return seen.size < st.size;
  }

  // what follows roll b of frame f: which rack, and where play continues
  function nextTurn(fr, f, b, knocked) {
    if (f < 9) return (b === 0 && knocked < 10) ? { rack: 'keep', frame: f, roll: 1 } : { rack: 'full', frame: f + 1, roll: 0, over: false };
    if (b === 0) return { rack: knocked === 10 ? 'full' : 'keep', frame: 9, roll: 1 };
    if (b === 1) {
      if (fr[0] === 10) return { rack: fr[1] === 10 ? 'full' : 'keep', frame: 9, roll: 2 };
      if (fr[0] + fr[1] === 10) return { rack: 'full', frame: 9, roll: 2 };
    }
    return { rack: 'full', over: true };
  }

  // ---- release variation (one standard deviation of each). VARIATION scales them all; 0 turns it off.
  const VARIATION = 1;
  const JITTER = { x: 0.004, aim: 0.0008, speed: 0.04, hook: 0.015 };  // m, rad, m/s, hook units

  // player input -> what actually leaves the hand. random() returns [0, 1).
  function release(PH, input, random = Math.random) {
    // normally distributed, limited to 2.5 standard deviations so there are no wild throws
    const jitter = (sd) => {
      const n = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
      return Math.max(-2.5, Math.min(2.5, n)) * sd * VARIATION;
    };
    const x0 = PH.LANE.halfWidth - (input.stance - 0.5) * PH.LANE.boardW;
    return {
      x: x0 + jitter(JITTER.x),
      aim: input.aim + jitter(JITTER.aim),
      speed: 5.4 + input.power * 4.3 + jitter(JITTER.speed),
      hook: Math.max(-1, Math.min(1, input.hook + jitter(JITTER.hook))),
    };
  }

  // watches a launched ball and says when the roll is over
  function rollTracker(PH, world) {
    const L = PH.LANE, b = world.ball;
    return {
      t: 0, contactT: null, passT: null, wentGutter: false,
      step(dt) {
        this.t += dt;
        world.advance(dt);
        const inGutter = Math.abs(b.p[0]) > L.halfWidth && b.p[1] < PH.BALL_R - 0.01;
        if (inGutter && this.contactT == null) this.wentGutter = true;
        if (this.contactT == null && world.pins.some(p => p.touched)) this.contactT = this.t;
        if (this.passT == null && (!b.active || b.p[2] < L.pitZ - 0.15)) this.passT = this.t;
        let done = false;
        if (this.contactT != null) done = (this.t - this.contactT > 1.4 && world.allSettled() && this.passT != null) || this.t - this.contactT > 5.5;
        else if (this.passT != null) done = this.t - this.passT > 0.6;
        return done || this.t > 14;
      },
    };
  }

  // pins scored so far in an unfinished game: bonuses not yet bowled count as zero
  function partialScore(frames) {
    const full = [];
    for (let f = 0; f < 10; f++) {
      const fr = [...(frames[f] || [])];
      const need = f < 9 ? (fr[0] === 10 ? 1 : 2) : 3;
      while (fr.length < need) fr.push(0);
      full.push(fr);
    }
    return computeScores(full)[9];
  }

  return { computeScores, partialScore, freshRack10, isSplit, nextTurn, release, rollTracker };
})();
if (typeof module !== 'undefined') module.exports = BowlingRules;
