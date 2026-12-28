// Runs one roll on the server: the only place a saved score is ever decided.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const PH = require('../shared/physics');
const Rules = require('../shared/rules.js');

// changes whenever the physics or rules source does
const shared = path.join(__dirname, '../shared');
const PHYSICS_VERSION = ['namespace', 'constants', 'contacts', 'lane', 'world'].map(n => `physics/${n}.js`).concat('rules.js')
  .reduce((hash, f) => hash.update(fs.readFileSync(path.join(shared, f))), crypto.createHash('sha256'))
  .digest('hex').slice(0, 12);

const random = () => crypto.randomInt(0, 2 ** 47) / 2 ** 47;

/** pins: null for a full rack, else [{i, x, z}]. oil: Buffer or null for fresh. */
function simulate({ pins, oil, input }) {
  const world = new PH.World();
  if (oil) world.oil.set(new Float32Array(Uint8Array.from(oil).buffer));
  if (pins) {
    for (const p of world.pins) world.placePin(p, p.spot.x, p.spot.z, false);
    for (const p of pins) world.placePin(world.pins[p.i], p.x, p.z, true);
  }
  const released = Rules.release(PH, input, random);
  world.launch(released.x, released.aim, released.speed, released.hook);
  const tracker = Rules.rollTracker(PH, world);

  const motion = [], events = {};
  let contactFrame = -1, done = false;
  for (let frame = 0; !done; frame++) {
    done = tracker.step(1 / 60);
    for (const b of [world.ball, ...world.pins]) motion.push(b.active ? 1 : 0, ...b.p, ...b.q);
    if (contactFrame < 0 && tracker.contactT != null) contactFrame = frame;
    const loud = world.events.sort((a, b) => b.impulse - a.impulse).slice(0, 7);
    if (loud.length) events[frame] = loud;
    world.events.length = 0;
  }
  const standing = world.pins.filter(p => p.active && !world.isPinDown(p)).map(p => ({ i: p.index, x: p.p[0], z: p.p[2] }));
  world.applyWear();

  return {
    released, standing,
    result: { standing, events, contactFrame, wentGutter: tracker.wentGutter },
    motion: zlib.gzipSync(Buffer.from(new Float32Array(motion).buffer)),
    oil: Buffer.from(world.oil.buffer),
  };
}

module.exports = { simulate, PHYSICS_VERSION };
