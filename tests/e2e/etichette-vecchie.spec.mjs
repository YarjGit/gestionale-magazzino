// Vecchie etichette dei codici uniti (database/54): NON si ricollegano da sole al codice che resta (si ristampano).
// Articolo senza barcode: tasto "Crea barcode" nella scheda articolo (database/55), poi si vende sparando il barcode nuovo.
// Supabase locale con i dati finti (mai il database vero).
import { test, expect } from '@playwright/test';
import { entra, dbLocale, comeUtente, rpc, oggi, giacenza, ART, ripristina } from './aiuto.mjs';

const SMM = 'cal-smm-roma', FI = 'cal-firenze';
test.beforeAll(ripristina);

test('vendita a SMM: la vecchia etichetta di un codice unito non trova niente; il codice che resta si vende col suo barcode', async ({ page }) => {
  const db = await dbLocale(), admin = await comeUtente('admin@prova.test');
  const tiene = ART(19);                                                  // CRO/002 (dati finti), 1 pezzo a SMM
  const togli = await rpc(admin, 'salva_articolo', [null, { codice: 'CRO002', descrizione: 'Crocifisso (doppione di SMM)', costo_netto: 5 }, null], ['uuid', 'jsonb', 'timestamptz']);
  const vecchio = (await db.query('select barcode from articoli where id = $1', [togli])).rows[0].barcode;
  await rpc(admin, 'salva_movimento', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: SMM, data_movimento: oggi(), anno_acquisto: 2023 }, [{ articolo_id: togli, quantita: 2, prezzo: 5 }]], ['bigint', 'jsonb', 'jsonb']);
  // unione come nel file 54: righe spostate, codice tolto disattivato (il suo barcode resta suo)
  await db.query('update movimenti_righe set articolo_id = $1 where articolo_id = $2', [tiene, togli]);
  await db.query(`update articoli set attivo = false, annotazioni = 'Unito in CRO/002 il 09/12/2026 (database 54)' where id = $1`, [togli]);
  expect(await giacenza(db, SMM, tiene)).toBe(3);
  const conAnno = (await db.query('select barcode_con_anno($1, $2) b', [tiene, Number(oggi().slice(0, 4))])).rows[0].b;

  await entra(page, 'oper.smm@prova.test', 'CAL SMM Roma');
  await page.goto('/vendita.html?nuovo=1');
  await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.codice === 'CRO/002'))).toBe(true);
  const spara = async (etichetta) => { const campo = page.locator('[data-cercariga]').last(); await campo.fill(etichetta); await campo.press('Enter'); };
  await spara(vecchio);                                                   // vecchia etichetta del codice tolto: niente
  await expect(page.locator('#righeArt')).not.toContainText('CRO/002');
  await page.locator('[data-cercariga]').last().fill('');
  await spara(conAnno);                                                   // etichetta nuova (con l'anno) del codice che resta
  await expect(page.locator('#righeArt')).toContainText('CRO/002');
  await page.locator('#btnSalva').click();
  await expect.poll(async () => giacenza(db, SMM, tiene), { timeout: 15000 }).toBe(2);
  await db.end(); await admin.end();
});

test('scheda articolo senza barcode: avviso, tasto "Crea barcode", poi la pistola lo trova in vendita', async ({ page }) => {
  const db = await dbLocale(), admin = await comeUtente('admin@prova.test');
  const id = (await db.query(`insert into articoli (codice, descrizione, costo_netto, prezzo_vendita_ivato, barcode) values ('SENZA-BC', 'Articolo senza barcode', 4, 10, null)
    on conflict (codice) do update set barcode = null returning id`)).rows[0].id;
  await rpc(admin, 'salva_movimento', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: FI, data_movimento: oggi() }, [{ articolo_id: id, quantita: 2, prezzo: 4 }]], ['bigint', 'jsonb', 'jsonb']);

  await entra(page, 'admin@prova.test', 'CAL Firenze');   // a SMM la giornata di oggi c'è già (prova sopra)
  await page.goto('/articolo.html?cod=SENZA-BC');
  await expect(page.locator('#barcodeProblema')).toContainText('Barcode da sistemare: manca');
  await page.locator('#btnCreaBarcode').click();                          // la conferma la accetta entra() (come un clic su OK)
  await expect.poll(async () => (await db.query('select barcode from articoli where id = $1', [id])).rows[0].barcode, { timeout: 15000 }).toMatch(/^200\d{10}$/);
  const nuovo = (await db.query('select barcode from articoli where id = $1', [id])).rows[0].barcode;
  await expect(page.locator('#barcode')).toHaveValue(nuovo, { timeout: 15000 });   // la pagina si ricarica col barcode nuovo
  await expect(page.locator('#barcodeProblema')).toHaveText('');

  await page.goto('/vendita.html?nuovo=1');
  await expect.poll(() => page.evaluate((b) => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.barcode === b), nuovo), { timeout: 20000 }).toBe(true);
  const campo = page.locator('[data-cercariga]').last();
  await campo.fill(nuovo); await campo.press('Enter');
  await expect(page.locator('#righeArt')).toContainText('SENZA-BC');
  await page.locator('#btnSalva').click();
  await expect.poll(async () => giacenza(db, FI, id), { timeout: 15000 }).toBe(1);
  await db.end(); await admin.end();
});
