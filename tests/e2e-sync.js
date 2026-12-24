// De extremo a extremo: la app entera, con sesión y Firestore simulados. Uso: node tests/e2e-sync.js
// Comprueba que añadir un gasto en el móvil no borra el que otro dispositivo subió mientras estaba abierta.
const { chromium } = require('playwright');
const path = require('path');
const root = path.resolve(__dirname, '..');

const ex = (id, merchant) => ({ id, amount: 5, merchant, category: 'Otros', date: '2026-12-01' });
const cloud = { version: 1, json: JSON.stringify({ expenses: [ex('a', 'Antiguo')], subs: [], budget: 1000, categories: ['Otros'], removed: [] }), updatedAt: 1000 };
const merchants = () => JSON.parse(cloud.json).expenses.map(e => e.merchant).sort();

function firestore(route) {
  const req = route.request(), url = new URL(req.url());
  if (!url.pathname.endsWith('/gastos/data')) return route.fulfill({ json: {} });
  const time = v => `2026-12-01T00:00:${String(v).padStart(2, '0')}Z`;
  if (req.method() === 'PATCH') {
    const expected = url.searchParams.get('currentDocument.updateTime');
    if (expected && expected !== time(cloud.version)) return route.fulfill({ status: 400, json: { error: { status: 'FAILED_PRECONDITION' } } });
    const f = req.postDataJSON().fields;
    cloud.json = f.json.stringValue; cloud.updatedAt = Number(f.updatedAt.integerValue); cloud.version++;
  }
  route.fulfill({ json: { updateTime: time(cloud.version), fields: { updatedAt: { integerValue: String(cloud.updatedAt) }, json: { stringValue: cloud.json } } } });
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('http://gastos.test/**', route => {
    const p = new URL(route.request().url()).pathname;
    route.fulfill({ path: path.join(root, p === '/' ? 'index.html' : p.slice(1)) });
  });
  await context.route('https://firestore.googleapis.com/**', firestore);
  await context.addInitScript(() => {
    const user = { uid: 'u1', email: 'prueba@mi-app.invalid', getIdToken: async () => 't' };
    window.MiAuthTest = { loadSdk: async () => ({
      core: { emailToUsername: e => e.split('@')[0] }, sdk: {},
      auth: { currentUser: user, authStateReady: async () => {} }
    }) };
  });
  const page = await context.newPage();
  await page.goto('http://gastos.test/');
  await page.waitForFunction(() => window.Gastos && window.Gastos.state.expenses.length === 1);

  // Otro dispositivo (el PC) sube un gasto con la app abierta
  const remote = JSON.parse(cloud.json);
  remote.expenses.push(ex('pc', 'Desde el PC'));
  cloud.json = JSON.stringify(remote); cloud.updatedAt = Date.now(); cloud.version++;

  await page.evaluate(() => window.Gastos.addExpense({ id: 'movil', amount: 3, merchant: 'Desde el móvil', category: 'Otros', date: '2026-12-02' }));
  await page.waitForTimeout(4000);

  const got = merchants(), want = ['Antiguo', 'Desde el PC', 'Desde el móvil'];
  const shown = await page.evaluate(() => window.Gastos.state.expenses.length);
  await browser.close();
  const ok = JSON.stringify(got) === JSON.stringify(want) && shown === 3;
  console.log((ok ? 'PASS' : 'FAIL') + ' nube=' + JSON.stringify(got) + ' en pantalla=' + shown);
  process.exit(ok ? 0 : 1);
})();
