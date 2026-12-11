// Salvataggi sicuri in Angular (11/12/2026, database/70): Supabase LOCALE con i dati finti, mai il database vero.
// Copia di sicurezza dell'inventario ricaricando la pagina; risposta del server persa → messaggio in italiano e nessun
// doppione ripremendo Salva (codice di invio); server irraggiungibile → niente salvato, poi si salva una volta.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, ripristina } from '../e2e/aiuto.mjs';

const SMM = 'cal-smm-roma';
test.beforeEach(ripristina);
test.afterAll(ripristina);

const toast = (page) => page.locator('.toast').last();
const inventariInCorso = async (db) => (await db.query(`select count(*)::int n from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id = $1`, [SMM])).rows[0].n;
const salvaBtn = (page) => page.getByRole('button', { name: /Salva e continua dopo/ });
const riga = (page, cod) => page.locator('table tbody tr', { hasText: cod }).filter({ has: page.locator('.col-et') });

async function inventarioConPezzi(page, pezzi) {
  await page.goto('/inventario/nuovo');
  await page.locator('.ambito', { hasText: 'Solo una parte' }).click();
  await page.locator('input[type="number"][min="1"]').first().fill(String(pezzi));
  await page.locator('#spara').fill('2009900000101');   // LIB%50
  await page.locator('#spara').press('Enter');
  await expect(riga(page, 'LIB%50')).toHaveCount(1);
}

test('Angular, inventario: copia sul computer ricaricando; risposta persa → messaggio in italiano e nessun doppione', async ({ page }) => {
  const db = await dbLocale();
  const msgs = [];
  page.on('dialog', (d) => msgs.push(d.message()));
  await entra(page, 'admin@prova.test', SMM);
  await inventarioConPezzi(page, 4);
  await page.waitForTimeout(2500);
  await page.reload();
  await expect.poll(() => msgs.join('\n'), { timeout: 20000 }).toMatch(/lavoro NON ancora salvato/);
  await expect(riga(page, 'LIB%50')).toHaveCount(1);                    // recuperato

  await page.route('**/rest/v1/rpc/salva_movimento', async (route) => { await route.fetch(); await route.abort('failed'); }, { times: 1 });
  await salvaBtn(page).click();
  await expect(toast(page)).toContainText('Il server non risponde', { timeout: 20000 });
  expect(await inventariInCorso(db)).toBe(1);
  await salvaBtn(page).click();
  await expect(toast(page)).toContainText('era già arrivato al server', { timeout: 20000 });
  expect(await inventariInCorso(db)).toBe(1);
  const pezzi = (await db.query(`select coalesce(sum(r.quantita_contata), 0)::int n from movimenti_righe r join movimenti m on m.id = r.movimento_id
    where m.tipo = 'riallineamento' and m.stato = 'Provvisorio' and m.sede_id = $1`, [SMM])).rows[0].n;
  expect(pezzi).toBe(4);
  await db.end();
});

test('Angular: server irraggiungibile → messaggio in italiano, niente salvato; ripremendo si salva una volta', async ({ page }) => {
  const db = await dbLocale();
  await entra(page, 'admin@prova.test', SMM);
  await inventarioConPezzi(page, 2);
  await page.route('**/rest/v1/rpc/salva_movimento', (route) => route.abort('failed'), { times: 1 });
  await salvaBtn(page).click();
  await expect(toast(page)).toContainText("Il server non risponde: prima di riprovare controlla l'elenco", { timeout: 20000 });
  expect(await inventariInCorso(db)).toBe(0);
  await salvaBtn(page).click();
  await expect.poll(() => inventariInCorso(db), { timeout: 20000 }).toBe(1);
  await page.waitForTimeout(2000);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('gestionale.invio:')).length)).toBe(0);
  await db.end();
});
