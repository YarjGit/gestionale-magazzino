// Unione dei codici doppi tra CAL SMM e Magazzino Centrale (database/54-unisci-codici-doppi.sql, 09/12/2026).
// Si ricreano gli stessi codici del database vero con giacenze e movimenti finti nelle due sedi, si esegue il file 54
// così com'è e si controlla: giacenze totali di ogni sede identiche, giacenza di ogni prodotto = somma dei doppioni,
// codici tolti disattivati, dati completati (F03ORO-1 AV / MR), articoli simili ma diversi non toccati, ordine di SMM che
// ora punta al codice del Centrale. Mai sul database vero.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { utente, servizio, rpc, errore, salva, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const FILE54 = fs.readFileSync(path.resolve(qui, '../../database/54-unisci-codici-doppi.sql'), 'utf8');
const MC = SEDI.mc, SMM = SEDI.smm;
const SP = ' '.repeat(11);
// [codice, giacenza SMM, giacenza Centrale, barcode]
const ARTICOLI = [
  ['F05/3-3 C.SP. 140', 0, 2], ['F05/3-3CSP.140', 1, 0],
  ['F05/3-3 C.SP. 142', 0, 1], ['F05/3-3CSP.142', 2, 0],
  ['F05/3-3 C.SP. 155', 0, 1], ['F05/3-3CSP.155', 1, 0],
  ['F05/3-3 C.SP. 158', 0, 2], ['F05/3-3CSP.158', 1, 0],
  ['F06T13 VR', 2, 12], ['F06T13VR', 1, 0], ['F06 T13 VR', 0, 0],
  ['F071 105', 1, 0], [`F071${SP}105`, 0, 0], ['F07/1 105', 0, 1],
  ['F073 110', 0, 0], [`F073${SP}110`, 0, 0], ['F07/3 110', 2, 2],
  ['F073 115', 1, 0], [`F073${SP}115`, 0, 0], ['F07/3 115', 1, 1],
  ['F06 AGO', 0, 0], ['F06AGO', 0, 0],
  ['F06T11 AV', 0, 7], ['F06T11AV', 3, 0], ['F06T11 RS', 0, 0], ['F06T11RS', 2, 0],
  ['F03ORO-1 AV', 0, 1, null], ['F03/ORO 1 AV', 1, 0, '9770042750218'], ['F03 ORO-1 AV', 0, 0],
  ['F03ORO-1 MR', 0, 0], ['F03/ORO 1 MR', 1, 0], ['F03 ORO-1 MR', 0, 0],
  ['R010208P', 5, 47], ['R010208/P', 0, 0],
  [`F052${SP}148`, 1, 0], ['F052 148', 0, 0], ['F02/44/1 RS', 1, 0], ['F0244/1 RS', 0, 0],
];
const TOLTI = ['F05/3-3CSP.140', 'F05/3-3CSP.142', 'F05/3-3CSP.155', 'F05/3-3CSP.158', 'F06T13VR', 'F06 T13 VR', `F071${SP}105`, `F073${SP}110`,
  `F073${SP}115`, 'F06AGO', 'F06T11AV', 'F06T11RS', 'F03/ORO 1 AV', 'F03 ORO-1 AV', 'F03/ORO 1 MR', 'F03 ORO-1 MR', 'R010208/P'];
const ATTESI = { 'F05/3-3 C.SP. 140': [1, 2], 'F05/3-3 C.SP. 142': [2, 1], 'F05/3-3 C.SP. 155': [1, 1], 'F05/3-3 C.SP. 158': [1, 2],
  'F06T13 VR': [3, 12], 'F071 105': [1, 0], 'F073 115': [1, 0], 'F06T11 AV': [3, 7], 'F06T11 RS': [2, 0], 'F03ORO-1 AV': [1, 1],
  'F03ORO-1 MR': [1, 0], 'R010208P': [5, 47], 'F07/1 105': [0, 1], 'F07/3 110': [2, 2], 'F07/3 115': [1, 1], [`F052${SP}148`]: [1, 0], 'F02/44/1 RS': [1, 0] };

let u, s;
const id = {};
const totaliSedi = async () => Object.fromEntries((await s.query('select sede_id, sum(quantita)::numeric q from giacenze group by sede_id')).rows.map((r) => [r.sede_id, Number(r.q)]));
const giac = async (art, sede) => Number((await s.query('select coalesce(sum(quantita), 0) q from giacenze where articolo_id = $1 and sede_id = $2', [art, sede])).rows[0].q);

beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');
  u = await utente(inject('dbUrl'), 'admin@prova.test');
  s = await servizio(inject('dbUrl'));
  await s.query(`delete from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id in ($1, $2)`, [MC, SMM]);
  // codici di una prova precedente: via con le loro righe
  const vecchi = (await s.query('select id from articoli where codice = any($1)', [ARTICOLI.map((a) => a[0])])).rows.map((r) => r.id);
  if (vecchi.length) {
    await s.query('delete from movimenti_righe where articolo_id = any($1::uuid[])', [vecchi]);
    await s.query('delete from articoli where id = any($1::uuid[])', [vecchi]);
  }
  for (const [codice, , , barcode] of ARTICOLI) {
    const r = await s.query(`insert into articoli (codice, descrizione, costo_netto, costo_lordo, prezzo_vendita_ivato, barcode)
      values ($1, $2, 10, 10, $3, $4) returning id`, [codice, 'Prova unione ' + codice, codice === 'F03ORO-1 MR' ? 0 : 50, barcode === undefined ? null : barcode]);
    id[codice] = r.rows[0].id;
  }
  // giacenze in anni diversi (le due sedi), poi una vendita a SMM sui codici che spariscono
  for (const [sede, col] of [[SMM, 1], [MC, 2]]) {
    const righe = ARTICOLI.filter((a) => a[col] > 0).map((a) => ({ articolo_id: id[a[0]], quantita: a[col] + 1, prezzo: 10, anno_acquisto: col === 1 ? 2023 : 2025 }));
    await salva(u, { tipo: 'carico_fornitore', sede_id: sede, data_movimento: '2025-03-01', anno_acquisto: 2024 }, righe);
    await salva(u, { tipo: 'diminuzione_giacenza', sede_id: sede, motivo: 'Rotta', data_movimento: '2025-04-01' }, righe.map((r) => ({ articolo_id: r.articolo_id, quantita: 1, prezzo: 10 })));
  }
});
afterAll(async () => { await u.end(); await s.end(); });

describe('File 54: unione dei codici doppi', () => {
  let prima, ordine;
  test('situazione di partenza come nel database vero', async () => {
    for (const [codice, smm, mc] of ARTICOLI) expect([codice, await giac(id[codice], SMM), await giac(id[codice], MC)]).toEqual([codice, smm, mc]);
    // ordine di SMM al Magazzino Centrale fatto con il codice di SMM (quello che sparisce)
    let fMc = (await s.query('select id from fornitori where sede_collegata = $1 limit 1', [MC])).rows[0]?.id;
    if (!fMc) fMc = (await s.query(`insert into fornitori (codice, ragione_sociale, sede_collegata) values ('U54MC', 'MAGAZZINO CENTRALE (prova 54)', $1) returning id`, [MC])).rows[0].id;
    ordine = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fMc }, [{ articolo_id: id['F06T11AV'], quantita: 2, prezzo: 10 }]);
    prima = await totaliSedi();
  });

  test('con un inventario aperto a SMM il file si ferma e non cambia niente', async () => {
    const inv = await salva(u, { tipo: 'riallineamento', sede_id: SMM, stato: 'Provvisorio', motivo: 'Solo una parte' }, [{ articolo_id: id['R010208P'], quantita: 0, quantita_contata: 5, prezzo: 10 }]);
    expect(await errore(s.query(FILE54))).toMatch(/Inventario in corso/);
    expect((await s.query('select attivo from articoli where id = $1', [id['F06T11AV']])).rows[0].attivo).toBe(true);
    await s.query('delete from movimenti where id = $1', [inv]);
  });

  test('esecuzione: giacenze totali di ogni sede identiche, ogni prodotto = somma dei doppioni', async () => {
    await s.query(FILE54);
    expect(await totaliSedi()).toEqual(prima);
    for (const [codice, [smm, mc]] of Object.entries(ATTESI)) expect([codice, await giac(id[codice], SMM), await giac(id[codice], MC)]).toEqual([codice, smm, mc]);
  });

  test('codici tolti disattivati, senza righe e con la nota; quelli simili ma diversi non toccati', async () => {
    for (const c of TOLTI) {
      const a = (await s.query('select attivo, annotazioni from articoli where id = $1', [id[c]])).rows[0];
      const righe = Number((await s.query('select count(*) n from movimenti_righe where articolo_id = $1', [id[c]])).rows[0].n);
      expect([c, a.attivo, righe, /Unito in/.test(a.annotazioni || '')]).toEqual([c, false, 0, true]);
    }
    for (const c of ['F07/1 105', 'F07/3 110', 'F07/3 115', `F052${SP}148`, 'F052 148', 'F02/44/1 RS', 'F0244/1 RS', 'F073 110', 'F06 AGO'])
      expect([c, (await s.query('select attivo from articoli where id = $1', [id[c]])).rows[0].attivo]).toEqual([c, true]);
  });

  test('dati completati: F03ORO-1 AV prende il barcode, F03ORO-1 MR il prezzo 575', async () => {
    const av = (await s.query('select barcode from articoli where id = $1', [id['F03ORO-1 AV']])).rows[0];
    const vecchio = (await s.query('select barcode from articoli where id = $1', [id['F03/ORO 1 AV']])).rows[0];
    const mr = (await s.query('select prezzo_vendita_ivato p from articoli where id = $1', [id['F03ORO-1 MR']])).rows[0];
    expect([av.barcode, vecchio.barcode, Number(mr.p)]).toEqual(['9770042750218', null, 575]);
  });

  test('l\'ordine di SMM ora è sul codice del Centrale, che ha la merce', async () => {
    const r = (await s.query('select articolo_id from movimenti_righe where movimento_id = $1', [ordine])).rows[0];
    expect(r.articolo_id).toBe(id['F06T11 AV']);
  });

  test('anni di acquisto: nessun anno negativo sui codici che restano', async () => {
    for (const sede of [SMM, MC]) {
      const neg = (await s.query('select codice, anno, quantita from giacenza_per_anno($1) where articolo_id = any($2::uuid[]) and quantita < 0',
        [sede, Object.keys(ATTESI).map((c) => id[c])])).rows;
      expect(neg).toEqual([]);
    }
  });

  test('rieseguirlo non cambia niente', async () => {
    const t = await totaliSedi();
    await s.query(FILE54);
    expect(await totaliSedi()).toEqual(t);
    expect(await giac(id['F06T11 AV'], SMM)).toBe(3);
  });
});
