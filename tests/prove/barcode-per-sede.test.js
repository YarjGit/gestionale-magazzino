// Barcode per sede (database/65-barcode-per-sede.sql, deciso dall'utente l'11/12/2026): ogni sede ha i suoi barcode.
// Il Magazzino Centrale non deve più leggere i numeri di CAL SMM (una casula risultava un colorante).
// Solo database temporaneo o Supabase locale, solo dati inventati.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { randomUUID } from 'node:crypto';
import { utente, servizio, rpc, errore, unico, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const { smm: SMM, mc: MC, ba: BA } = SEDI;
const ean = (d) => d + String((10 - [...d].reduce((t, c, j) => t + (+c) * (j % 2 ? 3 : 1), 0) % 10) % 10);
let u, s;
beforeAll(async () => { soloLocale(inject('dbUrl'), 'database delle prove'); u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
afterAll(async () => { await u.end(); await s.end(); });

/** articolo "a mano": barcode globale (come i vecchi) e sedi in cui è nell'elenco */
async function articolo(barcode, sedi = [], descr = 'Prova barcode per sede') {
  const id = randomUUID(), codice = unico('BS');
  await s.query('insert into articoli (id, codice, descrizione, barcode, costo_netto, attivo) values ($1, $2, $3, $4, 10, true)', [id, codice, descr, barcode]);
  for (const sede of sedi) await s.query('insert into articoli_sedi (articolo_id, sede_id) values ($1, $2) on conflict do nothing', [id, sede]);
  return { id, codice };
}
const barcodeSede = (sede, id, b) => s.query('insert into barcode_per_sede (articolo_id, sede_id, barcode, principale) values ($1, $2, $3, $4) on conflict do nothing',
  [id, sede, b, !(Array.isArray(b))]);
const cerca = async (sede, t) => (await u.query('select id, barcode, esatto from cerca_articoli($1, $2)', [t, sede])).rows;
const crea = (id, sede, barcode = null, motivo = null) => rpc(u, 'crea_barcode', [id, barcode, motivo, sede], ['uuid', 'text', 'text', 'text']);
const problema = async (id, sede) => (await u.query('select problema from barcode_problemi($1::uuid[], $2)', [[id], sede])).rows[0]?.problema ?? null;
const unSolo = (b) => ean('803' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0'));

describe('Ogni sede ha i suoi barcode', () => {
  test('lo stesso numero è di un articolo al Centrale e di un altro a CAL SMM: ognuno trova il suo', async () => {
    const num = unSolo();
    const casula = await articolo(null, [MC], 'CASULA prova');
    const colorante = await articolo(num, [SMM], 'COLORANTE prova');
    await barcodeSede(MC, casula.id, num);          // il Centrale dà quel numero alla casula
    await barcodeSede(SMM, colorante.id, num);      // SMM lo ha sul colorante
    const alCentrale = await cerca(MC, num), aSmm = await cerca(SMM, num);
    expect(alCentrale.filter((r) => r.esatto).map((r) => r.id)).toEqual([casula.id]);
    expect(aSmm.filter((r) => r.esatto).map((r) => r.id)).toEqual([colorante.id]);
    expect(alCentrale.map((r) => r.id)).not.toContain(colorante.id);
    expect(aSmm.map((r) => r.id)).not.toContain(casula.id);
    // lo stesso numero in due sedi non è un problema
    expect(await problema(casula.id, MC)).toBeNull();
    expect(await problema(colorante.id, SMM)).toBeNull();
  });

  test('un barcode di CAL SMM non viene letto dal Centrale (nemmeno se l\'articolo è nell\'elenco di tutte e due)', async () => {
    const num = unSolo();
    const a = await articolo(num, [SMM, MC]);
    await barcodeSede(SMM, a.id, num);
    expect((await cerca(SMM, num)).some((r) => r.esatto && r.id === a.id)).toBe(true);
    expect((await cerca(MC, num)).some((r) => r.id === a.id)).toBe(false);            // il Centrale: barcode non riconosciuto
    expect(await problema(a.id, MC)).toBe('manca');
    expect(await problema(a.id, SMM)).toBeNull();
    const r = (await u.query(`select barcode from articoli_elenco($1, $2)`, [MC, a.codice])).rows;
    expect(r.map((x) => x.barcode)).toEqual([null]);                                  // la pagina Articoli del Centrale: nessun barcode
    const s2 = (await u.query(`select barcode from articoli_elenco($1, $2)`, [SMM, a.codice])).rows;
    expect(s2.map((x) => x.barcode)).toEqual([num]);
  });

  test('barcode extra: il Centrale può avere più numeri per lo stesso articolo, il principale è quello che si stampa', async () => {
    const [p, e1, e2] = [unSolo(), unSolo(), unSolo()];
    const a = await articolo(null, [MC]);
    await s.query('insert into barcode_per_sede (articolo_id, sede_id, barcode, principale) values ($1,$2,$3,false),($1,$2,$4,true),($1,$2,$5,false)', [a.id, MC, e1, p, e2]);
    for (const b of [p, e1, e2]) expect((await cerca(MC, b)).some((r) => r.esatto && r.id === a.id)).toBe(true);
    expect((await cerca(MC, p))[0].barcode).toBe(p);
    const arr = (await u.query('select barcodes_sede($1::uuid, $2) b', [a.id, MC])).rows[0].b;
    expect(arr).toEqual([p, e1, e2]);
    // ricerca a pezzi dentro un barcode extra
    expect((await cerca(MC, e1.slice(3, 10))).some((r) => r.id === a.id)).toBe(true);
  });

  test('due articoli con lo stesso barcode NELLA STESSA sede: problema "uguale a…" e la pistola fa scegliere', async () => {
    const num = unSolo();
    const a = await articolo(null, [MC]), b = await articolo(null, [MC]);
    await barcodeSede(MC, a.id, num); await barcodeSede(MC, b.id, num);
    expect(await problema(a.id, MC)).toMatch(/^uguale a quello di /);
    const trovati = (await cerca(MC, num)).filter((r) => r.esatto).map((r) => r.id).sort();
    expect(trovati).toEqual([a.id, b.id].sort());
  });

  test('i barcode della serie 200 (creati dal gestionale) e quelli con l\'anno valgono in ogni sede', async () => {
    const a = await articolo(null, [MC, SMM]);
    const b = await rpc(u, 'nuovo_barcode', [], []);
    await s.query('update articoli set barcode = $2 where id = $1', [a.id, b]);
    for (const sede of [MC, SMM, BA]) expect((await cerca(sede, b)).some((r) => r.esatto && r.id === a.id)).toBe(true);
    const anno = (await s.query('select barcode_con_anno($1::uuid, 2027) b', [a.id])).rows[0].b;
    for (const sede of [MC, SMM, BA]) expect((await cerca(sede, anno)).some((r) => r.esatto && r.id === a.id)).toBe(true);
  });

  test('il barcode 200 dell\'articolo vale nelle sedi che non hanno barcode propri; dove la sede ne ha uno suo, non vale più', async () => {
    const a = await articolo(null, [MC, SMM]);
    const b200 = await rpc(u, 'nuovo_barcode', [], []);
    await s.query('update articoli set barcode = $2 where id = $1', [a.id, b200]);
    expect((await cerca(MC, b200)).some((r) => r.esatto && r.id === a.id)).toBe(true);
    const mio = await crea(a.id, MC, null, 'etichetta rovinata');
    expect(mio).not.toBe(b200);
    expect((await cerca(MC, b200)).some((r) => r.id === a.id && r.esatto)).toBe(false);   // al Centrale ora vale il suo
    expect((await cerca(MC, mio)).some((r) => r.esatto && r.id === a.id)).toBe(true);
    expect((await cerca(SMM, b200)).some((r) => r.esatto && r.id === a.id)).toBe(true);   // CAL SMM non è cambiata
  });

  test('crea_barcode in una sede: cambia solo quella sede, scrive nella tabella, mai doppio', async () => {
    const vecchio = unSolo();
    const a = await articolo(vecchio, [SMM, MC]);
    await barcodeSede(SMM, a.id, vecchio);
    // il Centrale non ha barcode: lo crea
    const nuovoMC = await crea(a.id, MC);
    expect(nuovoMC).toMatch(/^200\d{10}$/);
    expect((await cerca(MC, nuovoMC)).some((r) => r.esatto && r.id === a.id)).toBe(true);
    expect((await s.query('select barcode from articoli where id = $1', [a.id])).rows[0].barcode).toBe(vecchio);   // anagrafica intatta
    expect((await u.query('select barcode_sede($1::uuid, $2) b', [a.id, SMM])).rows[0].b).toBe(vecchio);            // SMM invariata
    // un barcode che funziona si cambia solo col motivo
    expect(await errore(crea(a.id, MC))).toMatch(/BARCODE_GIA_VALIDO/);
    const cambiato = await crea(a.id, MC, null, 'etichetta rovinata');
    expect(cambiato).not.toBe(nuovoMC);
    expect((await cerca(MC, nuovoMC)).some((r) => r.esatto && r.id === a.id)).toBe(false);      // il precedente non vale più al Centrale
    expect((await u.query('select barcode_sede($1::uuid, $2) b', [a.id, MC])).rows[0].b).toBe(cambiato);
    // a mano: un numero già di un altro articolo della stessa sede è rifiutato; di un'altra sede va bene
    const b = await articolo(null, [MC]); const numMC = unSolo(); await barcodeSede(MC, b.id, numMC);
    expect(await errore(crea(a.id, MC, numMC, 'prova'))).toMatch(/uguale a/);
    const numSMM = unSolo(); const c = await articolo(null, [SMM]); await barcodeSede(SMM, c.id, numSMM);
    expect(await crea(a.id, MC, numSMM, 'prova stesso numero in un\'altra sede')).toBe(numSMM);
    expect(await errore(crea(a.id, MC, '8001 23', 'x'))).toMatch(/spazi/);
    expect(await errore(crea(a.id, MC, ean('2270000010820').slice(0, 12) + '0', 'x'))).toBeTruthy();
  });

  test('tolto dall\'elenco di una sede perde i barcode di quella sede, non delle altre', async () => {
    const num = unSolo();
    const a = await articolo(null, [SMM, MC]);
    await barcodeSede(SMM, a.id, num); await barcodeSede(MC, a.id, unSolo());
    await s.query('delete from articoli_sedi where articolo_id = $1 and sede_id = $2', [a.id, MC]);
    const sedi = (await s.query('select sede_id from barcode_per_sede where articolo_id = $1', [a.id])).rows.map((r) => r.sede_id);
    expect(sedi).toEqual([SMM]);
  });

  test('l\'elenco "da sistemare" della sede vede solo gli articoli di quella sede', async () => {
    const a = await articolo(null, [MC]), b = await articolo(null, [SMM]);
    const mc = (await u.query('select id from articoli_barcode_da_sistemare(5000, $1)', [MC])).rows.map((r) => r.id);
    expect(mc).toContain(a.id); expect(mc).not.toContain(b.id);
  });

  test('senza sede le funzioni si comportano come prima (barcode dell\'articolo)', async () => {
    const num = unSolo();
    const a = await articolo(num, []);
    expect((await u.query('select id from cerca_articoli($1, $2)', [num, SMM])).rows.map((r) => r.id)).not.toContain(a.id);   // con la sede: non lo vede
    expect((await u.query('select barcode_sede($1::uuid, null) b', [a.id])).rows[0].b).toBe(num);
    expect((await u.query('select * from articoli_per_barcode($1, null)', [num])).rowCount).toBe(1);
  });

  test('barcode_articoli: i barcode di tanti articoli per una sede', async () => {
    const a = await articolo(null, [MC]), b = await articolo(null, [MC]);
    const [x, y] = [unSolo(), unSolo()];
    await barcodeSede(MC, a.id, x);
    await s.query('insert into barcode_per_sede (articolo_id, sede_id, barcode, principale) values ($1,$2,$3,true),($1,$2,$4,false)', [b.id, MC, x === y ? unSolo() : y, unSolo()]);
    const r = (await u.query('select * from barcode_articoli($1::uuid[], $2)', [[a.id, b.id], MC])).rows;
    expect(r.find((q) => q.articolo_id === a.id).barcode).toBe(x);
    expect(r.find((q) => q.articolo_id === b.id).altri.length).toBe(1);
  });

  test('velocità: la ricerca con 12.000 articoli resta sotto il secondo', async () => {
    const n = 12000, tag = unico('PERF');
    await s.query(`insert into articoli (id, codice, descrizione, barcode, costo_netto, attivo)
      select gen_random_uuid(), $1 || g, 'ARTICOLO PERF ' || g, null, 5, true from generate_series(1, ${n}) g`, [tag]);
    await s.query(`insert into articoli_sedi (articolo_id, sede_id) select id, '${MC}' from articoli where codice like $1`, [tag + '%']);
    await s.query(`insert into barcode_per_sede (articolo_id, sede_id, barcode, principale)
      select id, '${MC}', '9770' || lpad((row_number() over ())::text, 9, '0'), true from articoli where codice like $1`, [tag + '%']);
    await s.query('analyze articoli; analyze barcode_per_sede; analyze articoli_sedi');   // come fa da solo il database online
    const t0 = Date.now(); const r = await cerca(MC, '9770000000500'); const ms = Date.now() - t0;
    expect(r.filter((x) => x.esatto).length).toBe(1);
    const t1 = Date.now(); await cerca(MC, 'ARTICOLO PERF 11'); const ms2 = Date.now() - t1;
    const t2 = Date.now(); await u.query('select * from articoli_elenco($1, null, null, null, null, null, null, null, null, $2, false, $3, true, 0, 25, false)', [MC, '', 'barcode']); const ms3 = Date.now() - t2;
    console.log('tempi (ms): pistola', ms, '| ricerca a parole', ms2, '| elenco articoli', ms3);
    expect(ms).toBeLessThan(1500); expect(ms2).toBeLessThan(2500); expect(ms3).toBeLessThan(2500);
    await s.query(`delete from articoli where codice like $1`, [tag + '%']);
  });
});
