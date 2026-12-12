// Pistola con l'elenco articoli non caricato nel prototipo (12/12/2026): Supabase LOCALE con i dati finti, mai il database vero.
// Nel prototipo la pistola cerca nell'elenco scaricato all'apertura della scheda: se in quel momento la rete è giù
// l'elenco resta vuoto. Prima gli spari dicevano solo "Nessun articolo con codice…"; ora c'è una striscia rossa fissa
// in alto e a ogni sparo un avviso rosso chiaro, il suono d'errore e la casella vuota.
import { test, expect } from '@playwright/test';
import { entra, ripristina } from './aiuto.mjs';

const LIB = '2009900000101';   // LIB%50 (dati finti)
test.beforeEach(ripristina);
test.afterAll(ripristina);

const toast = (page) => page.locator('.toast').last();
const suoni = (page) => page.evaluate(() => window.__suoniErrore ?? 0);
/** La lettura dell'elenco articoli non arriva al server (rete giù all'apertura della scheda). */
const elencoNonRaggiungibile = (page) => page.route(/\/rest\/v1\/articoli\?/, (route) => route.abort('failed'));
const striscia = (page) => page.locator('#articoliNonCaricati');

test('inventario: elenco articoli non caricato → striscia rossa; lo sparo dà avviso rosso, suono e casella vuota', async ({ page }) => {
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await elencoNonRaggiungibile(page);
  await page.goto('/riallineamento.html?nuovo=1');
  await expect(striscia(page)).toBeVisible({ timeout: 20000 });
  await expect(striscia(page)).toContainText('Elenco articoli NON caricato');
  await page.locator('[data-ambito="parte"]').click();
  const prima = await suoni(page);
  await page.locator('#spara').fill(LIB);
  await page.locator('#spara').press('Enter');
  await expect(toast(page)).toContainText(`Senza collegamento: l'elenco articoli non è stato caricato, il codice "${LIB}" non è stato aggiunto`);
  await expect(toast(page)).toHaveClass(/errore/);
  await expect(page.locator('#spara')).toHaveValue('');
  expect(await suoni(page)).toBeGreaterThan(prima);

  // torna la rete: "Ricarica la pagina" e la pistola funziona, la striscia sparisce
  await page.unroute(/\/rest\/v1\/articoli\?/);
  await striscia(page).getByRole('button', { name: 'Ricarica la pagina' }).click();
  await expect.poll(() => page.evaluate((b) => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.barcode === b), LIB), { timeout: 20000 }).toBe(true);
  await expect(striscia(page)).toHaveCount(0);
});

test('aumento giacenza (righe comuni delle schede): elenco non caricato → striscia rossa; lo sparo dà avviso rosso, suono e casella vuota', async ({ page }) => {
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await elencoNonRaggiungibile(page);
  await page.goto('/aumento.html?nuovo=1');
  await expect(striscia(page)).toBeVisible({ timeout: 20000 });
  const tab = page.locator('.scheda-tab[data-t="articoli"]');
  if (await tab.count()) await tab.click();
  if (!(await page.locator('[data-cercariga]').count()) && await page.locator('#nuovaRiga').isVisible()) await page.locator('#nuovaRiga').click();
  const campo = page.locator('[data-cercariga]').last();
  const prima = await suoni(page);
  await campo.fill(LIB); await campo.press('Enter');
  await expect(toast(page)).toContainText('Senza collegamento: l\'elenco articoli non è stato caricato');
  await expect(toast(page)).toHaveClass(/errore/);
  await expect(campo).toHaveValue('');
  expect(await suoni(page)).toBeGreaterThan(prima);
});
