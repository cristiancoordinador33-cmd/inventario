// Pruebas de la página de pendientes (pendientes.html) con el backend simulado.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const ORIGEN = 'http://inventario.test';
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });

async function abrir(datos) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const envios = [];
  await page.route('https://script.google.com/**', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: datos });
    envios.push(JSON.parse(route.request().postData()));
    return route.fulfill({ json: { ok: true } });
  });
  await page.route(ORIGEN + '/**', (route) => route.fulfill({ path: path.join(RAIZ, new URL(route.request().url()).pathname.slice(1)) }));
  await page.goto(ORIGEN + '/pendientes.html');
  return { page, context, envios };
}

test('un nombre de vendedor con HTML no ejecuta código', async () => {
  const malo = '<img src=x onerror="window.__hack=1">';
  const { page, context } = await abrir({ ok: true, items: [], clientes: [], vendedores: ['Diego', malo] });
  await page.click('#t2');
  await page.waitForSelector(`#chV button:has-text("Diego")`);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__hack), undefined);
  assert.equal(await page.locator('#chV img').count(), 0);
  await context.close();
});

test('guarda el tipo que se ve elegido en pantalla', async () => {
  const { page, context, envios } = await abrir({ ok: true, items: [], clientes: [], vendedores: ['Diego'] });
  await page.waitForSelector('#vend option:has-text("Diego")', { state: 'attached' });
  await page.selectOption('#vend', 'Diego');
  // Simula que el navegador restauró el select sin disparar "change".
  await page.evaluate(() => { document.getElementById('tsel').value = 'NC pendiente'; });
  await page.fill('#cli', 'Carnicería Don José');
  await page.click('#send');
  await page.waitForSelector('#msg .ok');
  assert.equal(envios[0].tipo, 'NC pendiente');
  await context.close();
});
