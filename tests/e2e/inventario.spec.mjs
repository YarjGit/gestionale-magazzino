// Inventario sulla pagina vera (riallineamento.html) di CAL SMM Roma, con la pistola (barcode + Invio), i cartellini dell'anno,
// correzioni, righe tolte, salvataggio, vendite bloccate durante e conferma. Supabase locale con i dati finti.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, ripristina, ART } from './aiuto.mjs';

const SMM = 'cal-smm-roma';
test.beforeAll(ripristina);

const lotti = async (db, art) => Object.fromEntries((await db.query('select anno, quantita from giacenza_per_anno($1) where articolo_id = $2 order by anno', [SMM, art])).rows
  .filter((r) => Number(r.quantita) !== 0).map((r) => [r.anno, Number(r.quantita)]));

test('inventario di una parte a SMM: pistola, cartellini, correzioni, salvataggio, vendite bloccate, conferma', async ({ page, browser }) => {
  const db = await dbLocale();
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto('/riallineamento.html?nuovo=1');
  await page.locator('[data-ambito="parte"]').click();
  const spara = async (codice, quanti = 1) => {
    await page.locator('#quanti').fill(String(quanti));
    await page.locator('#spara').fill(codice);
    await page.locator('#spara').press('Enter');
  };
  const riga = (cod) => page.locator('#righeContati tr', { hasText: cod });
  await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.codice === 'LIB%50'))).toBe(true);

  await spara('2009900000101', 20); await spara('ANNO2024');                // LIB%50: 20 pezzi del 2024 (gestionale: 25 del 2026)
  await expect(riga('LIB%50')).toHaveCount(1);
  await expect(riga('LIB%50').locator('input.anno-cella')).toHaveValue('2024');
  await spara('2009900000156', 6); await spara('ANNO2025');                 // MED/011: 6 del 2025, poi corretto a 7 con il +
  await riga('MED/011').locator('[data-passo="1"]').click();
  await expect(riga('MED/011').locator('input.num-mod')).toHaveValue('7');
  await spara('2009900000194');                                              // CRO/002 sparato per sbaglio, poi tolto col cestino
  await riga('CRO/002').locator('[data-togli]').click();
  await expect(riga('CRO/002')).toHaveCount(0);

  // salva e riapri
  await page.locator('#btnSalva').click();
  await expect(page).toHaveURL(/riallineamento\.html\?db=\d+/);
  const inv = Number(new URL(page.url()).searchParams.get('db'));
  await expect(riga('LIB%50')).toHaveCount(1);
  await expect(riga('MED/011').locator('input.num-mod')).toHaveValue('7');

  // durante: la vendita di SMM è bloccata dal database, la pagina vendite mostra l'avviso
  const altro = await browser.newContext(); const pv = await entra(await altro.newPage(), 'oper.smm@prova.test', 'CAL SMM Roma');
  await pv.goto('/vendita.html?nuovo=1');
  await expect(pv.locator('body')).toContainText(/[Ii]nventario in corso/);
  const blocco = await pv.evaluate(async () => { const db = await window.dbPronto;
    const r = await db.rpc('salva_movimento', { p_id: null, p_mov: { tipo: 'vendite_giornaliere', stato: 'Definitivo', sede_id: 'cal-smm-roma', causale: 'prova' }, p_righe: [{ articolo_id: 'b0000000-0000-4000-a000-000000000010', quantita: 1, prezzo: 2.4 }] });
    return r.error && r.error.message; });
  expect(blocco).toMatch(/Inventario in corso/);
  await altro.close();

  // conferma
  await page.locator('#btnConferma').click();
  await expect(page.locator('body')).toContainText('Inventario confermato');
  await expect.poll(async () => (await db.query('select stato from movimenti where id = $1', [inv])).rows[0].stato).toBe('Definitivo');

  expect(await lotti(db, ART(10))).toEqual({ 2024: 20 });                    // LIB%50
  expect(await lotti(db, ART(15))).toEqual({ 2025: 7 });                     // MED/011
  expect(await lotti(db, ART(19))).toEqual({ 2024: 1 });                     // CRO/002 tolto dal conteggio: non toccato
  expect(await lotti(db, ART(9))).toEqual({ 2026: 2 });                      // A.B-C_1 non sparato (solo una parte): non toccato
  expect(await lotti(db, ART(6))).toEqual({ 2026: 12 });                     // F06P1 AV non sparato: non toccato
  await db.end();
});

// (corretto l'08/12/2026) in "Solo una parte" un articolo contato e portato a 0 pezzi resta nel conteggio e alla conferma va a zero.
test('in un inventario di una parte, un articolo contato 0 pezzi resta nel conteggio e va a zero', async ({ page }) => {
  await ripristina();
  const db = await dbLocale();
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto('/riallineamento.html?nuovo=1');
  await page.locator('[data-ambito="parte"]').click();
  await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.codice === 'F06P1 AV'))).toBe(true);
  await page.locator('#spara').fill('2009900000064'); await page.locator('#spara').press('Enter');
  const campo = page.locator('#righeContati tr', { hasText: 'F06P1 AV' }).locator('input.num-mod');
  await campo.fill('0'); await campo.dispatchEvent('change');
  await page.locator('#spara').fill('2009900000149'); await page.locator('#spara').press('Enter');   // un altro articolo, così si può salvare
  await page.locator('#btnConferma').click();
  await expect(page.locator('body')).toContainText('Inventario confermato');
  expect(await lotti(db, ART(6))).toEqual({});
  await db.end();
});
