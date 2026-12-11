// PROVA MASSIVA (09/12/2026): anagrafiche nuove e modificate, barcode con l'anno (2026) insieme alle vecchie etichette senza anno
// (anche dei codici uniti col file 54), ordini di più sedi al Magazzino Centrale, preparazioni parziali, ricezioni con mancanti,
// inevasi in più fasi, ordini e carichi da fornitori esterni, trasferimenti casuali tra filiali, vendite con la pistola, montaggio.
// Ad ogni passaggio la giacenza di ogni sede e di ogni ANNO viene ricalcolata qui, a mano, pezzo per pezzo (lotto più vecchio per primo)
// e confrontata col database; gli inevasi ricalcolati dagli ordini e dalle spedizioni; i pezzi totali (sedi + in viaggio) contati.
// Solo database temporaneo o Supabase locale (soloLocale). Più grande:  $env:ARTICOLI=150; $env:GIRI=6; npx vitest run prove/prova-massiva.test.js
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { utente, servizio, rpc, errore, unico, nuovoFornitore, giacenzaAttesa, SEDI, OGGI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const N = Number(process.env.ARTICOLI ?? 40), GIRI = Number(process.env.GIRI ?? 3);
const ANNO = Number(OGGI.slice(0, 4));
const { MC, SMM } = { MC: SEDI.mc, SMM: SEDI.smm };
const FILIALI = [SEDI.smm, SEDI.fi, SEDI.mi, SEDI.pa, SEDI.ba];
const TUTTE = [MC, ...FILIALI];

// prototipo: barcode con l'anno e ricerca della pistola (stesse funzioni delle pagine)
const P = (() => {
  const ctx = vm.createContext({ document: { addEventListener() {} }, requestAnimationFrame() {} });
  vm.runInContext(fs.readFileSync(path.resolve(qui, '../../prototipo/js/barcode.js'), 'utf8') + '\n' +
    fs.readFileSync(path.resolve(qui, '../../prototipo/js/dati-articoli.js'), 'utf8') +
    '\nthis.P = { eanValido, leggiBarcodeAnno, barcodeConAnno, cercaArticoli, articoloDalDb, ARTICOLI };', ctx);
  return ctx.P;
})();
const FILE54 = fs.readFileSync(path.resolve(qui, '../../database/54-unisci-codici-doppi.sql'), 'utf8');
const FUNZ_UNISCI = FILE54.slice(FILE54.indexOf('create or replace function _unisci_articolo'), FILE54.indexOf('end $$;') + 'end $$;'.length);

let u, s, fornMC;
const pc = [];
let seme = 20261209;
const caso = () => { seme = (seme * 1103515245 + 12345) & 0x7fffffff; return seme / 0x7fffffff; };
const intero = (a, b) => a + Math.floor(caso() * (b - a + 1));
const scegli = (l) => l[Math.floor(caso() * l.length)];
const mescola = (l) => l.map((x) => [caso(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
const q = async (sql, p) => (await s.query(sql, p)).rows;
const salvaMov = (c, mov, righe, id = null) => rpc(c, 'salva_movimento', [id, { stato: 'Definitivo', data_movimento: OGGI, ...mov }, righe.map((r) => ({ prezzo: 10, ...r }))], ['bigint', 'jsonb', 'jsonb']).then(Number);

// ---------------- il "quaderno": ogni pezzo entrato e uscito, per sede, articolo e anno ----------------
const eventi = [];         // { mid, sede, art, qq, anno }
const viaggio = new Map(); // trasferimenti non ancora ricevuti: id → { da, a, righe: [{ riga, art, q, ordineRiga }] }
const righeOrdine = new Map(); // righe degli ordini alle sedi: id riga → { ordine, sede, art, ordinata, mandata, annullata }
const art = [];            // articoli della prova: { id, codice, barcode, numero, tipo }
const segno = {};
const evento = (mid, sede, a, qq, anno) => eventi.push({ mid, sede, art: a, qq, anno });

/** Lotti per anno ricalcolati dal quaderno: le entrate nel loro anno, le uscite dal lotto più vecchio (come il database). */
function lottiAttesi() {
  const L = new Map();   // sede|art → Map(anno → q)
  for (const e of [...eventi].sort((x, y) => x.mid - y.mid || x.qq - y.qq)) {
    const k = e.sede + '|' + e.art;
    if (!L.has(k)) L.set(k, new Map());
    const m = L.get(k);
    if (e.qq > 0) { m.set(e.anno, (m.get(e.anno) ?? 0) + e.qq); continue; }
    let resta = -e.qq;
    for (const anno of [...m.keys()].sort()) {
      const x = Math.min(resta, Math.max(0, m.get(anno)));
      m.set(anno, m.get(anno) - x); resta -= x;
      if (!resta) break;
    }
    if (resta) { const anno = Math.max(...m.keys(), ANNO); m.set(anno, (m.get(anno) ?? 0) - resta); }   // non deve succedere
  }
  return L;
}
const pulito = (m) => Object.fromEntries([...(m ?? new Map())].filter(([, v]) => v !== 0).sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v]));
const totale = (m) => [...(m ?? new Map()).values()].reduce((t, v) => t + v, 0);

/** Confronto completo: giacenze, anni, pezzi in viaggio, inevasi, nessun lotto negativo. Restituisce le differenze trovate. */
async function controllaTutto(fase) {
  const ids = art.map((a) => a.id);
  const diff = [];
  const L = lottiAttesi();
  const giac = new Map((await q('select sede_id, articolo_id, quantita from giacenze where articolo_id = any($1::uuid[])', [ids])).map((r) => [r.sede_id + '|' + r.articolo_id, Number(r.quantita)]));
  for (const sede of TUTTE) {
    const anni = new Map();
    for (const r of await q('select articolo_id, anno, quantita from giacenza_per_anno($1) where articolo_id = any($2::uuid[])', [sede, ids])) {
      if (!anni.has(r.articolo_id)) anni.set(r.articolo_id, new Map());
      anni.get(r.articolo_id).set(Number(r.anno), Number(r.quantita));
    }
    for (const a of art) {
      const k = sede + '|' + a.id, atteso = L.get(k);
      if ((giac.get(k) ?? 0) !== totale(atteso)) diff.push(`${fase} ${sede} ${a.codice}: giacenza ${giac.get(k) ?? 0}, attesa ${totale(atteso)}`);
      const db = pulito(anni.get(a.id)), mio = pulito(atteso);
      if (JSON.stringify(db) !== JSON.stringify(mio)) diff.push(`${fase} ${sede} ${a.codice}: anni ${JSON.stringify(db)}, attesi ${JSON.stringify(mio)}`);
      if (Object.values(db).some((v) => v < 0)) diff.push(`${fase} ${sede} ${a.codice}: lotto negativo ${JSON.stringify(db)}`);
    }
  }
  // pezzi totali: entrati da fuori − usciti verso fuori = nelle sedi + in viaggio
  const inViaggio = new Map();
  for (const t of viaggio.values()) for (const r of t.righe) inViaggio.set(r.art, (inViaggio.get(r.art) ?? 0) + r.q);
  const viaggioDb = new Map((await q(`select r.articolo_id, sum(r.quantita)::numeric q from movimenti_righe r join movimenti m on m.id = r.movimento_id
    where m.tipo = 'trasferimento_a_filiale' and m.stato in ('Definitivo','Evaso') and m.ricevuto_il is null and r.articolo_id = any($1::uuid[]) group by 1`, [ids])).map((r) => [r.articolo_id, Number(r.q)]));
  for (const a of art) {
    if ((viaggioDb.get(a.id) ?? 0) !== (inViaggio.get(a.id) ?? 0)) diff.push(`${fase} ${a.codice}: in viaggio ${viaggioDb.get(a.id) ?? 0}, attesi ${inViaggio.get(a.id) ?? 0}`);
  }
  // inevasi delle filiali verso il Magazzino Centrale
  const vista = new Map((await q('select ordine_riga_id, ordinata, trasferita, annullata, residuo from inevasi where ordine_riga_id = any($1::bigint[])', [[...righeOrdine.keys()]])).map((r) => [Number(r.ordine_riga_id), r]));
  for (const [id, r] of righeOrdine) {
    const v = vista.get(id), atteso = r.ordinata - r.mandata - r.annullata;
    if (!v) { diff.push(`${fase} riga ordine ${id}: sparita dagli inevasi`); continue; }
    if (Number(v.residuo) !== atteso || Number(v.trasferita) !== r.mandata || Number(v.annullata) !== r.annullata)
      diff.push(`${fase} riga ordine ${id} (${art.find((a) => a.id === r.art)?.codice}): residuo ${v.residuo}/${atteso}, mandati ${v.trasferita}/${r.mandata}, cancellati ${v.annullata}/${r.annullata}`);
    if (Number(v.residuo) < 0) diff.push(`${fase} riga ordine ${id}: residuo negativo ${v.residuo}`);
  }
  return diff;
}

// ---------------- azioni (ognuna aggiorna anche il quaderno) ----------------
async function carica(c, sede, righe, extra = {}) {   // righe: [{ a, q, anno }]
  const id = await salvaMov(c, { tipo: 'carico_fornitore', sede_id: sede, ...extra }, righe.map((r) => ({ articolo_id: r.a.id, quantita: r.q, ...(r.anno ? { anno_acquisto: r.anno } : {}), ...(r.extra ?? {}) })));
  righe.forEach((r) => evento(id, sede, r.a.id, r.q, r.anno ?? extra.anno_acquisto ?? ANNO));
  return id;
}
async function ordinaAlCentrale(c, sede, righe) {   // righe: [{ a, q }]
  const id = await salvaMov(c, { tipo: 'ordine_fornitore', sede_id: sede, fornitore_id: fornMC }, righe.map((r) => ({ articolo_id: r.a.id, quantita: r.q, quantita_ordinata: r.q })));
  for (const r of await q('select id, articolo_id, quantita from movimenti_righe where movimento_id = $1', [id]))
    righeOrdine.set(Number(r.id), { ordine: id, sede, art: r.articolo_id, ordinata: Number(r.quantita), mandata: 0, annullata: 0 });
  return id;
}
/** Trasferimento (anche con righe d'ordine). righe: [{ art, q, ordineRiga? }] */
async function trasferisci(c, da, a, righe, evadi = []) {
  const id = Number(await rpc(c, 'salva_movimento_ed_evadi', [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: da, sede_altra_id: a, data_movimento: OGGI },
    righe.map((r) => ({ articolo_id: r.art, quantita: r.q, prezzo: 10, ...(r.ordineRiga ? { ordine_riga_id: r.ordineRiga, quantita_ordinata: r.q } : {}) })), evadi], ['bigint', 'jsonb', 'jsonb', 'bigint[]']));
  const salvate = await q('select id, articolo_id, quantita, ordine_riga_id from movimenti_righe where movimento_id = $1', [id]);
  viaggio.set(id, { da, a, righe: salvate.map((r) => ({ riga: Number(r.id), art: r.articolo_id, q: Number(r.quantita), ordineRiga: r.ordine_riga_id && Number(r.ordine_riga_id) })) });
  for (const r of viaggio.get(id).righe) {
    evento(id, da, r.art, -r.q, null);
    if (r.ordineRiga) righeOrdine.get(r.ordineRiga).mandata += r.q;
  }
  return id;
}
async function ricevi(c, id, mancanti = []) {   // mancanti: [{ riga, q, scelta }]
  const t = viaggio.get(id);
  if (mancanti.length) await rpc(c, 'ricevi_con_mancanti', [id, mancanti.map((m) => ({ riga: m.riga, quantita: m.q, scelta: m.scelta, motivo: 'prova massiva' }))], ['bigint', 'jsonb']);
  else await rpc(c, 'conferma_ricezione', [id], ['bigint']);
  for (const m of mancanti) {
    const r = t.righe.find((x) => x.riga === m.riga);
    const ev = eventi.find((e) => e.mid === id && e.sede === t.da && e.art === r.art);
    ev.qq += m.q; r.q -= m.q;                                  // i pezzi non partiti restano a chi manda
    if (r.ordineRiga) { righeOrdine.get(r.ordineRiga).mandata -= m.q; if (m.scelta === 'cancella') righeOrdine.get(r.ordineRiga).annullata += m.q; }
  }
  for (const r of t.righe) if (r.q) evento(id, t.a, r.art, r.q, ANNO);   // chi riceve: anno della ricezione
  viaggio.delete(id);
}
async function annullaTrasferimento(c, id) {
  await rpc(c, 'annulla_movimento', [id], ['bigint']);
  const t = viaggio.get(id);
  for (let i = eventi.length - 1; i >= 0; i--) if (eventi[i].mid === id) eventi.splice(i, 1);
  for (const r of t.righe) if (r.ordineRiga) righeOrdine.get(r.ordineRiga).mandata -= r.q;
  viaggio.delete(id);
}
async function scarica(c, tipo, sede, righe, extra = {}) {   // vendite o diminuzioni: righe [{ a, q }]
  const id = await salvaMov(c, { tipo, sede_id: sede, ...extra }, righe.map((r) => ({ articolo_id: r.a.id, quantita: r.q })));
  righe.forEach((r) => evento(id, sede, r.a.id, -r.q, null));
  return id;
}
/** Giacenza della sede secondo il quaderno (per non chiedere mai più di quello che c'è). */
const disponibile = (sede, a) => totale(lottiAttesi().get(sede + '|' + a.id));

const nuovoArt = async (c, dati) => {
  const id = await rpc(c, 'salva_articolo', [null, { descrizione: 'Prova massiva', costo_netto: 10, prezzo_vendita_ivato: 25, ...dati }, null], ['uuid', 'jsonb', 'timestamptz']);
  const r = (await q('select id, codice, barcode, numero_interno, modificato_il from articoli where id = $1', [id]))[0];
  const a = { id, codice: r.codice, barcode: r.barcode, numero: Number(r.numero_interno), tipo: dati.tipo ?? 'nuovo' };
  art.push(a);
  return a;
};
const conAnno = async (a, anno = ANNO) => (await q('select barcode_con_anno($1::uuid, $2::int) b', [a.id, anno]))[0].b;
const leggi = async (codice) => (await u.query('select articolo_id, anno from leggi_barcode($1)', [codice])).rows;
const cerca = async (testo, sede = SMM, forn = null, solo = false, altra = null) =>
  (await u.query('select id, codice, esatto from cerca_articoli($1, $2, $3::uuid, $4, $5)', [testo, sede, forn, solo, altra])).rows;

beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');
  u = await utente(inject('dbUrl'), 'admin@prova.test');
  s = await servizio(inject('dbUrl'));
  for (let i = 0; i < 8; i++) pc.push(await utente(inject('dbUrl'), 'admin@prova.test'));
  Object.assign(segno, Object.fromEntries((await q('select codice, segno from tipi_movimento')).map((r) => [r.codice, r.segno])));
  // niente inventari aperti nelle sedi della prova (bloccherebbero tutto)
  await s.query(`delete from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id = any($1)`, [TUTTE]);
  fornMC = (await q('select id from fornitori where sede_collegata = $1 limit 1', [MC]))[0]?.id ?? await nuovoFornitore(s, { sede_collegata: MC, ragione_sociale: 'MAGAZZINO CENTRALE' });
}, 60000);
afterAll(async () => { await u.end(); await s.end(); await Promise.all(pc.map((c) => c.end())); });

describe('Prova massiva', () => {
  const fornitori = [];
  const vecchie = [];   // articoli "di prima": barcode del vecchio gestionale o di produttore, senza anno
  const uniti = [];     // { tiene, togli } codici doppi uniti come nel file 54

  test(`1. anagrafiche: 5 fornitori nuovi, ${N} articoli nuovi, varianti, montati, vecchie etichette; barcode validi e numeri interni unici`, async () => {
    for (let i = 0; i < 5; i++) fornitori.push(await nuovoFornitore(s, { ragione_sociale: 'Fornitore massivo ' + i }));
    const base = unico('PM');
    for (let i = 0; i < N; i++) await nuovoArt(u, { codice: `${base}-${i}`, descrizione: `Articolo massivo ${i} ${['calice', 'stola', 'candela', 'libro', 'icona'][i % 5]}`, fornitore_id: fornitori[i % 5], costo_netto: 5 + (i % 7), tipo: 'nuovo' });
    // varianti (stesso modello, colori diversi)
    for (const col of ['AV', 'RS', 'VR', 'VL']) await nuovoArt(u, { codice: `${base}-STOLA ${col}`, descrizione: `Stola variante ${col}`, fornitore_id: fornitori[1], tipo: 'variante' });
    // vecchie etichette: articoli importati dal vecchio gestionale con barcode 250…269 o di produttore (EAN 80…)
    for (let i = 0; i < 6; i++) {
      const d = (i % 2 ? '25' : '80') + String(1000000000 + intero(0, 899999999)).slice(0, 10);
      const ean = d + String((10 - [...d].reduce((t, c, j) => t + (+c) * (j % 2 ? 3 : 1), 0) % 10) % 10);
      await s.query(`insert into articoli (codice, descrizione, barcode, costo_netto, prezzo_vendita_ivato, fornitore_id) values ($1, 'Articolo di prima ' || $1, $2, 8, 20, $3)`, [`${base}-OLD${i}`, ean, fornitori[2]]);
      // barcode per sede (database/65): le vecchie etichette valgono in ogni sede, come dopo la copia fatta dal file 65
      await s.query(`insert into barcode_per_sede (articolo_id, sede_id, barcode, principale) select a.id, d.id, a.barcode, true from articoli a cross join sedi d where a.codice = $1 and a.barcode !~ '^200'`, [`${base}-OLD${i}`]);
      const r = (await q('select id, codice, barcode, numero_interno from articoli where codice = $1', [`${base}-OLD${i}`]))[0];
      const a = { id: r.id, codice: r.codice, barcode: r.barcode, numero: Number(r.numero_interno), tipo: 'vecchia' };
      art.push(a); vecchie.push(a);
    }
    // montati: calice = nodo + coppa, set = 2 candele + 1 icona
    const pezzi = art.filter((a) => a.tipo === 'nuovo');
    const montati = [[pezzi[0], pezzi[1]], [pezzi[2], pezzi[2], pezzi[4]]];
    for (const [i, comp] of montati.entries()) {
      const conti = new Map(); comp.forEach((p) => conti.set(p.id, (conti.get(p.id) ?? 0) + 1));
      await nuovoArt(u, { codice: `${base}-MONT${i}`, descrizione: `Montato ${i}`, fornitore_id: fornMC, componenti: [...conti].map(([id, n]) => ({ articolo_id: id, quantita: n })), tipo: 'montato' });
    }
    // un articolo non può contenere se stesso
    const m0 = art.find((a) => a.tipo === 'montato');
    expect(await errore(rpc(u, 'salva_articolo', [m0.id, { componenti: [{ articolo_id: m0.id, quantita: 1 }] }, null], ['uuid', 'jsonb', 'timestamptz']))).toMatch(/se stesso|stesso/i);

    const numeri = art.map((a) => a.numero);
    expect(new Set(numeri).size).toBe(numeri.length);
    for (const a of art) {
      expect(P.eanValido(a.barcode), a.codice).toBe(true);
      if (a.tipo !== 'vecchia') expect(Number(a.barcode.slice(3, 12)), a.codice).toBe(a.numero);
    }
    const doppi = await q(`select barcode, count(*)::int n from articoli where barcode is not null and attivo group by barcode having count(*) > 1 and barcode = any($1)`, [art.map((a) => a.barcode)]);
    expect(doppi).toEqual([]);
  }, 120000);

  test(`2. barcode con l'anno ${ANNO} e vecchie etichette senza anno: database, Angular (cerca_articoli) e prototipo trovano sempre lo stesso articolo`, async () => {
    const proto = art.map((a) => P.articoloDalDb({ id: a.id, codice: a.codice, descrizione: 'x', barcode: a.barcode, numero_interno: a.numero, costo_netto: 1, prezzo_vendita_ivato: 1 }, 0));
    P.ARTICOLI.length = 0; P.ARTICOLI.push(...proto);
    const errori = [];
    for (const a of art) {
      const b = await conAnno(a);
      if (!P.eanValido(b)) errori.push(`${a.codice}: barcode ${ANNO} non valido ${b}`);
      if (P.barcodeConAnno(a.numero, ANNO) !== b) errori.push(`${a.codice}: prototipo ${P.barcodeConAnno(a.numero, ANNO)} ≠ database ${b}`);
      const l = await leggi(b);
      if (JSON.stringify(l) !== JSON.stringify([{ articolo_id: a.id, anno: ANNO }])) errori.push(`${a.codice}: leggi_barcode(${b}) = ${JSON.stringify(l)}`);
      const v = await leggi(a.barcode);
      if (JSON.stringify(v) !== JSON.stringify([{ articolo_id: a.id, anno: null }])) errori.push(`${a.codice}: vecchia etichetta ${a.barcode} = ${JSON.stringify(v)}`);
      if (P.leggiBarcodeAnno(a.barcode) !== null) errori.push(`${a.codice}: la vecchia etichetta ${a.barcode} viene letta come barcode con anno`);
      for (const t of [b, a.barcode, a.codice.toLowerCase()]) {
        const r = await cerca(t);
        if (!r.length || r[0].id !== a.id || !r[0].esatto) errori.push(`${a.codice}: cerca_articoli(${t}) → ${r[0]?.codice ?? 'niente'}`);
        // ordine al Magazzino Centrale (solo articoli del fornitore + quelli del Centrale): la pistola trova lo stesso
        const o = await cerca(t, SMM, fornMC, true, MC);
        if (!o.length || o[0].id !== a.id) errori.push(`${a.codice}: ordine al Centrale, cerca(${t}) → ${o[0]?.codice ?? 'niente'}`);
        const p = P.cercaArticoli(t);
        if (!p.length || p[0].id !== a.id) errori.push(`${a.codice}: prototipo cercaArticoli(${t}) → ${p[0]?.codice ?? 'niente'}`);
      }
    }
    expect(errori).toEqual([]);
  }, 180000);

  test('3. modifiche alle anagrafiche: descrizione, fornitore, costi e prezzi cambiano; codice, barcode e numero interno no; versione vecchia rifiutata', async () => {
    const da = art.filter((a, i) => a.tipo !== 'vecchia' && i % 3 === 0);
    for (const a of da) {
      const v = (await q('select modificato_il from articoli where id = $1', [a.id]))[0].modificato_il;
      await rpc(u, 'salva_articolo', [a.id, { descrizione: `Modificato ${a.codice}`, fornitore_id: scegli(fornitori), costo_netto: 12.34, prezzo_vendita_ivato: 30.1, codice: 'NON-CAMBIA', barcode: '4006381333931' }, v], ['uuid', 'jsonb', 'timestamptz']);
      // un secondo computer con la scheda aperta da prima: rifiutato, niente sovrascritto
      expect(await errore(rpc(pc[0], 'salva_articolo', [a.id, { descrizione: 'vecchia scheda' }, v], ['uuid', 'jsonb', 'timestamptz']))).toMatch(/CONFLITTO/);
    }
    const dopo = await q('select id, codice, barcode, numero_interno, descrizione, costo_netto from articoli where id = any($1::uuid[])', [da.map((a) => a.id)]);
    for (const r of dopo) {
      const a = da.find((x) => x.id === r.id);
      expect([r.codice, r.barcode, Number(r.numero_interno), r.descrizione, Number(r.costo_netto)]).toEqual([a.codice, a.barcode, a.numero, `Modificato ${a.codice}`, 12.34]);
      expect((await cerca(`modificato ${a.codice}`))[0]?.id).toBe(a.id);
      expect((await leggi(await conAnno(a)))[0].articolo_id).toBe(a.id);
    }
  }, 120000);

  test('4. giacenze di partenza: ordine a fornitore esterno del Centrale, carichi parziali in anni diversi, inevasi del fornitore, carichi nelle filiali', async () => {
    const tutti = art.filter((a) => a.tipo !== 'montato');
    // ordine del Centrale a un fornitore esterno per tutto, poi due arrivi parziali e un "non arriverà più"
    const ord = await salvaMov(u, { tipo: 'ordine_fornitore', sede_id: MC, fornitore_id: fornitori[0] }, tutti.map((a) => ({ articolo_id: a.id, quantita: 40, quantita_ordinata: 40 })));
    const righe = await q('select id, articolo_id from movimenti_righe where movimento_id = $1', [ord]);
    const rigaDi = new Map(righe.map((r) => [r.articolo_id, Number(r.id)]));
    const c1 = Number(await rpc(u, 'salva_carico', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: MC, fornitore_id: fornitori[0], data_movimento: OGGI, anno_acquisto: ANNO - 2 },
      tutti.map((a) => ({ articolo_id: a.id, quantita: 25, quantita_ordinata: 40, ordine_riga_id: rigaDi.get(a.id), prezzo: 10 })), [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']));
    tutti.forEach((a) => evento(c1, MC, a.id, 25, ANNO - 2));
    expect((await q('select stato from movimenti where id = $1', [ord]))[0].stato).toBe('Evaso');
    const inevF = new Map((await q('select ordine_riga_id, residuo from inevasi_fornitori where ordine_id = $1', [ord])).map((r) => [Number(r.ordine_riga_id), Number(r.residuo)]));
    expect([...inevF.values()].every((v) => v === 15)).toBe(true);
    // il resto: metà arriva (anno dopo), metà "non arriverà più" per alcuni
    const c2 = Number(await rpc(u, 'salva_carico', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: MC, fornitore_id: fornitori[0], data_movimento: OGGI, anno_acquisto: ANNO - 1 },
      tutti.map((a) => ({ articolo_id: a.id, quantita: 10, quantita_ordinata: 15, ordine_riga_id: rigaDi.get(a.id), prezzo: 10 })), []], ['bigint', 'jsonb', 'jsonb', 'bigint[]']));
    tutti.forEach((a) => evento(c2, MC, a.id, 10, ANNO - 1));
    for (const a of tutti.slice(0, 10)) await rpc(u, 'annulla_inevaso', [rigaDi.get(a.id), 5, 'fuori produzione (prova massiva)'], ['bigint', 'numeric', 'text']);
    const resto = (await q('select articolo_id, residuo, annullata, arrivata from inevasi_fornitori where ordine_id = $1', [ord]));
    for (const r of resto) {
      const i = tutti.findIndex((a) => a.id === r.articolo_id);
      expect([Number(r.arrivata), Number(r.annullata), Number(r.residuo)]).toEqual([35, i < 10 ? 5 : 0, i < 10 ? 0 : 5]);
    }
    // più del residuo dal fornitore: chiesto di confermare (ORDINE_GIA_CARICATO), non caricato di nascosto
    expect(await errore(rpc(u, 'salva_carico', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: MC, fornitore_id: fornitori[0], data_movimento: OGGI },
      [{ articolo_id: tutti[0].id, quantita: 3, quantita_ordinata: 0, ordine_riga_id: rigaDi.get(tutti[0].id), prezzo: 10 }], []], ['bigint', 'jsonb', 'jsonb', 'bigint[]']))).toMatch(/ORDINE_GIA_CARICATO/);
    // filiali: un po' di merce loro, anni vecchi (le vecchie etichette)
    for (const sede of FILIALI) await carica(u, sede, mescola(tutti).slice(0, 15).map((a) => ({ a, q: intero(2, 9), anno: scegli([ANNO - 3, ANNO - 1, ANNO]) })));
    // montaggio al Centrale: 5 calici e 3 set
    const [m0, m1] = art.filter((a) => a.tipo === 'montato');
    const pezzi = art.filter((a) => a.tipo === 'nuovo');
    const idM = await salvaMov(u, { tipo: 'montaggio', sede_id: MC, anno_acquisto: ANNO }, [
      { articolo_id: m0.id, quantita: 5, anno_acquisto: ANNO }, { articolo_id: pezzi[0].id, quantita: -5 }, { articolo_id: pezzi[1].id, quantita: -5 },
      { articolo_id: m1.id, quantita: 3, anno_acquisto: ANNO }, { articolo_id: pezzi[2].id, quantita: -6 }, { articolo_id: pezzi[4].id, quantita: -3 }]);
    for (const [a, qq] of [[m0, 5], [pezzi[0], -5], [pezzi[1], -5], [m1, 3], [pezzi[2], -6], [pezzi[4], -3]]) evento(idM, MC, a.id, qq, ANNO);
    expect(await controllaTutto('partenza')).toEqual([]);
  }, 180000);

  test('5. codici doppi CAL SMM / Magazzino Centrale uniti (come il file 54): giacenze sommate; le vecchie etichette di SMM NON portano al codice del Centrale (si ristampano)', async () => {
    const base = unico('UNI');
    for (let i = 0; i < 4; i++) {
      const tiene = await nuovoArt(u, { codice: `${base}-K ${i}`, descrizione: `Unito ${i} (codice del Centrale)`, fornitore_id: fornMC, tipo: 'unito' });
      const togli = await nuovoArt(u, { codice: `${base}-K${i}`, descrizione: `Unito ${i} (codice di SMM)`, fornitore_id: fornitori[3], tipo: 'tolto' });
      uniti.push({ tiene, togli });
      await carica(u, MC, [{ a: tiene, q: 30, anno: ANNO - 2 }]);
      await carica(u, SMM, [{ a: togli, q: 4 + i, anno: ANNO - 3 }]);
      if (i % 2) await carica(u, SEDI.ba, [{ a: togli, q: 2, anno: ANNO - 1 }]);
    }
    // ordine di SMM al Centrale sul codice che sparisce (fatto prima dell'unione)
    await ordinaAlCentrale(u, SMM, uniti.map((x) => ({ a: x.togli, q: 3 })));
    const prima = await q('select sede_id, sum(quantita)::numeric q from giacenze group by 1 order by 1');
    await s.query(FUNZ_UNISCI);
    for (const x of uniti) expect(await rpc(s, '_unisci_articolo', [x.tiene.codice, x.togli.codice], ['text', 'text'])).toMatch(/righe spostate/);
    await s.query('drop function _unisci_articolo(text, text, boolean)');
    expect(await q('select sede_id, sum(quantita)::numeric q from giacenze group by 1 order by 1')).toEqual(prima);
    // il quaderno: tutto quello del codice tolto ora è del codice che resta
    for (const x of uniti) {
      eventi.filter((e) => e.art === x.togli.id).forEach((e) => { e.art = x.tiene.id; });
      for (const r of righeOrdine.values()) if (r.art === x.togli.id) r.art = x.tiene.id;
      art.splice(art.indexOf(x.togli), 1);
    }
    expect(await controllaTutto('dopo unione')).toEqual([]);
    // scelta dell'utente: le vecchie etichette dei codici tolti NON si ricollegano da sole al codice del Centrale (si ristampano).
    // Il codice del Centrale si trova col suo barcode e con quello con l'anno; quello tolto resta solo come articolo disattivato.
    const proto = art.map((a) => P.articoloDalDb({ id: a.id, codice: a.codice, descrizione: 'x', barcode: a.barcode, numero_interno: a.numero, costo_netto: 1, prezzo_vendita_ivato: 1 }, 0));
    P.ARTICOLI.length = 0; P.ARTICOLI.push(...proto);
    const errori = [];
    for (const { tiene, togli } of uniti) {
      expect((await q('select attivo, barcode from articoli where id = $1', [togli.id]))[0]).toEqual({ attivo: false, barcode: togli.barcode });
      for (const t of [togli.barcode, togli.codice.toLowerCase()]) {
        if (/^d+$/.test(t) && JSON.stringify(await leggi(t)) !== JSON.stringify([{ articolo_id: togli.id, anno: null }])) errori.push(`leggi_barcode(${t}) ricollegato: ${JSON.stringify(await leggi(t))}`);
        if ((await cerca(t)).some((r) => r.id === tiene.id && r.esatto)) errori.push(`cerca_articoli(${t}) porta da solo a ${tiene.codice}`);
        if ((await cerca(t)).some((r) => r.id === togli.id)) errori.push(`cerca_articoli(${t}) trova il codice disattivato`);
        if ((await cerca(t, SMM, fornMC, true, MC)).some((r) => r.id === tiene.id && r.esatto)) errori.push(`ordine al Centrale: cerca(${t}) porta da solo a ${tiene.codice}`);
        if (P.cercaArticoli(t).some((r) => r.id === tiene.id || r.id === togli.id)) errori.push(`prototipo: cercaArticoli(${t}) trova ${P.cercaArticoli(t)[0].codice}`);
      }
      for (const t of [tiene.barcode, await conAnno(tiene)]) {
        const r = await cerca(t);
        if (!r.length || r[0].id !== tiene.id || !r[0].esatto) errori.push(`cerca_articoli(${t}) → ${r[0]?.codice ?? 'niente'} invece di ${tiene.codice}`);
        if (P.cercaArticoli(t)[0]?.id !== tiene.id) errori.push(`prototipo: cercaArticoli(${t}) → ${P.cercaArticoli(t)[0]?.codice ?? 'niente'}`);
      }
      // sull'articolo disattivato non si crea un barcode
      if (!/DISATTIVATO/.test(await errore(rpc(u, 'crea_barcode', [togli.id, null, null], ['uuid', 'text', 'text'])) ?? '')) errori.push(`crea_barcode su ${togli.codice} disattivato non rifiutato`);
    }
    expect(errori).toEqual([]);
  }, 180000);

  test(`6. ${GIRI} giri: ordini massivi delle filiali al Centrale, preparazioni parziali, ricezioni (anche con mancanti), inevasi mandati in più fasi`, async () => {
    const ordinabili = art.filter((a) => a.tipo !== 'tolto');
    for (let giro = 0; giro < GIRI; giro++) {
      // ordini: SMM su decine di articoli (nuovi, varianti, montati, vecchie etichette, codici uniti), le altre filiali su meno
      const ordini = [];
      for (const sede of FILIALI) {
        const quanti = sede === SMM ? Math.min(30, ordinabili.length) : intero(4, 12);
        const scelti = sede === SMM ? [...uniti.map((x) => x.tiene), ...vecchie, ...mescola(ordinabili)].filter((a, i, l) => l.indexOf(a) === i).slice(0, quanti) : mescola(ordinabili).slice(0, quanti);
        // come la pagina: l'articolo si trova sparando il barcode con l'anno o la vecchia etichetta
        for (const a of scelti.slice(0, 5)) expect((await cerca(caso() < 0.5 ? a.barcode : await conAnno(a), sede, fornMC, true, MC))[0]?.id).toBe(a.id);
        ordini.push(await ordinaAlCentrale(u, sede, scelti.map((a) => ({ a, q: intero(1, 6) }))));
      }
      // il Centrale le vede tutte da preparare
      const daPrep = new Set((await q(`select distinct ordine_id from inevasi where sede_fornitrice = $1 and stato_ordine = 'Definitivo'`, [MC])).map((r) => Number(r.ordine_id)));
      for (const o of ordini) expect(daPrep.has(o)).toBe(true);
      expect(await controllaTutto(`giro ${giro} dopo gli ordini`)).toEqual([]);

      // il Centrale prepara: per ogni riga manda tutto, una parte o niente (mai più della giacenza)
      for (const o of mescola(ordini)) {
        const righe = [...righeOrdine].filter(([, r]) => r.ordine === o);
        const sede = righe[0][1].sede;
        const manda = [];
        for (const [id, r] of righe) {
          const disp = disponibile(MC, { id: r.art }) - manda.filter((x) => x.art === r.art).reduce((t, x) => t + x.q, 0);
          const vuole = caso() < 0.6 ? r.ordinata : intero(0, r.ordinata);
          const qq = Math.min(vuole, Math.max(0, disp));
          if (qq > 0) manda.push({ art: r.art, q: qq, ordineRiga: id });
        }
        if (manda.length) await trasferisci(u, MC, sede, manda, [o]);
        else await rpc(u, 'evadi_ordini_senza_trasferimento', [[o]], ['bigint[]']);
      }
      expect(await controllaTutto(`giro ${giro} dopo le preparazioni`)).toEqual([]);
      // mandare più della giacenza: rifiutato
      const scarso = art.find((a) => a.tipo !== 'tolto' && disponibile(MC, a) < 1000);
      expect(await errore(trasferisci(u, MC, SMM, [{ art: scarso.id, q: disponibile(MC, scarso) + 1 }]))).toMatch(/[Gg]iacenza/);

      // le filiali ricevono: quasi tutto, a volte con articoli non arrivati (negli inevasi o cancellati), uno resta in viaggio
      const arrivi = [...viaggio.keys()].filter((id) => viaggio.get(id).da === MC);
      for (const [i, id] of arrivi.entries()) {
        if (i === arrivi.length - 1 && giro < GIRI - 1) continue;   // resta in viaggio fino al giro dopo
        const t = viaggio.get(id);
        const mancanti = caso() < 0.35 ? t.righe.filter(() => caso() < 0.3).map((r) => ({ riga: r.riga, q: intero(1, r.q), scelta: caso() < 0.6 ? 'inevaso' : 'cancella' })) : [];
        await ricevi(u, id, mancanti);
      }
      expect(await controllaTutto(`giro ${giro} dopo le ricezioni`)).toEqual([]);

      // inevasi accumulati: il Centrale li manda in più fasi (prima metà, poi il resto) o li cancella
      const inev = [...righeOrdine].filter(([, r]) => r.ordinata - r.mandata - r.annullata > 0);
      for (const sede of FILIALI) {
        const sue = inev.filter(([, r]) => r.sede === sede);
        if (!sue.length) continue;
        const manda = [];
        for (const [id, r] of sue) {
          const res = r.ordinata - r.mandata - r.annullata;
          if (caso() < 0.2) { const x = intero(1, res); await rpc(u, 'annulla_inevaso', [id, x, 'non lo produciamo più (prova massiva)'], ['bigint', 'numeric', 'text']); r.annullata += x; continue; }
          const qq = Math.min(Math.ceil(res / 2), disponibile(MC, { id: r.art }) - manda.filter((x) => x.art === r.art).reduce((t, x) => t + x.q, 0));
          if (qq > 0) manda.push({ art: r.art, q: qq, ordineRiga: id });
        }
        if (manda.length) { const id = await trasferisci(u, MC, sede, manda); await ricevi(u, id); }
      }
      // cancellare più del residuo: rifiutato
      const una = [...righeOrdine].find(([, r]) => r.ordinata - r.mandata - r.annullata > 0);
      if (una) expect(await errore(rpc(u, 'annulla_inevaso', [una[0], una[1].ordinata + 1, 'troppo'], ['bigint', 'numeric', 'text']))).not.toBeNull();
      expect(await controllaTutto(`giro ${giro} dopo gli inevasi`)).toEqual([]);

      // il Centrale si rifornisce dal fornitore esterno (anno in corso) per il giro dopo
      await carica(u, MC, ordinabili.filter((a) => a.tipo !== 'montato').map((a) => ({ a, q: intero(5, 20), anno: ANNO })), { fornitore_id: fornitori[giro % 5] });
    }
    // codici: ogni riga di trasferimento ha lo stesso articolo della riga d'ordine che evade (stesso codice, stessa etichetta)
    const storti = await q(`select t.id from movimenti_righe t join movimenti_righe o on o.id = t.ordine_riga_id where t.articolo_id <> o.articolo_id and o.articolo_id = any($1::uuid[])`, [art.map((a) => a.id)]);
    expect(storti).toEqual([]);
  }, 600000);

  test('7. trasferimenti casuali e massivi dalle filiali (tra filiali e verso il Centrale), annullati, ricevuti, in viaggio', async () => {
    const sposta = art.filter((a) => a.tipo !== 'tolto');
    for (let i = 0; i < 25 * GIRI; i++) {
      const da = scegli(FILIALI), a = scegli([...TUTTE.filter((x) => x !== da)]);
      const righe = mescola(sposta).filter((x) => disponibile(da, x) > 0).slice(0, intero(1, 6)).map((x) => ({ art: x.id, q: intero(1, disponibile(da, x)) }));
      if (!righe.length) continue;
      const id = await trasferisci(pc[i % pc.length], da, a, righe);
      const r = caso();
      if (r < 0.15) await annullaTrasferimento(u, id);
      else if (r < 0.85) await ricevi(u, id, caso() < 0.2 ? [{ riga: viaggio.get(id).righe[0].riga, q: 1, scelta: 'inevaso' }] : []);
    }
    // più della giacenza dalla filiale: rifiutato; chi manda non può ricevere al posto dell'altro
    const da = SEDI.fi, x = sposta.find((a) => disponibile(da, a) >= 0);
    expect(await errore(trasferisci(u, da, SMM, [{ art: x.id, q: disponibile(da, x) + 1 }]))).toMatch(/[Gg]iacenza/);
    const fermo = [...viaggio.keys()][0];
    if (fermo) {
      await ricevi(u, fermo);
      expect(await errore(rpc(u, 'conferma_ricezione', [fermo], ['bigint']))).toMatch(/ricevut/i);
      expect(await errore(rpc(u, 'annulla_movimento', [fermo], ['bigint']))).not.toBeNull();   // già ricevuto: non si annulla più
    }
    expect(await controllaTutto('dopo i trasferimenti casuali')).toEqual([]);
  }, 600000);

  test('8. vendite con la pistola a SMM (vecchie etichette, barcode con l\'anno, codici uniti): escono sempre dal lotto più vecchio', async () => {
    const giornata = [];
    for (const a of mescola(art.filter((x) => x.tipo !== 'tolto' && disponibile(SMM, x) > 0)).slice(0, 25)) {
      const etichetta = scegli([a.barcode, await conAnno(a), await conAnno(a, ANNO - 1)]);
      const trovato = (await cerca(etichetta))[0];
      expect(trovato?.id, etichetta).toBe(a.id);
      giornata.push({ a, q: intero(1, disponibile(SMM, a)) });
    }
    // codici uniti: la vecchia etichetta di SMM non vende niente (va ristampata); l'etichetta nuova con l'anno sì
    for (const { tiene, togli } of uniti) {
      expect((await cerca(togli.barcode)).map((r) => r.id)).not.toContain(tiene.id);
      expect((await cerca(await conAnno(tiene)))[0]?.id).toBe(tiene.id);
      const g = giornata.find((x) => x.a === tiene);
      if (disponibile(SMM, tiene) > (g?.q ?? 0)) { if (g) g.q++; else giornata.push({ a: tiene, q: 1 }); }
    }
    await scarica(u, 'vendite_giornaliere', SMM, giornata, { causale: unico('Vendite massive '), _doppia_ok: true });
    // diminuzione (rotti) e vendita di troppo: rifiutata
    const rotto = giornata.find((x) => disponibile(SMM, x.a) > 0);
    if (rotto) await scarica(u, 'diminuzione_giacenza', SMM, [{ a: rotto.a, q: 1 }], { motivo: 'Rotta' });
    const troppo = art.find((x) => x.tipo !== 'tolto');
    expect(await errore(scarica(u, 'vendite_giornaliere', SMM, [{ a: troppo, q: disponibile(SMM, troppo) + 1 }], { causale: unico('Troppo '), _doppia_ok: true }))).toMatch(/[Gg]iacenza/);
    expect(await controllaTutto('dopo le vendite')).toEqual([]);
  }, 300000);

  test('9. anagrafiche cambiate a merce già mossa: giacenze, anni, inevasi, righe dei movimenti e prezzi dei documenti non cambiano', async () => {
    const ids = art.map((a) => a.id);
    const fotoRighe = await q('select id, articolo_id, quantita, prezzo from movimenti_righe where articolo_id = any($1::uuid[]) order by id', [ids]);
    for (const a of art.filter((x) => x.tipo !== 'tolto' && x.tipo !== 'vecchia')) {
      const v = (await q('select modificato_il from articoli where id = $1', [a.id]))[0].modificato_il;
      await rpc(u, 'salva_articolo', [a.id, { descrizione: `Rinominato ${a.codice}`, fornitore_id: scegli([...fornitori, fornMC]), costo_netto: 99.99, prezzo_vendita_ivato: 199.9, sconto: 10 }, v], ['uuid', 'jsonb', 'timestamptz']);
    }
    expect(await q('select id, articolo_id, quantita, prezzo from movimenti_righe where articolo_id = any($1::uuid[]) order by id', [ids])).toEqual(fotoRighe);
    expect(await controllaTutto('dopo le modifiche alle anagrafiche')).toEqual([]);
    for (const a of art.filter((x) => x.tipo !== 'tolto').slice(0, 15)) {
      expect((await cerca(await conAnno(a)))[0]?.id).toBe(a.id);
      expect((await cerca(a.barcode))[0]?.id).toBe(a.id);
    }
  }, 300000);

  test('10. tanti computer insieme: trasferimenti, ricezioni, vendite e ordini in parallelo; poi tutto torna coi movimenti veri', async () => {
    const ids = art.map((a) => a.id);
    const fatti = { ok: 0, rifiutati: 0 }, strani = [];
    const PREVISTI = /[Gg]iacenza|CONFLITTO|già ricevut|ricevut|GIORNATA_ESISTE|ORDINE_GIA|non si può|Non si può|annullat|non trovato/;
    for (let ondata = 0; ondata < 4 * GIRI; ondata++) {
      const giac = await q('select sede_id, articolo_id, quantita from giacenze where articolo_id = any($1::uuid[]) and sede_id = any($2) and quantita > 0', [ids, TUTTE]);
      const inViaggio = await q(`select id from movimenti where tipo = 'trasferimento_a_filiale' and stato in ('Definitivo','Evaso') and ricevuto_il is null and (sede_id = any($1)) order by random() limit 8`, [TUTTE]);
      await Promise.all(pc.map(async (c, i) => {
        try {
          const r = caso();
          if (r < 0.4 && giac.length) {
            const g = scegli(giac);
            await rpc(c, 'salva_movimento', [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: g.sede_id, sede_altra_id: scegli(TUTTE.filter((x) => x !== g.sede_id)), data_movimento: OGGI },
              [{ articolo_id: g.articolo_id, quantita: intero(1, Number(g.quantita)), prezzo: 10 }]], ['bigint', 'jsonb', 'jsonb']);
          } else if (r < 0.65 && inViaggio[i]) {
            await rpc(c, 'conferma_ricezione', [inViaggio[i].id], ['bigint']);
          } else if (r < 0.85 && giac.length) {
            const g = scegli(giac.filter((x) => x.sede_id !== MC));
            if (g) await rpc(c, 'salva_movimento', [null, { tipo: 'vendite_giornaliere', stato: 'Definitivo', sede_id: g.sede_id, data_movimento: OGGI, causale: unico('Par '), _doppia_ok: true },
              [{ articolo_id: g.articolo_id, quantita: intero(1, Number(g.quantita)), prezzo: 10 }]], ['bigint', 'jsonb', 'jsonb']);
          } else {
            await rpc(c, 'salva_movimento', [null, { tipo: 'ordine_fornitore', stato: 'Definitivo', sede_id: scegli(FILIALI), fornitore_id: fornMC, data_movimento: OGGI },
              [{ articolo_id: scegli(ids), quantita: intero(1, 5), prezzo: 10 }]], ['bigint', 'jsonb', 'jsonb']);
          }
          fatti.ok++;
        } catch (e) { fatti.rifiutati++; if (!PREVISTI.test(e.message)) strani.push(e.message); }
      }));
    }
    expect(strani).toEqual([]);
    expect(fatti.ok).toBeGreaterThan(0);
    // ricontrollo dai movimenti veri (non dal quaderno): giacenza = somma dei movimenti, anni = giacenza, nessun lotto negativo, inevasi mai negativi
    const errori = [];
    for (const sede of TUTTE) {
      const anni = new Map();
      for (const r of await q('select articolo_id, anno, quantita from giacenza_per_anno($1) where articolo_id = any($2::uuid[])', [sede, ids])) {
        anni.set(r.articolo_id, (anni.get(r.articolo_id) ?? 0) + Number(r.quantita));
        if (Number(r.quantita) < 0) errori.push(`${sede} ${r.articolo_id} anno ${r.anno}: ${r.quantita}`);
      }
      const giac = new Map((await q('select articolo_id, quantita from giacenze where sede_id = $1 and articolo_id = any($2::uuid[])', [sede, ids])).map((r) => [r.articolo_id, Number(r.quantita)]));
      for (const a of art) {
        const g = giac.get(a.id) ?? 0, atteso = await giacenzaAttesa(s, sede, a.id);
        if (g !== atteso) errori.push(`${sede} ${a.codice}: giacenza ${g}, dai movimenti ${atteso}`);
        if ((anni.get(a.id) ?? 0) !== g) errori.push(`${sede} ${a.codice}: somma anni ${anni.get(a.id) ?? 0} ≠ giacenza ${g}`);
        if (g < 0) errori.push(`${sede} ${a.codice}: giacenza negativa ${g}`);
      }
    }
    expect((await q('select count(*)::int n from inevasi where residuo < 0'))[0].n).toBe(0);
    expect(errori).toEqual([]);
  }, 600000);
});
