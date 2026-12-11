// Salvataggi sicuri nel prototipo (11/12/2026, database/70): Supabase LOCALE con i dati finti, mai il database vero.
// 1) copia di sicurezza sul computer: i pezzi sparati in un inventario restano anche ricaricando la pagina;
// 2) risposta del server persa (il salvataggio arriva ma la pagina non lo sa): messaggio in italiano, ripremendo Salva
//    il movimento NON si registra due volte (codice di invio);
// 3) server irraggiungibile: messaggio in italiano, niente salvato; ripremendo quando torna si salva una volta sola;
// 4) fornitore nuovo con le sue sedi in un solo salvataggio (salva_fornitore), anche ripremendo dopo una risposta persa.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, ripristina } from './aiuto.mjs';

const SMM = 'cal-smm-roma';
const LIB = '2009900000101';   // LIB%50 (dati finti)
test.beforeEach(ripristina);
test.afterAll(ripristina);

const toast = (page) => page.locator('.toast').last();
const inventariInCorso = async (db) => (await db.query(`select count(*)::int n from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id = $1`, [SMM])).rows[0].n;
/** La richiesta arriva al server (che salva), ma la risposta alla pagina si perde: come un blocco della rete al momento sbagliato. */
const rispostaPersa = (page, rpc) => page.route(`**/rest/v1/rpc/${rpc}`, async (route) => { await route.fetch(); await route.abort('failed'); }, { times: 1 });
/** La richiesta non arriva proprio al server (rete o database fermi). */
const serverGiu = (page, rpc) => page.route(`**/rest/v1/rpc/${rpc}`, (route) => route.abort('failed'), { times: 1 });

async function apriInventarioConPezzi(page, pezzi) {
  await page.goto('/riallineamento.html?nuovo=1');
  await page.locator('[data-ambito="parte"]').click();
  await expect.poll(() => page.evaluate((b) => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.barcode === b), LIB), { timeout: 20000 }).toBe(true);
  for (let i = 0; i < pezzi; i++) { await page.locator('#spara').fill(LIB); await page.locator('#spara').press('Enter'); }
  await expect(page.locator('#righeContati')).toContainText('LIB%50');
}

test('inventario: la copia sul computer resta ricaricando; risposta persa → messaggio in italiano e nessun doppione ripremendo Salva', async ({ page }) => {
  const db = await dbLocale();
  const msgs = [];
  page.on('dialog', (d) => msgs.push(d.message()));
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await apriInventarioConPezzi(page, 3);
  await page.waitForTimeout(2500);                                     // la copia si fa ogni secondo e mezzo
  expect(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('gestionale.bozza:riallineamento.html')))).toBe(true);
  await page.reload();
  await expect.poll(() => msgs.join('\n'), { timeout: 20000 }).toMatch(/lavoro NON ancora salvato/);
  await expect(page.locator('#righeContati')).toContainText('LIB%50');   // recuperato (la domanda ha avuto risposta Sì)
  await expect(page.getByRole('row', { name: /LIB%50/ }).getByRole('textbox')).toHaveValue('3');   // con i suoi 3 pezzi

  await rispostaPersa(page, 'salva_movimento');
  await page.locator('#btnSalva').click();
  await expect(toast(page)).toContainText('Il server non risponde', { timeout: 20000 });
  expect(await inventariInCorso(db)).toBe(1);                          // il server l'ha salvato davvero
  await page.locator('#btnSalva').click();                             // l'utente ripreme Salva
  await expect(toast(page)).toContainText('era già arrivato al server', { timeout: 20000 });
  expect(await inventariInCorso(db)).toBe(1);                          // nessun doppione
  const righe = (await db.query(`select coalesce(sum(r.quantita_contata), 0)::int n from movimenti_righe r join movimenti m on m.id = r.movimento_id
    where m.tipo = 'riallineamento' and m.stato = 'Provvisorio' and m.sede_id = $1`, [SMM])).rows[0].n;
  expect(righe).toBe(3);
  await db.end();
});

test('server irraggiungibile: messaggio in italiano, niente salvato; ripremendo si salva una volta e la copia sul computer si cancella', async ({ page }) => {
  const db = await dbLocale();
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await apriInventarioConPezzi(page, 2);
  await serverGiu(page, 'salva_movimento');
  await page.locator('#btnSalva').click();
  await expect(toast(page)).toContainText("Il server non risponde: prima di riprovare controlla l'elenco", { timeout: 20000 });
  expect(await inventariInCorso(db)).toBe(0);
  await page.locator('#btnSalva').click();
  await expect(page).toHaveURL(/riallineamento\.html\?db=\d+/, { timeout: 20000 });
  expect(await inventariInCorso(db)).toBe(1);
  await page.waitForTimeout(2000);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('gestionale.bozza:riallineamento.html|nuovo')).length)).toBe(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('gestionale.invio:')).length)).toBe(0);
  await db.end();
});

test('fornitore nuovo: fornitore e sede in un solo salvataggio; risposta persa e Salva ripremuto → un solo fornitore, con la sua sede', async ({ page }) => {
  const db = await dbLocale();
  const nome = 'FORNITORE SALVATAGGIO SICURO ' + Date.now();
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto('/fornitore.html?nuovo=1');
  await page.locator('#fNome').fill(nome);
  await expect(page.locator('#sediForn input:checked')).not.toHaveCount(0);
  await rispostaPersa(page, 'salva_fornitore');
  await page.locator('#btnSalva').click();
  await expect(toast(page)).toContainText('Il server non risponde', { timeout: 20000 });
  await page.locator('#btnSalva').click();
  await expect(toast(page)).toContainText('salvato', { timeout: 20000 });
  const f = (await db.query(`select f.id, (select count(*)::int from fornitori_sedi s where s.fornitore_id = f.id) sedi,
    (select count(*)::int from fornitori_sedi s where s.fornitore_id = f.id and s.sede_id = $2) smm from fornitori f where upper(ragione_sociale) = upper($1)`, [nome, SMM])).rows;
  expect(f.length).toBe(1);
  expect(f[0].smm).toBe(1);
  await db.end();
});
