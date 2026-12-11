// Strumenti comuni delle prove Playwright: accesso con un utente di prova (senza email), scelta della sede, blocco del database vero.
import { expect } from '@playwright/test';
import pg from 'pg';
import { LOCALE, PRODUZIONE } from '../support/sicurezza.js';

export const PASSWORD = 'Prova-2026!';                         // solo per il Supabase locale (supabase/seed.sql)
export const ART = (n) => `b0000000-0000-4000-a000-0000000000${String(n).padStart(2, '0')}`;

/** Sessione di un utente di prova presa dal Supabase locale (come dopo il link via email). */
export async function sessione(email) {
  const r = await fetch(`${LOCALE.url}/auth/v1/token?grant_type=password`, { method: 'POST',
    headers: { apikey: LOCALE.anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
  const s = await r.json();
  if (!s.access_token) throw new Error(`Accesso di prova non riuscito per ${email}: ${JSON.stringify(s)}`);
  return s;
}

/** Apre il gestionale già entrato come `email`, con la sede di lavoro `sede` (nome). Ogni richiesta al database vero fa fallire la prova. */
export async function entra(page, email, sede = 'CAL SMM Roma') {
  await page.route(new RegExp(PRODUZIONE), (route) => { throw new Error('REGOLA ZERO: la pagina ha chiamato il database vero ' + route.request().url()); });
  const s = email ? await sessione(email) : null;
  await page.addInitScript(([chiave, sess, sedeNome]) => {
    if (sess && !sessionStorage.getItem('provaIniziata')) { localStorage.setItem(chiave, JSON.stringify(sess)); sessionStorage.setItem('provaIniziata', '1'); }
    if (sedeNome) { sessionStorage.setItem('sede', sedeNome); localStorage.setItem('ultimaSede', sedeNome); }
  }, ['sb-127-auth-token', s, sede]);
  page.on('dialog', (d) => d.accept());
  return page;
}

/** Collegamento diretto al Postgres locale (solo per preparare dati e controllare i risultati). */
export async function dbLocale() { const c = new pg.Client({ connectionString: LOCALE.db }); await c.connect(); return c; }
/** Come un utente del sito, ma da Node (per preparare movimenti con le stesse funzioni e regole delle pagine). */
export async function comeUtente(email) {
  const c = await dbLocale();
  await c.query('set role authenticated');
  await c.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ email, role: 'authenticated' })]);
  return c;
}
export const rpc = async (c, nome, args, tipi) => (await c.query(`select ${nome}(${args.map((_, i) => `$${i + 1}::${tipi[i]}`).join(', ')}) v`,
  args.map((a, i) => tipi[i] === 'jsonb' ? JSON.stringify(a) : a))).rows[0].v;
export const oggi = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
export async function giacenza(c, sede, articolo) {
  const r = await c.query('select quantita from giacenze where sede_id = $1 and articolo_id = $2', [sede, articolo]);
  return r.rows.length ? Number(r.rows[0].quantita) : 0;
}
export async function pagina(page, url) { await page.goto(url); await expect(page.locator('body')).toBeVisible(); }

/** Dati per "Esamina una consegna": inevasi di SMM (3 Q11/03) e Firenze (2 Q11/03), consegne BOL-777 (Editrice) e X/42 (Ceramiche).
 *  Si fa una volta sola anche se più file la chiedono. */
export async function preparaConsegne() {
  const mc = await comeUtente('resp.mc@prova.test'), fi = await comeUtente('oper.fi@prova.test');
  try {
    if ((await mc.query(`select 1 from movimenti where numero_documento = 'BOL-777'`)).rows.length) return;
    const salva = (c, mov, righe) => rpc(c, 'salva_movimento', [null, { stato: 'Definitivo', data_movimento: oggi(), ...mov }, righe], ['bigint', 'jsonb', 'jsonb']);
    // SMM aveva ordinato al Magazzino Centrale (dati finti, ordine #11): Q11/03 ×5, F06P1 AV ×20, ICO/001 ×1.
    // Il MC manda tutte le candele e 2 messali: restano negli inevasi 3 Q11/03 e 1 ICO/001; l'icona poi si cancella.
    await rpc(mc, 'salva_movimento_ed_evadi', [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: 'magazzino-centrale', sede_altra_id: 'cal-smm-roma', data_movimento: oggi() },
      [{ articolo_id: ART(6), quantita: 20, prezzo: 2, ordine_riga_id: 1102 }, { articolo_id: ART(4), quantita: 2, prezzo: 10.5, ordine_riga_id: 1101 }], [11]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
    await rpc(mc, 'annulla_inevaso', [1103, 1, 'Fuori catalogo'], ['bigint', 'numeric', 'text']);
    // Firenze ordina 2 Q11/03 al MC, che chiude l'ordine senza mandare niente: restano 2 negli inevasi
    const ordFi = await salva(fi, { tipo: 'ordine_fornitore', sede_id: 'cal-firenze', fornitore_id: 'f0000000-0000-4000-a000-000000000009' }, [{ articolo_id: ART(4), quantita: 2, quantita_ordinata: 2, prezzo: 10.5 }]);
    await rpc(mc, 'evadi_ordini_senza_trasferimento', [[ordFi]], ['bigint[]']);
    // Arrivano due consegne al MC: Editrice (bolla BOL-777: 10 Q11/03 e 4 Q1103) e Ceramiche (bolla X/42: 3 CER/001)
    await salva(mc, { tipo: 'carico_fornitore', sede_id: 'magazzino-centrale', fornitore_id: 'f0000000-0000-4000-a000-000000000002', numero_documento: 'BOL-777' },
      [{ articolo_id: ART(4), quantita: 10, prezzo: 10.5 }, { articolo_id: ART(5), quantita: 4, prezzo: 12 }]);
    await salva(mc, { tipo: 'carico_fornitore', sede_id: 'magazzino-centrale', fornitore_id: 'f0000000-0000-4000-a000-000000000001', numero_documento: 'X/42' }, [{ articolo_id: ART(1), quantita: 3, prezzo: 20 }]);
  } finally { await mc.end(); await fi.end(); }
}

/** Riporta il Supabase locale ai soli dati finti (ogni file di prove parte pulito, senza i dati lasciati dagli altri). */
export async function ripristina() {
  const { preparaLocale } = await import('../support/prepara-locale.mjs');
  await preparaLocale({ conDati: true, log: () => {} });
}

/** Barcode di un articolo in una sede (database/65: i barcode sono per sede). Accetta l'id o il codice. */
export async function bcSede(db, articolo, sede = 'cal-smm-roma') {
  const r = await db.query(`select barcode_sede(a.id, $2) as b from articoli a where a.id::text = $1 or a.codice = $1`, [String(articolo), sede]);
  return r.rows[0]?.b ?? null;
}
/** Come la copia fatta dal file 65: i barcode "di prima" (non serie 200) degli articoli con quel prefisso di codice entrano nell'elenco
 *  della sede e valgono lì (usato dalle prove che preparano articoli con barcode sbagliati/doppi). */
export async function daiBarcodeAllaSede(db, prefisso, sede = 'cal-smm-roma') {
  await db.query(`insert into articoli_sedi (articolo_id, sede_id) select id, $2 from articoli where codice like $1 || '%' on conflict do nothing`, [prefisso, sede]);
  await db.query(`insert into barcode_per_sede (articolo_id, sede_id, barcode, principale)
    select id, $2, barcode, true from articoli where codice like $1 || '%' and coalesce(barcode, '') <> '' and barcode !~ '^200\\d{10}$'
    on conflict do nothing`, [prefisso, sede]);
}
