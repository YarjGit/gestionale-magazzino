// Barcode per sede (database/65, 11/12/2026): il caso vero del Magazzino Centrale — una casula spiegata come "colorante per cera liquida"
// perché il Centrale leggeva i barcode di CAL SMM. Pagine vere del prototipo, Supabase LOCALE, articoli inventati TBS-… (mai il database vero).
import { test, expect } from '@playwright/test';
import { entra, dbLocale, ripristina } from './aiuto.mjs';

const SMM = 'cal-smm-roma', MC = 'magazzino-centrale';
const ean = (d12) => d12 + String((10 - ([...d12].reduce((t, c, i) => t + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
const N = ean('977004273001'), S1 = ean('803096900001'), E1 = ean('803096900002');   // N: stesso numero al Centrale (casula) e a SMM (colorante)
test.describe.configure({ mode: 'serial' });
test.beforeAll(ripristina);
test.afterAll(ripristina);

const toast = (page) => page.locator('.toast');
const spara = async (page, codice) => { await page.locator('#quanti').fill('1'); await page.locator('#spara').fill(codice); await page.locator('#spara').press('Enter'); };
const contati = (page) => page.evaluate(() => {
  const m = {};
  document.querySelectorAll('#righeContati tr').forEach((tr) => {
    const c = tr.querySelector('.codice'), q = tr.querySelector('.num-mod');
    if (c && q) m[c.textContent.trim()] = (m[c.textContent.trim()] || 0) + Number(String(q.value).replace(',', '.'));
  });
  return m;
});
async function apri(page, sede) {
  await entra(page, 'admin@prova.test', sede);
  await page.goto('/riallineamento.html?nuovo=1');
  await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.codice === 'TBS-CASULA'))).toBe(true);
  await page.locator('[data-ambito="parte"]').click();
}

test('prepara: casula (Centrale e SMM) e colorante (solo SMM) con lo stesso numero in sedi diverse', async () => {
  const db = await dbLocale();
  const forn = 'f0000000-0000-4000-a000-000000000001';
  const c = (await db.query(`insert into articoli (codice, descrizione, costo_netto, prezzo_vendita_ivato, barcode, fornitore_id) values ('TBS-CASULA','CASULA prova',10,25,$1,$2) returning id`, [S1, forn])).rows[0].id;
  const k = (await db.query(`insert into articoli (codice, descrizione, costo_netto, prezzo_vendita_ivato, barcode, fornitore_id) values ('TBS-COLOR','COLORANTE X CERA LIQUIDA prova',5,9,$1,$2) returning id`, [N, forn])).rows[0].id;
  await db.query(`insert into articoli_sedi (articolo_id, sede_id) values ($1,$2),($1,$3),($4,$3)`, [c, MC, SMM, k]);
  await db.query(`insert into barcode_per_sede (articolo_id, sede_id, barcode, principale) values ($1,$2,$3,true),($1,$2,$4,false),($1,$5,$6,true),($7,$5,$3,true)`, [c, MC, N, E1, SMM, S1, k]);
  await db.end();
});

test('Magazzino Centrale: il numero N è la casula (non il colorante), i barcode di SMM non si leggono, quello extra sì', async ({ page }) => {
  await apri(page, 'Magazzino Centrale');
  await spara(page, N);
  await expect.poll(() => contati(page)).toEqual({ 'TBS-CASULA': 1 });
  await spara(page, S1);                                                       // il barcode di CAL SMM: al Centrale non esiste
  await expect(toast(page)).toContainText('Nessun articolo con barcode o codice');
  await expect.poll(() => contati(page)).toEqual({ 'TBS-CASULA': 1 });
  await spara(page, E1);                                                       // un secondo barcode del Centrale per la stessa casula
  await expect.poll(() => contati(page)).toEqual({ 'TBS-CASULA': 2 });
  expect(await page.evaluate(() => { const a = ARTICOLI.find((x) => x.codice === 'TBS-CASULA'); return [a.barcode, ...a.altriBarcode]; })).toEqual([N, E1]);
});

test('CAL SMM: lo stesso numero N è il colorante, la casula ha il suo barcode; quello del Centrale (extra) non si legge', async ({ page }) => {
  await apri(page, 'CAL SMM Roma');
  await spara(page, N);
  await expect.poll(() => contati(page)).toEqual({ 'TBS-COLOR': 1 });
  await spara(page, S1);
  await expect.poll(() => contati(page)).toEqual({ 'TBS-COLOR': 1, 'TBS-CASULA': 1 });
  await spara(page, E1);
  await expect(toast(page)).toContainText('Nessun articolo con barcode o codice');
});

test('scheda articolo ed etichette: ogni sede vede e stampa il SUO barcode', async ({ page }) => {
  await entra(page, 'admin@prova.test', 'Magazzino Centrale');
  await page.goto('/articolo.html?cod=TBS-CASULA');
  await expect(page.locator('#barcode')).toHaveValue(N);
  await page.goto('/etichette.html?cod=TBS-CASULA');
  await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.codice === 'TBS-CASULA'))).toBe(true);
  await expect(page.locator('body')).toContainText(N);
  await expect(page.locator('body')).not.toContainText(S1);
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto('/articolo.html?cod=TBS-CASULA');
  await expect(page.locator('#barcode')).toHaveValue(S1);
});
