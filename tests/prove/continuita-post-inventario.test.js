// CONTINUITÀ DOPO L'INVENTARIO (08/12/2026, dopo i file 46 e 47): Magazzino Centrale e CAL SMM Roma chiudono l'inventario (anni misti,
// differenze, contati a 0, anni negativi ereditati) e poi si lavora come in una giornata vera: carichi e aumenti (anche su anni vecchi),
// trasferimenti nei due sensi (completi, con pezzi mancanti, uno ancora in viaggio), vendite del negozio ("aggiungi alle vendite di oggi")
// ed e-commerce, scarichi a clienti, diminuzioni, rettifiche, annulli. Ogni passo è confrontato con un modello indipendente dei lotti
// (stessa regola del database: le entrate vanno nel loro anno, le uscite tolgono dall'anno più vecchio).
// Gira sul PostgreSQL temporaneo o sul Supabase locale (DB=locale). Mai sul database vero. Rapporto: tests/rapporto-continuita.json.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { utente, servizio, rpc, errore, salva, OGGI, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const MC = SEDI.mc, SMM = SEDI.smm, ANNO = Number(OGGI.slice(0, 4));
let u, resp, s;
const R = { dati: {}, verifiche: [], anomalie: [] };
const nota = (sezione, cosa, atteso, ottenuto, ok = JSON.stringify(atteso) === JSON.stringify(ottenuto)) => {
  R.verifiche.push({ sezione, cosa, atteso, ottenuto, ok }); if (!ok) R.anomalie.push({ sezione, cosa, atteso, ottenuto }); return ok;
};
let seme = 8122026;
const caso = () => { seme |= 0; seme = (seme + 0x6D2B79F5) | 0; let t = Math.imul(seme ^ (seme >>> 15), 1 | seme); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const intero = (a, b) => a + Math.floor(caso() * (b - a + 1));
const cent = (v) => Math.round(v * 100) / 100;
const pulito = (l) => Object.fromEntries(Object.entries(l || {}).filter(([, q]) => Math.abs(q) > 0.0001).map(([a, q]) => [a, cent(q)]));
const somma = (l) => cent(Object.values(l || {}).reduce((t, q) => t + q, 0));

beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');
  u = await utente(inject('dbUrl'), 'admin@prova.test');
  resp = await utente(inject('dbUrl'), 'resp@prova.test');
  s = await servizio(inject('dbUrl'));
  // un inventario lasciato aperto da altre prove bloccherebbe le due sedi
  await s.query(`delete from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id in ($1, $2)`, [MC, SMM]);
});
afterAll(async () => {
  fs.writeFileSync(path.resolve(qui, '../rapporto-continuita.json'), JSON.stringify(R, null, 1));
  await Promise.all([u, resp, s].map((c) => c.end()));
});

// ---------- modello indipendente dei lotti ----------
const BASE = new Map();   // "sede|articolo" → lotti dopo l'inventario
const EV = new Map();     // "sede|articolo" → [{ mid, q, lotto }] movimenti dopo l'inventario
const k = (sede, art) => `${sede}|${art}`;
const evento = (sede, art, mid, q, lotto = ANNO) => { const l = EV.get(k(sede, art)) || []; l.push({ mid, q: cent(q), lotto }); EV.set(k(sede, art), l); };
const togliMovimento = (mid) => { for (const [key, l] of EV) EV.set(key, l.filter((e) => e.mid !== mid)); };
function modello(sede, art) {
  const lots = new Map(Object.entries(BASE.get(k(sede, art)) || {}).map(([y, q]) => [Number(y), q]));
  for (const e of (EV.get(k(sede, art)) || []).slice().sort((a, b) => a.mid - b.mid || a.q - b.q)) {
    if (e.q > 0) lots.set(e.lotto, cent((lots.get(e.lotto) || 0) + e.q));
    else {
      let r = -e.q;
      for (const y of [...lots.keys()].sort((a, b) => a - b)) {
        if (r <= 0) break;
        const x = Math.min(r, Math.max(0, lots.get(y)));
        if (x > 0) { lots.set(y, cent(lots.get(y) - x)); r = cent(r - x); }
      }
      if (r > 0) lots.set(ANNO, cent((lots.get(ANNO) || 0) - r));
    }
  }
  return pulito(Object.fromEntries(lots));
}
const disponibile = (sede, art) => Math.floor(somma(modello(sede, art)));

// ---------- strumenti sul database ----------
const lottiDb = async (sede, ids) => {
  const r = await s.query('select articolo_id, anno, quantita from giacenza_per_anno($1) where articolo_id = any($2::uuid[])', [sede, ids]);
  const m = new Map(); for (const x of r.rows) { const l = m.get(x.articolo_id) || {}; l[x.anno] = Number(x.quantita); m.set(x.articolo_id, l); }
  return m;
};
const giacenzeDb = async (sede, ids) => new Map((await s.query('select articolo_id, quantita from giacenze where sede_id = $1 and articolo_id = any($2::uuid[])', [sede, ids])).rows.map((x) => [x.articolo_id, Number(x.quantita)]));
const righeDi = async (mid) => (await s.query('select id, articolo_id, quantita from movimenti_righe where movimento_id = $1 order by id', [mid])).rows;
const inViaggioDb = async (ids) => Number((await s.query(`select coalesce(sum(r.quantita), 0) q from movimenti_righe r join movimenti m on m.id = r.movimento_id
  where m.tipo = 'trasferimento_a_filiale' and m.stato in ('Definitivo', 'Evaso') and m.ricevuto_il is null and r.articolo_id = any($1::uuid[])
    and m.sede_id in ($2, $3) and m.sede_altra_id in ($2, $3)`, [ids, MC, SMM])).rows[0].q);

async function creaArticoli(prefisso, n) {
  const lista = [], valori = [];
  for (let i = 0; i < n; i++) {
    const costo = cent([0.07, 1.99, 3.33, 12.35, 47.5, 99.99, 7.77, 250][i % 8] + (i % 3) * 0.1);
    const a = { id: randomUUID(), codice: `${prefisso}/${String(i).padStart(3, '0')}`, costo };
    lista.push(a);
    valori.push(`('${a.id}', '${a.codice}', 'Articolo continuità ${prefisso} ${i}', ${a.costo}, ${a.costo})`);
  }
  await s.query(`insert into articoli (id, codice, descrizione, costo_lordo, costo_netto) values ${valori.join(',')}`);
  return lista;
}
const ANNI = [2019, 2021, 2023, 2024, 2025, ANNO];
async function caricaAnniMisti(sede, articoli) {
  const perAnno = new Map(ANNI.map((y) => [y, []]));
  for (const a of articoli) {
    const l = {};
    for (let n = intero(1, 3); n > 0; n--) { const y = ANNI[intero(0, ANNI.length - 1)]; l[y] = (l[y] || 0) + intero(2, 20); }
    for (const [y, q] of Object.entries(l)) perAnno.get(Number(y)).push({ articolo_id: a.id, quantita: q, prezzo: a.costo, anno_acquisto: Number(y) });
  }
  for (const [y, righe] of perAnno) if (righe.length) await salva(u, { tipo: 'carico_fornitore', sede_id: sede, anno_acquisto: y, data_movimento: `${y}-05-20`, causale: `Partenza continuità ${y}` }, righe);
}

// =====================================================================================================================
describe('Continuità dopo l\'inventario: Magazzino Centrale e CAL SMM Roma', () => {
  let artMC, artSMM, condivisi, tutti;
  const inv = {}, contati = { [MC]: [], [SMM]: [] }, righeInvDopoConferma = {};
  const mov = { carichi: [], aumenti: [], trasferimenti: [], vendite: [], scarichi: [], diminuzioni: [] };
  const pezzi = { contati: 0, carichi: 0, aumenti: 0, vendute: 0, scaricate: 0, diminuite: 0, annullate: 0 };
  const costo = new Map();

  test('preparazione e inventari confermati (solo i nostri articoli, anni misti, contati a 0, anni negativi ereditati)', async () => {
    artMC = await creaArticoli('CPMC', 40);
    artSMM = await creaArticoli('CPSM', 60);
    condivisi = artMC.slice(0, 10);                                   // presenti in tutte e due le sedi
    tutti = [...artMC, ...artSMM];
    tutti.forEach((a) => costo.set(a.id, a.costo));
    await caricaAnniMisti(MC, artMC);
    await caricaAnniMisti(SMM, [...artSMM, ...condivisi]);
    // anni negativi dal vecchio gestionale (2 per sede)
    for (const [sede, arts] of [[MC, artMC.slice(20, 22)], [SMM, artSMM.slice(30, 32)]]) {
      const { rows: [m] } = await s.query(`insert into movimenti (tipo, stato, sede_id, data_movimento, causale) values ('vendite_giornaliere', 'Definitivo', $1, '2018-02-01', 'Vecchio gestionale') returning id`, [sede]);
      for (const a of arts) await s.query('insert into movimenti_righe (movimento_id, articolo_id, quantita, prezzo) values ($1, $2, 7, 1)', [m.id, a.id]);
    }
    for (const [sede, arts] of [[MC, artMC], [SMM, [...artSMM, ...condivisi]]]) {
      const L = await lottiDb(sede, arts.map((a) => a.id));
      const righe = [];
      arts.forEach((a, i) => {
        const part = pulito(L.get(a.id));
        if (i % 9 === 4) { righe.push({ articolo_id: a.id, quantita: 0, quantita_contata: 0, anno_acquisto: ANNO, prezzo: a.costo }); contati[sede].push({ id: a.id, anno: ANNO, q: 0 }); return; }
        const anni = Object.entries(part).filter(([, q]) => q > 0).map(([y]) => Number(y));
        if (!anni.length) anni.push(2022);
        for (const y of anni) {
          const q = Math.max(0, Math.max(1, part[y] || 3) + intero(-2, 2));
          righe.push({ articolo_id: a.id, quantita: 0, quantita_contata: q, anno_acquisto: y, prezzo: a.costo });
          contati[sede].push({ id: a.id, anno: y, q });
        }
      });
      inv[sede] = await rpc(u, 'salva_movimento', [null, { tipo: 'riallineamento', stato: 'Provvisorio', sede_id: sede, motivo: 'Solo una parte', data_movimento: OGGI,
        causale: 'Inventario continuità', spese: 0 }, righe], ['bigint', 'jsonb', 'jsonb']);
      await rpc(resp, 'conferma_inventario', [inv[sede]], ['bigint']);
      for (const a of arts) BASE.set(k(sede, a.id), {});
      for (const c of contati[sede]) { const l = BASE.get(k(sede, c.id)); l[c.anno] = (l[c.anno] || 0) + c.q; pezzi.contati += c.q; }
      righeInvDopoConferma[sede] = (await s.query('select id, articolo_id, quantita, quantita_contata, anno_acquisto, prezzo, azione from movimenti_righe where movimento_id = $1 order by id', [inv[sede]])).rows;
      // dopo la conferma: lotti = contati, nessun anno vecchio o negativo
      const D = await lottiDb(sede, arts.map((a) => a.id));
      const diversi = arts.filter((a) => JSON.stringify(pulito(D.get(a.id))) !== JSON.stringify(modello(sede, a.id)));
      nota('inventario', `${sede}: lotti per anno uguali ai contati subito dopo la conferma`, 0, diversi.length);
      expect(diversi.map((a) => a.codice)).toEqual([]);
    }
    R.dati.inventari = { ...inv, righeContateMC: contati[MC].length, righeContateSMM: contati[SMM].length, pezziContati: cent(pezzi.contati) };
  });

  test('carichi e aumenti dopo la chiusura (anche un aumento sul 2020, più vecchio dei contati)', async () => {
    for (const [sede, arts] of [[MC, artMC.slice(0, 18)], [SMM, artSMM.slice(0, 25)]]) {
      const righe = arts.map((a) => ({ articolo_id: a.id, quantita: intero(3, 15), prezzo: a.costo, anno_acquisto: ANNO }));
      const id = await salva(u, { tipo: 'carico_fornitore', sede_id: sede, anno_acquisto: ANNO, causale: 'Carico dopo inventario' }, righe);
      righe.forEach((r) => { evento(sede, r.articolo_id, id, r.quantita, ANNO); pezzi.carichi += r.quantita; });
      mov.carichi.push({ id, sede, righe });
    }
    for (const [sede, arts, anno] of [[MC, artMC.slice(25, 30), 2020], [SMM, artSMM.slice(40, 46), 2023]]) {
      const righe = arts.map((a) => ({ articolo_id: a.id, quantita: intero(1, 4), prezzo: a.costo }));
      const id = await salva(u, { tipo: 'aumento_giacenza', sede_id: sede, anno_acquisto: anno, motivo: 'Donazione', causale: 'Aumento dopo inventario' }, righe);
      righe.forEach((r) => { evento(sede, r.articolo_id, id, r.quantita, anno); pezzi.aumenti += r.quantita; });
      mov.aumenti.push({ id, sede, anno, righe });
    }
    // un carico con un anno vecchio scritto sulla riga (merce ritrovata)
    const a = artSMM[50];
    const id = await salva(u, { tipo: 'carico_fornitore', sede_id: SMM, anno_acquisto: ANNO }, [{ articolo_id: a.id, quantita: 4, prezzo: a.costo, anno_acquisto: 2021 }]);
    evento(SMM, a.id, id, 4, 2021); pezzi.carichi += 4; mov.carichi.push({ id, sede: SMM });
    const D = await lottiDb(SMM, [a.id]);
    nota('carichi', 'carico con anno della riga 2021: finisce nel lotto 2021', modello(SMM, a.id), pulito(D.get(a.id)));
  });

  test('trasferimenti nei due sensi: completi, con pezzi mancanti, uno ancora in viaggio', async () => {
    const trasferisci = async (da, a, arts, quanti) => {
      const righe = arts.map((x) => ({ articolo_id: x.id, quantita: Math.min(disponibile(da, x.id), quanti()), prezzo: x.costo })).filter((r) => r.quantita > 0);
      const id = await salva(u, { tipo: 'trasferimento_a_filiale', sede_id: da, sede_altra_id: a, causale: 'Trasferimento dopo inventario' }, righe);
      righe.forEach((r) => evento(da, r.articolo_id, id, -r.quantita));
      mov.trasferimenti.push({ id, da, a, righe });
      return { id, righe };
    };
    const ricevi = (t, mancanti = new Map()) => t.righe.forEach((r) => {
      const arrivati = r.quantita - (mancanti.get(r.articolo_id) || 0);
      if (arrivati > 0) evento(t.a, r.articolo_id, t.id, arrivati, ANNO);
      if (mancanti.get(r.articolo_id)) { const e = EV.get(k(t.da, r.articolo_id)).find((x) => x.mid === t.id); e.q = -arrivati; }
    });
    // MC → SMM, completo (articoli condivisi e no, con anni misti)
    const t1 = await trasferisci(MC, SMM, artMC.slice(0, 14), () => intero(2, 6));
    await rpc(u, 'conferma_ricezione', [t1.id], ['bigint']); ricevi({ ...t1, da: MC, a: SMM });
    // SMM → MC, completo
    const t2 = await trasferisci(SMM, MC, [...artSMM.slice(5, 11), ...condivisi.slice(0, 3)], () => intero(1, 4));
    await rpc(u, 'conferma_ricezione', [t2.id], ['bigint']); ricevi({ ...t2, da: SMM, a: MC });
    // MC → SMM con 2 pezzi mancanti sulla prima riga (restano a chi manda)
    const t3 = await trasferisci(MC, SMM, artMC.slice(30, 36), () => intero(3, 6));
    const riga3 = (await righeDi(t3.id)).find((r) => r.articolo_id === t3.righe[0].articolo_id);
    await rpc(u, 'ricevi_con_mancanti', [t3.id, [{ riga: riga3.id, quantita: 2, scelta: 'inevaso' }]], ['bigint', 'jsonb']);
    ricevi({ ...t3, da: MC, a: SMM }, new Map([[t3.righe[0].articolo_id, 2]]));
    // MC → SMM ancora in viaggio: tolto al MC, non ancora a SMM
    const t4 = await trasferisci(MC, SMM, artMC.slice(36, 40), () => intero(1, 3));
    const ids = tutti.map((a) => a.id);
    const viaggio = await inViaggioDb(ids);
    nota('trasferimenti', 'pezzi in viaggio (trasferimento non ancora ricevuto)', cent(t4.righe.reduce((t, r) => t + r.quantita, 0)), cent(viaggio));
    // conservazione: MC + SMM + in viaggio = contati + carichi + aumenti (nessuna vendita ancora)
    const G = [...(await giacenzeDb(MC, ids)).values(), ...(await giacenzeDb(SMM, ids)).values()].reduce((t, q) => t + q, 0);
    nota('trasferimenti', 'nessun pezzo perso o duplicato: MC + SMM + in viaggio = contati + carichi + aumenti', cent(pezzi.contati + pezzi.carichi + pezzi.aumenti), cent(G + viaggio));
    expect(cent(G + viaggio)).toBe(cent(pezzi.contati + pezzi.carichi + pezzi.aumenti));
    R.dati.trasferimenti = { completi: [t1.id, t2.id], conMancanti: t3.id, inViaggio: t4.id };
    mov.inViaggio = t4;
    mov.ricevi = ricevi;
  });

  test('vendite CAL SMM: giornata del negozio (anche "aggiungi alle vendite di oggi") ed e-commerce, scarico dall\'anno più vecchio', async () => {
    const prezzo = (a) => cent(a.costo * 2.2);
    const scegli = (arts, max) => arts.map((a) => ({ a, q: Math.min(disponibile(SMM, a.id), intero(1, max)) })).filter((x) => x.q > 0);
    // negozio: prima parte della giornata
    let negozio = scegli(artSMM.slice(0, 20), 3);
    const righe1 = negozio.map((x) => ({ articolo_id: x.a.id, quantita: x.q, prezzo: prezzo(x.a) }));
    const idNeg = await salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: 'Vendite del ' + OGGI + ' (continuità)' }, righe1);
    righe1.forEach((r) => evento(SMM, r.articolo_id, idNeg, -r.quantita));
    // "Aggiungi alle vendite di oggi": la stessa giornata risalvata con altri articoli (le righe di prima restano)
    const altri = scegli(artSMM.slice(20, 35).concat(condivisi.slice(0, 5)), 2);
    const righe2 = [...righe1, ...altri.map((x) => ({ articolo_id: x.a.id, quantita: x.q, prezzo: prezzo(x.a) }))];
    await salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: 'Vendite del ' + OGGI + ' (continuità)' }, righe2, idNeg);
    togliMovimento(idNeg); righe2.forEach((r) => evento(SMM, r.articolo_id, idNeg, -r.quantita));
    // e-commerce: una giornata a parte, un articolo venduto fino all'ultimo pezzo
    const eco = scegli(artSMM.slice(35, 55), 4);
    const ultimo = artSMM[56]; const tuttoUltimo = disponibile(SMM, ultimo.id);
    const righeEco = eco.map((x) => ({ articolo_id: x.a.id, quantita: x.q, prezzo: prezzo(x.a) }));
    if (tuttoUltimo > 0) righeEco.push({ articolo_id: ultimo.id, quantita: tuttoUltimo, prezzo: prezzo(ultimo) });
    const idEco = await salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: 'E-COMMERCE – Vendite del ' + OGGI + ' (continuità)' }, righeEco);
    righeEco.forEach((r) => evento(SMM, r.articolo_id, idEco, -r.quantita));
    pezzi.vendute += [...righe2, ...righeEco].reduce((t, r) => t + r.quantita, 0);
    mov.vendite.push(idNeg, idEco);
    nota('vendite', 'articolo venduto fino all\'ultimo pezzo: giacenza 0', 0, (await giacenzeDb(SMM, [ultimo.id])).get(ultimo.id) ?? 0);
    // disponibilità: vendere un pezzo in più del disponibile è rifiutato e non cambia niente
    const a = artSMM[2], prima = (await giacenzeDb(SMM, [a.id])).get(a.id);
    const e = await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: 'E-COMMERCE – troppo' }, [{ articolo_id: a.id, quantita: prima + 1, prezzo: 1 }]));
    nota('vendite', 'vendita oltre la giacenza: rifiutata', true, /Giacenza insufficiente/.test(e || ''));
    nota('vendite', 'giacenza invariata dopo la vendita rifiutata', prima, (await giacenzeDb(SMM, [a.id])).get(a.id));
    expect(e).toMatch(/Giacenza insufficiente/);
    // elenco Angular: la lista e-commerce ha solo giornate e-commerce
    const el = (await s.query(`select id, causale from movimenti_elenco($1, 'vendite_giornaliere', false, 'ecommerce', null, null, null, null, null, null, null, null, false, 0, 500)`, [SMM])).rows;
    nota('vendite', 'elenco e-commerce: contiene la giornata e-commerce e non quella del negozio', [true, false], [el.some((x) => String(x.id) === String(idEco)), el.some((x) => String(x.id) === String(idNeg))]);
    R.dati.vendite = { negozio: idNeg, ecommerce: idEco, righeNegozio: righe2.length, righeEcommerce: righeEco.length };
  });

  test('scarichi a clienti, diminuzioni e rettifiche dopo la chiusura', async () => {
    for (const [sede, arts] of [[SMM, artSMM.slice(10, 14)], [MC, artMC.slice(2, 6)]]) {
      const righe = arts.map((a) => ({ articolo_id: a.id, quantita: Math.min(disponibile(sede, a.id), intero(1, 3)), prezzo: a.costo })).filter((r) => r.quantita > 0);
      const id = await salva(u, { tipo: 'scarico_cliente', sede_id: sede, causale: 'Scarico a cliente dopo inventario' }, righe);
      righe.forEach((r) => { evento(sede, r.articolo_id, id, -r.quantita); pezzi.scaricate += r.quantita; });
      mov.scarichi.push(id);
    }
    for (const [sede, arts] of [[SMM, artSMM.slice(14, 17)], [MC, artMC.slice(6, 9)]]) {
      const righe = arts.map((a) => ({ articolo_id: a.id, quantita: Math.min(disponibile(sede, a.id), 1), prezzo: a.costo })).filter((r) => r.quantita > 0);
      const id = await salva(u, { tipo: 'diminuzione_giacenza', sede_id: sede, motivo: 'Rotta', causale: 'Rotti dopo inventario' }, righe);
      righe.forEach((r) => { evento(sede, r.articolo_id, id, -r.quantita); pezzi.diminuite += r.quantita; });
      mov.diminuzioni.push(id);
    }
    // rettifica in più (pezzi trovati dopo l'inventario) sull'anno in corso
    const a = artSMM[17];
    const id = await salva(u, { tipo: 'aumento_giacenza', sede_id: SMM, anno_acquisto: ANNO, motivo: 'Inventario', causale: 'Rettifica dopo inventario' }, [{ articolo_id: a.id, quantita: 2, prezzo: a.costo }]);
    evento(SMM, a.id, id, 2, ANNO); pezzi.aumenti += 2; mov.aumenti.push({ id, sede: SMM });
    // diminuzione oltre la giacenza: rifiutata
    const b = artMC[8];
    const e = await errore(salva(u, { tipo: 'diminuzione_giacenza', sede_id: MC, motivo: 'Rotta' }, [{ articolo_id: b.id, quantita: disponibile(MC, b.id) + 5, prezzo: 1 }]));
    nota('scarichi', 'diminuzione oltre la giacenza: rifiutata', true, /Giacenza insufficiente/.test(e || ''));
  });

  test('annulli dopo la chiusura: un carico non toccato sì, un carico già venduto no, l\'inventario no; poi arriva il trasferimento in viaggio', async () => {
    // carico non ancora toccato da uscite: si annulla e i suoi pezzi spariscono dal lotto
    const a = artMC[39];
    const idC = await salva(u, { tipo: 'carico_fornitore', sede_id: MC, anno_acquisto: ANNO }, [{ articolo_id: a.id, quantita: 5, prezzo: a.costo }]);
    evento(MC, a.id, idC, 5, ANNO);
    const eAnn = await errore(rpc(u, 'annulla_movimento', [idC], ['bigint']));
    nota('annulli', 'annullare un carico appena fatto: permesso', null, eAnn);
    togliMovimento(idC);
    // il carico SMM dopo l'inventario i cui pezzi sono stati in parte venduti: annullarlo porterebbe sotto zero → rifiutato
    const carSMM = mov.carichi.find((c) => c.sede === SMM && c.righe);
    const eSotto = await errore(rpc(u, 'annulla_movimento', [carSMM.id], ['bigint']));
    nota('annulli', 'annullare un carico già venduto in parte: rifiutato (sotto zero)', true, /sotto zero/.test(eSotto || ''));
    // gli inventari: dopo ci sono movimenti → né annullo né eliminazione
    for (const sede of [MC, SMM]) {
      const e1 = await errore(rpc(u, 'annulla_movimento', [inv[sede]], ['bigint']));
      const e2 = await errore(rpc(u, 'elimina_movimento', [inv[sede]], ['bigint']));
      nota('annulli', `${sede}: annullare / eliminare l'inventario confermato: rifiutato`, [true, true], [/altri movimenti/.test(e1 || ''), /altri movimenti/.test(e2 || '')]);
      expect(e1).toMatch(/altri movimenti/); expect(e2).toMatch(/altri movimenti/);
    }
    // arriva il trasferimento che era in viaggio
    await rpc(u, 'conferma_ricezione', [mov.inViaggio.id], ['bigint']);
    mov.ricevi({ ...mov.inViaggio, da: MC, a: SMM });
    nota('trasferimenti', 'nessun pezzo in viaggio dopo l\'ultima ricezione', 0, await inViaggioDb(tutti.map((x) => x.id)));
  });

  test('verifiche finali: giacenze e anni uguali al modello, pezzi conservati, valori, totale dell\'elenco inventari, storico', async () => {
    const ids = tutti.map((a) => a.id);
    let okLotti = 0, okTot = 0, negativi = 0; const diversi = [];
    for (const sede of [MC, SMM]) {
      const L = await lottiDb(sede, ids), G = await giacenzeDb(sede, ids);
      for (const a of tutti) {
        if (!BASE.has(k(sede, a.id)) && !EV.has(k(sede, a.id))) continue;
        const atteso = modello(sede, a.id), ottenuto = pulito(L.get(a.id));
        if (JSON.stringify(atteso) === JSON.stringify(ottenuto)) okLotti++; else diversi.push({ sede, codice: a.codice, atteso, ottenuto });
        if (cent(G.get(a.id) ?? 0) === somma(atteso)) okTot++;
        if (Object.values(ottenuto).some((q) => q < 0)) negativi++;
      }
    }
    const nCasi = [...new Set([...BASE.keys(), ...EV.keys()])].length;
    nota('finale', 'articoli×sede con anni di acquisto uguali al modello', nCasi, okLotti);
    nota('finale', 'articoli×sede con giacenza totale uguale al modello', nCasi, okTot);
    nota('finale', 'articoli×sede con un anno negativo', 0, negativi);
    R.dati.diversi = diversi.slice(0, 10);
    expect(diversi).toEqual([]); expect(negativi).toBe(0);
    // pezzi conservati in tutte e due le sedi
    const G = [...(await giacenzeDb(MC, ids)).values(), ...(await giacenzeDb(SMM, ids)).values()].reduce((t, q) => t + q, 0);
    const attesi = cent(pezzi.contati + pezzi.carichi + pezzi.aumenti - pezzi.vendute - pezzi.scaricate - pezzi.diminuite);
    nota('finale', 'pezzi MC + SMM = contati + carichi + aumenti − venduti − scarichi − diminuzioni', attesi, cent(G));
    expect(cent(G)).toBe(attesi);
    R.dati.pezzi = { ...pezzi, attesiFinali: attesi, finaliDb: cent(G) };
    // valore della giacenza (pezzi per anno × costo, come l'Excel "giacenza attuale")
    for (const sede of [MC, SMM]) {
      const v = Number((await s.query('select coalesce(sum(quantita * costo), 0) v from giacenza_per_anno($1) where articolo_id = any($2::uuid[])', [sede, ids])).rows[0].v);
      const atteso = cent(tutti.reduce((t, a) => t + somma(modello(sede, a.id)) * a.costo, 0));
      nota('valori', `${sede}: valore della giacenza (pezzi × costo)`, atteso, cent(v), Math.abs(atteso - v) < 0.02);
    }
    // totale dell'elenco inventari (Angular, file 47) = pezzi contati × costo; uguale al calcolo del prototipo
    for (const sede of [MC, SMM]) {
      const el = (await s.query(`select id, tot_art, totale, pezzi from movimenti_elenco($1, 'riallineamento', false, null, null, null, null, null, null, null, null, null, false, 0, 500)`, [sede])).rows;
      const riga = el.find((x) => String(x.id) === String(inv[sede]));
      const atteso = cent(contati[sede].reduce((t, c) => t + c.q * costo.get(c.id), 0));
      nota('valori', `${sede}: totale dell'inventario nell'elenco Angular = pezzi contati × costo`, atteso, cent(Number(riga.tot_art)), Math.abs(atteso - Number(riga.tot_art)) < 0.02);
      expect(Math.abs(atteso - Number(riga.tot_art))).toBeLessThan(0.02);
      const prototipo = cent(righeInvDopoConferma[sede].filter((r) => r.azione == null).reduce((t, r) => t + (Number(r.quantita_contata) || 0) * Number(r.prezzo), 0));
      nota('valori', `${sede}: stesso totale nel prototipo (calcolo di js/movimenti-db.js)`, atteso, prototipo, Math.abs(atteso - prototipo) < 0.02);
    }
    // totale di un carico nell'elenco = Σ pezzi × prezzo
    const c0 = mov.carichi[0];
    const elC = (await s.query(`select id, tot_art from movimenti_elenco($1, 'carico_fornitore', false, null, null, null, null, null, null, null, null, null, false, 0, 500)`, [c0.sede])).rows.find((x) => String(x.id) === String(c0.id));
    nota('valori', 'totale di un carico nell\'elenco = Σ pezzi × prezzo', cent(c0.righe.reduce((t, r) => t + r.quantita * r.prezzo, 0)), cent(Number(elC.tot_art)));
    // storico: le righe degli inventari non sono cambiate dopo la conferma, niente righe orfane, attività annotate
    for (const sede of [MC, SMM]) {
      const ora = (await s.query('select id, articolo_id, quantita, quantita_contata, anno_acquisto, prezzo, azione from movimenti_righe where movimento_id = $1 order by id', [inv[sede]])).rows;
      nota('storico', `${sede}: righe dell'inventario invariate dopo il lavoro successivo`, righeInvDopoConferma[sede].length, ora.filter((r, i) => JSON.stringify(r) === JSON.stringify(righeInvDopoConferma[sede][i])).length);
      expect(ora).toEqual(righeInvDopoConferma[sede]);
      nota('storico', `${sede}: inventario ancora Definitivo`, 'Definitivo', (await s.query('select stato from movimenti where id = $1', [inv[sede]])).rows[0].stato);
    }
    nota('storico', 'righe orfane', 0, (await s.query('select count(*)::int n from movimenti_righe r where not exists (select 1 from movimenti m where m.id = r.movimento_id)')).rows[0].n);
    const tuttiId = [...mov.carichi.map((c) => c.id), ...mov.aumenti.map((c) => c.id), ...mov.trasferimenti.map((t) => t.id), ...mov.vendite, ...mov.scarichi, ...mov.diminuzioni, inv[MC], inv[SMM]];
    const reg = (await s.query('select distinct riferimento from registro_attivita where riferimento = any($1::text[])', [tuttiId.map(String)])).rows.map((r) => r.riferimento);
    nota('storico', 'movimenti annotati in Attività Utenti', tuttiId.length, reg.length);
    R.dati.movimenti = { carichi: mov.carichi.length, aumenti: mov.aumenti.length, trasferimenti: mov.trasferimenti.length, vendite: mov.vendite.length, scarichi: mov.scarichi.length, diminuzioni: mov.diminuzioni.length };
    expect(R.anomalie).toEqual([]);
  });
});
