// Creare il barcode di un articolo che non ce l'ha o che non funziona (database/55-crea-barcode.sql, 09/12/2026).
// Le vecchie etichette dei codici uniti col 54 NON si ricollegano da sole: il barcode si riassegna solo se scelto a mano.
// Solo database temporaneo o Supabase locale.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { utente, servizio, rpc, errore, unico, salva, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const P = (() => {
  const ctx = vm.createContext({ document: { addEventListener() {} }, requestAnimationFrame() {} });
  vm.runInContext(fs.readFileSync(path.resolve(qui, '../../prototipo/js/barcode.js'), 'utf8') + '\n' + fs.readFileSync(path.resolve(qui, '../../prototipo/js/dati-articoli.js'), 'utf8') +
    '\nthis.P = { eanValido, tipoBarcode, leggiBarcodeAnno, barcodeConAnno };', ctx);
  return ctx.P;
})();
const ean = (d) => d + String((10 - [...d].reduce((t, c, j) => t + (+c) * (j % 2 ? 3 : 1), 0) % 10) % 10);

let u, s;
const pc = [];
beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');
  u = await utente(inject('dbUrl'), 'admin@prova.test');
  s = await servizio(inject('dbUrl'));
  for (let i = 0; i < 8; i++) pc.push(await utente(inject('dbUrl'), 'admin@prova.test'));
});
afterAll(async () => { await u.end(); await s.end(); await Promise.all(pc.map((c) => c.end())); });

/** Articolo inserito "a mano" (come dalle importazioni), con il barcode che si vuole, anche sbagliato. */
async function articolo(barcode, extra = {}) {
  const id = randomUUID(), codice = unico('CB');
  await s.query('insert into articoli (id, codice, descrizione, barcode, costo_netto, attivo) values ($1, $2, $3, $4, 10, $5)',
    [id, codice, 'Prova crea barcode', barcode, extra.attivo ?? true]);
  return { id, codice, ...(await s.query('select numero_interno, barcode from articoli where id = $1', [id])).rows[0] };
}
const crea = (c, id, barcode = null, motivo = null) => rpc(c, 'crea_barcode', [id, barcode, motivo], ['uuid', 'text', 'text']);
const leggi = async (codice) => (await u.query('select articolo_id, anno from leggi_barcode($1)', [codice])).rows;
const cerca = async (t) => (await u.query(`select id, esatto from cerca_articoli($1, 'cal-smm-roma')`, [t])).rows;
const problema = async (id) => (await u.query('select problema from articoli_barcode_da_sistemare(5000) where id = $1', [id])).rows[0]?.problema ?? null;
const conAnno = async (id, anno) => (await u.query('select barcode_con_anno($1::uuid, $2::int) b', [id, anno])).rows[0].b;
const riga = async (id) => (await s.query('select barcode, numero_interno, annotazioni from articoli where id = $1', [id])).rows[0];

describe('Barcode mancanti o che non funzionano', () => {
  test('l\'elenco "da sistemare" trova ogni tipo di problema, e solo tra gli articoli attivi', async () => {
    const casi = {
      manca: await articolo(null),
      vuoto: await articolo(''),
      spazi: await articolo('123 456'),
      accenti: await articolo('CALICE-è'),
      controllo: await articolo('8001234567891'),      // 13 cifre con la cifra di controllo sbagliata (quella giusta è 0)
      lungo: await articolo('X'.repeat(31)),
    };
    const b = ean('801111' + String(Date.now()).slice(-6));
    const doppio1 = await articolo(b), doppio2 = await articolo(b);
    const buono = await articolo(ean('802222' + String(Date.now()).slice(-6)));
    const spento = await articolo(null, { attivo: false });
    expect(await problema(casi.manca.id)).toBe('manca');
    expect(await problema(casi.vuoto.id)).toBe('manca');
    expect(await problema(casi.spazi.id)).toBe('contiene spazi');
    expect(await problema(casi.accenti.id)).toMatch(/caratteri/);
    expect(await problema(casi.controllo.id)).toBe('cifra di controllo sbagliata');
    expect(await problema(casi.lungo.id)).toMatch(/lungo/);
    expect(await problema(doppio1.id)).toBe('uguale a quello di ' + doppio2.codice);
    expect(await problema(doppio2.id)).toBe('uguale a quello di ' + doppio1.codice);
    expect(await problema(buono.id)).toBeNull();
    expect(await problema(spento.id)).toBeNull();                 // disattivato: non si sistema
    // i barcode di oggi dei dati finti o di produttore non sono segnalati
    expect(await problema((await articolo(ean('400638133393'))).id)).toBeNull();
  });

  test('crea_barcode su un articolo senza barcode: EAN-13 della serie 200 col suo numero interno, letto da pistola, ricerca e prototipo', async () => {
    const a = await articolo(null);
    const b = await crea(u, a.id);
    expect(b).toBe(ean('200' + String(a.numero_interno).padStart(9, '0')));
    expect(P.eanValido(b)).toBe(true);
    expect(P.tipoBarcode(b)).toBe('EAN-13');
    expect(P.leggiBarcodeAnno(b)).toBeNull();                      // serie 200 = senza anno
    expect(await leggi(b)).toEqual([{ articolo_id: a.id, anno: null }]);
    expect((await cerca(b))[0]).toEqual({ id: a.id, esatto: true });
    expect(await problema(a.id)).toBeNull();
    // l'etichetta con l'anno resta quella di prima (numero interno invariato)
    const y = await conAnno(a.id, 2027);
    expect((await riga(a.id)).numero_interno).toBe(a.numero_interno);
    expect(await leggi(y)).toEqual([{ articolo_id: a.id, anno: 2027 }]);
    expect(P.barcodeConAnno(Number(a.numero_interno), 2027)).toBe(y);
    // rifatto: niente da fare, già buono
    expect(await errore(crea(u, a.id))).toMatch(/BARCODE_GIA_VALIDO/);
  });

  test('barcode sbagliati (spazi, accenti, cifra di controllo, doppio con un altro articolo): sostituiti, e il vecchio resta nelle annotazioni', async () => {
    for (const vecchio of ['123 456', 'CALICE-è', '8001234567891']) {
      const a = await articolo(vecchio);
      const b = await crea(u, a.id);
      expect(P.eanValido(b)).toBe(true);
      const r = await riga(a.id);
      expect(r.barcode).toBe(b);
      expect(r.annotazioni).toContain(`prima ${vecchio}`);
    }
    const b = ean('803333' + String(Date.now()).slice(-6));
    const x = await articolo(b), y = await articolo(b);
    await crea(u, y.id);
    expect(await problema(x.id)).toBeNull();                       // ora il barcode è solo di x
    expect(await leggi(b)).toEqual([{ articolo_id: x.id, anno: null }]);
  });

  test('se il numero interno dell\'articolo è già usato come barcode da un altro, prende il primo libero: mai doppioni', async () => {
    const a = await articolo(null);
    const occupato = ean('200' + String(a.numero_interno).padStart(9, '0'));
    await articolo(occupato);                                       // un vecchio articolo ha proprio quel barcode
    const b = await crea(u, a.id);
    expect(b).not.toBe(occupato);
    expect(b).toMatch(/^200\d{10}$/);
    expect(P.eanValido(b)).toBe(true);
    expect((await s.query('select count(*)::int n from articoli where barcode = $1', [b])).rows[0].n).toBe(1);
  });

  test('un barcode che funziona si cambia solo con un motivo; le etichette vecchie di quell\'articolo non vanno più', async () => {
    const id = await rpc(u, 'salva_articolo', [null, { codice: unico('CB'), descrizione: 'Con barcode buono' }, null], ['uuid', 'jsonb', 'timestamptz']);
    const prima = (await riga(id)).barcode;
    expect(await errore(crea(u, id))).toMatch(/BARCODE_GIA_VALIDO/);
    expect(await errore(crea(u, id, null, '   '))).toMatch(/BARCODE_GIA_VALIDO/);
    const dopo = await crea(u, id, null, 'etichetta rovinata');
    expect(dopo).not.toBe(prima);
    expect(P.eanValido(dopo)).toBe(true);
    expect((await riga(id)).annotazioni).toMatch(new RegExp(`cambiato \\(prima ${prima}\\).*etichetta rovinata`));
    expect(await leggi(prima)).toEqual([]);
    expect((await leggi(dopo))[0].articolo_id).toBe(id);
  });

  test('barcode scelto a mano: buono sì; con l\'anno, di un altro articolo attivo o non stampabile no', async () => {
    const a = await articolo(null);
    const altro = await articolo(ean('804444' + String(Date.now()).slice(-6)));
    expect(await errore(crea(u, a.id, '2270000010820'))).toMatch(/BARCODE_CON_ANNO/);
    expect(await errore(crea(u, a.id, altro.barcode))).toMatch(/BARCODE_NON_VALIDO.*uguale a quello di/);
    expect(await errore(crea(u, a.id, 'ABC è'))).toMatch(/BARCODE_NON_VALIDO/);
    expect(await errore(crea(u, a.id, '8001234567891'))).toMatch(/cifra di controllo/);
    const mio = ean('805555' + String(Date.now()).slice(-6));
    expect(await crea(u, a.id, mio)).toBe(mio);
    expect(await leggi(mio)).toEqual([{ articolo_id: a.id, anno: null }]);
    // Code 128 (lettere e numeri) va bene
    const c = await articolo(null);
    expect(await crea(u, c.id, 'CAL-' + c.codice)).toBe('CAL-' + c.codice);
  });

  test('codici uniti: la vecchia etichetta NON si ricollega da sola; si può dare a mano a un articolo che non ha barcode', async () => {
    const tolto = await articolo(ean('806666' + String(Date.now()).slice(-6)), { attivo: false });
    const tiene = await articolo(null);
    expect(await leggi(tolto.barcode)).toEqual([{ articolo_id: tolto.id, anno: null }]);   // resta del disattivato
    expect((await cerca(tolto.barcode)).map((r) => r.id)).not.toContain(tiene.id);
    expect(await errore(crea(u, tolto.id))).toMatch(/DISATTIVATO/);
    // scelta a mano: il barcode passa all'articolo che si usa e sparisce dal disattivato
    expect(await crea(u, tiene.id, tolto.barcode)).toBe(tolto.barcode);
    expect(await leggi(tolto.barcode)).toEqual([{ articolo_id: tiene.id, anno: null }]);
    expect((await riga(tolto.id)).barcode).toBeNull();
    expect((await riga(tolto.id)).annotazioni).toContain(`passato a ${tiene.codice}`);
    expect((await riga(tiene.id)).annotazioni).toContain(`preso da ${tolto.codice}`);
  });

  test('giacenze, movimenti e anni non cambiano quando si crea o si cambia il barcode', async () => {
    const a = await articolo(null);
    await salva(u, { tipo: 'carico_fornitore', sede_id: SEDI.smm, anno_acquisto: 2024 }, [{ articolo_id: a.id, quantita: 5 }]);
    const foto = async () => [(await s.query('select quantita from giacenze where articolo_id = $1', [a.id])).rows,
      (await s.query('select anno, quantita from giacenza_per_anno($1) where articolo_id = $2', [SEDI.smm, a.id])).rows,
      (await s.query('select id, articolo_id, quantita from movimenti_righe where articolo_id = $1', [a.id])).rows];
    const prima = await foto();
    await crea(u, a.id);
    await crea(u, a.id, null, 'prova');
    expect(await foto()).toEqual(prima);
  });

  test('tanti computer insieme: barcode creati per 40 articoli e 16 articoli nuovi salvati nello stesso momento, nessun doppione', async () => {
    const senza = await Promise.all(Array.from({ length: 40 }, () => articolo(null)));
    const risultati = await Promise.all([
      ...senza.map((a, i) => crea(pc[i % pc.length], a.id)),
      ...Array.from({ length: 16 }, (_, i) => rpc(pc[i % pc.length], 'salva_articolo', [null, { codice: unico('CBN'), descrizione: 'nuovo insieme' }, null], ['uuid', 'jsonb', 'timestamptz'])
        .then(async (id) => (await riga(id)).barcode)),
    ]);
    expect(new Set(risultati).size).toBe(56);
    expect(risultati.every((b) => P.eanValido(b))).toBe(true);
    expect((await s.query('select count(*)::int n from (select barcode from articoli where barcode = any($1) group by barcode having count(*) > 1) x', [risultati])).rows[0].n).toBe(0);
  });

  test('solo chi è autorizzato può creare un barcode', async () => {
    const a = await articolo(null);
    const estraneo = await utente(inject('dbUrl'), 'sconosciuto@esempio.it');
    try { expect(await errore(crea(estraneo, a.id))).toMatch(/autorizzat|permission/i); } finally { await estraneo.end(); }
    expect((await riga(a.id)).barcode).toBeNull();
  });
});
