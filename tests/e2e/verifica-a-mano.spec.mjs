// Le prove segnate in tests/VERIFICA-A-MANO.md, fatte sulle pagine vere del prototipo (localhost:8090) collegate al Supabase locale
// su Docker (mai il database vero): vendita bloccata durante l'inventario, ordine con merce già caricata, montaggio.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, comeUtente, rpc, oggi, giacenza, ripristina, ART } from './aiuto.mjs';

const SMM = 'cal-smm-roma', FI = 'cal-firenze', MC = 'magazzino-centrale';
const NODO = ART(1), COPPA = ART(2), CALICE = ART(3);   // CAL-CALICE = 1 nodo (CER/001) + 1 coppa (CER/002), dati finti di supabase/seed.sql
const salva = (c, mov, righe, id = null) => rpc(c, 'salva_movimento', [id, { stato: 'Definitivo', data_movimento: oggi(), ...mov }, righe], ['bigint', 'jsonb', 'jsonb']);
const toast = (page) => page.locator('.toast.show');
// la scheda "Composto da" (il clic va fatto quando la pagina ha finito di prepararsi)
const apriComposto = async (p) => expect(async () => { await p.locator('[data-t="componenti"]').click(); await expect(p.locator('#btnMontaOra')).toBeVisible({ timeout: 1000 }); }).toPass({ timeout: 15000 });


test.beforeAll(ripristina);
test.use({ actionTimeout: 10000 });

test('1. Vendita bloccata durante l\'inventario: avviso e blocco nella sede, altra sede libera, sblocco alla conferma', async ({ browser }) => {
  const admin = await comeUtente('admin@prova.test');
  // 1) Sede A (SMM): inventario "Tutto il magazzino" salvato senza confermare
  const inv = await salva(admin, { tipo: 'riallineamento', stato: 'Provvisorio', sede_id: SMM, motivo: 'Tutto il magazzino' },
    [{ articolo_id: ART(10), quantita: 0, quantita_contata: 25, anno_acquisto: 2026, prezzo: 1 }]);
  // 2) Vendite di SMM: banner rosso e Salva rifiutato
  const ctxA = await browser.newContext(); const a = await entra(await ctxA.newPage(), 'admin@prova.test', 'CAL SMM Roma');
  await a.goto('/vendita.html?nuovo=1');
  await expect(a.locator('.banner.ann')).toContainText('le vendite sono bloccate');
  await expect.poll(() => a.evaluate(() => !!document.querySelector('.banner.ann'))).toBe(true);
  await a.locator('#btnSalva').click();
  await expect(toast(a)).toContainText('Inventario in corso in questa sede: le vendite sono bloccate');
  // anche il database lo rifiuta (stesso messaggio che vede la pagina)
  const errDb = await a.evaluate(async () => { const db = await window.dbPronto;
    const r = await db.rpc('salva_movimento', { p_id: null, p_mov: { tipo: 'vendite_giornaliere', stato: 'Definitivo', sede_id: 'cal-smm-roma', causale: 'prova a mano' }, p_righe: [{ articolo_id: 'b0000000-0000-4000-a000-000000000010', quantita: 1, prezzo: 2.4 }] });
    return r.error && r.error.message; });
  expect(errDb).toMatch(/Inventario in corso in questa sede/);
  // 3) Un'altra sede (CAL Firenze): nessun avviso, la vendita si salva
  const ctxB = await browser.newContext(); const b = await entra(await ctxB.newPage(), 'admin@prova.test', 'CAL Firenze');
  await admin.query(`select 1`);
  await salva(admin, { tipo: 'carico_fornitore', sede_id: FI }, [{ articolo_id: ART(10), quantita: 5, prezzo: 1 }]);
  await b.goto('/vendita.html?nuovo=1');
  await expect(b.locator('body')).toContainText(/Vendite|Giornata/);
  await expect(b.locator('.banner.ann', { hasText: 'Inventario in corso' })).toHaveCount(0);
  const okFi = await b.evaluate(async () => { const db = await window.dbPronto;
    const r = await db.rpc('salva_movimento', { p_id: null, p_mov: { tipo: 'vendite_giornaliere', stato: 'Definitivo', sede_id: 'cal-firenze', causale: 'Vendite prova a mano' }, p_righe: [{ articolo_id: 'b0000000-0000-4000-a000-000000000010', quantita: 1, prezzo: 2.4 }] });
    return r.error ? r.error.message : 'salvata'; });
  expect(okFi).toBe('salvata');
  // 4) Si conferma l'inventario di SMM: il banner sparisce e la vendita si salva
  await rpc(admin, 'conferma_inventario', [inv], ['bigint']);
  await a.reload();
  await expect(a.locator('h1')).toContainText(/vendite/i);
  await expect(a.locator('.banner.ann', { hasText: 'Inventario in corso' })).toHaveCount(0);
  const okSmm = await a.evaluate(async () => { const db = await window.dbPronto;
    const r = await db.rpc('salva_movimento', { p_id: null, p_mov: { tipo: 'vendite_giornaliere', stato: 'Definitivo', sede_id: 'cal-smm-roma', causale: 'Vendite dopo inventario', _doppia_ok: true }, p_righe: [{ articolo_id: 'b0000000-0000-4000-a000-000000000010', quantita: 1, prezzo: 2.4 }] });
    return r.error ? r.error.message : 'salvata'; });
  expect(okSmm).toBe('salvata');
  await ctxA.close(); await ctxB.close(); await admin.end();
});

test('2. Ordine a fornitore con merce caricata: niente "Modifica" e il database rifiuta i cambi', async ({ page }) => {
  const admin = await comeUtente('admin@prova.test');
  const forn = 'f0000000-0000-4000-a000-000000000001';
  const ordine = await salva(admin, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: forn }, [{ articolo_id: ART(1), quantita: 10, quantita_ordinata: 10, prezzo: 20 }]);
  const rigaOrd = (await admin.query('select id from movimenti_righe where movimento_id = $1', [ordine])).rows[0].id;
  // carico di 4 pezzi collegato all'ordine (come "Ordini a fornitori da caricare")
  await rpc(admin, 'salva_carico', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: SMM, fornitore_id: forn, data_movimento: oggi() },
    [{ articolo_id: ART(1), quantita: 4, prezzo: 20, ordine_riga_id: rigaOrd }], [ordine]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
  expect((await admin.query('select stato from movimenti where id = $1', [ordine])).rows[0].stato).toBe('Evaso');
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto(`/ordine.html?db=${ordine}`);
  await expect(page.locator('#btnExcel')).toBeVisible();
  await expect(page.locator('#btnModifica')).toBeHidden();
  // salvataggio "da una pagina vecchia" con quantità e prezzo diversi
  const err = await page.evaluate(async ([id, riga]) => { const db = await window.dbPronto;
    const r = await db.rpc('salva_movimento', { p_id: id, p_mov: { tipo: 'ordine_fornitore', stato: 'Evaso', sede_id: 'cal-smm-roma', fornitore_id: 'f0000000-0000-4000-a000-000000000001' },
      p_righe: [{ id: riga, articolo_id: 'b0000000-0000-4000-a000-000000000001', quantita: 12, quantita_ordinata: 12, prezzo: 25 }] });
    return r.error && r.error.message; }, [ordine, rigaOrd]);
  expect(err).toMatch(/Questo ordine ha già merce collegata/);
  await admin.end();
});

test('3. Montaggio: niente articolo pezzo di se stesso, massimo con i pezzi in giacenza, conti giusti, niente montaggio senza pezzi', async ({ page }) => {
  const db = await dbLocale(), admin = await comeUtente('admin@prova.test');
  // giacenza di SMM: 10 nodi e 6 coppe in più di quelle che ci sono
  const prima = { nodi: await giacenza(db, SMM, NODO), coppe: await giacenza(db, SMM, COPPA), calici: await giacenza(db, SMM, CALICE) };
  await salva(admin, { tipo: 'carico_fornitore', sede_id: SMM }, [{ articolo_id: NODO, quantita: 10, prezzo: 20 }, { articolo_id: COPPA, quantita: 6, prezzo: 25 }]);
  // per il conto "calici 5, nodi 5, coppe 1" partiamo da zero pezzi in giacenza: si tolgono quelli dei dati finti
  if (prima.nodi > 0 || prima.coppe > 0) await salva(admin, { tipo: 'diminuzione_giacenza', sede_id: SMM, motivo: 'Altro' },
    [prima.nodi > 0 && { articolo_id: NODO, quantita: prima.nodi, prezzo: 1 }, prima.coppe > 0 && { articolo_id: COPPA, quantita: prima.coppe, prezzo: 1 }].filter(Boolean));
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto('/articolo.html?cod=CAL-CALICE');
  await page.locator('[data-t="componenti"]').click();
  await expect(page.locator('#righeComp')).toContainText('CER/002');            // pezzi letti dal database
  // 1) l'articolo stesso come pezzo: rifiutato
  await page.locator('#btnModifica').click();
  await page.locator('#cercaComp').fill('2009900000033');
  await page.locator('#cercaComp').press('Enter');
  await expect(toast(page)).toContainText('Un articolo non può essere un pezzo di se stesso');
  await page.goto('/articolo.html?cod=CAL-CALICE');
  await apriComposto(page);
  // 2) "Monta adesso": propone al massimo 6 (le coppe), si montano 5
  await page.locator('#btnMontaOra').click();
  const finestra = page.locator('.modal[aria-label="Montaggio"]');
  await expect(finestra).toBeVisible();
  await expect(finestra.locator('input[data-i]')).toHaveValue('6');
  await expect(finestra).toContainText('max 6');
  await finestra.locator('input[data-i]').fill('5');
  await finestra.locator('[data-az="si"]').click();
  await expect.poll(async () => giacenza(db, SMM, CALICE)).toBe(prima.calici + 5);
  expect([await giacenza(db, SMM, NODO), await giacenza(db, SMM, COPPA)]).toEqual([5, 1]);
  // 3) un'altra sede con una coppa sola (nessun nodo): "non si può montare nemmeno un pezzo"
  await salva(admin, { tipo: 'carico_fornitore', sede_id: FI }, [{ articolo_id: COPPA, quantita: 1, prezzo: 25 }]);
  const nodiFi = await giacenza(db, FI, NODO);
  if (nodiFi > 0) await salva(admin, { tipo: 'diminuzione_giacenza', sede_id: FI, motivo: 'Altro' }, [{ articolo_id: NODO, quantita: nodiFi, prezzo: 1 }]);
  const pf = await entra(await page.context().newPage(), 'admin@prova.test', 'CAL Firenze');
  await pf.goto('/articolo.html?cod=CAL-CALICE');
  await apriComposto(pf);
  await pf.locator('#btnMontaOra').click();
  await expect(toast(pf)).toContainText('non si può montare nemmeno un pezzo');
  expect(await giacenza(db, FI, CALICE)).toBe(0);
  await db.end(); await admin.end();
});
