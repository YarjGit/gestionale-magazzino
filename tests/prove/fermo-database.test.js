// Database fermo e riavviato (Supabase LOCALE su Docker): cosa succede ai salvataggi in sospeso?
// Gira SOLO con:  $env:DB='locale'; $env:FERMO_DOCKER='1'; npx vitest run prove/fermo-database.test.js
// (ferma e riavvia il contenitore Docker supabase_db_gestionale-magazzino, porta 54322: MAI il database vero).
// Le richieste passano da PostgREST (http://127.0.0.1:54321/rest/v1/…) con il token di un utente di prova, come fanno le pagine.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { LOCALE, soloLocale } from '../support/sicurezza.js';
import { utente, servizio, salva, carico, giacenza, giacenzaAttesa, nuovoArticolo, nuovoFornitore, unico, OGGI, SEDI, pulisciSede } from '../support/helpers.js';

const ATTIVA = process.env.DB === 'locale' && process.env.FERMO_DOCKER === '1';
const CONTENITORE = 'supabase_db_gestionale-magazzino';
const PASSWORD_PROVA = 'Prova-2026!';   // utenti finti del Supabase locale (supabase/seed.sql, tests/e2e/aiuto.mjs)
const SMM = SEDI.smm, MC = SEDI.mc;
const R = { quando: new Date().toISOString(), scenari: [] };
let token, url;

const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8' }).trim();
const pausa = (ms) => new Promise(r => setTimeout(r, ms));

async function rest(percorso, corpo, { timeout = 8000, metodo = 'POST', prefer } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(`${LOCALE.url}/rest/v1/${percorso}`, { method: metodo, signal: ctl.signal, body: corpo ? JSON.stringify(corpo) : undefined,
      headers: { apikey: LOCALE.anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) } });
    const testo = await r.text(); let j; try { j = JSON.parse(testo); } catch { j = testo; }
    return { stato: r.status, codice: j?.code ?? null, corpo: j };
  } catch (e) { return { stato: 0, codice: e.name === 'AbortError' ? 'TIMEOUT (nessuna risposta)' : (e.cause?.code ?? e.message) }; }
  finally { clearTimeout(t); }
}
const salvaRest = (mov, righe) => rest('rpc/salva_movimento', { p_id: null, p_mov: { stato: 'Definitivo', data_movimento: OGGI, ...mov }, p_righe: righe.map(r => ({ prezzo: 10, ...r })) });

/** Accesso dell'utente di prova (come il link via email); annota i tentativi falliti (dopo un riavvio l'accesso può fallire per un po'). */
async function accedi() {
  const errori = [], inizio = Date.now();
  for (;;) {
    const r = await fetch(`${LOCALE.url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: LOCALE.anon, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@prova.test', password: PASSWORD_PROVA }) }).catch(e => ({ status: 0, json: async () => ({ msg: e.message }) }));
    const j = await r.json().catch(() => ({}));
    if (j.access_token) { token = j.access_token; return { tentativi_falliti: errori.length, errori: [...new Set(errori)], ms: Date.now() - inizio }; }
    errori.push(`${r.status} ${j.msg ?? j.error_description ?? ''}`.trim());
    if (Date.now() - inizio > 60000) throw new Error('Accesso di prova non riuscito per admin@prova.test: ' + errori.at(-1));
    await pausa(300);
  }
}
/** Aspetta che il database risponda di nuovo e che PostgREST torni a servire le funzioni; annota le risposte viste nell'attesa. */
async function aspettaRipartenza() {
  const inizio = Date.now(), risposte = [];
  for (;;) {
    try { const c = new pg.Client({ connectionString: url }); await c.connect(); await c.query('select 1'); await c.end(); break; }
    catch { if (Date.now() - inizio > 120000) throw new Error('Il database locale non è ripartito in 2 minuti'); await pausa(500); }
  }
  const db_pronto = Date.now() - inizio;
  for (;;) {
    const r = await rest('rpc/e_autorizzato', {}, { timeout: 3000 });
    const voce = `${r.stato} ${r.codice ?? ''}`.trim();
    if (risposte.at(-1)?.risposta !== voce) risposte.push({ dopo_ms: Date.now() - inizio, risposta: voce });
    if (r.stato === 200) break;
    if (Date.now() - inizio > 120000) throw new Error('PostgREST non è tornato a rispondere: ' + voce);
    await pausa(300);
  }
  const rest_pronto = Date.now() - inizio;
  const accesso = await accedi();
  return { db_pronto_ms: db_pronto, rest_pronto_ms: rest_pronto, risposte_durante_la_ripartenza: risposte, accesso_dopo_il_riavvio: accesso };
}
async function fermaDb() { docker('stop', '-t', '5', CONTENITORE); }
async function avviaDb() { docker('start', CONTENITORE); return aspettaRipartenza(); }

/** Controlli dopo il riavvio: nessun movimento senza righe, giacenze = somma dei movimenti, quanti movimenti con quella causale. */
async function controlli(s, articoli, causali) {
  const vuoti = (await s.query(`select id, tipo from movimenti m where stato <> 'Annullato' and not exists (select 1 from movimenti_righe r where r.movimento_id = m.id)`)).rows;
  const giac = [];
  for (const [sede, a] of articoli) giac.push({ sede, articolo: a, giacenza: await giacenza(s, sede, a), attesa: await giacenzaAttesa(s, sede, a) });
  const conteggi = {};
  for (const c of causali) conteggi[c] = (await s.query('select count(*)::int n from movimenti where causale = $1', [c])).rows[0].n;
  return { movimenti_senza_righe: vuoti, giacenze_disallineate: giac.filter(g => g.giacenza !== g.attesa), conteggi };
}

describe.skipIf(!ATTIVA)('Database fermo e riavviato (Supabase locale su Docker)', () => {
  let a, b, forn;
  beforeAll(async () => {
    url = soloLocale(inject('dbUrl'), 'database delle prove');
    // il contenitore deve essere quello del Supabase LOCALE, pubblicato sulla porta 54322 del PC
    const porte = docker('inspect', '-f', '{{json .NetworkSettings.Ports}}', CONTENITORE);
    if (!/"HostPort":"54322"/.test(porte) || !/:54322\//.test(url)) throw new Error('Il contenitore ' + CONTENITORE + ' non è il database locale sulla porta 54322: prova fermata');
    R.accesso_iniziale = await accedi();
    const s = await servizio(url), u = await utente(url);
    for (const sede of [SMM, MC]) await pulisciSede(s, sede);
    [a, b] = [await nuovoArticolo(s), await nuovoArticolo(s)];
    forn = await nuovoFornitore(s);
    await carico(u, SMM, a.id, 20); await carico(u, SMM, b.id, 20); await carico(u, MC, a.id, 20);
    await u.end(); await s.end();
  });
  afterAll(async () => {
    // il database deve restare acceso anche se una prova si è fermata a metà
    try { if (!/true/.test(docker('inspect', '-f', '{{.State.Running}}', CONTENITORE))) await avviaDb(); } catch { /* segnalato dalle prove */ }
    try { docker('unpause', CONTENITORE); } catch { /* non era in pausa */ }
    try { const s = await servizio(url); for (const sede of [SMM, MC]) await pulisciSede(s, sede); await s.end(); } catch { /* il locale viene comunque ricaricato a fine giro */ }
    fs.writeFileSync(new URL('../rapporto-fermo-database.json', import.meta.url), JSON.stringify(R, null, 2));
  });

  test('1) database bloccato (pausa) mentre si salva: la pagina non riceve risposta; cosa succede ripremendo Salva (carico e vendita)', async () => {
    const cauC = unico('Carico in pausa '), cauV = unico('Vendita in pausa ');
    const car = () => salvaRest({ tipo: 'carico_fornitore', sede_id: SMM, causale: cauC }, [{ articolo_id: a.id, quantita: 4 }, { articolo_id: b.id, quantita: 1 }]);
    // vendita vera: senza _doppia_ok vale la regola "una giornata al giorno"
    const vend = () => salvaRest({ tipo: 'vendite_giornaliere', sede_id: SMM, causale: cauV }, [{ articolo_id: a.id, quantita: 1 }, { articolo_id: b.id, quantita: 2 }]);
    docker('pause', CONTENITORE);
    let duranteC, duranteV;
    try { [duranteC, duranteV] = await Promise.all([car(), vend()]); } finally { docker('unpause', CONTENITORE); }
    const ripartenza = await aspettaRipartenza();
    await pausa(1500);
    const s = await servizio(url);
    const dopoSblocco = await controlli(s, [[SMM, a.id], [SMM, b.id]], [cauC, cauV]);
    const riprovaC = await car(), riprovaV = await vend();     // l'utente vede l'errore e ripreme Salva
    const dopoRiprova = await controlli(s, [[SMM, a.id], [SMM, b.id]], [cauC, cauV]);
    await s.end();
    const sc = { scenario: 'Pausa del database durante il salvataggio di un carico e di una vendita (CAL SMM)', risposta_alla_pagina: { carico: duranteC, vendita: duranteV }, ripartenza,
      salvati_da_soli_dopo_lo_sblocco: dopoSblocco.conteggi,
      riprova: { carico: `${riprovaC.stato} ${riprovaC.codice ?? ''}`, vendita: `${riprovaV.stato} ${String(riprovaV.corpo?.message ?? riprovaV.codice ?? '').slice(0, 60)}` },
      dopo_la_riprova: dopoRiprova };
    sc.carico_doppio = dopoRiprova.conteggi[cauC] > 1;
    sc.vendita_doppia = dopoRiprova.conteggi[cauV] > 1;
    R.scenari.push(sc);
    expect(duranteC.stato === 200 || duranteV.stato === 200, 'durante la pausa la pagina non può avere avuto la conferma').toBe(false);
    expect(dopoRiprova.movimenti_senza_righe).toEqual([]);
    expect(dopoRiprova.giacenze_disallineate).toEqual([]);
    expect(dopoSblocco.conteggi[cauC]).toBeLessThanOrEqual(1);
    expect(dopoRiprova.conteggi[cauV]).toBeLessThanOrEqual(1);   // la seconda giornata dello stesso giorno è rifiutata
  });

  test('2) database fermato con operazioni a metà (transazioni aperte) e salvataggi mandati mentre è spento: al riavvio niente a metà', async () => {
    const C = { carico: unico('Carico in sospeso '), vendita: unico('Vendita in sospeso '), trasf: unico('Trasferimento in sospeso '), ordine: unico('Ordine in sospeso '), spento: unico('Carico a DB spento ') };
    // articoli diversi per ogni salvataggio a metà: con gli stessi articoli il secondo aspetterebbe il lucchetto del primo
    const s0 = await servizio(url), u0 = await utente(url);
    const [c1, c2, v1, t1, o1] = [await nuovoArticolo(s0), await nuovoArticolo(s0), await nuovoArticolo(s0), await nuovoArticolo(s0), await nuovoArticolo(s0)];
    await carico(u0, SMM, v1.id, 10); await carico(u0, MC, t1.id, 10);
    await u0.end();
    const ARTICOLI = [[SMM, c1.id], [SMM, c2.id], [SMM, v1.id], [MC, t1.id], [SMM, t1.id], [SMM, o1.id], [SMM, a.id]];
    const giacenzePrima = [];
    for (const [sede, art] of ARTICOLI) giacenzePrima.push(await giacenza(s0, sede, art));
    await s0.end();
    // quattro computer a metà salvataggio: la funzione ha già scritto testata e righe, ma la transazione non è ancora chiusa
    const pc = [];
    const aMeta = [
      (c) => salva(c, { tipo: 'carico_fornitore', sede_id: SMM, causale: C.carico }, [{ articolo_id: c1.id, quantita: 5 }, { articolo_id: c2.id, quantita: 5 }]),
      (c) => salva(c, { tipo: 'vendite_giornaliere', sede_id: SMM, causale: C.vendita, _doppia_ok: true }, [{ articolo_id: v1.id, quantita: 2 }]),
      (c) => salva(c, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM, causale: C.trasf }, [{ articolo_id: t1.id, quantita: 3, etichette: 3 }]),
      (c) => salva(c, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: forn, causale: C.ordine }, [{ articolo_id: o1.id, quantita: 4 }])
    ];
    for (const op of aMeta) {
      const c = await utente(url); c.on('error', () => {});
      await c.query('begin'); await op(c); pc.push(c);
    }
    await fermaDb();
    const mentreSpento = await salvaRest({ tipo: 'carico_fornitore', sede_id: SMM, causale: C.spento }, [{ articolo_id: a.id, quantita: 1 }]);
    const ripartenza = await avviaDb();
    for (const c of pc) await c.end().catch(() => {});
    const s = await servizio(url);
    const dopo = await controlli(s, ARTICOLI, Object.values(C));
    const giacenzeDopo = [];
    for (const [sede, art] of ARTICOLI) giacenzeDopo.push(await giacenza(s, sede, art));
    const giacenzeUguali = JSON.stringify(giacenzeDopo) === JSON.stringify(giacenzePrima);
    // l'utente rifà il carico che non era passato: entra una volta sola
    const rifatto = await salvaRest({ tipo: 'carico_fornitore', sede_id: SMM, causale: C.spento }, [{ articolo_id: a.id, quantita: 1 }]);
    const dopoRifatto = await controlli(s, [[SMM, a.id]], [C.spento]);
    await s.end();
    R.scenari.push({ scenario: 'Database fermato (docker stop) con 4 salvataggi a metà + 1 salvataggio mandato a database spento', risposta_a_database_spento: mentreSpento,
      ripartenza, movimenti_rimasti_dopo_il_riavvio: dopo.conteggi, movimenti_senza_righe: dopo.movimenti_senza_righe, giacenze_disallineate: dopo.giacenze_disallineate,
      recuperati_da_soli: Object.values(dopo.conteggi).reduce((x, y) => x + y, 0), rifatto_dall_utente: { stato: rifatto.stato, conteggio: dopoRifatto.conteggi[C.spento] }, giacenzeUguali });
    expect(mentreSpento.stato === 200).toBe(false);
    expect(Object.values(dopo.conteggi)).toEqual([0, 0, 0, 0, 0]);   // niente salvato a metà (e niente "recuperato": non c'è una coda)
    expect(dopo.movimenti_senza_righe).toEqual([]);
    expect(dopo.giacenze_disallineate).toEqual([]);
    expect(giacenzeUguali).toBe(true);
    expect(rifatto.stato).toBe(200);
    expect(dopoRifatto.conteggi[C.spento]).toBe(1);
  });

  test('3) salvataggi del prototipo fatti in più richieste (fornitore + sedi, articolo + elenco sede): database fermato tra una richiesta e l\'altra', async () => {
    const nomeF = unico('Fornitore a metà '), codA = unico('ARTMETA');
    // come fornitore.html: 1) insert in fornitori  2) upsert in fornitori_sedi
    const f1 = await rest('fornitori?select=id', { codice: unico('F'), ragione_sociale: nomeF }, { prefer: 'return=representation' });
    // come articolo.html: 1) salva_articolo  2) articolo_in_sede
    const a1 = await rest('rpc/salva_articolo', { p_id: null, p_dati: { codice: codA, descrizione: 'Articolo a metà', costo_netto: 3 } });
    await fermaDb();
    const idF = Array.isArray(f1.corpo) ? f1.corpo[0]?.id : null;
    const f2 = await rest('fornitori_sedi', [{ fornitore_id: idF, sede_id: SMM }]);
    const a2 = await rest('rpc/articolo_in_sede', { p_articolo: a1.corpo, p_sede: SMM });
    const ripartenza = await avviaDb();
    const s = await servizio(url);
    const forn = (await s.query('select f.id, (select count(*)::int from fornitori_sedi fs where fs.fornitore_id = f.id) sedi from fornitori f where ragione_sociale = $1', [nomeF])).rows[0];
    const art = (await s.query('select a.id, exists(select 1 from articoli_sedi x where x.articolo_id = a.id and x.sede_id = $2) in_sede from articoli a where codice = $1', [codA, SMM])).rows[0];
    await s.end();
    R.scenari.push({ scenario: 'Vecchio modo del prototipo (prima del 70): salvataggi in due richieste, database fermato in mezzo', ripartenza,
      fornitore: { prima_richiesta: f1.stato, seconda_richiesta: `${f2.stato} ${f2.codice ?? ''}`, esiste: !!forn, sedi_collegate: forn?.sedi ?? null },
      articolo: { prima_richiesta: a1.stato, seconda_richiesta: `${a2.stato} ${a2.codice ?? ''}`, esiste: !!art, nell_elenco_della_sede: art?.in_sede ?? null } });
    expect(f1.stato).toBe(201); expect(a1.stato).toBe(200);
    expect(f2.stato === 201 || f2.stato === 200).toBe(false);
  });

  test('4) CORRETTO (database/70): pausa durante il salvataggio, poi Salva ripremuto con lo stesso codice di invio → un solo carico, una sola vendita', async () => {
    const cauC = unico('Carico con codice '), cauV = unico('Vendita con codice ');
    const kC = randomUUID(), kV = randomUUID();
    const car = () => salvaRest({ tipo: 'carico_fornitore', sede_id: SMM, causale: cauC, _invio: kC }, [{ articolo_id: a.id, quantita: 4 }, { articolo_id: b.id, quantita: 1 }]);
    const vend = () => salvaRest({ tipo: 'vendite_giornaliere', sede_id: SMM, causale: cauV, _invio: kV, _doppia_ok: true }, [{ articolo_id: a.id, quantita: 1 }]);
    docker('pause', CONTENITORE);
    let duranteC, duranteV;
    try { [duranteC, duranteV] = await Promise.all([car(), vend()]); } finally { docker('unpause', CONTENITORE); }
    const ripartenza = await aspettaRipartenza();
    await pausa(1500);
    const esitoC = await rest('rpc/esito_invio', { p_codice: kC });     // la pagina chiede: era arrivato?
    const riprovaC = await car(), riprovaV = await vend();               // e ripreme Salva con lo stesso codice
    const s = await servizio(url);
    const dopo = await controlli(s, [[SMM, a.id], [SMM, b.id]], [cauC, cauV]);
    await s.end();
    R.scenari.push({ scenario: 'CORRETTO: pausa del database e Salva ripremuto con lo stesso codice di invio', risposta_alla_pagina: { carico: duranteC.codice ?? duranteC.stato, vendita: duranteV.codice ?? duranteV.stato },
      ripartenza, esito_invio_dopo_lo_sblocco: esitoC.corpo, riprova: { carico: riprovaC.stato, vendita: riprovaV.stato }, conteggi: dopo.conteggi,
      movimenti_senza_righe: dopo.movimenti_senza_righe, giacenze_disallineate: dopo.giacenze_disallineate });
    expect(duranteC.stato === 200 || duranteV.stato === 200).toBe(false);
    expect(riprovaC.stato).toBe(200); expect(riprovaV.stato).toBe(200);
    expect(dopo.conteggi[cauC]).toBe(1);
    expect(dopo.conteggi[cauV]).toBe(1);
    expect(String(esitoC.corpo)).toBe(String(riprovaC.corpo));
    expect(dopo.movimenti_senza_righe).toEqual([]);
    expect(dopo.giacenze_disallineate).toEqual([]);
  });

  test('5) CORRETTO (database/70): fornitore + sedi e articolo + elenco sede in UN salvataggio; database fermato → niente a metà; rifatto → completo e una volta sola', async () => {
    const nomeF = unico('Fornitore un passaggio '), codA = unico('ARTUNO'), kF = randomUUID(), kA = randomUUID();
    const forn = () => rest('rpc/salva_fornitore', { p_id: null, p_dati: { ragione_sociale: nomeF, _invio: kF }, p_sedi: [SMM, MC] });
    const art = () => rest('rpc/salva_articolo', { p_id: null, p_dati: { codice: codA, descrizione: 'Articolo un passaggio', costo_netto: 3, _sede: SMM, _invio: kA } });
    await fermaDb();
    const [f1, a1] = [await forn(), await art()];
    const ripartenza = await avviaDb();
    const s = await servizio(url);
    const leggi = async () => ({
      fornitori: (await s.query('select count(*)::int n from fornitori where ragione_sociale = $1', [nomeF])).rows[0].n,
      sedi: (await s.query('select count(*)::int n from fornitori_sedi fs join fornitori f on f.id = fs.fornitore_id where f.ragione_sociale = $1', [nomeF])).rows[0].n,
      articoli: (await s.query('select count(*)::int n from articoli where codice = $1', [codA])).rows[0].n,
      in_sede: (await s.query('select count(*)::int n from articoli_sedi x join articoli a on a.id = x.articolo_id where a.codice = $1 and x.sede_id = $2', [codA, SMM])).rows[0].n
    });
    const dopoFermo = await leggi();
    const [f2, a2, f3, a3] = [await forn(), await art(), await forn(), await art()];   // rifatto, e ripremuto una seconda volta
    const dopoRifatto = await leggi();
    await s.end();
    R.scenari.push({ scenario: 'CORRETTO: fornitore e articolo in un solo salvataggio con il database fermo', ripartenza,
      a_database_spento: { fornitore: `${f1.stato} ${f1.codice ?? ''}`, articolo: `${a1.stato} ${a1.codice ?? ''}` }, dopo_il_riavvio: dopoFermo,
      rifatto_due_volte: { fornitore: [f2.stato, f3.stato], articolo: [a2.stato, a3.stato] }, dopo_il_rifacimento: dopoRifatto });
    expect(dopoFermo).toEqual({ fornitori: 0, sedi: 0, articoli: 0, in_sede: 0 });
    expect(dopoRifatto).toEqual({ fornitori: 1, sedi: 2, articoli: 1, in_sede: 1 });
    expect(f3.corpo).toBe(f2.corpo); expect(a3.corpo).toBe(a2.corpo);
  });
});
