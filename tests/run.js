// Ejecuta las páginas de test (*.test.html) con Chromium sin interfaz. Uso: node tests/run.js
// Necesita Playwright instalado (npm i -D playwright) o el que ya tengas global.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const root = path.resolve(__dirname, '..');
const pages = [...fs.readdirSync(__dirname).filter(f => f.endsWith('.test.html')).map(f => 'tests/' + f),
  ...fs.readdirSync(path.join(root, 'shared/tests')).filter(f => f.endsWith('.test.html')).map(f => 'shared/tests/' + f)];
(async () => {
  const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
  let failed = 0;
  for (const p of pages) {
    const page = await browser.newPage();
    await page.goto('file://' + path.join(root, p));
    const out = await page.waitForSelector('#out', { state: 'attached', timeout: 15000 }).then(el => el.textContent()).catch(() => null);
    console.log('== ' + p + '\n' + (out || '(sin resultados)'));
    if (!out || !/failed=0/.test(out)) failed++;
    await page.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
