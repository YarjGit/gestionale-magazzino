// Pistola senza collegamento in Angular (12/12/2026): Supabase LOCALE con i dati finti, mai il database vero.
// In Angular ogni sparo cerca l'articolo nel database: se la rete cade lo sparo non entra. Si controlla che compaia
// l'avviso rosso col messaggio giusto (non più "…se il movimento è già stato registrato"), che suoni l'errore,
// che la casella si svuoti (lo sparo dopo non si attacca al codice vecchio) e che le righe già fatte e la copia
// sul computer restino. Tornata la rete, lo sparo funziona di nuovo.
import { test, expect } from '@playwright/test';
import { entra, ripristina } from '../e2e/aiuto.mjs';

const SMM = 'cal-smm-roma';
const LIB = '2009900000101';   // LIB%50 (dati finti)
test.beforeEach(ripristina);
test.afterAll(ripristina);

const toast = (page) => page.locator('.toast').last();
const suoni = (page) => page.evaluate(() => globalThis.__suoniErrore ?? 0);
const reteGiu = (page, rpc) => page.route(`**/rest/v1/rpc/${rpc}`, (route) => route.abort('failed'));

test('Angular, inventario: sparo con la rete giù → avviso rosso, suono, casella vuota, pezzi già contati intatti', async ({ page }) => {
  await entra(page, 'admin@prova.test', SMM);
  await page.goto('/inventario/nuovo');
  await page.locator('.ambito', { hasText: 'Solo una parte' }).click();
  const spara = page.locator('#spara');
  await spara.fill(LIB); await spara.press('Enter');
  const riga = page.locator('table tbody tr', { hasText: 'LIB%50' }).filter({ has: page.locator('.col-et') });
  await expect(riga).toHaveCount(1);
  await expect(riga.locator('.num-mod')).toHaveValue('1');
  await page.waitForTimeout(2000);                                   // la copia sul computer si fa ogni secondo e mezzo
  const copie = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('gestionale.bozza:')).length);
  expect(copie).toBeGreaterThan(0);

  // 1) cade la rete durante la ricerca dell'articolo
  await reteGiu(page, 'cerca_articoli');
  const prima = await suoni(page);
  await spara.fill(LIB); await spara.press('Enter');
  await expect(toast(page)).toContainText(`Senza collegamento: il codice "${LIB}" non è stato contato, rispara quando torna la rete`, { timeout: 20000 });
  await expect(toast(page)).toHaveClass(/errore/);
  await expect(toast(page)).not.toContainText('movimento');
  await expect(spara).toHaveValue('');
  expect(await suoni(page)).toBeGreaterThan(prima);
  await expect(riga.locator('.num-mod')).toHaveValue('1');            // il pezzo non è stato contato, quelli di prima restano
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('gestionale.bozza:')).length)).toBe(copie);

  // 2) la ricerca riesce ma cade il controllo del barcode (barcode_problemi): il pezzo non si conta lo stesso
  await page.unroute('**/rest/v1/rpc/cerca_articoli');
  await reteGiu(page, 'barcode_problemi');
  await spara.fill(LIB); await spara.press('Enter');
  await expect(toast(page)).toContainText('Senza collegamento', { timeout: 20000 });
  await expect(toast(page)).toContainText('non è stato contato');
  await expect(riga.locator('.num-mod')).toHaveValue('1');

  // 3) torna la rete: lo sparo entra
  await page.unroute('**/rest/v1/rpc/barcode_problemi');
  await spara.fill(LIB); await spara.press('Enter');
  await expect(riga.locator('.num-mod')).toHaveValue('2');
});

test('Angular, aumento giacenza (righe comuni di carico/vendita/ordine): sparo con la rete giù → avviso rosso, suono, casella vuota', async ({ page }) => {
  await entra(page, 'admin@prova.test', SMM);
  await page.goto('/aumento/nuovo');
  await page.locator('.scheda-tab', { hasText: 'Articoli' }).click();
  await page.getByRole('button', { name: '＋' }).first().click();
  const campo = page.locator('input[data-cerca]');
  await campo.fill(LIB); await campo.press('Enter');
  await expect(page.locator('table tbody tr', { hasText: 'LIB%50' })).toHaveCount(1);

  await reteGiu(page, 'cerca_articoli');
  const prima = await suoni(page);
  await campo.fill('2009900000102'); await campo.press('Enter');
  await expect(toast(page)).toContainText('Senza collegamento: il codice "2009900000102" non è stato aggiunto, rispara quando torna la rete', { timeout: 20000 });
  await expect(toast(page)).toHaveClass(/errore/);
  await expect(toast(page)).not.toContainText('movimento');
  await expect(campo).toHaveValue('');
  expect(await suoni(page)).toBeGreaterThan(prima);
  await expect(page.locator('table tbody tr', { hasText: 'LIB%50' })).toHaveCount(1);   // la riga di prima resta

  await page.unroute('**/rest/v1/rpc/cerca_articoli');
  await campo.fill(LIB); await campo.press('Enter');
  await expect(page.locator('table tbody tr', { hasText: 'LIB%50' }).locator('input.num-mod').first()).not.toHaveValue('', { timeout: 20000 });
});

test('Angular, trasferimento: server che non risponde (rete appesa) → dopo 10 secondi avviso rosso, suono, casella vuota', async ({ page }) => {
  await entra(page, 'admin@prova.test', SMM);
  await page.goto('/trasferimento/nuovo');
  await page.getByRole('button', { name: '＋' }).first().click();
  const campo = page.getByPlaceholder('Scrivi il codice o la descrizione, o spara il barcode…');
  await page.route('**/rest/v1/rpc/cerca_articoli', () => { /* nessuna risposta: rete appesa */ });
  const prima = await suoni(page);
  await campo.fill(LIB); await campo.press('Enter');
  await expect(toast(page)).toContainText(`Senza collegamento: il codice "${LIB}" non è stato aggiunto`, { timeout: 20000 });
  await expect(campo).toHaveValue('');
  expect(await suoni(page)).toBeGreaterThan(prima);
  await page.unroute('**/rest/v1/rpc/cerca_articoli');
  await campo.fill(LIB); await campo.press('Enter');
  await expect(page.locator('table tbody tr', { hasText: 'LIB%50' })).toHaveCount(1, { timeout: 20000 });
});
