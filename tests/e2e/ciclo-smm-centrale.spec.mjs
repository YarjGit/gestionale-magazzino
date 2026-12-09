// Ciclo completo CAL SMM → Magazzino Centrale sulle pagine vere (Supabase locale, mai il database vero), nell'ordine in cui si lavora:
// 1. CAL SMM crea l'ordine a fornitore MAGAZZINO CENTRALE sparando i barcode (vecchio senza anno, con l'anno, appena creato);
// 2. il Magazzino Centrale lo trova in Dashboard ("Apri e prepara trasferimento") e salva il trasferimento;
// 3. CAL SMM trova la merce in arrivo in Dashboard ("Apri e conferma ricevuto"), stampa le etichette e conferma;
// 4. la merce entra nella giacenza di SMM (anno della ricezione) e le etichette si stampano anche dopo.
// Ad ogni passaggio: stesso articolo (stesso codice) dall'ordine alle etichette, giacenze e inevasi giusti.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, comeUtente, rpc, oggi, giacenza, ART, ripristina } from './aiuto.mjs';

const SMM = 'cal-smm-roma', MC = 'magazzino-centrale';
const ANNO = Number(oggi().slice(0, 4));
test.beforeAll(ripristina);
/** Le schede movimento si aprono su "Dettagli": gli articoli (e la pistola) sono nella scheda "Articoli". */
/** Sceglie il fornitore MAGAZZINO CENTRALE (il campo si ridisegna dopo il caricamento: si riprova) */
const sceglieCentrale = async (p, campo = '#fornDettagli', sugg = '#suggFornDett', nome = 'MAGAZZINO CENTRALE') => {
  await expect(async () => {
    await p.locator(campo).fill(nome);
    await p.locator(`${sugg} .sugg`, { hasText: nome }).first().click({ timeout: 2000 });
    await expect(p.locator(campo)).toHaveValue(new RegExp(nome), { timeout: 1000 });
  }).toPass({ timeout: 20000 });
};
const apriArticoli = async (p) => {
  const t = p.locator('.scheda-tab[data-t="articoli"]'); if (await t.count()) await t.click();
  // la prima riga si apre col ＋; poi dopo ogni articolo se ne apre una nuova da sola
  if (!(await p.locator('[data-cercariga]').count()) && await p.locator('#nuovaRiga').isVisible()) await p.locator('#nuovaRiga').click();
};

test('ordine di CAL SMM al Magazzino Centrale → trasferimento → ricezione con etichette → giacenza', async ({ browser }) => {
  test.setTimeout(180000);
  const db = await dbLocale(), admin = await comeUtente('admin@prova.test');
  // ICO/002 non aveva barcode: il Centrale ne ha 4 pezzi e gli crea il barcode (database/55)
  const ICO = ART(17), CAND = ART(12), MED = ART(14);
  await rpc(admin, 'salva_movimento', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: MC, data_movimento: oggi(), anno_acquisto: ANNO - 1 }, [{ articolo_id: ICO, quantita: 4, prezzo: 30 }]], ['bigint', 'jsonb', 'jsonb']);
  const bcIco = await rpc(admin, 'crea_barcode', [ICO, null, null], ['uuid', 'text', 'text']);
  const bcCandAnno = (await db.query('select barcode_con_anno($1, $2) b', [CAND, ANNO])).rows[0].b;   // etichetta nuova con l'anno
  const bcMed = '2009900000149';                                                                       // etichetta vecchia senza anno
  const prima = { smm: {}, mc: {} };
  for (const a of [ICO, CAND, MED]) { prima.smm[a] = await giacenza(db, SMM, a); prima.mc[a] = await giacenza(db, MC, a); }

  // ---------- 1. CAL SMM: ordine a fornitore MAGAZZINO CENTRALE ----------
  const ctxS = await browser.newContext(); const smm = await entra(await ctxS.newPage(), 'oper.smm@prova.test', 'CAL SMM Roma');
  await smm.goto('/ordine.html?nuovo=1');
  await expect.poll(() => smm.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.length > 10), { timeout: 20000 }).toBe(true);
  await sceglieCentrale(smm);
  await apriArticoli(smm);
  const spara = async (p, codice) => { if (!(await p.locator('[data-cercariga]').count())) await p.locator('#nuovaRiga').click(); const c = p.locator('[data-cercariga]').last(); await c.fill(codice); await c.press('Enter'); };
  for (const [b, volte] of [[bcIco, 2], [bcCandAnno, 3], [bcMed, 1]]) for (let i = 0; i < volte; i++) await spara(smm, b);
  for (const cod of ['ICO/002', 'CAN/002', 'MED/010']) await expect(smm.locator('#righeArt')).toContainText(cod);
  await smm.locator('#btnSalva').click();
  await expect(smm).toHaveURL(/ordine\.html\?db=\d+/, { timeout: 20000 });
  const ordine = Number(new URL(smm.url()).searchParams.get('db'));
  const righeOrd = (await db.query(`select r.id, a.codice, r.quantita::int q from movimenti_righe r join articoli a on a.id = r.articolo_id where r.movimento_id = $1 order by a.codice`, [ordine])).rows;
  expect(righeOrd.map((r) => [r.codice, r.q])).toEqual([['CAN/002', 3], ['ICO/002', 2], ['MED/010', 1]]);
  expect((await db.query('select stato, fornitore_id from movimenti where id = $1', [ordine])).rows[0]).toEqual({ stato: 'Definitivo', fornitore_id: 'f0000000-0000-4000-a000-000000000009' });

  // ---------- 2. Magazzino Centrale: Dashboard → "Apri e prepara trasferimento" → salva ----------
  const ctxM = await browser.newContext(); const mc = await entra(await ctxM.newPage(), 'resp.mc@prova.test', 'Magazzino Centrale');
  await mc.goto('/dashboard.html');
  const carta = mc.locator(`.card[onclick*="trasferimento.html?nuovo=1&ordine=${ordine}'"]`);
  await expect(carta).toContainText('Apri e prepara trasferimento', { timeout: 20000 });
  await carta.click();
  await expect(mc).toHaveURL(new RegExp(`trasferimento\\.html\\?nuovo=1&ordine=${ordine}`));
  for (const cod of ['ICO/002', 'CAN/002', 'MED/010']) await expect(mc.locator('body')).toContainText(cod);
  await mc.locator('#btnSalva').click();
  await expect.poll(async () => (await db.query(`select count(*)::int n from movimenti where tipo = 'trasferimento_a_filiale' and sede_id = $1 and sede_altra_id = $2
    and id in (select movimento_id from movimenti_righe where ordine_riga_id = any($3::bigint[]))`, [MC, SMM, righeOrd.map((r) => r.id)])).rows[0].n, { timeout: 20000 }).toBe(1);
  const tr = (await db.query(`select m.id, m.stato, m.ricevuto_il from movimenti m where m.tipo = 'trasferimento_a_filiale' and m.id in
    (select movimento_id from movimenti_righe where ordine_riga_id = any($1::bigint[]))`, [righeOrd.map((r) => r.id)])).rows[0];
  expect(tr.stato).toMatch(/Definitivo|Evaso/);
  expect(tr.ricevuto_il).toBeNull();
  // ogni riga del trasferimento è lo stesso articolo della riga d'ordine; l'ordine è preparato, niente inevasi
  expect((await db.query(`select count(*)::int n from movimenti_righe t join movimenti_righe o on o.id = t.ordine_riga_id where t.movimento_id = $1 and t.articolo_id <> o.articolo_id`, [tr.id])).rows[0].n).toBe(0);
  await expect.poll(async () => (await db.query('select stato from movimenti where id = $1', [ordine])).rows[0].stato, { timeout: 15000 }).toBe('Evaso');
  expect((await db.query('select coalesce(sum(residuo), 0)::int r from inevasi where ordine_id = $1', [ordine])).rows[0].r).toBe(0);
  // la merce è uscita dal Centrale, a SMM non è ancora entrata
  for (const [a, q] of [[ICO, 2], [CAND, 3], [MED, 1]]) {
    expect(await giacenza(db, MC, a)).toBe(prima.mc[a] - q);
    expect(await giacenza(db, SMM, a)).toBe(prima.smm[a]);
  }

  // ---------- 3. CAL SMM: Dashboard → "Apri e conferma ricevuto" → etichette → Conferma ricevuto ----------
  await smm.goto('/dashboard.html');
  const arrivo = smm.locator(`#arrivi .card[onclick*="trasferimento.html?db=${tr.id}'"]`);
  await expect(arrivo).toContainText('Apri e conferma ricevuto', { timeout: 20000 });
  // anche "I nostri ordini in arrivo" porta allo stesso trasferimento ("Ricevi")
  await expect(smm.locator(`#inArrivo .card[onclick*="trasferimento.html?db=${tr.id}'"]`)).toContainText('Ricevi');
  await arrivo.click();
  await expect(smm).toHaveURL(new RegExp(`trasferimento\\.html\\?db=${tr.id}`));
  await expect(smm.locator('#btnConferma')).toBeVisible();
  // etichette prima della conferma: gli stessi codici, i pezzi giusti, il barcode appena creato
  const etichette = async () => {
    await smm.locator('#btnEtichetteTr').click();
    await expect(smm).toHaveURL(/etichette\.html\?da=sessione/);
    const s = JSON.parse(await smm.evaluate(() => sessionStorage.getItem('etichette')));
    expect(s.righe.map((r) => [r.art.codice, r.n, r.anno]).sort()).toEqual([['CAN/002', 3, ANNO], ['ICO/002', 2, ANNO], ['MED/010', 1, ANNO]]);
    await expect(smm.locator('body')).toContainText(bcIco);
    await smm.goto(`/trasferimento.html?db=${tr.id}`);
  };
  await etichette();
  await smm.locator('#btnConferma').click();
  await expect.poll(async () => (await db.query('select ricevuto_il from movimenti where id = $1', [tr.id])).rows[0].ricevuto_il, { timeout: 20000 }).not.toBeNull();

  // ---------- 4. giacenza di SMM aumentata, nell'anno della ricezione; etichette ancora stampabili ----------
  for (const [a, q] of [[ICO, 2], [CAND, 3], [MED, 1]]) {
    expect(await giacenza(db, SMM, a)).toBe(prima.smm[a] + q);
    expect(await giacenza(db, MC, a)).toBe(prima.mc[a] - q);
  }
  const anniIco = (await db.query('select anno, quantita::int q from giacenza_per_anno($1) where articolo_id = $2 and quantita <> 0', [SMM, ICO])).rows;
  expect(anniIco).toEqual([{ anno: ANNO, q: 2 }]);
  await smm.goto(`/trasferimento.html?db=${tr.id}`);
  await expect(smm.locator('#btnConferma')).toBeHidden();
  await etichette();
  // dalla Dashboard di SMM il trasferimento non è più "da ricevere"
  await smm.goto('/dashboard.html');
  await expect(smm.locator(`#arrivi .card[onclick*="trasferimento.html?db=${tr.id}'"]`)).toHaveCount(0);

  // ---------- il barcode creato resta quello: vendita a SMM con la pistola ----------
  expect((await db.query('select barcode from articoli where id = $1', [ICO])).rows[0].barcode).toBe(bcIco);
  await smm.goto('/vendita.html?nuovo=1');
  await expect.poll(() => smm.evaluate((b) => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.barcode === b), bcIco), { timeout: 20000 }).toBe(true);
  await spara(smm, bcIco);
  await expect(smm.locator('#righeArt')).toContainText('ICO/002');
  await smm.locator('#btnSalva').click();
  await expect.poll(async () => giacenza(db, SMM, ICO), { timeout: 20000 }).toBe(prima.smm[ICO] + 1);
  await ctxS.close(); await ctxM.close(); await db.end(); await admin.end();
});

test('il barcode creato si spara in tutte le schede di CAL SMM: vendite, ordini da clienti, carichi, ordini, trasferimenti, diminuzioni', async ({ page }) => {
  const db = await dbLocale();
  const id = (await db.query(`insert into articoli (codice, descrizione, costo_netto, prezzo_vendita_ivato, barcode, fornitore_id) values ('PISTOLA-BC', 'Prova pistola', 4, 10, null, 'f0000000-0000-4000-a000-000000000009')
    on conflict (codice) do update set barcode = null returning id`)).rows[0].id;
  const admin = await comeUtente('admin@prova.test');
  const bc = await rpc(admin, 'crea_barcode', [id, null, null], ['uuid', 'text', 'text']);
  await rpc(admin, 'salva_movimento', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: SMM, data_movimento: oggi() }, [{ articolo_id: id, quantita: 5, prezzo: 4 }]], ['bigint', 'jsonb', 'jsonb']);
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  for (const url of ['/ordine-cliente.html?nuovo=1', '/ordine-cliente.html?nuovo=1&tipo=scarico', '/carico.html?nuovo=1', '/trasferimento.html?nuovo=1', '/diminuzione.html?nuovo=1', '/aumento.html?nuovo=1']) {
    await page.goto(url);
    await expect.poll(() => page.evaluate((b) => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.barcode === b), bc), { timeout: 20000 }).toBe(true);
    if (url.includes('ordine-cliente')) {   // cliente obbligatorio prima degli articoli
      await page.locator('#fClienteCerca').fill('Libreria Prova');
      await page.locator('#fClienteSugg .sugg', { hasText: 'Libreria Prova' }).first().click();
    }
    if (url.startsWith('/carico')) await sceglieCentrale(page, '#selFornitoreCerca', '#selFornitoreSugg', 'Ceramiche Prova');
    if (url.includes('trasferimento')) await page.locator('#fDest').selectOption({ label: 'CAL Firenze' });
    await apriArticoli(page);
    if (url.startsWith('/carico') && await page.locator('label:has(#tuttiForn)').isVisible()) await page.locator('label:has(#tuttiForn)').click();   // l'articolo è di un altro fornitore
    // il carico ha il suo campo per la pistola (#addArt, aperto dal ＋); le altre schede la riga col ＋
    if (await page.locator('#piuRiga').isVisible()) await page.locator('#piuRiga').click();
    const campo = await page.locator('#addArt').isVisible() ? page.locator('#addArt') : page.locator('[data-cercariga]').last();
    await campo.fill(bc); await campo.press('Enter');
    await expect(page.locator('body'), url).toContainText('PISTOLA-BC');
  }
  // ordine a fornitore (il fornitore va scelto prima)
  await page.goto('/ordine.html?nuovo=1');
  await expect.poll(() => page.evaluate((b) => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.barcode === b), bc), { timeout: 20000 }).toBe(true);
  await sceglieCentrale(page);
  await apriArticoli(page);
  const campo = page.locator('[data-cercariga]').last();
  await campo.fill(bc); await campo.press('Enter');
  await expect(page.locator('#righeArt')).toContainText('PISTOLA-BC');
  // inventario (campo "spara")
  await page.goto('/riallineamento.html?nuovo=1');
  await page.locator('[data-ambito="parte"]').click();
  await expect.poll(() => page.evaluate((b) => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.barcode === b), bc), { timeout: 20000 }).toBe(true);
  await page.locator('#spara').fill(bc); await page.locator('#spara').press('Enter');
  await expect(page.locator('#righeContati')).toContainText('PISTOLA-BC');
  // il barcode non è cambiato dopo tutto questo
  expect((await db.query('select barcode from articoli where id = $1', [id])).rows[0].barcode).toBe(bc);
  await db.end(); await admin.end();
});
