// Più computer insieme sulle pagine vere (chiesto dall'utente il 10/12/2026): 4 PC a CAL SMM e 2 al Magazzino Centrale,
// ognuno nel suo browser (contesti separati = computer diversi), Supabase locale con dati finti (mai il database vero).
//  1. i 4 PC di SMM preparano un ordine al Magazzino Centrale con la pistola e premono Salva nello stesso istante;
//  2. i 2 PC del Centrale trovano gli ordini in Dashboard; aprono insieme lo stesso ordine e premono Salva insieme
//     (parte una volta sola), poi si dividono gli altri;
//  3. 2 PC di SMM trovano la merce "da ricevere" in Dashboard e premono insieme "Conferma ricevuto" (entra una volta sola);
//  4. giacenze delle due sedi, stati degli ordini e inevasi (le candele CAN/002 non bastano per tutti).
import { test, expect } from '@playwright/test';
import { entra, dbLocale, giacenza, ART, ripristina } from './aiuto.mjs';

const SMM = 'cal-smm-roma', MC = 'magazzino-centrale';
const CENTRALE = 'f0000000-0000-4000-a000-000000000009';
test.beforeAll(ripristina);

async function computer(browser, utenti) {
  return Promise.all(utenti.map(async ([email, sede]) => {
    const ctx = await browser.newContext(); const page = await entra(await ctx.newPage(), email, sede);
    page.messaggi = [];                                                   // finestre di avviso viste da chi usa quel PC
    page.on('dialog', (d) => page.messaggi.push(d.message()));
    return { ctx, page, email };
  }));
}
const MESSAGGI = [];
const sceglieCentrale = async (p) => {
  await expect(async () => {
    await p.locator('#fornDettagli').fill('MAGAZZINO CENTRALE');
    await p.locator('#suggFornDett .sugg', { hasText: 'MAGAZZINO CENTRALE' }).first().click({ timeout: 2000 });
    await expect(p.locator('#fornDettagli')).toHaveValue(/MAGAZZINO CENTRALE/, { timeout: 1000 });
  }).toPass({ timeout: 20000 });
};
const apriArticoli = async (p) => {
  const t = p.locator('.scheda-tab[data-t="articoli"]'); if (await t.count()) await t.click();
  if (!(await p.locator('[data-cercariga]').count()) && await p.locator('#nuovaRiga').isVisible()) await p.locator('#nuovaRiga').click();
};
const spara = async (p, codice) => {
  if (!(await p.locator('[data-cercariga]').count())) await p.locator('#nuovaRiga').click();
  const c = p.locator('[data-cercariga]').last(); await c.fill(codice); await c.press('Enter');
};
const testo = async (pc) => (await Promise.all(pc.map(({ page }) => page.locator('body').innerText()))).join('\n');

// barcode dei dati finti: CAN/002 (6 pezzi al Centrale), MED/010 (40), OST/100 (30), CER/001 (15), F06 P1 AV (50)
// (non Q11/03: è già in attesa per l'ordine #11 dei dati finti e la pagina aprirebbe la finestra "Già in attesa")
const BC = { CAN: '2009900000125', MED: '2009900000149', OST: '2009900000088', CER: '2009900000019', F06: '2009900000071' };
const PIANI = [
  { CAN: 3, MED: 2 },
  { CAN: 3, OST: 4 },
  { CAN: 3, CER: 1, MED: 1 },
  { CAN: 3, F06: 2 },
];
const ID = { CAN: ART(12), MED: ART(14), OST: ART(8), CER: ART(1), F06: ART(7) };

test('4 PC di SMM ordinano al Centrale insieme → 2 PC del Centrale preparano → 2 PC di SMM ricevono insieme', async ({ browser }) => {
  test.setTimeout(300000);
  const db = await dbLocale();
  const prima = { smm: {}, mc: {} };
  for (const [k, a] of Object.entries(ID)) { prima.smm[k] = await giacenza(db, SMM, a); prima.mc[k] = await giacenza(db, MC, a); }
  const ultimo = Number((await db.query('select coalesce(max(id), 0) m from movimenti')).rows[0].m);

  // ---------- 1. quattro PC di SMM ----------
  const smm = await computer(browser, [['oper.smm@prova.test', 'CAL SMM Roma'], ['oper.smm2@prova.test', 'CAL SMM Roma'],
    ['admin@prova.test', 'CAL SMM Roma'], ['oper.smm@prova.test', 'CAL SMM Roma']]);
  await Promise.all(smm.map(async ({ page }, i) => {
    await page.goto('/ordine.html?nuovo=1');
    await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.length > 10), { timeout: 30000 }).toBe(true);
    await sceglieCentrale(page);
    await apriArticoli(page);
    for (const [k, n] of Object.entries(PIANI[i])) for (let j = 0; j < n; j++) await spara(page, BC[k]);
    await expect(page.locator('#righeArt')).toContainText('CAN/002');
  }));
  await Promise.all(smm.map(({ page }) => page.locator('#btnSalva').click()));          // Salva premuto insieme sui 4 PC
  await Promise.all(smm.map(({ page }) => expect(page).toHaveURL(/ordine\.html\?db=\d+/, { timeout: 30000 })));
  const ordini = smm.map(({ page }) => Number(new URL(page.url()).searchParams.get('db')));
  expect(new Set(ordini).size).toBe(4);
  for (const [i, o] of ordini.entries()) {
    expect((await db.query('select stato, sede_id, fornitore_id from movimenti where id = $1', [o])).rows[0]).toEqual({ stato: 'Definitivo', sede_id: SMM, fornitore_id: CENTRALE });
    const righe = (await db.query('select articolo_id, quantita::int q from movimenti_righe where movimento_id = $1', [o])).rows;
    expect(Object.fromEntries(righe.map((r) => [r.articolo_id, r.q]))).toEqual(Object.fromEntries(Object.entries(PIANI[i]).map(([k, n]) => [ID[k], n])));
  }
  for (const k of Object.keys(ID)) expect(await giacenza(db, MC, ID[k]), 'l\'ordine non muove la merce').toBe(prima.mc[k]);

  // ---------- 2. due PC del Centrale ----------
  const mc = await computer(browser, [['resp.mc@prova.test', 'Magazzino Centrale'], ['admin@prova.test', 'Magazzino Centrale']]);
  for (const { page } of mc) {
    await page.goto('/dashboard.html');
    for (const o of ordini) await expect(page.locator(`.card[onclick*="trasferimento.html?nuovo=1&ordine=${o}'"]`)).toContainText('Apri e prepara trasferimento', { timeout: 30000 });
  }
  // stesso ordine aperto sui due PC, Salva premuto insieme
  // Salva; se un altro PC ha appena preso l'ultima merce, l'operatore legge l'avviso, ricarica la pagina e salva di nuovo
  const salvaEAspetta = async (page, o) => {
    for (let volta = 0; volta < 3; volta++) {
      const visti = page.messaggi.length;
      await page.locator('#btnSalva').click();
      try { await expect.poll(async () => (await trasfDi(o)).length, { timeout: 15000 }).toBeGreaterThan(0); return; }
      catch { MESSAGGI.push({ ordine: o, avvisi: page.messaggi.slice(visti), toast: await page.locator('.toast').allInnerTexts().catch(() => []) }); await apri(page, o); }
    }
    throw new Error('trasferimento non salvato: ' + JSON.stringify(MESSAGGI));
  };
  const apri = async (page, o) => {
    await page.goto(`/trasferimento.html?nuovo=1&ordine=${o}`);
    await expect(page.locator('body')).toContainText('CAN/002', { timeout: 30000 });
    await expect(page.locator('#btnSalva')).toBeVisible();
  };
  await Promise.all(mc.map(({ page }) => apri(page, ordini[0])));
  await Promise.all(mc.map(({ page }) => page.locator('#btnSalva').click()));
  const trasfDi = async (o) => (await db.query(`select distinct m.id, m.stato, m.ricevuto_il from movimenti m join movimenti_righe r on r.movimento_id = m.id
    join movimenti_righe x on x.id = r.ordine_riga_id where m.tipo = 'trasferimento_a_filiale' and m.stato <> 'Annullato' and x.movimento_id = $1`, [o])).rows;
  await expect.poll(async () => (await trasfDi(ordini[0])).length, { timeout: 30000 }).toBe(1);
  await mc[0].page.waitForTimeout(3000);
  expect((await trasfDi(ordini[0])).length, 'lo stesso ordine parte una volta sola').toBe(1);
  expect(await testo(mc)).toMatch(/già mandato|un altro computer|già preparato|ricarica/i);
  // poi si dividono gli altri: il primo PC il 2° e il 4° ordine, il secondo il 3°
  await Promise.all([
    (async () => { for (const o of [ordini[1], ordini[3]]) { await apri(mc[0].page, o); await salvaEAspetta(mc[0].page, o); } })(),
    (async () => { await apri(mc[1].page, ordini[2]); await salvaEAspetta(mc[1].page, ordini[2]); })(),
  ]);
  for (const o of ordini) await expect.poll(async () => (await db.query('select stato from movimenti where id = $1', [o])).rows[0].stato, { timeout: 15000 }).toBe('Evaso');
  console.log('Avvisi visti dai PC del Centrale quando un altro aveva appena preso la merce:', JSON.stringify(MESSAGGI));
  // le candele: al Centrale ce n'erano 6, ordinate 12 → mandate 6, le altre 6 negli inevasi; mai sotto zero
  expect(await giacenza(db, MC, ID.CAN)).toBe(0);
  const inevCan = Number((await db.query('select coalesce(sum(residuo), 0) q from inevasi where ordine_id = any($1::bigint[]) and articolo_id = $2', [ordini, ID.CAN])).rows[0].q);
  expect(inevCan).toBe(12 - prima.mc.CAN);
  const trasf = [...new Set((await Promise.all(ordini.map(trasfDi))).flat().map((t) => Number(t.id)))];
  for (const t of trasf) expect((await db.query('select stato, ricevuto_il from movimenti where id = $1', [t])).rows[0]).toEqual({ stato: 'Definitivo', ricevuto_il: null });
  for (const k of Object.keys(ID)) expect(await giacenza(db, SMM, ID[k]), 'non ancora ricevuto').toBe(prima.smm[k]);

  // ---------- 3. due PC di SMM ricevono insieme ----------
  const ric = [smm[0], smm[1]];
  for (const { page } of ric) {
    await page.goto('/dashboard.html');
    for (const t of trasf) await expect(page.locator(`#arrivi .card[onclick*="trasferimento.html?db=${t}'"]`)).toContainText('Apri e conferma ricevuto', { timeout: 30000 });
  }
  for (const t of trasf) {
    await Promise.all(ric.map(async ({ page }) => { await page.goto(`/trasferimento.html?db=${t}`); await expect(page.locator('#btnConferma')).toBeVisible({ timeout: 30000 }); }));
    await Promise.all(ric.map(({ page }) => page.locator('#btnConferma').click()));     // "Conferma ricevuto" premuto insieme
    await expect.poll(async () => (await db.query('select ricevuto_il from movimenti where id = $1', [t])).rows[0].ricevuto_il, { timeout: 30000 }).not.toBeNull();
  }
  await ric[0].page.waitForTimeout(2000);

  // ---------- 4. giacenze, inevasi, Dashboard ----------
  const ordinato = {}; PIANI.forEach((p) => Object.entries(p).forEach(([k, n]) => { ordinato[k] = (ordinato[k] || 0) + n; }));
  for (const k of Object.keys(ID)) {
    const mandato = k === 'CAN' ? prima.mc.CAN : ordinato[k];
    expect(await giacenza(db, SMM, ID[k]), `SMM ${k}: entrato una volta sola`).toBe(prima.smm[k] + mandato);
    expect(await giacenza(db, MC, ID[k]), `Centrale ${k}`).toBe(prima.mc[k] - mandato);
  }
  // ogni movimento nuovo ha come autore uno dei PC, nessun doppione di trasferimenti per lo stesso ordine
  const nuovi = (await db.query(`select tipo, count(*)::int n from movimenti where id > $1 group by tipo order by tipo`, [ultimo])).rows;
  expect(nuovi).toEqual([{ tipo: 'ordine_fornitore', n: 4 }, { tipo: 'trasferimento_a_filiale', n: trasf.length }]);
  expect(trasf.length).toBeLessThanOrEqual(4);
  await ric[0].page.goto('/dashboard.html');
  for (const t of trasf) await expect(ric[0].page.locator(`#arrivi .card[onclick*="trasferimento.html?db=${t}'"]`)).toHaveCount(0);
  // le candele che mancano restano "in attesa" per SMM (riquadro Ordini alle sedi / INEVASI IN ATTESA)
  const attesa = (await db.query('select sum(residuo)::int q from inevasi where sede_richiedente = $1 and articolo_id = $2 and ordine_id = any($3::bigint[])', [SMM, ID.CAN, ordini])).rows[0].q;
  expect(attesa).toBe(12 - prima.mc.CAN);
  await Promise.all([...smm, ...mc].map((x) => x.ctx.close()));
  await db.end();
});
