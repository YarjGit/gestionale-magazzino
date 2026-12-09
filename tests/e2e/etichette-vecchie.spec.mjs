// Vecchie etichette dei codici uniti (database/54 + 55) e barcode con l'anno, sparati con la pistola nella pagina vera delle vendite.
// Supabase locale con i dati finti (mai il database vero).
import { test, expect } from '@playwright/test';
import { entra, dbLocale, comeUtente, rpc, oggi, giacenza, ART, ripristina } from './aiuto.mjs';

const SMM = 'cal-smm-roma';
test.beforeAll(ripristina);

test('vendita a SMM: la vecchia etichetta del codice tolto e il barcode con l\'anno trovano il codice che resta', async ({ page }) => {
  const db = await dbLocale(), admin = await comeUtente('admin@prova.test');
  const tiene = ART(19);                                                  // CRO/002 (dati finti), 1 pezzo a SMM
  // il doppione di SMM con la sua etichetta, 2 pezzi, poi unito come fa il file 54 (+ 55)
  const togli = await rpc(admin, 'salva_articolo', [null, { codice: 'CRO002', descrizione: 'Crocifisso (doppione di SMM)', costo_netto: 5 }, null], ['uuid', 'jsonb', 'timestamptz']);
  const vecchio = (await db.query('select barcode from articoli where id = $1', [togli])).rows[0].barcode;
  await rpc(admin, 'salva_movimento', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: SMM, data_movimento: oggi(), anno_acquisto: 2023 }, [{ articolo_id: togli, quantita: 2, prezzo: 5 }]], ['bigint', 'jsonb', 'jsonb']);
  await db.query('update movimenti_righe set articolo_id = $1 where articolo_id = $2', [tiene, togli]);
  await db.query(`update articoli set attivo = false, unito_in = $1, annotazioni = 'Unito in CRO/002 il 09/12/2026 (database 54)' where id = $2`, [tiene, togli]);
  expect(await giacenza(db, SMM, tiene)).toBe(3);
  const conAnno = (await db.query('select barcode_con_anno($1, $2) b', [tiene, Number(oggi().slice(0, 4))])).rows[0].b;

  await entra(page, 'oper.smm@prova.test', 'CAL SMM Roma');
  await page.goto('/vendita.html?nuovo=1');
  await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.codice === 'CRO/002' && (a.altriBarcode || []).length > 0))).toBe(true);
  for (const etichetta of [vecchio, conAnno]) {
    const campo = page.locator('[data-cercariga]').last();
    await campo.fill(etichetta);
    await campo.press('Enter');
  }
  await expect(page.locator('#righeArt')).toContainText('CRO/002');
  await expect(page.locator('#righeArt')).not.toContainText('CRO002 ');
  await page.locator('#btnSalva').click();
  await expect.poll(async () => giacenza(db, SMM, tiene), { timeout: 15000 }).toBe(1);
  // i due pezzi venduti sono usciti dal lotto più vecchio (2023)
  const anni = (await db.query('select anno, quantita from giacenza_per_anno($1) where articolo_id = $2 and quantita <> 0', [SMM, tiene])).rows.map((r) => [r.anno, Number(r.quantita)]);
  expect(anni.every(([anno]) => anno !== 2023)).toBe(true);
  await db.end(); await admin.end();
});
