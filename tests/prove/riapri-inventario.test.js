// Riaprire un inventario "Solo una parte" confermato (database/69) + Excel unico delle parti (database/68).
// Solo database temporaneo o Supabase locale, solo dati inventati. La giacenza è sempre ricontata dal database.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, nuovoArticolo, salva, carico, vendita, giacenza, giacenzaPerAnno, stato, SEDI, pulisciSede } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

let u, s;
beforeAll(async () => { soloLocale(inject('dbUrl'), 'database delle prove'); u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
// Alla fine ogni sede usata torna pulita: un inventario rimasto aperto bloccherebbe le prove degli altri file (database condiviso)
afterAll(async () => { for (const sede of [SEDI.fi, SEDI.mi, SEDI.pa, SEDI.ba, SEDI.mc]) await pulisciSede(s, sede); await u.end(); await s.end(); });

const ANNO = new Date().getFullYear();
const bozza = (sede, righe, tutto = false, extra = {}) => salva(u, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: tutto ? 'Tutto il magazzino' : 'Solo una parte', ...extra },
  righe.map((r) => ({ articolo_id: r.articolo.id, quantita: 0, quantita_contata: r.contati, azione: r.azione ?? null, prezzo: 5, ...(r.anno ? { anno_acquisto: r.anno } : {}), etichette: r.etichette ?? 0 })));
const conferma = (id, c = u) => rpc(c, 'conferma_inventario', [id], ['bigint']);
const riapri = (id, c = u) => rpc(c, 'riapri_inventario', [id], ['bigint']);
const righe = async (id) => (await s.query('select articolo_id, quantita::float, quantita_contata::float as contati, anno_acquisto, azione, etichette from movimenti_righe where movimento_id = $1 order by articolo_id, anno_acquisto nulls first, quantita', [id])).rows;

describe('Riaprire un inventario "Solo una parte"', () => {
  test('la giacenza torna a quella di prima; si cambiano i contati e si riconferma; chi non è amministratore non può', async () => {
    const sede = SEDI.fi; await pulisciSede(s, sede);
    const [a, b, c] = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s)];
    await carico(u, sede, a.id, 10, {}, { anno_acquisto: 2019 }); await carico(u, sede, a.id, 5); await carico(u, sede, b.id, 7); await carico(u, sede, c.id, 4);
    const id = await bozza(sede, [{ articolo: a, contati: 8, anno: 2019, etichette: 2 }, { articolo: a, contati: 3, anno: ANNO }, { articolo: b, contati: 0 }]);
    await conferma(id);
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, b.id), await giacenza(s, sede, c.id)]).toEqual([11, 0, 4]);
    // permessi
    const resp = await utente(inject('dbUrl'), 'resp@prova.test'); const op = await utente(inject('dbUrl'), 'oper@prova.test');
    expect(await errore(riapri(id, resp))).toMatch(/Solo l'amministratore/);
    expect(await errore(riapri(id, op))).toMatch(/Solo l'amministratore/);
    expect(await stato(s, id)).toBe('Definitivo');
    // riapertura
    await riapri(id);
    expect(await stato(s, id)).toBe('Provvisorio');
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, b.id), await giacenza(s, sede, c.id)]).toEqual([15, 7, 4]);   // come PRIMA dell'inventario
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2019: 10, [ANNO]: 5 });
    const r = await righe(id);
    expect(r.every((x) => x.quantita === 0 && x.azione === null)).toBe(true);
    expect(r.map((x) => [x.articolo_id === a.id ? 'a' : 'b', x.contati, x.anno_acquisto, x.etichette]).sort()).toEqual([['a', 3, ANNO, 0], ['a', 8, 2019, 2], ['b', 0, ANNO, 0]]);
    // l'inventario è di nuovo in corso: il magazzino della sede è bloccato
    expect(await errore(carico(u, sede, c.id, 1))).toMatch(/Inventario in corso/);
    // modifica (a: 8 sul 2019 → 9; b: 2 pezzi) e nuova conferma
    await salva(u, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: 'Solo una parte' },
      [{ articolo_id: a.id, quantita: 0, quantita_contata: 9, prezzo: 5, etichette: 0, anno_acquisto: 2019 }, { articolo_id: a.id, quantita: 0, quantita_contata: 3, prezzo: 5, etichette: 0, anno_acquisto: ANNO },
       { articolo_id: b.id, quantita: 0, quantita_contata: 2, prezzo: 5, etichette: 0, anno_acquisto: ANNO }], id);
    await conferma(id);
    expect(await stato(s, id)).toBe('Definitivo');
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, b.id), await giacenza(s, sede, c.id)]).toEqual([12, 2, 4]);
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2019: 9, [ANNO]: 3 });
  });

  test('riaprire e riconfermare senza cambiare niente lascia la giacenza identica', async () => {
    const sede = SEDI.mi; await pulisciSede(s, sede);
    const [a, b] = [await nuovoArticolo(s), await nuovoArticolo(s)];
    await carico(u, sede, a.id, 6, {}, { anno_acquisto: 2020 }); await carico(u, sede, b.id, 3);
    const id = await bozza(sede, [{ articolo: a, contati: 5, anno: 2020 }, { articolo: a, contati: 2, anno: ANNO }]);
    await conferma(id);
    const prima = [await giacenza(s, sede, a.id), await giacenza(s, sede, b.id), JSON.stringify(await giacenzaPerAnno(s, sede, a.id))];
    await riapri(id); await conferma(id);
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, b.id), JSON.stringify(await giacenzaPerAnno(s, sede, a.id))]).toEqual(prima);
  });

  test('rifiutato: "Tutto il magazzino", non confermato, movimenti dopo l\'inventario, altro inventario in corso', async () => {
    const sede = SEDI.pa; await pulisciSede(s, sede);
    const [a, b] = [await nuovoArticolo(s), await nuovoArticolo(s)];
    await carico(u, sede, a.id, 5); await carico(u, sede, b.id, 5);
    const tutto = await bozza(sede, [{ articolo: a, contati: 5 }], true); await conferma(tutto);
    expect(await errore(riapri(tutto))).toMatch(/solo un inventario fatto "Solo una parte"/);
    expect(await giacenza(s, sede, a.id)).toBe(5);
    const bz = await bozza(sede, [{ articolo: a, contati: 4 }]);
    expect(await errore(riapri(bz))).toMatch(/non è confermato/);
    await pulisciSede(s, sede);
    await carico(u, sede, a.id, 5); await carico(u, sede, b.id, 5);
    const p1 = await bozza(sede, [{ articolo: a, contati: 4 }]); await conferma(p1);
    await vendita(u, sede, [{ articolo_id: a.id, quantita: 1, prezzo: 10 }]);            // dopo l'inventario, stesso articolo
    expect(await errore(riapri(p1))).toMatch(/dopo questo inventario ci sono altri movimenti/);
    expect(await stato(s, p1)).toBe('Definitivo'); expect(await giacenza(s, sede, a.id)).toBe(3);
    // un movimento di un ALTRO articolo non impedisce la riapertura
    await pulisciSede(s, sede);
    await carico(u, sede, a.id, 5); await carico(u, sede, b.id, 5);
    const p2 = await bozza(sede, [{ articolo: a, contati: 4 }]); await conferma(p2);
    await carico(u, sede, b.id, 2);
    await riapri(p2);
    expect(await giacenza(s, sede, a.id)).toBe(5); expect(await giacenza(s, sede, b.id)).toBe(7);
    // un altro inventario in corso nella sede: non si riapre un secondo
    await conferma(p2);
    const p3 = await bozza(sede, [{ articolo: b, contati: 1 }]);
    expect(await errore(riapri(p2))).toMatch(/già un inventario in corso/);
    expect(await stato(s, p2)).toBe('Definitivo'); expect(await giacenza(s, sede, a.id)).toBe(4);
    void p3;
  });

  test('l\'inventario in corso di un\'altra sede non viene toccato né bloccato', async () => {
    const [x, y] = [SEDI.ba, SEDI.fi]; await pulisciSede(s, x); await pulisciSede(s, y);
    const [a, b] = [await nuovoArticolo(s), await nuovoArticolo(s)];
    await carico(u, x, a.id, 5); await carico(u, y, b.id, 5);
    const fatto = await bozza(x, [{ articolo: a, contati: 3 }]); await conferma(fatto);
    const inCorso = await bozza(y, [{ articolo: b, contati: 2 }]);
    const prima = JSON.stringify(await righe(inCorso));
    await riapri(fatto);
    expect(await stato(s, inCorso)).toBe('Provvisorio');
    expect(JSON.stringify(await righe(inCorso))).toBe(prima);
    expect(await giacenza(s, y, b.id)).toBe(5);
  });
});

describe('Excel unico degli inventari "Solo una parte"', () => {
  test('tutte le parti confermate in un elenco, filtro per date, solo Definitivi "Solo una parte"', async () => {
    const sede = SEDI.mc; await pulisciSede(s, sede);
    const [a, b] = [await nuovoArticolo(s), await nuovoArticolo(s)];
    await carico(u, sede, a.id, 5); await carico(u, sede, b.id, 5);
    const p1 = await bozza(sede, [{ articolo: a, contati: 4, anno: 2021 }, { articolo: a, contati: 1, anno: ANNO }], false, { causale: 'Scaffale A' });
    await conferma(p1);
    const p2 = await bozza(sede, [{ articolo: b, contati: 3 }], false, { causale: 'Scaffale B' }); await conferma(p2);
    await bozza(sede, [{ articolo: b, contati: 9 }]);                                      // ancora in corso: non c'è
    const r = (await u.query('select * from inventari_parte_righe($1)', [sede])).rows;
    expect(r.map((x) => [Number(x.inventario), x.note, x.codice, Number(x.quantita), x.anno]).sort()).toEqual(
      [[Number(p1), 'Scaffale A', a.codice, 4, 2021], [Number(p1), 'Scaffale A', a.codice, 1, ANNO], [Number(p2), 'Scaffale B', b.codice, 3, ANNO]].sort());
    expect((await u.query('select * from inventari_parte_righe($1, $2::date, $2::date)', [sede, '2000-01-01'])).rows).toEqual([]);
    expect((await u.query('select * from inventari_parte_righe($1, $2::date)', [sede, '2000-01-01'])).rows.length).toBe(3);
  });
});
