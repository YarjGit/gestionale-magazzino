// Strumenti comuni delle prove. Tutto gira sul database temporaneo, con articoli e movimenti inventati.
import pg from 'pg';
import { randomUUID } from 'node:crypto';

export const SEDI = { smm: 'cal-smm-roma', mc: 'magazzino-centrale', fi: 'cal-firenze', mi: 'cal-milano', pa: 'cal-palermo', ba: 'cal-bari',
  ca: 'cal-cagliari', zu: 'cal-zugliano', ce: 'lab-ceramiche', lc: 'lab-cinisello', cf: 'lab-confezione', ls: 'lab-sede-centrale', li: 'libreria-caliendo',
  fl: 'negozio-flm', se: 'cal-sede-roma', es: 'cal-roma-estero', ci: 'cal-cinisello' };

/** Collegamento come un utente del sito: stessa mail nel "login" e ruolo authenticated (le regole di sicurezza valgono come online). */
export async function utente(url, email = 'admin@prova.test') {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query('set role authenticated');
  await c.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ email, role: 'authenticated' })]);
  c.email = email;
  return c;
}
/** Collegamento "di servizio" (superutente): serve solo a preparare i dati e a controllare i risultati, mai per le operazioni provate. */
export async function servizio(url) { const c = new pg.Client({ connectionString: url }); await c.connect(); return c; }

/** Chiama una funzione del database; i parametri json vanno indicati come 'jsonb'. Se il database rifiuta, lancia l'errore (con il suo messaggio). */
export async function rpc(c, nome, args = [], tipi = []) {
  const segnaposto = args.map((_, i) => `$${i + 1}${tipi[i] ? '::' + tipi[i] : ''}`).join(', ');
  const valori = args.map((a, i) => (tipi[i] === 'jsonb' ? JSON.stringify(a) : a));
  const r = await c.query(`select ${nome}(${segnaposto}) as v`, valori);
  return r.rows[0].v;
}
/** Restituisce il messaggio di errore del database (o null se è andata bene): serve per le prove "deve essere rifiutato". */
export async function errore(promessa) {
  try { await promessa; return null; } catch (e) { return e.message; }
}

let contatore = 0;
export const unico = (prefisso = 'T') => `${prefisso}${Date.now().toString(36).toUpperCase()}${(contatore++).toString(36).toUpperCase()}${Math.floor(Math.random() * 1e4)}`;

async function inserisci(c, tabella, dati, ritorna = 'id') {
  const colonne = Object.keys(dati);
  const r = await c.query(`insert into ${tabella} (${colonne.join(',')}) values (${colonne.map((_, i) => '$' + (i + 1)).join(',')}) returning ${ritorna}`, Object.values(dati));
  return r.rows[0];
}
export async function nuovoArticolo(c, extra = {}) {
  const dati = { id: randomUUID(), codice: unico('ART'), descrizione: 'Articolo di prova', costo_netto: 10, ...extra };
  await inserisci(c, 'articoli', dati);
  return { id: dati.id, codice: dati.codice };
}
export async function nuovoFornitore(c, extra = {}) {
  return (await inserisci(c, 'fornitori', { codice: unico('F'), ragione_sociale: 'Fornitore di prova', ...extra })).id;
}
export async function nuovoCliente(c, extra = {}) {
  return (await inserisci(c, 'clienti', { codice: unico('C'), nome: 'Cliente di prova', ...extra })).id;
}

export const OGGI = new Date().toLocaleDateString('sv-SE');   // data italiana (con toISOString dopo mezzanotte era ancora ieri)
/** Salva un movimento con salva_movimento. righe: [{ articolo_id, quantita, prezzo?, anno_acquisto?, ... }] */
export function salva(c, mov, righe, id = null) {
  return rpc(c, 'salva_movimento', [id, { stato: 'Definitivo', data_movimento: OGGI, ...mov }, righe.map(r => ({ prezzo: 10, ...r }))], ['bigint', 'jsonb', 'jsonb']);
}
export const carico = (c, sede, articolo, q, extra = {}, rigaExtra = {}) =>
  salva(c, { tipo: 'carico_fornitore', sede_id: sede, ...extra }, [{ articolo_id: articolo, quantita: q, ...rigaExtra }]);
export const vendita = (c, sede, righe, extra = {}) =>
  // _doppia_ok: nelle prove si fanno tante vendite nello stesso giorno; la regola "una giornata al giorno" si prova a parte (concorrenza.test.js)
  salva(c, { tipo: 'vendite_giornaliere', sede_id: sede, causale: unico('Vendita '), _doppia_ok: true, ...extra }, righe);

export async function giacenza(c, sede, articolo) {
  const r = await c.query('select quantita from giacenze where sede_id = $1 and articolo_id = $2', [sede, articolo]);
  return r.rows.length ? Number(r.rows[0].quantita) : 0;
}
/** La giacenza "a mano": somma algebrica dei movimenti, calcolata qui nel test (non con la vista del database) per confrontarla. */
export async function giacenzaAttesa(c, sede, articolo) {
  const segno = Object.fromEntries((await c.query('select codice, segno from tipi_movimento')).rows.map(r => [r.codice, r.segno]));
  const righe = (await c.query(`select m.tipo, m.stato, m.sede_id, m.sede_altra_id, m.ricevuto_il, r.quantita
    from movimenti_righe r join movimenti m on m.id = r.movimento_id
    where r.articolo_id = $1 and m.stato in ('Definitivo', 'Evaso')`, [articolo])).rows;
  let tot = 0;
  for (const r of righe) {
    if (r.sede_id === sede) tot += Number(r.quantita) * segno[r.tipo];
    if (r.tipo === 'trasferimento_a_filiale' && r.sede_altra_id === sede && r.ricevuto_il) tot += Number(r.quantita);
  }
  return Math.round(tot * 100) / 100;
}
export async function giacenzaPerAnno(c, sede, articolo) {
  const r = await c.query('select anno, quantita from giacenza_per_anno($1) where articolo_id = $2 order by anno', [sede, articolo]);
  return Object.fromEntries(r.rows.map(x => [x.anno, Number(x.quantita)]));
}
export async function stato(c, id) { return (await c.query('select stato from movimenti where id = $1', [id])).rows[0]?.stato; }

/** Toglie tutti i movimenti di una sede (o solo quelli dove è sede_id) nell'ordine che il database permette (46):
 *  prima gli inventari in corso (bloccano carichi e vendite), poi gli altri movimenti, per ultimi gli inventari confermati
 *  (non si eliminano finché dopo ci sono altri movimenti). */
export async function pulisciSede(c, sede, anche_in_arrivo = true) {
  const dove = anche_in_arrivo ? '(sede_id = $1 or sede_altra_id = $1)' : 'sede_id = $1';
  await c.query(`select set_config('gestionale.pulizia', '1', false)`);   // (63) pulizia voluta: ordini e merce collegata si cancellano insieme
  await c.query(`delete from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and ${dove}`, [sede]);
  await c.query(`delete from movimenti where tipo <> 'riallineamento' and ${dove}`, [sede]);
  const resto = (await c.query(`select id from movimenti where ${dove} order by data_movimento desc, id desc`, [sede])).rows;
  for (const r of resto) await c.query('delete from movimenti where id = $1', [r.id]);   // dal più recente
  await c.query(`select set_config('gestionale.pulizia', '', false)`);
}
