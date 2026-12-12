// Collaudo massivo dell'inventario a più parti e di tutti i movimenti (12/12/2026) — SOLO Supabase LOCALE (REGOLA ZERO).
// Va lanciato su una copia locale dei dati (es. caricata dal backup); usa le stesse funzioni del database delle pagine
// (salva_movimento, salva_carico, salva_movimento_ed_evadi, conferma_inventario, conferma_ricezione, ricevi_con_mancanti,
// salva_articolo, crea_barcode, annulla_movimento) come un utente collegato, e tiene un REGISTRO suo di ogni pezzo entrato e uscito.
// Alla fine confronta, articolo per articolo: registro (= ultima parte contata + entrate − uscite) ↔ vista giacenze ↔ giacenza per anno.
// Nessun dato reale è scritto in questo file: codici e quantità si leggono dal database locale mentre gira.
// Uso:  node collaudo/inventario-massivo.mjs   (nella cartella tests; risultato in COLLAUDO_RAPPORTO o collaudo/rapporto-ultimo.json, escluso da git)
import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { LOCALE, PRODUZIONE, soloLocale } from '../support/sicurezza.js';

// ---------- REGOLA ZERO ----------
for (const [k, v] of Object.entries(process.env)) if (String(v).toLowerCase().includes(PRODUZIONE)) throw new Error(`REGOLA ZERO: la variabile ${k} punta al database vero. Fermo.`);
soloLocale(LOCALE.db, 'database locale');
soloLocale(LOCALE.url, 'Supabase locale');

const SMM = 'cal-smm-roma', MC = 'magazzino-centrale';
const EMAIL = 'collaudo-massivo@prova.test';
const oggi = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const anno = +oggi.slice(0, 4);
const giornoIt = oggi.split('-').reverse().join('/');
let seme = 20261212;
const caso = () => { seme = (seme * 1103515245 + 12345) % 2147483648; return seme / 2147483648; };
const intero = (a, b) => a + Math.floor(caso() * (b - a + 1));
const mescola = (l) => { const x = [...l]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(caso() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };

const adm = new pg.Client({ connectionString: LOCALE.db });
const u = new pg.Client({ connectionString: LOCALE.db });
await adm.connect(); await u.connect();
const q = async (s, p = []) => (await adm.query(s, p)).rows;
const qu = async (s, p = []) => (await u.query(s, p)).rows;   // come l'utente collegato (funzioni che controllano chi è)
const dbCheck = await q(`select inet_server_addr()::text ip, current_database() db, (select count(*)::int from articoli) art`);
console.log('Database locale:', dbCheck[0]);

// utente di prova (finto, solo nel locale): amministratore di entrambe le sedi
await q(`insert into utenti_autorizzati (email, nome, ruoli, sedi, bloccato) values ($1, 'Collaudo massivo', '{amministratore}', $2, false)
  on conflict (email) do update set ruoli = '{amministratore}', bloccato = false`, [EMAIL, [SMM, MC]]);
await u.query('set role authenticated');
await u.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ email: EMAIL, role: 'authenticated' })]);

// ---------- risultati ----------
const esiti = [];
const segna = (fase, sede, operazione, atteso, ok, dettaglio = '') => {
  esiti.push({ fase, sede, operazione, atteso, esito: ok ? 'PASS' : 'FAIL', dettaglio: String(dettaglio).slice(0, 300) });
  console.log(`${ok ? '  ✔' : '  ✘'} [${fase}] ${sede} – ${operazione}${dettaglio && !ok ? ' → ' + String(dettaglio).slice(0, 200) : ''}`);
};
const nomeSede = (s) => (s === SMM ? 'CAL SMM' : 'Mag. Centrale');

// ---------- chiamate come le pagine ----------
const tipoDi = (v) => (v === null ? 'text' : Array.isArray(v) ? 'bigint[]' : typeof v === 'object' ? 'jsonb' : typeof v === 'number' ? 'bigint' : 'text');
async function rpc(nome, args, tipi) {
  const t = tipi ?? args.map(tipoDi);
  const r = await u.query(`select ${nome}(${args.map((_, i) => `$${i + 1}::${t[i]}`).join(', ')}) v`,
    args.map((a, i) => (t[i] === 'jsonb' && a !== null ? JSON.stringify(a) : a)));
  return r.rows[0].v;
}
const prova = async (f) => { try { return { ok: true, v: await f() }; } catch (e) { return { ok: false, err: e.message }; } };
const invii = [];   // codici di invio usati con l'esito
async function salva(mov, righe, id = null, codice = crypto.randomUUID()) {
  const v = await rpc('salva_movimento', [id, { ...mov, _invio: codice }, righe], ['bigint', 'jsonb', 'jsonb']);
  invii.push({ codice, id: Number(v), funzione: 'salva_movimento', crea: id === null });
  return Number(v);
}
const BLOCCO = /Inventario in corso|INVENTARIO_GIA_APERTO/i;

// ---------- registro delle giacenze (la "formula") ----------
const reg = new Map();       // sede|articolo → pezzi attesi
const storia = new Map();    // sede|articolo → passi
const k = (s, a) => `${s}|${a}`;
const dai = (s, a, d, perche) => { reg.set(k(s, a), (reg.get(k(s, a)) ?? 0) + d); (storia.get(k(s, a)) ?? storia.set(k(s, a), []).get(k(s, a))).push(`${perche} ${d >= 0 ? '+' : ''}${d}`); };
const poni = (s, a, n, perche) => { reg.set(k(s, a), n); (storia.get(k(s, a)) ?? storia.set(k(s, a), []).get(k(s, a))).push(`${perche} = ${n}`); };
const att = (s, a) => reg.get(k(s, a)) ?? 0;
for (const r of await q(`select sede_id, articolo_id, quantita::numeric n from giacenze where sede_id in ($1, $2) and quantita <> 0`, [SMM, MC])) poni(r.sede_id, r.articolo_id, Number(r.n), 'partenza');
const giacDb = async (s, a) => Number((await q(`select coalesce((select quantita from giacenze where sede_id = $1 and articolo_id = $2), 0)::numeric n`, [s, a]))[0].n);
const fotoSede = async (s) => (await q(`select md5(coalesce(string_agg(articolo_id || ':' || quantita, ',' order by articolo_id), '')) h, count(*)::int n from giacenze where sede_id = $1 and quantita <> 0`, [s]))[0];   // solo i pezzi: un ordine crea righe a 0

// ---------- articoli delle sedi ----------
const elenco = {};
for (const s of [SMM, MC]) elenco[s] = mescola((await q(`select s.articolo_id id from articoli_sedi s join articoli a on a.id = s.articolo_id and a.attivo where s.sede_id = $1 order by a.codice`, [s])).map((r) => r.id));
const info = new Map((await q(`select id, codice, costo_netto::numeric c, fornitore_id f from articoli`)).map((r) => [r.id, r]));
const costo = (a) => Math.round(Number(info.get(a)?.c ?? 1) * 100) / 100 || 1;
const fornitoreQualsiasi = (await q(`select id from fornitori where sede_collegata is null order by codice limit 1`))[0].id;
const fornitoreSedeMC = (await q(`select id from fornitori where sede_collegata = $1 limit 1`, [MC]))[0]?.id ?? null;
let cliente = (await q(`select id from clienti order by id limit 1`))[0]?.id ?? null;
if (!cliente) cliente = (await rpc('salva_cliente', [null, { nome: 'CLIENTE COLLAUDO MASSIVO' }], ['uuid', 'jsonb']));
console.log(`Elenco articoli attivi: CAL SMM ${elenco[SMM].length}, Magazzino Centrale ${elenco[MC].length}`);

// parte 1 = 50% dell'elenco, parte 2 = il 32% seguente (+ articoli nuovi + 5 già contati nella parte 1, per provare la sovrascrittura)
const parte1 = {}, parte2 = {}, contatiInParte = { [SMM]: new Map(), [MC]: new Map() };
for (const s of [SMM, MC]) {
  const n = elenco[s].length;
  parte1[s] = elenco[s].slice(0, Math.round(n * 0.5));
  parte2[s] = elenco[s].slice(Math.round(n * 0.5), Math.round(n * 0.82));
}

// ---------- operazioni ----------
async function apriParte(s, articoli, nome) {
  const righe = articoli.map((a) => ({ articolo_id: a, quantita: 0, quantita_contata: caso() < 0.05 ? 0 : intero(1, 12), anno_acquisto: caso() < 0.15 ? anno - intero(1, 4) : anno, prezzo: costo(a), etichette: 0 }));
  const t0 = Date.now();
  const id = await salva({ tipo: 'riallineamento', stato: 'Provvisorio', sede_id: s, data_movimento: oggi, anno_acquisto: anno, motivo: 'Solo una parte', causale: `Collaudo ${nome} ${nomeSede(s)}`, spese: 0 }, righe);
  console.log(`  inventario ${nome} ${nomeSede(s)} #${id} aperto: ${righe.length} articoli (${Date.now() - t0} ms)`);
  return { id, righe };
}
async function confermaParte(s, inv, fase) {
  const t0 = Date.now();
  const r = await prova(() => rpc('conferma_inventario', [inv.id], ['bigint']));
  segna(fase, nomeSede(s), `Conferma parte (#${inv.id}, ${inv.righe.length} articoli)`, 'confermata', r.ok, r.err ?? `${Date.now() - t0} ms`);
  if (!r.ok) return;
  const perArt = new Map();
  for (const x of inv.righe) perArt.set(x.articolo_id, (perArt.get(x.articolo_id) ?? 0) + x.quantita_contata);
  for (const [a, n] of perArt) { poni(s, a, n, `parte #${inv.id}`); contatiInParte[s].set(a, inv.id); }
  // giacenze dopo la conferma = contati, al pezzo
  const giac = new Map((await q(`select articolo_id, quantita::numeric n from giacenze where sede_id = $1 and articolo_id = any($2)`, [s, [...perArt.keys()]])).map((x) => [x.articolo_id, Number(x.n)]));
  const diverse = [...perArt].filter(([a, n]) => (giac.get(a) ?? 0) !== n);
  segna(fase, nomeSede(s), `Giacenze = pezzi contati dopo la conferma (${perArt.size} articoli)`, '0 differenze', diverse.length === 0, diverse.length ? `${diverse.length} diverse, es. ${diverse.slice(0, 3).map(([a, n]) => `${info.get(a)?.codice}: contati ${n}, giacenza ${giac.get(a) ?? 0}`).join('; ')}` : '');
}

// articoli con giacenza (dal registro) per le uscite
const conGiacenza = (s, min, escludi = new Set()) => [...reg].filter(([kk, n]) => kk.startsWith(s + '|') && n >= min && !escludi.has(kk.split('|')[1])).map(([kk]) => kk.split('|')[1]);

async function carico(s, articoli, fase, extra = {}) {
  const righe = articoli.map((a) => ({ articolo_id: a, quantita: intero(1, 6), prezzo: costo(a), sconto: 0 }));
  const id = await salva({ tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: s, fornitore_id: fornitoreQualsiasi, data_movimento: oggi, causale: `Collaudo carico ${fase}`, spese: 0, ...extra }, righe);
  righe.forEach((r) => dai(s, r.articolo_id, r.quantita, `carico #${id}`));
  return { id, righe };
}
async function rettifica(s, tipo, articoli, fase) {
  const righe = articoli.map((a) => ({ articolo_id: a, quantita: tipo === 'aumento_giacenza' ? intero(1, 4) : 1, prezzo: costo(a) }));
  const id = await salva({ tipo, stato: 'Definitivo', sede_id: s, data_movimento: oggi, motivo: tipo === 'aumento_giacenza' ? 'Altro' : 'Rotta', anno_acquisto: tipo === 'aumento_giacenza' ? anno : null, causale: `Collaudo ${tipo} ${fase}`, spese: 0 }, righe);
  righe.forEach((r) => dai(s, r.articolo_id, tipo === 'aumento_giacenza' ? r.quantita : -r.quantita, `${tipo} #${id}`));
  return id;
}
async function trasferimento(da, a, articoli, fase, ricevi = true, mancanti = 0) {
  const righe = articoli.map((x) => ({ articolo_id: x, quantita: Math.min(2, att(da, x)), prezzo: costo(x) })).filter((r) => r.quantita > 0);
  const id = await salva({ tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: da, sede_altra_id: a, data_movimento: oggi, causale: `Collaudo trasferimento ${fase}`, spese: 0 }, righe);
  righe.forEach((r) => dai(da, r.articolo_id, -r.quantita, `trasf. uscita #${id}`));
  if (!ricevi) return { id, righe };
  if (mancanti) {
    const riga = (await q(`select id, articolo_id, quantita::numeric n from movimenti_righe where movimento_id = $1 order by id limit 1`, [id]))[0];
    await rpc('ricevi_con_mancanti', [id, [{ riga: riga.id, quantita: mancanti, scelta: 'inevaso' }]], ['bigint', 'jsonb']);
    dai(da, riga.articolo_id, mancanti, `non arrivati tornano #${id}`);
    righe.find((r) => r.articolo_id === riga.articolo_id).quantita -= mancanti;
  } else await rpc('conferma_ricezione', [id], ['bigint']);
  righe.forEach((r) => dai(a, r.articolo_id, r.quantita, `trasf. arrivo #${id}`));
  return { id, righe };
}
async function vendite(s, articoli, ecommerce, fase, idEsistente = null) {
  const righe = articoli.map((a) => ({ articolo_id: a, quantita: 1, prezzo: Math.round(costo(a) * 2 * 10) / 10 }));
  const mov = { tipo: 'vendite_giornaliere', stato: 'Definitivo', sede_id: s, data_movimento: oggi, spese: 0,
    causale: ecommerce ? `E-COMMERCE – vendite online del ${giornoIt}` : `Riepilogo vendite giornaliere del ${giornoIt}` };
  let tutte = righe;
  if (idEsistente) {   // "Aggiungi alle vendite di oggi": la giornata si riapre e si salvano le righe di prima più le nuove
    const prima = await q(`select articolo_id, quantita::numeric quantita, prezzo::numeric prezzo from movimenti_righe where movimento_id = $1`, [idEsistente]);
    const ver = (await q(`select modificato_il from movimenti where id = $1`, [idEsistente]))[0].modificato_il;
    tutte = prima.map((x) => ({ articolo_id: x.articolo_id, quantita: Number(x.quantita), prezzo: Number(x.prezzo) })).concat(righe);
    mov._versione = ver.toISOString();
  }
  const id = await salva(mov, tutte, idEsistente);
  righe.forEach((r) => dai(s, r.articolo_id, -1, `${ecommerce ? 'e-commerce' : 'vendita'} #${id}`));
  return id;
}

// ---------- blocchi con l'inventario aperto ----------
async function provaBlocchi(s, altra, fase, preparati) {
  const prima = await fotoSede(s);
  const movPrima = (await q(`select count(*)::int n from movimenti`))[0].n;
  const art = elenco[s][elenco[s].length - 1];                   // articolo qualsiasi della sede
  const conG = conGiacenza(s, 1)[0];
  const bloccato = async (nome, f) => { const r = await prova(f); segna(fase, nomeSede(s), `${nome} con inventario aperto`, 'bloccato', !r.ok && BLOCCO.test(r.err), r.ok ? 'PASSATO: il movimento è stato salvato!' : r.err); };
  const permesso = async (nome, f, dopo) => { const r = await prova(f); segna(fase, nomeSede(s), `${nome} con inventario aperto`, 'permesso (non tocca la giacenza)', r.ok, r.err ?? ''); if (r.ok && dopo) await dopo(r.v); };
  const mov = (tipo, extra = {}) => ({ tipo, stato: 'Definitivo', sede_id: s, data_movimento: oggi, spese: 0, ...extra });
  await bloccato('Carico da fornitore', () => salva(mov('carico_fornitore', { fornitore_id: fornitoreQualsiasi }), [{ articolo_id: art, quantita: 1, prezzo: 1 }]));
  await bloccato('Aumento giacenza', () => salva(mov('aumento_giacenza', { motivo: 'Altro', anno_acquisto: anno }), [{ articolo_id: art, quantita: 1, prezzo: 1 }]));
  if (conG) await bloccato('Diminuzione giacenza', () => salva(mov('diminuzione_giacenza', { motivo: 'Rotta' }), [{ articolo_id: conG, quantita: 1, prezzo: 1 }]));
  if (conG) await bloccato('Trasferimento verso filiale (in partenza)', () => salva(mov('trasferimento_a_filiale', { sede_altra_id: altra }), [{ articolo_id: conG, quantita: 1, prezzo: 1 }]));
  if (conG) await bloccato('Scarico a cliente', () => salva(mov('scarico_cliente', { cliente_id: cliente }), [{ articolo_id: conG, quantita: 1, prezzo: 1 }]));
  if (s === SMM && conG) {
    await bloccato('Vendita giornaliera (negozio)', () => salva(mov('vendite_giornaliere', { causale: `Riepilogo vendite giornaliere del ${giornoIt} – collaudo` }), [{ articolo_id: conG, quantita: 1, prezzo: 1 }]));
    await bloccato('Vendita e-commerce', () => salva(mov('vendite_giornaliere', { causale: `E-COMMERCE – vendite online del ${giornoIt} – collaudo` }), [{ articolo_id: conG, quantita: 1, prezzo: 1 }]));
  }
  if (preparati.arrivo) await bloccato('Ricezione di un trasferimento da filiale', () => rpc('conferma_ricezione', [preparati.arrivo], ['bigint']));
  if (preparati.arrivo2) await bloccato('Ricezione con articoli non arrivati', () => rpc('ricevi_con_mancanti', [preparati.arrivo2, []], ['bigint', 'jsonb']));
  if (preparati.carico) await bloccato('Annullare un carico già Definitivo', () => rpc('annulla_movimento', [preparati.carico], ['bigint']));
  if (preparati.carico) await bloccato('Eliminare un carico già Definitivo', () => rpc('elimina_movimento', [preparati.carico], ['bigint']));
  if (preparati.carico) await bloccato('Scrittura diretta di una riga in un carico Definitivo', () => u.query(`insert into movimenti_righe (movimento_id, articolo_id, quantita, prezzo) values ($1, $2, 1, 1)`, [preparati.carico, art]));
  await bloccato('Secondo inventario nella stessa sede', () => salva({ tipo: 'riallineamento', stato: 'Provvisorio', sede_id: s, data_movimento: oggi, anno_acquisto: anno, motivo: 'Solo una parte', spese: 0 }, [{ articolo_id: art, quantita: 0, quantita_contata: 1, anno_acquisto: anno, prezzo: 1 }]));
  // permessi: non cambiano la giacenza della sede
  await permesso('Ordine a fornitore', () => salva(mov('ordine_fornitore', { fornitore_id: fornitoreQualsiasi }), [{ articolo_id: art, quantita: 2, prezzo: 1 }]));
  await permesso('Carico in bozza (Provvisorio)', () => salva({ ...mov('carico_fornitore', { fornitore_id: fornitoreQualsiasi }), stato: 'Provvisorio' }, [{ articolo_id: art, quantita: 1, prezzo: 1 }]));
  const conGaltra = conGiacenza(altra, 2)[0];
  if (conGaltra) await permesso(`Trasferimento in arrivo spedito da ${nomeSede(altra)} (esce solo da lì)`,
    () => salva({ tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: altra, sede_altra_id: s, data_movimento: oggi, spese: 0, causale: 'Collaudo: spedito durante l\'inventario' }, [{ articolo_id: conGaltra, quantita: 1, prezzo: 1 }]),
    (id) => { dai(altra, conGaltra, -1, `trasf. uscita #${id}`); preparati.daRicevereDopo = { id, articolo: conGaltra }; });
  const dopo = await fotoSede(s);
  segna(fase, nomeSede(s), 'Giacenza della sede invariata dopo tutti i tentativi', 'identica', prima.h === dopo.h, `${prima.n} → ${dopo.n} righe`);
  const movDopo = (await q(`select count(*)::int n from movimenti`))[0].n;
  segna(fase, nomeSede(s), 'Nessun movimento che sposta merce passato', 'solo i 3 permessi', movDopo - movPrima <= 3, `${movDopo - movPrima} movimenti nuovi`);
}

// istantanea degli inventari confermati (per controllare che restino intatti)
const fotoInventari = async () => new Map((await q(`select m.id, md5(m.stato || coalesce(m.motivo, '') || coalesce(string_agg(r.articolo_id || ':' || r.quantita || ':' || coalesce(r.quantita_contata::text, '-') || ':' || coalesce(r.anno_acquisto::text, '-') || ':' || coalesce(r.prezzo::text, '-'), ',' order by r.id), '')) h
  from movimenti m left join movimenti_righe r on r.movimento_id = m.id where m.tipo = 'riallineamento' and m.stato = 'Definitivo' group by m.id`)).map((x) => [x.id, x.h]));

// ============================== FASE 1: prima parte ==============================
console.log('\n=== FASE 1: prima parte dell\'inventario (blocchi in Provvisorio) ===');
const preparati = { [SMM]: {}, [MC]: {} };
for (const [s, altra] of [[SMM, MC], [MC, SMM]]) {
  // preparati PRIMA di aprire: un carico Definitivo (da provare ad annullare) e due trasferimenti in arrivo non ancora ricevuti
  preparati[s].carico = (await carico(s, [elenco[s][elenco[s].length - 2]], 'preparato')).id;
  const tA = await trasferimento(altra, s, conGiacenza(altra, 2).slice(0, 1), 'preparato', false);
  const tB = await trasferimento(altra, s, conGiacenza(altra, 2).slice(1, 2), 'preparato', false);
  preparati[s].arrivo = tA.id; preparati[s].arrivo2 = tB.id; preparati[s].righeArrivo = [...tA.righe.map((r) => [tA.id, r]), ...tB.righe.map((r) => [tB.id, r])];
}
const inventari = {};
async function riceviInSospeso(s, fase) {
  let ok = 0, err = '';
  const ids = [...new Set(preparati[s].righeArrivo.map(([id]) => id))];
  for (const id of ids) {
    const x = await prova(() => rpc('conferma_ricezione', [id], ['bigint']));
    if (x.ok) { ok++; preparati[s].righeArrivo.filter(([i]) => i === id).forEach(([, r]) => dai(s, r.articolo_id, r.quantita, `trasf. arrivo #${id}`)); } else err = x.err;
  }
  segna(fase, nomeSede(s), `Ricezione dei trasferimenti rimasti in sospeso durante l'inventario (${ids.length})`, 'ricevuti dopo la conferma', ok === ids.length, err);
  if (preparati[s].daRicevereDopo) {   // spedito dall'altra sede mentre questa contava
    const { id, articolo } = preparati[s].daRicevereDopo; preparati[s].daRicevereDopo = null;
    const x = await prova(() => rpc('conferma_ricezione', [id], ['bigint']));
    segna(fase, nomeSede(s), 'Ricezione del trasferimento spedito durante l\'inventario', 'ricevuto', x.ok, x.err ?? '');
    if (x.ok) dai(s, articolo, 1, `trasf. arrivo #${id}`);
  }
}
for (const [s, altra] of [[SMM, MC], [MC, SMM]]) {
  inventari[s] = { p1: await apriParte(s, parte1[s], 'parte 1') };
  await provaBlocchi(s, altra, 'F1 parte 1 aperta', preparati[s]);
  await confermaParte(s, inventari[s].p1, 'F1 conferma parte 1');
  // dopo la conferma: si ricevono i trasferimenti rimasti in sospeso
  await riceviInSospeso(s, 'F1 dopo conferma');
}
const fotoDopoF1 = await fotoInventari();

// ============================== FASE 2: tra le due parti ==============================
console.log('\n=== FASE 2: operazioni tra la parte 1 e la parte 2 ===');
const nuovi = { [SMM]: [], [MC]: [] };
const anagrafiche = [];     // articoli cambiati: valori attesi
async function cicloOperazioni(fase) {
  for (const [s, altra] of [[SMM, MC], [MC, SMM]]) {
    const S = nomeSede(s);
    const contati1 = parte1[s], nonContati = parte2[s];
    const op = async (nome, f) => { const r = await prova(f); segna(fase, S, nome, 'eseguito e giacenze giuste', r.ok, r.err ?? ''); return r.ok ? r.v : null; };
    // carico dai fornitori (articoli già contati e da contare)
    await op('Carico da fornitore (8 articoli)', () => carico(s, [...contati1.slice(0, 4), ...nonContati.slice(0, 4)], fase));
    // carico collegato a un ordine, arrivato in parte (l'ordine diventa Evaso, il resto negli inevasi)
    await op('Ordine a fornitore → carico arrivato in parte', async () => {
      const arts = contati1.slice(10, 13);
      const ord = await salva({ tipo: 'ordine_fornitore', stato: 'Definitivo', sede_id: s, fornitore_id: fornitoreQualsiasi, data_movimento: oggi, spese: 0, causale: `Collaudo ordine ${fase}` }, arts.map((a) => ({ articolo_id: a, quantita: 4, prezzo: costo(a) })));
      const righeOrd = await q(`select id, articolo_id from movimenti_righe where movimento_id = $1 order by id`, [ord]);
      const righe = righeOrd.map((r) => ({ articolo_id: r.articolo_id, quantita: 2, prezzo: costo(r.articolo_id), ordine_riga_id: r.id }));
      const codice = crypto.randomUUID();
      const id = Number(await rpc('salva_carico', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: s, fornitore_id: fornitoreQualsiasi, data_movimento: oggi, spese: 0, ordine_collegato_id: ord, _invio: codice }, righe, [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']));
      invii.push({ codice, id, funzione: 'salva_carico', crea: true });
      righe.forEach((r) => dai(s, r.articolo_id, 2, `carico da ordine #${id}`));
      const st = (await q(`select stato from movimenti where id = $1`, [ord]))[0].stato;
      if (st !== 'Evaso') throw new Error(`l'ordine #${ord} è ${st}, atteso Evaso`);
    });
    // stesso salvataggio inviato due volte (doppio clic / pagina ricaricata): un solo carico
    await op('Stesso carico inviato due volte (codice di invio)', async () => {
      const a = contati1[20], codice = crypto.randomUUID();
      const mov = { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: s, fornitore_id: fornitoreQualsiasi, data_movimento: oggi, spese: 0, causale: 'Collaudo doppio invio' };
      const id1 = await salva(mov, [{ articolo_id: a, quantita: 3, prezzo: 1 }], null, codice);
      const id2 = await salva(mov, [{ articolo_id: a, quantita: 3, prezzo: 1 }], null, codice);
      if (id1 !== id2) throw new Error(`due carichi diversi: #${id1} e #${id2}`);
      dai(s, a, 3, `carico #${id1} (inviato 2 volte)`);
    });
    await op('Aumento giacenza (3 articoli)', () => rettifica(s, 'aumento_giacenza', [contati1[30], contati1[31], nonContati[30]], fase));
    await op('Diminuzione giacenza (3 articoli)', () => rettifica(s, 'diminuzione_giacenza', conGiacenza(s, 2, new Set(contati1.slice(0, 40))).slice(0, 3), fase));
    await op(`Trasferimento verso ${nomeSede(altra)} + ricezione`, () => trasferimento(s, altra, conGiacenza(s, 2).slice(5, 9), fase));
    await op(`Trasferimento verso ${nomeSede(altra)} con 1 pezzo non arrivato (torna negli inevasi)`, () => trasferimento(s, altra, conGiacenza(s, 2).slice(12, 14), fase, true, 1));
    // articolo nuovo della sede (barcode creato dal gestionale), poi caricato
    await op('Articolo nuovo + carico', async () => {
      const codice = crypto.randomUUID();
      const cod = `COLLAUDO-${fase.replace(/\W+/g, '')}-${s === SMM ? 'SMM' : 'MC'}-${Date.now() % 100000}`;
      const id = await rpc('salva_articolo', [null, { codice: cod, descrizione: `ARTICOLO DI COLLAUDO ${cod}`, costo_netto: 7.5, prezzo_vendita_ivato: 18, fornitore_id: fornitoreQualsiasi, _sede: s, _invio: codice }, null], ['uuid', 'jsonb', 'timestamptz']);   // come la pagina: barcode creato dal database
      const id2 = await rpc('salva_articolo', [null, { codice: cod, descrizione: `ARTICOLO DI COLLAUDO ${cod}`, costo_netto: 7.5, prezzo_vendita_ivato: 18, fornitore_id: fornitoreQualsiasi, _sede: s, _invio: codice }, null], ['uuid', 'jsonb', 'timestamptz']);
      if (id !== id2) throw new Error('articolo nuovo creato due volte con lo stesso invio');
      invii.push({ codice, id, funzione: 'salva_articolo', crea: true });
      info.set(id, { id, codice: cod, c: 7.5, f: fornitoreQualsiasi });
      const inSede = (await q(`select count(*)::int n from articoli_sedi where articolo_id = $1 and sede_id = $2`, [id, s]))[0].n;
      const bc = (await q(`select barcode_sede($1, $2) b`, [id, s]))[0].b;
      if (!inSede) throw new Error('articolo nuovo non nell\'elenco della sede');
      if (!bc) throw new Error('articolo nuovo senza barcode');
      nuovi[s].push(id);
      await carico(s, [id], fase);
    });
    // cambio prezzo e anagrafica (descrizione, categoria, fornitore, barcode della sede)
    await op('Cambio prezzo (costo e prezzo di vendita)', async () => {
      const a = contati1[fase.startsWith('F2') ? 50 : 60];
      const nuovoC = Math.round((costo(a) + 1.11) * 100) / 100;
      await rpc('salva_articolo', [a, { costo_netto: nuovoC, prezzo_vendita_ivato: Math.round(nuovoC * 25) / 10 }, null], ['uuid', 'jsonb', 'timestamptz']);
      info.get(a).c = nuovoC;
      anagrafiche.push({ id: a, costo_netto: nuovoC, prezzo_vendita_ivato: Math.round(nuovoC * 25) / 10 });
    });
    await op('Cambio anagrafica (descrizione, categoria, fornitore) e barcode nuovo', async () => {
      const a = contati1[fase.startsWith('F2') ? 51 : 61];
      const altroForn = (await q(`select id from fornitori where id <> $1 and sede_collegata is null order by codice limit 1`, [info.get(a)?.f ?? fornitoreQualsiasi]))[0].id;
      const descr = `DESCRIZIONE CAMBIATA DAL COLLAUDO ${fase}`;
      await rpc('salva_articolo', [a, { descrizione: descr, categoria: 'COLLAUDO', fornitore_id: altroForn }, null], ['uuid', 'jsonb', 'timestamptz']);
      const bc = await rpc('crea_barcode', [a, null, 'Collaudo: etichetta rovinata', s], ['uuid', 'text', 'text', 'text']);
      anagrafiche.push({ id: a, descrizione: descr, categoria: 'COLLAUDO', fornitore_id: altroForn, barcode: { sede: s, valore: typeof bc === 'object' && bc ? (bc.barcode ?? JSON.stringify(bc)) : bc } });
    });
    if (s === SMM) {
      const daVendere = conGiacenza(s, 2, new Set());
      if (!vendite.giornate) vendite.giornate = {};
      if (vendite.giornate.negozio) {
        await op('Vendite giornaliere: aggiunte alla giornata di oggi', () => vendite(s, daVendere.slice(0, 5), false, fase, vendite.giornate.negozio));
        await op('E-commerce: aggiunte alla giornata di oggi', () => vendite(s, daVendere.slice(5, 9), true, fase, vendite.giornate.ecom));
      } else {
        vendite.giornate.negozio = await op('Vendite giornaliere (negozio, 5 articoli)', () => vendite(s, daVendere.slice(0, 5), false, fase));
        vendite.giornate.ecom = await op('Vendite e-commerce (4 articoli, una riga per vendita)', () => vendite(s, daVendere.slice(5, 9), true, fase));
      }
      // ordine di CAL SMM al Magazzino Centrale → il Centrale prepara il trasferimento collegato → SMM riceve
      if (fornitoreSedeMC) await op('Ordine SMM → Magazzino Centrale, trasferimento collegato e ricezione', async () => {
        const arts = conGiacenza(MC, 3).slice(20, 23);
        const ord = await salva({ tipo: 'ordine_fornitore', stato: 'Definitivo', sede_id: SMM, fornitore_id: fornitoreSedeMC, data_movimento: oggi, spese: 0, causale: `Collaudo ordine al Centrale ${fase}` }, arts.map((a) => ({ articolo_id: a, quantita: 2, prezzo: costo(a) })));
        const righeOrd = await q(`select id, articolo_id from movimenti_righe where movimento_id = $1 order by id`, [ord]);
        const codice = crypto.randomUUID();
        const t = Number(await rpc('salva_movimento_ed_evadi', [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: MC, sede_altra_id: SMM, data_movimento: oggi, spese: 0, ordine_collegato_id: ord, _invio: codice },
          righeOrd.map((r) => ({ articolo_id: r.articolo_id, quantita: 2, prezzo: costo(r.articolo_id), ordine_riga_id: r.id })), [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']));
        invii.push({ codice, id: t, funzione: 'salva_movimento_ed_evadi', crea: true });
        righeOrd.forEach((r) => dai(MC, r.articolo_id, -2, `trasf. su ordine #${t}`));
        await rpc('conferma_ricezione', [t], ['bigint']);
        righeOrd.forEach((r) => dai(SMM, r.articolo_id, 2, `arrivo su ordine #${t}`));
      });
    }
  }
}
await cicloOperazioni('F2 tra le parti');

// ============================== FASE 3: seconda parte ==============================
console.log('\n=== FASE 3: seconda parte dell\'inventario ===');
for (const [s, altra] of [[SMM, MC], [MC, SMM]]) {
  // gli articoli nuovi compaiono tra i "non inventariati" della sede
  const ni = await prova(() => qu(`select count(*)::int n from articoli_non_inventariati($1, '{}'::uuid[], null, null, null, 0, 100000) x where x.id = any($2)`, [s, nuovi[s]]));
  segna('F3 prima della parte 2', nomeSede(s), 'Articoli nuovi tra i "non inventariati finora"', `${nuovi[s].length} su ${nuovi[s].length}`, ni.ok && ni.v[0].n === nuovi[s].length, ni.err ?? `${ni.v?.[0]?.n} trovati`);
  const sovrapposti = parte1[s].slice(100, 105);
  preparati[s] = {};
  preparati[s].carico = (await carico(s, [parte2[s][parte2[s].length - 1]], 'preparato 2')).id;
  const tA = await trasferimento(altra, s, conGiacenza(altra, 2).slice(40, 41), 'preparato 2', false);
  const tB = await trasferimento(altra, s, conGiacenza(altra, 2).slice(41, 42), 'preparato 2', false);
  preparati[s].arrivo = tA.id; preparati[s].arrivo2 = tB.id; preparati[s].righeArrivo = [...tA.righe.map((r) => [tA.id, r]), ...tB.righe.map((r) => [tB.id, r])];
  inventari[s].p2 = await apriParte(s, [...parte2[s], ...nuovi[s], ...sovrapposti], 'parte 2');
  await provaBlocchi(s, altra, 'F3 parte 2 aperta', preparati[s]);
  await confermaParte(s, inventari[s].p2, 'F3 conferma parte 2');
  await riceviInSospeso(s, 'F3 dopo conferma');
  // sovrascrittura voluta: gli articoli ricontati nella parte 2 prendono i pezzi della parte 2
  const sov = [];
  for (const a of sovrapposti) sov.push([a, await giacDb(s, a), inventari[s].p2.righe.filter((r) => r.articolo_id === a).reduce((t, r) => t + r.quantita_contata, 0)]);
  segna('F3 conferma parte 2', nomeSede(s), 'Articoli ricontati nella parte 2: giacenza = conteggio della parte 2 (sostituisce)', '5 su 5', sov.every(([, g, c]) => g === c), sov.map(([a, g, c]) => `${info.get(a)?.codice}: ${g}/${c}`).join('; '));
  // anagrafiche e prezzi cambiati restano gli stessi nelle righe e nell'Excel delle parti
  const righeExcel = await qu(`select codice, costo::numeric c from inventari_parte_righe($1, null, null)`, [s]).catch(() => null);
  if (righeExcel) {
    const camb = anagrafiche.filter((x) => x.costo_netto != null && parte1[s].includes(x.id));
    const ok = camb.every((x) => righeExcel.filter((r) => r.codice === info.get(x.id).codice).every((r) => Number(r.c) === x.costo_netto));
    segna('F3 conferma parte 2', nomeSede(s), 'Excel delle parti: costo aggiornato al prezzo nuovo', 'costo attuale dell\'articolo', ok, `${camb.length} articoli con prezzo cambiato`);
  }
}
const contatiTot = {};
for (const s of [SMM, MC]) {
  const contati = new Set([...parte1[s], ...parte2[s]]);
  contatiTot[s] = { contati: contati.size, elenco: elenco[s].length, nuovi: nuovi[s].length, perc: Math.round((contati.size / elenco[s].length) * 1000) / 10 };
  segna('F3 copertura', nomeSede(s), `Articoli inventariati: ${contati.size} su ${elenco[s].length} (${contatiTot[s].perc}%) + ${nuovi[s].length} nuovi`, '≥ 80%', contati.size / elenco[s].length >= 0.8);
}

// ============================== FASE 4: dopo l'inventario ==============================
console.log('\n=== FASE 4: ciclo completo dopo l\'inventario ===');
await cicloOperazioni('F4 dopo l\'inventario');
// annullare un movimento dopo l'inventario: la giacenza torna come prima
for (const s of [SMM, MC]) {
  const c = await carico(s, [parte2[s][3]], 'F4 da annullare');
  const r = await prova(() => rpc('annulla_movimento', [c.id], ['bigint']));
  if (r.ok) c.righe.forEach((x) => dai(s, x.articolo_id, -x.quantita, `annullato #${c.id}`));
  segna('F4 dopo l\'inventario', nomeSede(s), 'Carico annullato: la merce torna fuori', 'annullato', r.ok, r.err ?? '');
}

// ============================== RICONCILIAZIONE ==============================
console.log('\n=== RICONCILIAZIONE ===');
const riconc = {};
for (const s of [SMM, MC]) {
  const vista = new Map((await q(`select articolo_id, quantita::numeric n from giacenze where sede_id = $1`, [s])).map((x) => [x.articolo_id, Number(x.n)]));
  const perAnno = new Map();
  for (const x of await qu(`select * from giacenza_per_anno($1)`, [s])) perAnno.set(x.articolo_id, (perAnno.get(x.articolo_id) ?? 0) + Number(x.quantita));
  const chiavi = new Set([...[...reg.keys()].filter((kk) => kk.startsWith(s + '|')).map((kk) => kk.split('|')[1]), ...vista.keys()]);
  const scarti = [], scartiAnno = [];
  let pezzi = 0;
  for (const a of chiavi) {
    const atteso = att(s, a), db = vista.get(a) ?? 0;
    pezzi += db;
    if (atteso !== db) scarti.push({ codice: info.get(a)?.codice, atteso, db, storia: storia.get(k(s, a)) });
    if ((perAnno.get(a) ?? 0) !== db) scartiAnno.push({ codice: info.get(a)?.codice, vista: db, perAnno: perAnno.get(a) ?? 0 });
  }
  riconc[s] = { articoli: chiavi.size, pezzi, scarti: scarti.length, scartiAnno: scartiAnno.length, esempi: scarti.slice(0, 10), esempiAnno: scartiAnno.slice(0, 5) };
  segna('Riconciliazione', nomeSede(s), `Registro (ultima parte + entrate − uscite) = giacenza, ${chiavi.size} articoli, ${pezzi} pezzi`, '0 scarti', scarti.length === 0, scarti.length ? JSON.stringify(scarti.slice(0, 3)) : '');
  segna('Riconciliazione', nomeSede(s), 'Giacenza per anno di acquisto = giacenza totale', '0 scarti', scartiAnno.length === 0, scartiAnno.length ? JSON.stringify(scartiAnno.slice(0, 3)) : '');
  const neg = (await q(`select count(*)::int n from giacenze where sede_id = $1 and quantita < 0`, [s]))[0].n;
  segna('Riconciliazione', nomeSede(s), 'Nessuna giacenza sotto zero', '0', neg === 0, `${neg}`);
}
// codici di invio: uno per salvataggio, nessun doppione
const righeInvii = await q(`select codice::text, funzione, risultato from invii`);
const perCodice = new Map(righeInvii.map((x) => [x.codice, x]));
const usati = new Map();
for (const x of invii) { if (!usati.has(x.codice)) usati.set(x.codice, new Set()); usati.get(x.codice).add(String(x.id)); }
const invDoppi = [...usati].filter(([, ids]) => ids.size > 1);
const invMancanti = [...usati.keys()].filter((c) => !perCodice.has(c));
const doppiDb = (await q(`select count(*)::int n from (select codice from invii group by codice having count(*) > 1) x`))[0].n;
segna('Riconciliazione', 'Tutte', `Codici di invio: ${usati.size} usati, ${righeInvii.length} registrati`, 'ogni codice = un solo movimento', invDoppi.length === 0 && invMancanti.length === 0 && doppiDb === 0,
  `doppi ${invDoppi.length}, non registrati ${invMancanti.length}, doppi in tabella ${doppiDb}`);
const creati = new Map();
for (const x of invii.filter((y) => y.crea)) { const kk = x.funzione + ':' + x.id; if (!creati.has(kk)) creati.set(kk, new Set()); creati.get(kk).add(x.codice); }
const creatiDoppi = [...creati].filter(([kk, c]) => c.size > 1 && !kk.startsWith('salva_articolo')).length;
const dbDoppi = (await q(`select count(*)::int n from invii i where i.codice::text = any($1) group by risultato, funzione having count(*) > 1`, [[...new Set(invii.filter((y) => y.crea).map((y) => y.codice))]])).length;
segna('Riconciliazione', 'Tutte', `Nessun movimento creato due volte (${creati.size} creati, ognuno da un solo codice)`, '0 doppioni', creatiDoppi === 0 && dbDoppi === 0, `pagina ${creatiDoppi}, tabella invii ${dbDoppi}`);
// anagrafiche e prezzi
for (const x of anagrafiche) {
  const a = (await q(`select descrizione, categoria, fornitore_id::text, costo_netto::numeric c, prezzo_vendita_ivato::numeric p from articoli where id = $1`, [x.id]))[0];
  const bad = [];
  if (x.descrizione && a.descrizione !== x.descrizione) bad.push('descrizione');
  if (x.categoria && a.categoria !== x.categoria) bad.push('categoria');
  if (x.fornitore_id && a.fornitore_id !== x.fornitore_id) bad.push('fornitore');
  if (x.costo_netto != null && Number(a.c) !== x.costo_netto) bad.push(`costo ${a.c}≠${x.costo_netto}`);
  if (x.prezzo_vendita_ivato != null && Number(a.p) !== x.prezzo_vendita_ivato) bad.push(`prezzo ${a.p}≠${x.prezzo_vendita_ivato}`);
  if (x.barcode) { const b = (await q(`select barcode_sede($1, $2) b`, [x.id, x.barcode.sede]))[0].b; if (String(x.barcode.valore).indexOf(b) < 0 && b !== x.barcode.valore) bad.push(`barcode ${b}≠${x.barcode.valore}`); }
  segna('Riconciliazione', 'Anagrafica', `${info.get(x.id)?.codice}: ${Object.keys(x).filter((kk) => kk !== 'id').join(', ')}`, 'come salvato', bad.length === 0, bad.join('; '));
}
// inventari confermati intatti (quelli veri di prima e le parti 1 dopo le operazioni)
const fotoFine = await fotoInventari();
const cambiati = [...fotoDopoF1].filter(([id, h]) => fotoFine.get(id) !== h).map(([id]) => id);
segna('Riconciliazione', 'Tutte', `Inventari confermati intatti (${fotoDopoF1.size} della fase 1, compresi quelli veri)`, 'nessuno cambiato', cambiati.length === 0, cambiati.join(', '));

// ---------- rapporto ----------
const rapporto = { quando: new Date().toISOString(), database: dbCheck[0], copertura: contatiTot, inventari: Object.fromEntries(Object.entries(inventari).map(([s, v]) => [s, { parte1: v.p1.id, righe1: v.p1.righe.length, parte2: v.p2?.id, righe2: v.p2?.righe.length }])),
  riconciliazione: riconc, esiti, pass: esiti.filter((e) => e.esito === 'PASS').length, fail: esiti.filter((e) => e.esito === 'FAIL').length };
const file = process.env.COLLAUDO_RAPPORTO ?? new URL('./rapporto-ultimo.json', import.meta.url);
fs.writeFileSync(file, JSON.stringify(rapporto, null, 2));
console.log(`\nPASS ${rapporto.pass} · FAIL ${rapporto.fail}`);
await u.end(); await adm.end();
process.exit(rapporto.fail ? 1 : 0);
