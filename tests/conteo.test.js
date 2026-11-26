// Pruebas del formulario de conteo (index.html).
// Corren la página real en un Chromium sin ventana y simulan el backend de Google,
// así que no tocan la planilla verdadera.
// Uso: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const ORIGEN = 'http://inventario.test';
const TZ = 'America/Argentina/Buenos_Aires';

const LISTA = {
  semana: 1,
  n: 2,
  grupos: ['Vacuno', 'Cerdo'],
  productos: [
    { id: 'a1', g: 1, f: 'Vacuno', p: 'Nalga', u: 'kg' },
    { id: 'a2', g: 1, f: 'Vacuno', p: 'Peceto', u: 'kg' },
    { id: 'b1', g: 2, f: 'Cerdo', p: 'Bondiola', u: 'kg' },
  ],
};

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });

// Abre la página con el backend simulado. `responder` decide qué contesta el POST.
async function abrir({ hora, responder } = {}) {
  const context = await browser.newContext({ timezoneId: TZ, serviceWorkers: 'block' });
  const page = await context.newPage();
  if (hora) await page.clock.install({ time: new Date(hora) });
  const envios = [];
  await page.route('https://script.google.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ json: LISTA });
    const body = JSON.parse(req.postData());
    envios.push(body);
    if (responder) return responder(route, body);
    return route.fulfill({ json: { ok: true, filas: body.items.length + body.nuevos.length } });
  });
  await page.route(ORIGEN + '/**', (route) => {
    const nombre = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    const archivo = path.join(RAIZ, nombre);
    if (!fs.existsSync(archivo)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ path: archivo });
  });
  await page.goto(ORIGEN + '/index.html');
  await page.waitForSelector('input.cant[data-id="a1"]');
  return { page, context, envios };
}

async function cantidad(page, id, valor) { await page.fill(`input.cant[data-id="${id}"]`, valor); }
async function mensaje(page) { await page.waitForSelector('#msg', { state: 'visible' }); return page.textContent('#msg'); }

test('envía el conteo con nombre, grupo y cantidades', async () => {
  const { page, context, envios } = await abrir();
  await page.fill('#nombre', 'Diego');
  await cantidad(page, 'a1', '12,5');
  await page.click('#enviar');
  assert.match(await mensaje(page), /Conteo enviado \(1 filas\)/);
  assert.deepEqual(envios[0], {
    nombre: 'Diego', modo: 'semana', grupo: 'Semana 1 - Vacuno',
    items: [{ f: 'Vacuno', p: 'Nalga', u: 'kg', q: '12,5' }], nuevos: [],
  });
  // Después de enviar bien, el formulario queda limpio.
  assert.equal(await page.inputValue('input.cant[data-id="a1"]'), '');
  await context.close();
});

test('no envía sin nombre', async () => {
  const { page, context, envios } = await abrir();
  await cantidad(page, 'a1', '3');
  await page.click('#enviar');
  assert.match(await mensaje(page), /Poné tu nombre/);
  assert.equal(envios.length, 0);
  await context.close();
});

for (const malo of ['abc', '5abc', '1.234,5', '-3', '2,5,1']) {
  test(`rechaza la cantidad mal escrita "${malo}"`, async () => {
    const { page, context, envios } = await abrir();
    await page.fill('#nombre', 'Diego');
    await cantidad(page, 'a1', malo);
    await page.click('#enviar');
    assert.match(await mensaje(page), /Revisá la cantidad de Nalga/);
    assert.equal(envios.length, 0);
    await context.close();
  });
}

for (const bueno of ['7', '12,5', '12.5', ' 0,250 ']) {
  test(`acepta la cantidad "${bueno}"`, async () => {
    const { page, context, envios } = await abrir();
    await page.fill('#nombre', 'Diego');
    await cantidad(page, 'a1', bueno);
    await page.click('#enviar');
    assert.match(await mensaje(page), /Conteo enviado/);
    assert.equal(envios.length, 1);
    await context.close();
  });
}

test('revisa también la cantidad de los productos agregados a mano', async () => {
  const { page, context, envios } = await abrir();
  await page.fill('#nombre', 'Diego');
  await page.click('#agregar');
  await page.fill('input[data-n="0"][data-c="p"]', 'Matambre');
  await page.fill('input[data-n="0"][data-c="q"]', 'diez');
  await page.click('#enviar');
  assert.match(await mensaje(page), /Revisá la cantidad de Matambre/);
  assert.equal(envios.length, 0);
  await context.close();
});

test('si falla el envío, las cantidades quedan guardadas', async () => {
  const { page, context } = await abrir({ responder: (route) => route.abort() });
  await page.fill('#nombre', 'Diego');
  await cantidad(page, 'a1', '4');
  await page.click('#enviar');
  assert.match(await mensaje(page), /No se pudo enviar/);
  await page.reload();
  await page.waitForSelector('input.cant[data-id="a1"]');
  assert.equal(await page.inputValue('input.cant[data-id="a1"]'), '4');
  await context.close();
});

test('si el backend contesta con error, no borra nada', async () => {
  const { page, context } = await abrir({ responder: (route) => route.fulfill({ json: { ok: false, error: 'x' } }) });
  await page.fill('#nombre', 'Diego');
  await cantidad(page, 'a1', '4');
  await page.click('#enviar');
  assert.match(await mensaje(page), /No se pudo enviar/);
  assert.equal(await page.inputValue('input.cant[data-id="a1"]'), '4');
  await context.close();
});

test('no pierde el conteo a las 21 h de Argentina (cambio de día en UTC)', async () => {
  const { page, context } = await abrir({ hora: '2026-11-26T20:50:00-03:00' });
  await cantidad(page, 'a1', '9');
  await page.clock.setFixedTime(new Date('2026-11-26T21:10:00-03:00'));
  await page.reload();
  await page.waitForSelector('input.cant[data-id="a1"]');
  assert.equal(await page.inputValue('input.cant[data-id="a1"]'), '9');
  await context.close();
});

test('a la medianoche de Argentina arranca un conteo nuevo', async () => {
  const { page, context } = await abrir({ hora: '2026-11-26T23:50:00-03:00' });
  await page.fill('#nombre', 'Diego');
  await cantidad(page, 'a1', '9');
  await page.clock.setFixedTime(new Date('2026-11-27T00:10:00-03:00'));
  await page.reload();
  await page.waitForSelector('input.cant[data-id="a1"]');
  assert.equal(await page.inputValue('input.cant[data-id="a1"]'), '');
  assert.equal(await page.inputValue('#nombre'), 'Diego'); // el nombre sí se recuerda
  await context.close();
});

test('si el backend devuelve un error al pedir la lista, usa la última lista buena', async () => {
  const { page, context } = await abrir();
  // Primera carga buena (ya quedó guardada). Ahora el backend contesta mal.
  await page.unroute('https://script.google.com/**');
  await page.route('https://script.google.com/**', (route) => route.fulfill({ json: { ok: false, error: 'cuota excedida' } }));
  await page.reload();
  await page.waitForSelector('input.cant[data-id="a1"]');
  assert.match(await mensaje(page), /último listado guardado/);
  await context.close();
});
