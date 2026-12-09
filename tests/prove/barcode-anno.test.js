// Barcode con l'anno di acquisto (database/50): numero interno, barcode_con_anno, leggi_barcode.
// Le vendite restano sul lotto più vecchio: qui si controlla solo che la lettura trovi l'articolo giusto.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { utente, servizio, rpc, unico } from '../support/helpers.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const contesto = vm.createContext({});
vm.runInContext(fs.readFileSync(path.resolve(qui, '../../prototipo/js/barcode.js'), 'utf8') + '\nthis.eanValido = eanValido; this.tipoBarcode = tipoBarcode;', contesto);
const { eanValido, tipoBarcode } = contesto;

let u, s;
beforeAll(async () => { u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
afterAll(async () => { await u.end(); await s.end(); });

const nuovo = async (dati = {}) => rpc(u, 'salva_articolo', [null, { codice: unico('BA'), descrizione: 'Barcode anno', ...dati }, null], ['uuid', 'jsonb', 'timestamptz']);
const art = async id => (await s.query('select * from articoli where id = $1', [id])).rows[0];
const conAnno = async (id, anno) => (await u.query('select barcode_con_anno($1::uuid, $2::int) as b', [id, anno])).rows[0].b;
const leggi = async codice => (await u.query('select articolo_id, anno from leggi_barcode($1)', [codice])).rows;

describe('Numero interno', () => {
  test('articolo nuovo: numero interno = numero del suo barcode della serie 200', async () => {
    const a = await art(await nuovo());
    expect(a.barcode).toMatch(/^200\d{10}$/);
    expect(Number(a.numero_interno)).toBe(Number(a.barcode.slice(3, 12)));
  });

  test('articolo con un barcode di produttore: riceve comunque un numero interno, mai doppio', async () => {
    const a = await art(await nuovo({ barcode: '4006381333931' }));
    expect(a.numero_interno).not.toBeNull();
    const b = await art(await nuovo());   // il barcode 200 successivo salta il numero già dato
    expect(b.numero_interno).not.toBe(a.numero_interno);
    expect(Number(b.barcode.slice(3, 12))).toBe(Number(b.numero_interno));
  });

  test('anche gli articoli inseriti direttamente (importazioni), più righe insieme', async () => {
    const r = await s.query(`insert into articoli (codice, descrizione) select 'IMP-' || g || '-' || $1, 'Importato' from generate_series(1, 20) g returning numero_interno`, [unico('x')]);
    const numeri = r.rows.map(x => Number(x.numero_interno));
    expect(numeri.every(n => n > 0)).toBe(true);
    expect(new Set(numeri).size).toBe(20);
  });

  test('il numero interno non si cambia', async () => {
    const id = await nuovo();
    const prima = (await art(id)).numero_interno;
    await s.query('update articoli set numero_interno = 999999, descrizione = $2 where id = $1', [id, 'Cambiata']);
    expect((await art(id)).numero_interno).toBe(prima);
  });

  test('nessun articolo senza numero e nessun numero doppio', async () => {
    const r = (await s.query('select count(*) filter (where numero_interno is null)::int as senza, (count(*) - count(distinct numero_interno))::int as doppi from articoli')).rows[0];
    expect(r).toEqual({ senza: 0, doppi: 0 });
  });

  test('un barcode con anno non si può salvare come barcode di un articolo', async () => {
    await expect(nuovo({ barcode: '2270000010820' })).rejects.toThrow();
  });
});

describe('Barcode con l\'anno', () => {
  test('formato: 2 + anno + numero interno + controllo, EAN-13 valido anche per il prototipo', async () => {
    const id = await nuovo();
    const n = String((await art(id)).numero_interno).padStart(9, '0');
    for (const anno of [2027, 2028, 2049, 2015]) {
      const b = await conAnno(id, anno);
      expect(b.slice(0, 12)).toBe('2' + String(anno % 100).padStart(2, '0') + n);
      expect(eanValido(b)).toBe(true);
      expect(tipoBarcode(b)).toBe('EAN-13');
    }
  });

  test('anni fuori dal formato rifiutati', async () => {
    const id = await nuovo();
    for (const anno of [2000, 2050, 2069]) await expect(conAnno(id, anno)).rejects.toThrow(/ANNO_NON_VALIDO/);
  });

  test('la pistola: etichetta con anno → articolo e anno; etichetta di oggi → articolo senza anno', async () => {
    const id = await nuovo();
    const a = await art(id);
    expect(await leggi(await conAnno(id, 2027))).toEqual([{ articolo_id: id, anno: 2027 }]);
    expect(await leggi(await conAnno(id, 2028))).toEqual([{ articolo_id: id, anno: 2028 }]);
    expect(await leggi(a.barcode)).toEqual([{ articolo_id: id, anno: null }]);
    expect(await leggi('  ' + a.barcode + '  ')).toEqual([{ articolo_id: id, anno: null }]);
  });

  test('barcode di produttore e del vecchio gestionale (250…269) letti come oggi', async () => {
    const p = await nuovo({ barcode: '4006381333931' });
    const v = await nuovo({ barcode: '2577451444984' });
    expect(await leggi('4006381333931')).toContainEqual({ articolo_id: p, anno: null });
    expect(await leggi('2577451444984')).toEqual([{ articolo_id: v, anno: null }]);
  });

  test('una cifra letta male non trova un articolo sbagliato', async () => {
    const id = await nuovo();
    const b = await conAnno(id, 2027);
    for (let i = 0; i < 12; i++) {
      const sbagliato = b.slice(0, i) + ((+b[i] + 1) % 10) + b.slice(i + 1);
      const r = await leggi(sbagliato);
      expect(r.find(x => x.anno !== null), sbagliato).toBeUndefined();
    }
  });

  test('prototipo (js/dati-articoli.js): stesso barcode del database e la ricerca/pistola trova l\'articolo', async () => {
    const ctx = vm.createContext({ document: { addEventListener() {} }, requestAnimationFrame() {} });
    vm.runInContext(fs.readFileSync(path.resolve(qui, '../../prototipo/js/dati-articoli.js'), 'utf8') +
      '\nthis.P = { leggiBarcodeAnno, barcodeConAnno, cercaArticoli, haBarcode, corrispondeArticolo, articoloDalDb, ARTICOLI };', ctx);
    const P = ctx.P;
    const id = await nuovo();
    const riga = (await s.query('select * from articoli where id = $1', [id])).rows[0];
    const a = P.articoloDalDb({ ...riga, numero_interno: Number(riga.numero_interno) }, 0);
    P.ARTICOLI.length = 0; P.ARTICOLI.push(a, P.articoloDalDb({ ...riga, id: 'altro', codice: 'ALTRO', barcode: '4006381333931', numero_interno: 1 }, 0));
    for (const anno of [2027, 2028, 2049]) {
      const b = await conAnno(id, anno);
      expect(P.barcodeConAnno(a.numero, anno)).toBe(b);
      expect({ ...P.leggiBarcodeAnno(b) }).toEqual({ numero: a.numero, anno });
      expect(P.cercaArticoli(b).map(x => x.id)).toEqual([id]);
      expect(P.haBarcode(a, b)).toBe(true);
      expect(P.corrispondeArticolo(a, b)).toBe(true);
    }
    expect(P.cercaArticoli(riga.barcode)[0].id).toBe(id);          // etichetta di oggi
    expect(P.cercaArticoli(riga.codice.toLowerCase())[0].id).toBe(id); // codice scritto a mano
    expect(P.leggiBarcodeAnno(riga.barcode)).toBeNull();             // serie 200 = senza anno
    expect(P.leggiBarcodeAnno('2577451444984')).toBeNull();          // vecchio gestionale
    expect(P.barcodeConAnno(a.numero, 2050)).toBeNull();
  });

  test('ricerca della versione Angular (cerca_articoli, database/52): barcode con anno, barcode di oggi e codice a mano trovano lo stesso articolo', async () => {
    const id = await nuovo();
    const a = await art(id);
    const cerca = async (t, solo = false) => (await u.query(`select id, esatto from cerca_articoli($1, 'cal-smm-roma', $2::uuid, $3)`, [t, solo ? '00000000-0000-0000-0000-000000000000' : null, solo])).rows;
    for (const t of [await conAnno(id, 2027), await conAnno(id, 2031), a.barcode, a.codice.toLowerCase()]) {
      const r = await cerca(t);
      expect(r[0], t).toEqual({ id, esatto: true });
    }
    expect(await cerca(await conAnno(id, 2027))).toHaveLength(1);
    // anche con "solo gli articoli del fornitore" la pistola trova l'articolo (come per il barcode di oggi)
    expect((await cerca(await conAnno(id, 2027), true)).map(x => x.id)).toEqual([id]);
    // testo normale: la ricerca a parole funziona come prima
    expect((await cerca('barcode anno')).length).toBeGreaterThan(0);
  });

  test('codice vuoto o sconosciuto: nessun articolo', async () => {
    expect(await leggi('')).toEqual([]);
    expect(await leggi('2279999999990')).toEqual([]);
  });
});
