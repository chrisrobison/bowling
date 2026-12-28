// Node entry point; the browser loads the same files with script tags.
const PH = require('./namespace.js');
for (const part of ['constants', 'contacts', 'lane', 'world']) require(`./${part}.js`);
module.exports = PH;
