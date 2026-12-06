// Punto 7 – Più operatori nello stesso momento, ognuno nel suo browser (contesti separati = computer diversi), sulle pagine vere.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, comeUtente, rpc, oggi, giacenza, ART, ripristina } from './aiuto.mjs';

const SMM = 'cal-smm-roma', MC = 'magazzino-centrale';
test.beforeAll(ripristina);
/** Apre `quanti` browser separati, ognuno entrato col suo utente. */
async function computer(browser, utenti) {
  return Promise.all(utenti.map(async ([email, sede]) => { const ctx = await browser.newContext(); const page = await entra(await ctx.newPage(), email, sede); return { ctx, page, email }; }));
}
const chiudi = (pc) => Promise.all(pc.map((x) => x.ctx.close()));
const avvisi = (page) => page.locator('.toast, #avviso, .avviso, [role="alert"]').allInnerTexts().catch(() => []);

test('ultimo pezzo venduto da due operatori di SMM nello stesso istante: ne passa uno, giacenza mai sotto zero', async ({ browser }) => {
  const db = await dbLocale();
  const art = ART(19);                                    // CRO/002: 1 pezzo a SMM (dati finti)
  expect(await giacenza(db, SMM, art)).toBe(1);
  const pc = await computer(browser, [['oper.smm@prova.test', 'CAL SMM Roma'], ['oper.smm2@prova.test', 'CAL SMM Roma']]);
  // tutti e due aprono la giornata di oggi e sparano il crocifisso (barcode + Invio, come la pistola)
  for (const { page } of pc) {
    await page.goto('/vendita.html?nuovo=1');
    const campo = page.locator('[data-cercariga]').last();
    await expect(campo).toBeVisible();
    await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.codice === 'CRO/002' && a.giac === 1))).toBe(true);
    await campo.fill('2009900000194');
    await campo.press('Enter');
    await expect(page.locator('#righeArt')).toContainText('CRO/002');
  }
  // "Salva" premuto insieme
  await Promise.all(pc.map(({ page }) => page.locator('#btnSalva').click()));
  await expect.poll(async () => giacenza(db, SMM, art), { timeout: 15000 }).toBe(0);
  await pc[0].page.waitForTimeout(2500);
  expect(await giacenza(db, SMM, art)).toBe(0);
  const venduti = Number((await db.query(`select coalesce(sum(r.quantita), 0) q from movimenti_righe r join movimenti m on m.id = r.movimento_id
    where m.tipo = 'vendite_giornaliere' and m.stato = 'Definitivo' and r.articolo_id = $1`, [art])).rows[0].q);
  expect(venduti).toBe(1);
  expect((await db.query(`select count(*)::int n from movimenti where tipo = 'vendite_giornaliere' and sede_id = $1 and data_movimento = $2 and stato <> 'Annullato'`, [SMM, oggi()])).rows[0].n).toBe(1);
  // chi ha perso ha ricevuto un messaggio comprensibile
  const testi = (await Promise.all(pc.map(({ page }) => page.locator('body').innerText()))).join('\n');
  expect(testi).toMatch(/Giacenza insufficiente|non ce ne sono|giacenza|più di quanto/i);
  // ogni giornata salvata è annotata in Attività Utenti con la mail di chi l'ha fatta
  const reg = (await db.query(`select email from registro_attivita where tabella = 'movimenti' and quando > now() - interval '5 minutes' and email like 'oper.smm%'`)).rows;
  expect(reg.length).toBeGreaterThan(0);
  await chiudi(pc); await db.end();
});

test('stesso articolo modificato da due persone insieme: la seconda riceve l\'avviso e il lavoro della prima resta', async ({ browser }) => {
  const db = await dbLocale();
  const pc = await computer(browser, [['oper.smm@prova.test', 'CAL SMM Roma'], ['oper.fi@prova.test', 'CAL Firenze']]);
  for (const { page } of pc) {
    await page.goto('/articolo.html?cod=' + encodeURIComponent('MED/010'));
    await expect(page.locator('body')).toContainText('Scheda articolo letta dal database');
    await page.locator('#btnModifica').click();
  }
  await pc[0].page.locator('#descr').fill('Medaglia San Benedetto – modificata da SMM');
  await pc[1].page.locator('#descr').fill('Medaglia San Benedetto – modificata da Firenze');
  await pc[0].page.locator('#btnSalva').click();
  await expect(pc[0].page.locator('body')).toContainText('salvato');
  await pc[1].page.locator('#btnSalva').click();
  await expect(pc[1].page.locator('body')).toContainText(/cambiata da|un altro computer/);
  const descr = (await db.query(`select descrizione from articoli where codice = 'MED/010'`)).rows[0].descrizione;
  expect(descr).toBe('Medaglia San Benedetto – modificata da SMM');
  const reg = (await db.query(`select email, attivita from registro_attivita where tabella = 'articoli' and attivita like 'Modifica articolo%' order by id desc limit 1`)).rows[0];
  expect(reg.email).toBe('oper.smm@prova.test');
  await chiudi(pc); await db.end();
});

test('stessa consegna: due persone del Magazzino Centrale preparano insieme lo stesso trasferimento dagli inevasi → parte una volta sola', async ({ browser }) => {
  const db = await dbLocale();
  // Firenze ordina 3 rosari al Magazzino Centrale; il MC chiude l'ordine senza mandare niente (restano 3 negli inevasi), poi arrivano i rosari
  const fi = await comeUtente('oper.fi@prova.test'), mc = await comeUtente('resp.mc@prova.test');
  const salva = (c, mov, righe) => rpc(c, 'salva_movimento', [null, { stato: 'Definitivo', data_movimento: oggi(), ...mov }, righe], ['bigint', 'jsonb', 'jsonb']);
  const ord = await salva(fi, { tipo: 'ordine_fornitore', sede_id: 'cal-firenze', fornitore_id: 'f0000000-0000-4000-a000-000000000009' }, [{ articolo_id: ART(9), quantita: 3, quantita_ordinata: 3, prezzo: 4 }]);
  await rpc(mc, 'evadi_ordini_senza_trasferimento', [[ord]], ['bigint[]']);
  await salva(mc, { tipo: 'carico_fornitore', sede_id: MC, fornitore_id: 'f0000000-0000-4000-a000-000000000003', numero_documento: 'ROS-1' }, [{ articolo_id: ART(9), quantita: 10, prezzo: 4 }]);
  const riga = (await db.query('select id from movimenti_righe where movimento_id = $1', [ord])).rows[0].id;
  await fi.end(); await mc.end();
  const pc = await computer(browser, [['resp.mc@prova.test', 'Magazzino Centrale'], ['admin@prova.test', 'Magazzino Centrale']]);
  for (const { page } of pc) {
    await page.goto(`/trasferimento.html?nuovo=1&righe=${riga}`);
    await expect(page.locator('body')).toContainText('A.B-C_1');
    await expect(page.locator('#btnSalva')).toBeVisible();
  }
  await Promise.all(pc.map(({ page }) => page.locator('#btnSalva').click()));
  await expect.poll(async () => giacenza(db, MC, ART(9)), { timeout: 15000 }).toBe(7);
  await pc[0].page.waitForTimeout(2500);
  const mandati = Number((await db.query(`select coalesce(sum(r.quantita), 0) q from movimenti_righe r join movimenti m on m.id = r.movimento_id
    where m.tipo = 'trasferimento_a_filiale' and m.stato in ('Definitivo', 'Evaso') and r.ordine_riga_id = $1`, [riga])).rows[0].q);
  expect(mandati).toBe(3);
  expect(await giacenza(db, MC, ART(9))).toBe(7);
  const testi = (await Promise.all(pc.map(({ page }) => page.locator('body').innerText()))).join('\n');
  expect(testi).toMatch(/già mandato|un altro computer/);
  await chiudi(pc); await db.end();
});

test('utente bloccato: anche con la pagina aperta non riesce a salvare niente', async ({ browser }) => {
  const db = await dbLocale();
  const [x] = await computer(browser, [['bloccato@prova.test', 'CAL SMM Roma']]);
  await x.page.goto('/diminuzione.html?nuovo=1');
  await expect(x.page.locator('.avviso-accesso')).toBeVisible();
  // prova a scrivere direttamente nel database con la sua sessione (come farebbe uno smaliziato dalla console)
  const esito = await x.page.evaluate(async () => {
    const db = await window.dbPronto;
    const r = await db.rpc('salva_movimento', { p_id: null, p_mov: { tipo: 'diminuzione_giacenza', stato: 'Definitivo', sede_id: 'cal-smm-roma', motivo: 'Rotta' },
      p_righe: [{ articolo_id: 'b0000000-0000-4000-a000-000000000010', quantita: 1, prezzo: 1 }] });
    const ins = await db.from('movimenti').insert({ tipo: 'diminuzione_giacenza', stato: 'Definitivo', sede_id: 'cal-smm-roma' });
    return { rpc: r.error && r.error.message, insert: ins.error && ins.error.message };
  });
  expect(esito.rpc).toMatch(/autorizzat/i);
  expect(esito.insert).toBeTruthy();
  expect(await giacenza(db, SMM, ART(10))).toBe(25);
  await chiudi([x]); await db.end();
});
