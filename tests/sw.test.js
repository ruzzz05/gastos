// El service worker no debe responder con copias guardadas a las lecturas de Firestore. Uso: node tests/sw.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const handlers = {};
const sandbox = {
  URL, self: { location: { origin: 'https://ruzzz05.github.io' }, addEventListener: (n, f) => { handlers[n] = f; }, skipWaiting() {}, clients: {} },
  location: { origin: 'https://ruzzz05.github.io' },
  caches: { open: async () => ({ match: async () => undefined, put() {} }), match: async () => undefined, keys: async () => [] },
  fetch: async () => ({ ok: true, clone: () => ({}) })
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), sandbox);
const intercepted = url => {
  let used = false;
  handlers.fetch({ request: { method: 'GET', url, mode: 'cors', destination: '', headers: { get: () => null } }, respondWith() { used = true; }, waitUntil() {} });
  return used;
};
assert.strictEqual(intercepted('https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents/users/u/gastos/data'), false, 'Firestore');
for (const f of ['cloud.js', 'inbox.js']) assert.ok(/cache: 'no-store'/.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')), f);
console.log('PASS sw');
