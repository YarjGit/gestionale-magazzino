// SCENARIO INVENTARIO (08/12/2026): Magazzino Centrale (tutto il magazzino, >80% contati) e CAL SMM Roma (volumi grandi, anni misti),
// correzioni durante il conteggio, vendite negozio/e-commerce bloccate durante e libere dopo, carichi e trasferimenti durante,
// conferma e verifiche su giacenze per sede e anno, valori, storico. Le righe dell'inventario hanno la stessa forma che salva la pagina
// riallineamento.html (quantita 0, quantita_contata, anno_acquisto, prezzo = costo dell'articolo, azione 'lascia').
// Gira sul PostgreSQL temporaneo o sul Supabase locale (DB=locale). Mai sul database vero. Il rapporto finisce in tests/rapporto-inventario.json.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { utente, servizio, rpc, errore, salva, OGGI, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const MC = SEDI.mc, SMM = SEDI.smm, ANNO = Number(OGGI.slice(0, 4));
const ANNI = [2019, 2021, 2022, 2023, 2024, 2025, ANNO];
let u, resp, oper, s;
const R = { dati: {}, verifiche: [], difetti: [], tempi: {} };   // rapporto
const nota = (sezione, cosa, atteso, ottenuto, ok = JSON.stringify(atteso) === JSON.stringify(ottenuto)) => { R.verifiche.push({ sezione, cosa, atteso, ottenuto, ok }); return ok; };
const difetto = (gravita, titolo, dettaglio, proposta) => R.difetti.push({ gravita, titolo, dettaglio, proposta });

// generatore con seme fisso (rifacibile identico)
let seme = 20261208;
const caso = () => { seme |= 0; seme = (seme + 0x6D2B79F5) | 0; let t = Math.imul(seme ^ (seme >>> 15), 1 | seme); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const intero = (a, b) => a + Math.floor(caso() * (b - a + 1));
const cent = (v) => Math.round(v * 100) / 100;

beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');
  u = await utente(inject('dbUrl'), 'admin@prova.test');
  resp = await utente(inject('dbUrl'), 'resp@prova.test');
  oper = await utente(inject('dbUrl'), 'oper@prova.test');
  s = await servizio(inject('dbUrl'));
});
afterAll(async () => {
  fs.writeFileSync(path.resolve(qui, '../rapporto-inventario.json'), JSON.stringify(R, null, 1));
  await Promise.all([u, resp, oper, s].map((c) => c.end()));
});

// ---------- strumenti ----------
const lotti = async (sede, ids) => {
  const r = await s.query('select articolo_id, anno, quantita from giacenza_per_anno($1) where articolo_id = any($2::uuid[])', [sede, ids]);
  const m = new Map(); for (const x of r.rows) { const l = m.get(x.articolo_id) || {}; l[x.anno] = Number(x.quantita); m.set(x.articolo_id, l); }
  return m;
};
const giacenze = async (sede, ids) => new Map((await s.query('select articolo_id, quantita from giacenze where sede_id = $1 and articolo_id = any($2::uuid[])', [sede, ids])).rows.map((x) => [x.articolo_id, Number(x.quantita)]));
const pulito = (l) => Object.fromEntries(Object.entries(l || {}).filter(([, q]) => Math.abs(q) > 0.0001).map(([a, q]) => [a, cent(q)]));
const somma = (l) => cent(Object.values(l || {}).reduce((t, q) => t + q, 0));
const righeInv = (conteggi) => conteggi.map((c) => c.azione ? { articolo_id: c.id, quantita: 0, azione: c.azione, prezzo: c.costo, etichette: 0 }
  : { articolo_id: c.id, quantita: 0, quantita_contata: c.contati, anno_acquisto: c.anno, prezzo: c.costo, etichette: 0 });
const salvaInv = (sede, motivo, righe, id = null, c = u) => rpc(c, 'salva_movimento', [id, { tipo: 'riallineamento', stato: 'Provvisorio', sede_id: sede, motivo, data_movimento: OGGI,
  causale: `Inventario di prova (${motivo})`, spese: 0 }, righe], ['bigint', 'jsonb', 'jsonb']);

/** Articoli finti con costo "scomodo" (decimali, centesimi), alcuni a metri (quantità con decimali). */
async function creaArticoli(prefisso, n) {
  const lista = [];
  const valori = [];
  for (let i = 0; i < n; i++) {
    const metri = i % 37 === 0;
    const costo = [0.07, 0.33, 1.99, 3.33, 12.35, 47.5, 99.99, 0.01, 7.77, 250][i % 10] + (i % 3) * 0.1;
    const a = { id: randomUUID(), codice: `${prefisso}/${String(i).padStart(4, '0')}`, costo: cent(costo), metri };
    lista.push(a);
    valori.push(`('${a.id}', '${a.codice}', 'Articolo scenario ${prefisso} ${i}', ${a.costo}, ${a.costo}, '${metri ? 'Metri' : 'Numero'}')`);
  }
  await s.query(`insert into articoli (id, codice, descrizione, costo_lordo, costo_netto, unita_misura) values ${valori.join(',')}`);
  return lista;
}
/** Giacenza di partenza su anni misti: un carico per anno (come gli "esistenza" della migrazione), stesse funzioni della pagina. */
async function caricaAnniMisti(sede, articoli, conZero) {
  const perAnno = new Map(ANNI.map((y) => [y, []]));
  const partenza = new Map();
  for (const a of articoli) {
    const l = {};
    if (!conZero.has(a.id)) {
      const quanti = intero(1, 4);
      for (let k = 0; k < quanti; k++) {
        const y = ANNI[intero(0, ANNI.length - 1)];
        const q = a.metri ? cent(intero(1, 40) / 2) : intero(1, 25);
        l[y] = cent((l[y] || 0) + q);
      }
      for (const [y, q] of Object.entries(l)) perAnno.get(Number(y)).push({ articolo_id: a.id, quantita: q, prezzo: a.costo, anno_acquisto: Number(y) });
    }
    partenza.set(a.id, l);
  }
  for (const [y, righe] of perAnno) if (righe.length) await salva(u, { tipo: 'carico_fornitore', sede_id: sede, anno_acquisto: y, data_movimento: `${y}-06-15`, causale: `Partenza ${y}` }, righe);
  return partenza;
}

// =====================================================================================================================
describe('Scenario inventario: Magazzino Centrale e CAL SMM Roma', () => {
  let artMC, artSMM, partMC, partSMM, storicoPrima;
  const oggiCosto = new Map();

  test('preparazione: articoli e giacenze su anni misti (con giacenze zero e negative dal passato)', async () => {
    const t0 = Date.now();
    artMC = await creaArticoli('SCMC', 220);
    artSMM = await creaArticoli('SCSM', 320);
    [...artMC, ...artSMM].forEach((a) => oggiCosto.set(a.id, a.costo));
    const zeroMC = new Set(artMC.filter((_, i) => i % 11 === 0).map((a) => a.id));          // ~20 articoli senza giacenza
    const zeroSMM = new Set(artSMM.filter((_, i) => i % 13 === 0).map((a) => a.id));
    partMC = await caricaAnniMisti(MC, artMC, zeroMC);
    partSMM = await caricaAnniMisti(SMM, artSMM, zeroSMM);
    // 4 articoli MC con giacenza NEGATIVA ereditata dal vecchio gestionale (riga "esistenza" negativa scritta come la migrazione)
    const negativi = artMC.slice(1, 5);
    const { rows: [m] } = await s.query(`insert into movimenti (tipo, stato, sede_id, data_movimento, causale) values ('esistenza', 'Definitivo', $1, '2018-01-10', 'Migrazione: negativi') returning id`, [MC]);
    for (const a of negativi) {
      await s.query('insert into movimenti_righe (movimento_id, articolo_id, quantita, prezzo, anno_acquisto) values ($1, $2, $3, $4, 2018)', [m.id, a.id, -(somma(partMC.get(a.id)) + 3), a.costo]);
      partMC.get(a.id)[2018] = -(somma(partMC.get(a.id)) + 3);
    }
    // 30 articoli del MC presenti anche a SMM (per la regola "elimina": disattivato solo se nessun'altra sede ne ha)
    const condivisi = artMC.slice(200, 220);
    await salva(u, { tipo: 'carico_fornitore', sede_id: SMM, anno_acquisto: 2024 }, condivisi.map((a) => ({ articolo_id: a.id, quantita: 2, prezzo: a.costo, anno_acquisto: 2024 })));
    // controllo partenza: lotti del database = quelli caricati
    const lMC = await lotti(MC, artMC.map((a) => a.id));
    let diversi = 0; for (const a of artMC) if (JSON.stringify(pulito(lMC.get(a.id))) !== JSON.stringify(pulito(partMC.get(a.id)))) diversi++;
    nota('partenza', 'lotti MC uguali a quelli caricati', 0, diversi);
    expect(diversi).toBe(0);
    R.dati.partenza = { articoliMC: artMC.length, articoliSMM: artSMM.length, senzaGiacenzaMC: zeroMC.size, senzaGiacenzaSMM: zeroSMM.size, negativiMC: negativi.length,
      pezziMC: cent([...partMC.values()].reduce((t, l) => t + somma(l), 0)), pezziSMM: cent([...partSMM.values()].reduce((t, l) => t + somma(l), 0)),
      righeLottiMC: [...partMC.values()].reduce((t, l) => t + Object.keys(pulito(l)).length, 0) };
    storicoPrima = (await s.query(`select m.id, m.tipo, m.stato, m.data_movimento, r.id rid, r.articolo_id, r.quantita, r.prezzo, r.anno_acquisto from movimenti m join movimenti_righe r on r.movimento_id = m.id
      where m.sede_id in ($1, $2) and m.tipo <> 'riallineamento' order by r.id`, [MC, SMM])).rows;
    R.tempi.preparazione = Date.now() - t0;
  });

  // ---------------------------------------------------------------------------------------------------------------
  let invMC, contMC = [], attesoMC = new Map();
  test('MC – conteggio di tutto il magazzino (>80% sparati, anni misti, differenze, contati a 0, lascia, elimina)', async () => {
    const pass1 = [];
    const sparati = artMC.filter((_, i) => i % 7 !== 3);                // ~86%
    for (const a of sparati) {
      const part = pulito(partMC.get(a.id));
      const anni = Object.keys(part).length ? Object.keys(part).map(Number) : [ANNO];
      for (const y of anni) {
        const base = Math.max(0, part[y] || 0);
        const delta = caso() < 0.6 ? 0 : intero(-3, 4);                    // 40% con differenza
        const contati = a.metri ? cent(Math.max(0, base + delta / 2)) : Math.max(0, base + delta);
        pass1.push({ id: a.id, costo: a.costo, anno: y, contati });
      }
    }
    // un paio di articoli trovati in un anno che il gestionale non conosceva
    pass1.push({ id: artMC[11].id, costo: artMC[11].costo, anno: 2018, contati: 4 });   // il gestionale lo dava a zero
    const nonSparati = artMC.filter((_, i) => i % 7 === 3);
    const lascia = nonSparati.slice(0, 6), elimina = [artMC[206], nonSparati.find((a, i) => i > 8 && !artMC.slice(200).includes(a))];
    const righe1 = [...pass1, ...lascia.map((a) => ({ id: a.id, costo: a.costo, azione: 'lascia' }))];
    invMC = await salvaInv(MC, 'Tutto il magazzino', righeInv(righe1), null, resp);
    // durante: la giacenza non cambia
    const g = await giacenze(MC, artMC.map((a) => a.id));
    nota('MC durante', 'giacenza invariata con inventario in corso', R.dati.partenza.pezziMC, cent([...g.values()].reduce((t, q) => t + q, 0)));
    // ---- correzioni prima della chiusura (2° salvataggio, come la pagina che risalva tutte le righe) ----
    const pass2 = pass1.map((c) => ({ ...c }));
    const corretti = [];
    for (let i = 0; i < 25; i++) { const c = pass2[intero(0, pass2.length - 1)]; c.contati = c.contati + 2; corretti.push(c.id); }
    const tolti = pass2.splice(5, 8);                                     // 8 righe sparate per sbaglio, tolte
    const anniCambiati = pass2.slice(20, 25); anniCambiati.forEach((c) => { c.anno = 2022; });   // anno corretto a mano (righe dello stesso articolo/anno si sommano)
    pass2.push({ ...pass2[30] });                                        // stesso articolo e anno su due righe: si sommano
    contMC = [...pass2, ...lascia.map((a) => ({ id: a.id, costo: a.costo, azione: 'lascia' })), ...elimina.map((a) => ({ id: a.id, costo: a.costo, azione: 'elimina' }))];
    await salvaInv(MC, 'Tutto il magazzino', righeInv(contMC), invMC, resp);
    const nRighe = (await s.query('select count(*)::int n from movimenti_righe where movimento_id = $1', [invMC])).rows[0].n;
    nota('MC correzioni', 'righe salvate dopo le correzioni = righe della pagina', contMC.length, nRighe);
    expect(nRighe).toBe(contMC.length);
    // atteso dopo la conferma (modello indipendente)
    const tolto = new Set(tolti.map((c) => c.id));
    for (const a of artMC) attesoMC.set(a.id, {});
    const sparatiDopo = new Set(pass2.map((c) => c.id));
    for (const c of pass2) { const l = attesoMC.get(c.id); l[c.anno] = cent((l[c.anno] || 0) + c.contati); }
    for (const a of lascia) attesoMC.set(a.id, pulito(partMC.get(a.id)));
    R.dati.inventarioMC = { articoli: artMC.length, sparati: sparatiDopo.size, percentualeSparati: Math.round(sparatiDopo.size / artMC.length * 100),
      righeContate: pass2.length, correzioniQuantita: corretti.length, righeTolte: tolti.length, articoliDiventatiNonSparati: [...tolto].filter((id) => !sparatiDopo.has(id)).length,
      anniCambiati: anniCambiati.length, lasciati: lascia.length, eliminati: elimina.length, nonSparatiAzzerati: artMC.length - sparatiDopo.size - lascia.length - elimina.length };
    expect(R.dati.inventarioMC.percentualeSparati).toBeGreaterThanOrEqual(80);
  });

  test('MC – durante l\'inventario: carico, trasferimento, aumento e diminuzione sono bloccati dal database', async () => {
    // articolo X già contato: arriva un carico di 10 pezzi mentre l'inventario è aperto
    // articoli normali: giacenza di partenza positiva su tutti gli anni, non condivisi con SMM, non tra i negativi ereditati
    const normale = (c) => !c.azione && c.contati >= 3 && !artMC.slice(200).some((a) => a.id === c.id) && !artMC.slice(1, 5).some((a) => a.id === c.id)
      && Object.values(partMC.get(c.id)).every((q) => q > 0) && somma(partMC.get(c.id)) >= 3;
    const x = contMC.find(normale);
    const y = contMC.find((c) => normale(c) && c.id !== x.id);
    R.dati.duranteMC = { carico: { articolo: artMC.find((a) => a.id === x.id).codice, pezzi: 10 }, trasferimento: { articolo: artMC.find((a) => a.id === y.id).codice, pezzi: 3 } };
    const eCar = await errore(salva(u, { tipo: 'carico_fornitore', sede_id: MC, anno_acquisto: ANNO }, [{ articolo_id: x.id, quantita: 10, prezzo: x.costo, anno_acquisto: ANNO }]));
    const eTr = await errore(salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SEDI.fi }, [{ articolo_id: y.id, quantita: 3, prezzo: y.costo }]));
    const eAum = await errore(salva(u, { tipo: 'aumento_giacenza', sede_id: MC, anno_acquisto: ANNO, motivo: 'Altro' }, [{ articolo_id: x.id, quantita: 1, prezzo: x.costo }]));
    const eDim = await errore(salva(u, { tipo: 'diminuzione_giacenza', sede_id: MC, motivo: 'Rotta' }, [{ articolo_id: y.id, quantita: 1, prezzo: y.costo }]));
    const bloccato = (e) => /Inventario in corso/.test(e || '');
    nota('MC durante', 'carico durante l' + "'" + 'inventario: bloccato dal database', true, bloccato(eCar));
    nota('MC durante', 'trasferimento in partenza durante l' + "'" + 'inventario: bloccato dal database', true, bloccato(eTr));
    nota('MC durante', 'aumento giacenza durante l' + "'" + 'inventario: bloccato dal database', true, bloccato(eAum));
    nota('MC durante', 'diminuzione giacenza durante l' + "'" + 'inventario: bloccata dal database', true, bloccato(eDim));
    for (const e of [eCar, eTr, eAum, eDim]) expect(e).toMatch(/Inventario in corso/);
    // una bozza (Provvisorio) si può ancora preparare: non cambia la giacenza
    const eBozza = await errore(salva(u, { tipo: 'carico_fornitore', sede_id: MC, stato: 'Provvisorio', anno_acquisto: ANNO }, [{ articolo_id: x.id, quantita: 10, prezzo: x.costo }]));
    nota('MC durante', 'carico in bozza (Provvisorio) durante l' + "'" + 'inventario: permesso', null, eBozza);
    expect(eBozza).toBeNull();
    R.dati.duranteMC.idX = x.id; R.dati.duranteMC.idY = y.id;
  });

  test('MC – conferma: solo amministratore o responsabile, una volta sola anche se premuta da due persone insieme', async () => {
    expect(await errore(rpc(oper, 'conferma_inventario', [invMC], ['bigint']))).toMatch(/Solo l'amministratore/);
    const esiti = await Promise.all([resp, u].map((c) => errore(rpc(c, 'conferma_inventario', [invMC], ['bigint']))));
    nota('MC conferma', 'confermato una volta sola (due persone insieme)', 1, esiti.filter((e) => e === null).length);
    expect(esiti.filter((e) => e === null)).toHaveLength(1);
    expect(esiti.find((e) => e)).toMatch(/non è in corso/);
  });

  test('MC – verifiche: giacenza per articolo e per anno = contati (non sparati a zero, lasciati invariati), eliminati', async () => {
    const ids = artMC.map((a) => a.id);
    const L = await lotti(MC, ids), G = await giacenze(MC, ids);
    let okLotti = 0, okTot = 0, diversi = [];
    const { idX, idY } = R.dati.duranteMC;
    for (const a of artMC) {
      const att = pulito(attesoMC.get(a.id)), got = pulito(L.get(a.id));
      if (JSON.stringify(att) === JSON.stringify(got)) okLotti++; else diversi.push({ codice: a.codice, atteso: att, ottenuto: got });
      if (cent(G.get(a.id) ?? 0) === somma(att)) okTot++;
    }
    nota('MC dopo conferma', 'articoli con lotti per anno esatti', artMC.length, okLotti);
    nota('MC dopo conferma', 'articoli con giacenza totale esatta', artMC.length, okTot);
    expect(okTot).toBe(artMC.length);
    R.dati.diversiMC = diversi.slice(0, 10);
    // articoli con giacenza NEGATIVA ereditata: il totale torna, i lotti per anno no?
    const negCod = new Set(artMC.slice(1, 5).map((a) => a.codice));
    const diversiNeg = diversi.filter((d) => negCod.has(d.codice)), altri = diversi.filter((d) => !negCod.has(d.codice));
    nota('MC dopo conferma', 'articoli normali con lotti diversi dai contati', 0, altri.length);
    nota('MC dopo conferma', 'articoli con giacenza negativa ereditata: lotti per anno uguali ai contati', 4, 4 - diversiNeg.length);
    if (diversiNeg.length) difetto('MEDIA', 'Giacenza negativa ereditata: dopo l\'inventario il totale è giusto ma gli anni restano sporchi',
      `${diversiNeg.length} articoli su 4 con giacenza negativa dal vecchio gestionale: dopo la conferma la giacenza totale = contati, ma i lotti per anno ` +
      `tengono ancora i vecchi anni (anche negativi) più i contati sopra. Esempio ${diversiNeg[0].codice}: contati ${JSON.stringify(diversiNeg[0].atteso)}, ` +
      `anni nel gestionale ${JSON.stringify(diversiNeg[0].ottenuto)}. Si vede nell'Excel "giacenza attuale", nella scheda articolo (lotti) e conta per le vendite (si scala dal lotto più vecchio).`,
      'In conferma_inventario togliere la giacenza lotto per lotto (una riga −q con l\'anno di ogni lotto, presi da _articolo_fifo), invece di una riga sola −giacenza ' +
      'senza anno: così ogni anno va esattamente a zero, anche quelli negativi, e restano solo gli anni contati.');
    expect(altri).toEqual([]);
    expect(diversiNeg).toEqual([]);
    // carico arrivato durante l'inventario per un articolo già contato
    const lx = pulito(L.get(idX)), gx = G.get(idX) ?? 0, contX = somma(attesoMC.get(idX));
    nota('MC durante', `carico rifiutato durante il conteggio (${R.dati.duranteMC.carico.articolo}): giacenza dopo la conferma = contati`, contX, gx);
    expect(gx).toBe(contX);
    if (gx !== contX) difetto('ALTA', 'Carico arrivato durante l\'inventario cancellato dalla conferma',
      `Articolo già contato (${contX} pezzi); durante l'inventario arriva un carico di 10. Alla conferma la giacenza diventa ${gx} invece di ${contX + 10}: ` +
      `la conferma toglie TUTTA la giacenza del momento (compresi i 10 appena caricati) e rimette solo i contati. Lotti: ${JSON.stringify(lx)}.`,
      'Bloccare (come le vendite) carichi, aumenti, diminuzioni, trasferimenti in uscita e ricezioni nella sede finché l\'inventario è in corso; oppure, alla conferma, ' +
      'togliere solo la giacenza "fotografata" quando l\'articolo è stato contato e lasciare i movimenti successivi.');
    const ly = pulito(L.get(idY)), gy = G.get(idY) ?? 0, contY = somma(attesoMC.get(idY));
    const fi = (await giacenze(SEDI.fi, [idY])).get(idY) ?? 0;
    nota('MC durante', `trasferimento rifiutato durante il conteggio (${R.dati.duranteMC.trasferimento.articolo}): giacenza MC dopo la conferma = contati`, contY, gy);
    expect(gy).toBe(contY);
    if (gy !== contY) difetto('ALTA', 'Trasferimento partito durante l\'inventario: i pezzi risultano in due sedi',
      `Articolo contato ${contY}; durante l'inventario ne partono 3 per CAL Firenze (ricevuti). Dopo la conferma il MC ne ha ${gy} (atteso ${contY - 3}) e Firenze ${fi}: ` +
      `3 pezzi esistono due volte. Lotti MC: ${JSON.stringify(ly)}.`, 'Stessa correzione del punto precedente (blocco dei movimenti in uscita/entrata durante l\'inventario).');
    // eliminati
    const att = (await s.query('select id, attivo from articoli where id = any($1::uuid[])', [contMC.filter((c) => c.azione === 'elimina').map((c) => c.id)])).rows;
    const condiviso = att.find((r) => r.id === artMC[206].id);
    nota('MC eliminati', 'articolo eliminato ma presente a SMM: resta attivo', true, condiviso.attivo);
    nota('MC eliminati', 'articolo eliminato solo del MC: disattivato', false, att.find((r) => r.id !== artMC[206].id).attivo);
    // somma lotti = giacenza per ogni articolo (nessun lotto "fantasma")
    let incoerenti = 0; for (const a of artMC) if (Math.abs(somma(L.get(a.id)) - cent(G.get(a.id) ?? 0)) > 0.001) incoerenti++;
    nota('MC dopo conferma', 'articoli con somma dei lotti ≠ giacenza', 0, incoerenti);
    // (un articolo "lascia" con un anno negativo resta com'era: è la scelta "lascia com'è", non conta)
    let negativiLotti = 0; for (const a of artMC) if (Object.values(L.get(a.id) || {}).some((q) => q < -0.0001) && !Object.values(attesoMC.get(a.id) || {}).some((q) => q < 0)) negativiLotti++;
    nota('MC dopo conferma', 'articoli con un lotto (anno) negativo', 0, negativiLotti);
    expect(negativiLotti).toBe(0);
    if (negativiLotti) difetto('MEDIA', 'Lotti negativi dopo la conferma', `${negativiLotti} articoli hanno un anno con quantità negativa (vedi carico durante l'inventario).`,
      'Conseguenza del difetto sopra: si risolve bloccando i movimenti durante l\'inventario.');
  });

  test('MC – valori: valore contato = Σ contati × costo, arrotondamenti, totale elenco (prototipo e Angular)', async () => {
    const r = (await s.query(`select r.quantita, r.quantita_contata, r.prezzo, r.azione, r.anno_acquisto, r.totale from movimenti_righe r where r.movimento_id = $1`, [invMC])).rows;
    const valoreContatoDb = cent(r.filter((x) => x.azione == null && x.quantita_contata != null).reduce((t, x) => t + Number(x.quantita_contata) * Number(x.prezzo), 0));
    const valoreAtteso = cent(contMC.filter((c) => !c.azione).reduce((t, c) => t + c.contati * c.costo, 0));
    nota('MC valori', 'valore contato (prototipo: pezzi contati × costo; scarto ammesso 0,02 per le somme in virgola mobile)', valoreAtteso, valoreContatoDb, Math.abs(valoreAtteso - valoreContatoDb) < 0.02);
    const sommaRigheArrotondate = cent(r.filter((x) => x.azione == null && x.quantita_contata != null).reduce((t, x) => t + cent(Number(x.quantita_contata) * Number(x.prezzo)), 0));
    nota('MC valori', 'somma dei totali riga arrotondati al centesimo − valore calcolato in un colpo (scarto di arrotondamento)', 0, cent(sommaRigheArrotondate - valoreContatoDb),
      Math.abs(sommaRigheArrotondate - valoreContatoDb) < 0.05);
    const netto = cent(r.reduce((t, x) => t + Number(x.totale || 0), 0));
    R.dati.valoriMC = { valoreContato: valoreContatoDb, sommaTotaliRighe_net: netto, righeMovimento: r.length,
      righeMeno: r.filter((x) => Number(x.quantita) < 0).length, righePiu: r.filter((x) => Number(x.quantita) > 0).length };
    // Angular: elenco movimenti (movimenti_elenco) per gli inventari
    const el = (await s.query(`select * from movimenti_elenco($1, 'riallineamento', false, null, null, null, null, null, null, null, null, null, false, 0, 50)`, [MC]).catch((e) => ({ rows: [{ errore: e.message }] }))).rows;
    const riga = el.find((x) => String(x.id) === String(invMC)) || el[0];
    R.dati.valoriMC.angularElenco = riga ? Object.fromEntries(Object.entries(riga).filter(([k]) => /tot|valor|pezzi|n_art|errore/.test(k))) : null;
    const totAngular = riga ? Number(riga.tot_art ?? riga.totale ?? NaN) : NaN;
    if (!(Math.abs(totAngular - valoreContatoDb) < 0.01)) difetto('MEDIA', 'Angular: totale dell\'inventario nell\'elenco ≠ valore contato',
      `Nell'elenco Angular (movimenti_elenco) l'inventario #${invMC} vale ${totAngular} invece di ${valoreContatoDb} (somma netta delle righe −giacenza e +contati). ` +
      'Già noto dal 05/12: corretto nel prototipo, in Angular serve un file SQL.', 'File SQL che in _movimenti_filtrati calcola per il tipo riallineamento Σ quantita_contata × prezzo delle righe senza azione.');
    // valore della giacenza finale per anno = Excel "giacenza attuale" (pezzi × costo attuale dell'articolo, una riga per anno)
    const L = await lotti(MC, artMC.map((a) => a.id));
    let excel = 0, excelRighe = 0; for (const a of artMC) for (const q of Object.values(L.get(a.id) || {})) if (Math.abs(q) > 0.0001) { excel += cent(q * a.costo); excelRighe++; }
    R.dati.valoriMC.excelGiacenzaDopo = { righe: excelRighe, totale: cent(excel) };
  });

  // ---------------------------------------------------------------------------------------------------------------
  let invSMM, contSMM = [], attesoSMM = new Map(), bozza;
  test('SMM – conteggio di tutto il magazzino con volumi grandi su anni misti; vendite bloccate durante, bozza ammessa', async () => {
    const t0 = Date.now();
    const sparati = artSMM.filter((_, i) => i % 9 !== 4);
    const cont = [];
    for (const a of sparati) {
      const part = pulito(partSMM.get(a.id));
      const anni = Object.keys(part).length ? Object.keys(part).map(Number) : [ANNO];
      for (const y of anni) cont.push({ id: a.id, costo: a.costo, anno: y, contati: Math.max(0, (part[y] || 0) + (caso() < 0.7 ? 0 : intero(-2, 3))) });
    }
    invSMM = await salvaInv(SMM, 'Tutto il magazzino', righeInv(cont));
    // vendite durante l'inventario: negozio ed e-commerce rifiutate; bozza Provvisoria ammessa
    const vend = artSMM.find((a) => somma(partSMM.get(a.id)) >= 5 && !a.metri);
    const eNeg = await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: 'Vendite del ' + OGGI }, [{ articolo_id: vend.id, quantita: 1, prezzo: 5 }]));
    const eEco = await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: 'E-COMMERCE – Vendite del ' + OGGI }, [{ articolo_id: vend.id, quantita: 1, prezzo: 5 }]));
    nota('SMM durante', 'vendita del negozio durante l\'inventario: bloccata', true, /Inventario in corso/.test(eNeg || ''));
    nota('SMM durante', 'vendita e-commerce durante l\'inventario: bloccata', true, /Inventario in corso/.test(eEco || ''));
    expect(eNeg).toMatch(/Inventario in corso/); expect(eEco).toMatch(/Inventario in corso/);
    bozza = await salva(u, { tipo: 'vendite_giornaliere', stato: 'Provvisorio', sede_id: SMM, _doppia_ok: true, causale: 'Vendite del ' + OGGI }, [{ articolo_id: vend.id, quantita: 2, prezzo: 5 }]);
    nota('SMM durante', 'giornata di vendita Provvisoria (bozza) salvata durante l\'inventario', true, !!bozza);
    // diminuzione durante l'inventario: bloccata dal database (46), non solo l'avviso nella pagina
    const dim = await errore(salva(u, { tipo: 'diminuzione_giacenza', sede_id: SMM, motivo: 'Rotta' }, [{ articolo_id: artSMM[2].id, quantita: 0.5, prezzo: 1 }]));
    R.dati.diminuzioneDuranteSMM = dim === null ? 'permessa (non bloccata dal database)' : dim;
    nota('SMM durante', 'diminuzione durante l\'inventario: bloccata dal database', true, /Inventario in corso/.test(dim || ''));
    if (dim === null) await s.query(`delete from movimenti where id = (select max(id) from movimenti where tipo = 'diminuzione_giacenza' and sede_id = $1)`, [SMM]);
    expect(dim).toMatch(/Inventario in corso/);
    // correzioni: 40 quantità cambiate, 15 righe tolte, 1 articolo portato a 0 pezzi (resta sparato: contato 0)
    contSMM = cont.map((c) => ({ ...c }));
    for (let i = 0; i < 40; i++) contSMM[intero(0, contSMM.length - 1)].contati += 1;
    contSMM.splice(40, 15);
    contSMM[3].contati = 0;
    await salvaInv(SMM, 'Tutto il magazzino', righeInv(contSMM), invSMM);
    for (const a of artSMM) attesoSMM.set(a.id, {});
    for (const c of contSMM) { const l = attesoSMM.get(c.id); l[c.anno] = cent((l[c.anno] || 0) + c.contati); }
    R.dati.inventarioSMM = { articoli: artSMM.length, sparati: new Set(contSMM.map((c) => c.id)).size, righe: contSMM.length, pezziContati: cent(contSMM.reduce((t, c) => t + c.contati, 0)) };
    await rpc(u, 'conferma_inventario', [invSMM], ['bigint']);
    R.tempi.inventarioSMM = Date.now() - t0;
    const L = await lotti(SMM, artSMM.map((a) => a.id));
    let ok = 0; const diversi = [];
    for (const a of artSMM) { const att = pulito(attesoSMM.get(a.id)), got = pulito(L.get(a.id)); if (JSON.stringify(att) === JSON.stringify(got)) ok++; else diversi.push({ codice: a.codice, att, got }); }
    nota('SMM dopo conferma', 'articoli con lotti per anno esatti', artSMM.length, ok);
    expect(diversi.slice(0, 5)).toEqual([]);
  });

  test('SMM – dopo la conferma: vendite negozio + e-commerce dallo stesso articolo scalano dal lotto più vecchio', async () => {
    // la bozza scritta durante l'inventario ora si conferma
    const confermaBozza = await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: 'Vendite del ' + OGGI }, [{ articolo_id: (await s.query('select articolo_id from movimenti_righe where movimento_id = $1', [bozza])).rows[0].articolo_id, quantita: 2, prezzo: 5 }], bozza));
    nota('SMM dopo', 'la bozza di vendita fatta durante l\'inventario si conferma dopo', null, confermaBozza);
    // articoli con almeno 3 anni diversi contati
    const multi = artSMM.filter((a) => Object.keys(pulito(attesoSMM.get(a.id))).length >= 3 && !a.metri).slice(0, 25);
    const modello = new Map(multi.map((a) => [a.id, { ...pulito(attesoSMM.get(a.id)) }]));
    const scala = (l, q) => { for (const y of Object.keys(l).map(Number).sort((x, z) => x - z)) { const t = Math.min(q, l[y]); l[y] = cent(l[y] - t); q = cent(q - t); if (!q) break; } };
    const neg = [], eco = [];
    for (const a of multi) {
      const tot = somma(modello.get(a.id));
      const qn = Math.max(1, Math.floor(tot / 3)), qe = Math.max(1, Math.floor(tot / 4));
      if (qn + qe > tot) continue;
      neg.push({ articolo_id: a.id, quantita: qn, prezzo: cent(a.costo * 2) }); scala(modello.get(a.id), qn);
      eco.push({ articolo_id: a.id, quantita: qe, prezzo: cent(a.costo * 2) }); scala(modello.get(a.id), qe);
    }
    const idNeg = await salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: 'Vendite del ' + OGGI + ' – dopo inventario' }, neg);
    const idEco = await salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: 'E-COMMERCE – Vendite del ' + OGGI }, eco);
    const L = await lotti(SMM, multi.map((a) => a.id));
    let ok = 0; const diversi = [];
    for (const a of multi) { if (!modello.has(a.id)) continue; const att = pulito(modello.get(a.id)), got = pulito(L.get(a.id)); if (JSON.stringify(att) === JSON.stringify(got)) ok++; else diversi.push({ codice: a.codice, att, got }); }
    nota('SMM dopo', 'lotti dopo vendite negozio + e-commerce (dal più vecchio)', multi.length, ok);
    R.dati.venditeDopo = { articoli: neg.length, pezziNegozio: neg.reduce((t, r) => t + r.quantita, 0), pezziEcommerce: eco.reduce((t, r) => t + r.quantita, 0), idNeg, idEco };
    expect(diversi).toEqual([]);
    // vendere più di quanto contato: rifiutato
    const a = multi[0];
    expect(await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: 'E-COMMERCE – Vendite del ' + OGGI }, [...eco, { articolo_id: a.id, quantita: 10000, prezzo: 1 }], idEco))).toMatch(/Giacenza insufficiente|CONFLITTO/);
  });

  test('integrità: storico precedente intatto, nessuna riga orfana, registro attività, annullare un inventario confermato', async () => {
    const dopo = (await s.query(`select m.id, m.tipo, m.stato, m.data_movimento, r.id rid, r.articolo_id, r.quantita, r.prezzo, r.anno_acquisto from movimenti m join movimenti_righe r on r.movimento_id = m.id
      where m.sede_id in ($1, $2) and m.tipo <> 'riallineamento' and r.id = any($3::bigint[]) order by r.id`, [MC, SMM, storicoPrima.map((x) => x.rid)])).rows;
    nota('storico', 'righe dei movimenti precedenti all\'inventario invariate', storicoPrima.length, dopo.filter((x, i) => JSON.stringify(x) === JSON.stringify(storicoPrima[i])).length);
    expect(dopo).toEqual(storicoPrima);
    const orfani = (await s.query('select count(*)::int n from movimenti_righe r where not exists (select 1 from movimenti m where m.id = r.movimento_id)')).rows[0].n;
    nota('storico', 'righe orfane', 0, orfani);
    const reg = (await s.query(`select attivita, count(*)::int n from registro_attivita where riferimento in ($1, $2) group by 1 order by 1`, [String(invMC), String(invSMM)])).rows;
    R.dati.registro = reg;
    nota('storico', 'inventari annotati in Attività Utenti (nuovo + modifiche)', true, reg.length > 0);
    // annullare un inventario già confermato
    const ann = await errore(rpc(u, 'annulla_movimento', [invSMM], ['bigint']));
    R.dati.annullaConfermato = ann === null ? 'PERMESSO' : ann;
    nota('storico', 'annullare un inventario confermato con vendite dopo: rifiutato', true, /altri movimenti/.test(ann || ''));
    const annDiretto = await errore(u.query("update movimenti set stato = 'Annullato' where id = $1", [invSMM]));
    nota('storico', 'annullarlo scrivendo direttamente nella tabella (come fa il prototipo): rifiutato', true, /altri movimenti/.test(annDiretto || ''));
    const elim = await errore(rpc(u, 'elimina_movimento', [invSMM], ['bigint']));
    nota('storico', 'eliminare un inventario confermato con vendite dopo: rifiutato', true, /altri movimenti/.test(elim || ''));
    expect(ann).toMatch(/altri movimenti/); expect(annDiretto).toMatch(/altri movimenti/); expect(elim).toMatch(/altri movimenti/);
    if (ann === null) {
      const L = await lotti(SMM, artSMM.map((a) => a.id)), G = await giacenze(SMM, artSMM.map((a) => a.id));
      let neg = 0; for (const q of G.values()) if (q < 0) neg++;
      difetto(neg ? 'ALTA' : 'MEDIA', 'Un inventario già confermato si può annullare', `annulla_movimento sull'inventario #${invSMM} riesce: la giacenza torna a "prima dell'inventario" ` +
        `anche se nel frattempo ci sono state vendite (${neg} articoli finiscono sotto zero).`, 'Permettere l\'annullo solo se dopo l\'inventario non ci sono altri movimenti degli stessi articoli, o vietarlo del tutto (si fa un nuovo inventario).');
    }
    // le due sedi: nessuna giacenza negativa tra gli articoli dello scenario (a parte i casi segnalati)
    for (const [sede, art] of [[MC, artMC], [SMM, artSMM]]) {
      const G = await giacenze(sede, art.map((a) => a.id));
      R.dati[`negativi_${sede}`] = [...G.entries()].filter(([, q]) => q < 0).length;
    }
  });
});
