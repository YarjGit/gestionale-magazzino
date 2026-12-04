// Storico, elenchi, totali e dashboard devono dire la stessa cosa dei movimenti registrati. Ordini a cliente e montaggio.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, nuovoCliente, salva, carico, vendita, giacenza, giacenzaAttesa, stato, SEDI, OGGI } from '../support/helpers.js';

let u, s;
beforeAll(async () => { u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
afterAll(async () => { await u.end(); await s.end(); });
const nuovaSede = async (sede) => { await s.query('delete from movimenti where sede_id = $1 or sede_altra_id = $1', [sede]); return sede; };

describe('Storico di un articolo (lotti e movimenti)', () => {
  test('il saldo dell\'ultimo movimento dello storico è la giacenza, dopo una serie di operazioni', async () => {
    const sede = await nuovaSede(SEDI.se);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 10, {}, { anno_acquisto: 2019 });
    await carico(u, sede, a.id, 4, {}, { anno_acquisto: 2024 });
    await vendita(u, sede, [{ articolo_id: a.id, quantita: 6 }]);
    await carico(u, SEDI.mc, a.id, 5);
    const t = await salva(u, { tipo: 'trasferimento_a_filiale', sede_id: SEDI.mc, sede_altra_id: sede }, [{ articolo_id: a.id, quantita: 3 }]);
    await rpc(u, 'conferma_ricezione', [t], ['bigint']);
    await salva(u, { tipo: 'diminuzione_giacenza', sede_id: sede, motivo: 'Rotta' }, [{ articolo_id: a.id, quantita: 1 }]);
    const storico = (await s.query('select * from _articolo_fifo($1, $2) where q <> 0 order by n', [a.id, sede])).rows;
    expect(Number(storico.at(-1).dopo)).toBe(await giacenza(s, sede, a.id));
    expect(await giacenza(s, sede, a.id)).toBe(10);
    // i lotti per anno sommano alla giacenza
    const lotti = (await s.query('select * from articolo_lotti($1, $2)', [a.id, sede])).rows;
    expect(lotti.reduce((t2, l) => t2 + Number(l.finale), 0)).toBe(10);
  });

  test('un movimento annullato sparisce dallo storico e dai lotti', async () => {
    const sede = await nuovaSede(SEDI.es);
    const a = await nuovoArticolo(s);
    const id = await carico(u, sede, a.id, 7);
    await rpc(u, 'annulla_movimento', [id], ['bigint']);
    expect((await s.query('select * from _articolo_fifo($1, $2) where q <> 0', [a.id, sede])).rows).toHaveLength(0);
  });
});

describe('Elenchi e totali', () => {
  test('Elenco movimenti: le pagine sommano al totale, senza doppioni né buchi, e il riepilogo per stato torna', async () => {
    const sede = await nuovaSede(SEDI.li);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 100);
    const ids = [];
    for (let i = 0; i < 7; i++) ids.push(await vendita(u, sede, [{ articolo_id: a.id, quantita: i + 1 }]));
    await rpc(u, 'annulla_movimento', [ids[0]], ['bigint']);
    const elenco = (da, quanti) => s.query(`select * from movimenti_elenco($1, 'vendite_giornaliere', false, null, null, null, null, null, null, null, null, 'data', false, $2, $3)`, [sede, da, quanti]);
    const tutte = [...(await elenco(0, 3)).rows, ...(await elenco(3, 3)).rows, ...(await elenco(6, 3)).rows];
    expect(tutte.map(r => r.id).sort()).toEqual([...ids].sort());
    expect(Number(tutte[0].righe_totali)).toBe(7);
    const riep = (await s.query(`select * from movimenti_riepilogo($1, 'vendite_giornaliere', false, null, null, null, null, null, null, null)`, [sede])).rows;
    expect(riep.reduce((t, r) => t + Number(r.movimenti), 0)).toBe(7);
    expect(riep.find(r => r.stato === 'Annullato')?.movimenti).toBe('1');
    // pezzi di ogni movimento = somma delle sue righe
    for (const r of tutte) {
      const somma = (await s.query('select sum(quantita) q from movimenti_righe where movimento_id = $1', [r.id])).rows[0].q;
      expect(Number(r.pezzi)).toBe(Number(somma));
    }
  });

  test('Elenco movimenti: i filtri per articolo e per data trovano solo quello che devono', async () => {
    const sede = await nuovaSede(SEDI.fl);
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await carico(u, sede, a.id, 10, { data_movimento: '2030-01-10' });
    await carico(u, sede, b.id, 10, { data_movimento: '2030-06-10' });
    const trova = async (articolo, dal, al) => (await s.query(`select * from movimenti_elenco($1, 'carico_fornitore', false, null, null, $3::date, $4::date, null, null, $2, null, 'data', false, 0, 50)`, [sede, articolo, dal, al])).rows;
    expect(await trova(a.codice, null, null)).toHaveLength(1);
    expect(await trova(null, '2030-05-01', '2030-12-31')).toHaveLength(1);
    expect(await trova(a.codice, '2030-05-01', '2030-12-31')).toHaveLength(0);
  });

  test('Giacenze: elenco, riepilogo e vista dicono la stessa cosa', async () => {
    const sede = await nuovaSede(SEDI.ce);
    const [a, b, c] = [await nuovoArticolo(s, { costo_netto: 4 }), await nuovoArticolo(s, { costo_netto: 10 }), await nuovoArticolo(s, { costo_netto: 1 })];
    await carico(u, sede, a.id, 5); await carico(u, sede, b.id, 2); await carico(u, sede, c.id, 3);
    await vendita(u, sede, [{ articolo_id: c.id, quantita: 3 }]);
    const riep = (await s.query(`select * from giacenze_riepilogo($1, null, false, false, null, null, null, null)`, [sede])).rows[0];
    expect(Number(riep.pezzi)).toBe(7);
    expect(Number(riep.valore)).toBe(5 * 4 + 2 * 10);
    expect(Number(riep.zero)).toBe(1);
    const elenco = (await s.query(`select * from giacenze_elenco($1, null, '', false, false, null, null, null, null, 'codice', true, 0, 100)`, [sede])).rows;
    expect(elenco).toHaveLength(Number(riep.tutti));
    for (const r of elenco) expect(Number(r.q_attuale)).toBe(await giacenzaAttesa(s, sede, r.articolo_id));
  });

  test('Dashboard: ordini da caricare, movimenti aperti e merce in arrivo contano quello che c\'è', async () => {
    const sede = await nuovaSede(SEDI.cf);
    const a = await nuovoArticolo(s);
    await carico(u, SEDI.mc, a.id, 10);
    const ordine = await salva(u, { tipo: 'ordine_fornitore', sede_id: sede, fornitore_id: await (await import('../support/helpers.js')).nuovoFornitore(s) }, [{ articolo_id: a.id, quantita: 5 }]);
    await salva(u, { tipo: 'carico_fornitore', sede_id: sede, stato: 'Provvisorio' }, [{ articolo_id: a.id, quantita: 1 }]);
    const t = await salva(u, { tipo: 'trasferimento_a_filiale', sede_id: SEDI.mc, sede_altra_id: sede }, [{ articolo_id: a.id, quantita: 2 }]);
    let d = (await s.query('select dashboard_sede($1) d', [sede])).rows[0].d;
    expect(d.in_arrivo.map(x => x.id)).toContain(Number(ordine));
    expect(d.arrivi.map(x => x.id)).toContain(Number(t));
    expect(d.aperti.length).toBe(1);
    await rpc(u, 'conferma_ricezione', [t], ['bigint']);
    d = (await s.query('select dashboard_sede($1) d', [sede])).rows[0].d;
    expect(d.arrivi.map(x => x.id)).not.toContain(Number(t));
  });
});

describe('Ordine da cliente e scarico', () => {
  async function ordineCliente(sede, righe) {
    const cliente = await nuovoCliente(s);
    return salva(u, { tipo: 'ordine_cliente', sede_id: sede, cliente_id: cliente }, righe);
  }

  test('scalare l\'ordine toglie la merce una volta sola e lo mette Evaso; richiamarlo restituisce lo stesso scarico', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SEDI.smm, a.id, 10);
    const o = await ordineCliente(SEDI.smm, [{ articolo_id: a.id, quantita: 4 }]);
    expect(await giacenza(s, SEDI.smm, a.id)).toBe(10);
    const scarico = await rpc(u, 'scala_ordine_cliente', [o], ['bigint']);
    expect(await giacenza(s, SEDI.smm, a.id)).toBe(6);
    expect(await stato(s, o)).toBe('Evaso');
    expect(await rpc(u, 'scala_ordine_cliente', [o], ['bigint'])).toBe(scarico);
    expect(await giacenza(s, SEDI.smm, a.id)).toBe(6);
  });

  test('10 computer scalano lo stesso ordine insieme: un solo scarico', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SEDI.smm, a.id, 10);
    const o = await ordineCliente(SEDI.smm, [{ articolo_id: a.id, quantita: 4 }]);
    const clienti = await Promise.all(Array.from({ length: 10 }, () => utente(inject('dbUrl'))));
    const ids = await Promise.all(clienti.map(c => rpc(c, 'scala_ordine_cliente', [o], ['bigint'])));
    await Promise.all(clienti.map(c => c.end()));
    expect(new Set(ids.map(String)).size).toBe(1);
    expect(await giacenza(s, SEDI.smm, a.id)).toBe(6);
  });

  test('ordine più grande della giacenza: lo scarico è bloccato e l\'ordine resta com\'era', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SEDI.smm, a.id, 2);
    const o = await ordineCliente(SEDI.smm, [{ articolo_id: a.id, quantita: 5 }]);
    expect(await errore(rpc(u, 'scala_ordine_cliente', [o], ['bigint']))).toMatch(/Giacenza insufficiente/);
    expect(await stato(s, o)).toBe('Definitivo');
    expect(await giacenza(s, SEDI.smm, a.id)).toBe(2);
  });

  test('ordine annullato o inesistente: non si scala', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SEDI.smm, a.id, 5);
    const o = await ordineCliente(SEDI.smm, [{ articolo_id: a.id, quantita: 1 }]);
    await rpc(u, 'annulla_movimento', [o], ['bigint']);
    expect(await errore(rpc(u, 'scala_ordine_cliente', [o], ['bigint']))).toMatch(/annullato/);
    expect(await errore(rpc(u, 'scala_ordine_cliente', [999999999], ['bigint']))).toMatch(/non trovato/);
  });

  test('annullare lo scarico rimette la merce in giacenza', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SEDI.smm, a.id, 5);
    const o = await ordineCliente(SEDI.smm, [{ articolo_id: a.id, quantita: 5 }]);
    const scarico = await rpc(u, 'scala_ordine_cliente', [o], ['bigint']);
    await rpc(u, 'annulla_movimento', [scarico], ['bigint']);
    expect(await giacenza(s, SEDI.smm, a.id)).toBe(5);
  });
});

describe('Montaggio', () => {
  test('monta 3 calici: +3 montati, − i pezzi usati; i conti tornano', async () => {
    const calice = await nuovoArticolo(s), nodo = await nuovoArticolo(s), coppa = await nuovoArticolo(s);
    await carico(u, SEDI.mc, nodo.id, 10); await carico(u, SEDI.mc, coppa.id, 5);
    await s.query('update articoli set componenti = $1::jsonb where id = $2', [JSON.stringify([{ articolo_id: nodo.id, quantita: 1 }, { articolo_id: coppa.id, quantita: 1 }]), calice.id]);
    await salva(u, { tipo: 'montaggio', sede_id: SEDI.mc, anno_acquisto: 2026 }, [
      { articolo_id: calice.id, quantita: 3 }, { articolo_id: nodo.id, quantita: -3 }, { articolo_id: coppa.id, quantita: -3 }]);
    expect([await giacenza(s, SEDI.mc, calice.id), await giacenza(s, SEDI.mc, nodo.id), await giacenza(s, SEDI.mc, coppa.id)]).toEqual([3, 7, 2]);
  });

  test('montare più calici di quanti pezzi ci siano: bloccato e niente cambia', async () => {
    const calice = await nuovoArticolo(s), nodo = await nuovoArticolo(s);
    await carico(u, SEDI.mc, nodo.id, 2);
    await s.query('update articoli set componenti = $1::jsonb where id = $2', [JSON.stringify([{ articolo_id: nodo.id, quantita: 1 }]), calice.id]);
    expect(await errore(salva(u, { tipo: 'montaggio', sede_id: SEDI.mc }, [{ articolo_id: calice.id, quantita: 3 }, { articolo_id: nodo.id, quantita: -3 }]))).toMatch(/Giacenza insufficiente/);
    expect([await giacenza(s, SEDI.mc, calice.id), await giacenza(s, SEDI.mc, nodo.id)]).toEqual([0, 2]);
  });
});
