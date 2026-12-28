// Physics — rigid bodies, sequential-impulse contact solver.
// Units: meters, kilograms, seconds. Lane runs along -Z (foul line at z = 0).
// The files in this folder each add to this one object, in this order:
// namespace, constants, contacts, lane, world.
if (typeof module !== 'undefined') module.exports = {};
else window.BowlingPhysics = {};
