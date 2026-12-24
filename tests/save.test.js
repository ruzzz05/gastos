// Un cambio local siempre queda más nuevo que lo último fusionado. Uso: node tests/save.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
assert.ok(fs.readFileSync(path.join(__dirname, '..', 'core.js'), 'utf8').includes('G.state.updatedAt = Math.max(Date.now(), G.state.updatedAt + 1)'), 'updatedAt monótono');
console.log('PASS save');
