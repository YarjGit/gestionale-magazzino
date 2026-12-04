// Lavoro da più computer insieme: ultimo pezzo, giornata di vendite doppia, numeri di bolla, versioni, ricezioni e annullamenti in contemporanea.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, nuovoFornitore, salva, carico, vendita, giacenza, giacenzaAttesa, stato, SEDI } from '../support/helpers.js';

let s, computer = [];
const SMM = SEDI.smm, MC = SEDI.mc;
const N = 10;
beforeAll(async () => {
  s = await servizio(inject('dbUrl'));
  computer = await Promise.all(Array.from({ length: N }, () => utente(inject('dbUrl'))));
});
afterAll(async () => { await s.end(); await Promise.all(computer.map(c => c.end())); });

const insieme = (fn, quanti = N) => Promise.all(Array.from({ length: quanti }, (_, i) => errore(fn(computer[i % N], i))));
const riusciti = (esiti) => esiti.filter(e => e === null).length;

describe('Vendite contemporanee', () => {
  test('ultimo pezzo venduto da 10 computer insieme: una sola vendita riesce, la giacenza resta a zero', async () => {
    const a = await nuovoArticolo(s);
    await carico(computer[0], SMM, a.id, 1);
    const esiti = await insieme(c => vendita(c, SMM, [{ articolo_id: a.id, quantita: 1 }]));
    expect(riusciti(esiti)).toBe(1);
    esiti.filter(Boolean).forEach(e => expect(e).toMatch(/Giacenza insufficiente/));
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('10 computer vendono 1 pezzo ciascuno con 6 in giacenza: riescono esattamente 6', async () => {
    const a = await nuovoArticolo(s);
    await carico(computer[0], SMM, a.id, 6);
    const esiti = await insieme(c => vendita(c, SMM, [{ articolo_id: a.id, quantita: 1 }]));
    expect(riusciti(esiti)).toBe(6);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
    expect(await giacenzaAttesa(s, SMM, a.id)).toBe(0);
  });

  test('vendita e trasferimento dello stesso ultimo pezzo insieme: uno solo riesce', async () => {
    const a = await nuovoArticolo(s);
    await carico(computer[0], SMM, a.id, 3);
    const esiti = await Promise.all([
      errore(vendita(computer[1], SMM, [{ articolo_id: a.id, quantita: 3 }])),
      errore(salva(computer[2], { tipo: 'trasferimento_a_filiale', sede_id: SMM, sede_altra_id: MC }, [{ articolo_id: a.id, quantita: 3 }]))
    ]);
    expect(riusciti(esiti)).toBe(1);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('vendita e annullamento del carico insieme: la giacenza non va mai sotto zero', async () => {
    for (let giro = 0; giro < 5; giro++) {
      const a = await nuovoArticolo(s);
      const id = await carico(computer[0], SMM, a.id, 5);
      await Promise.all([
        errore(vendita(computer[1], SMM, [{ articolo_id: a.id, quantita: 5 }])),
        errore(rpc(computer[2], 'annulla_movimento', [id], ['bigint']))
      ]);
      expect(await giacenza(s, SMM, a.id)).toBeGreaterThanOrEqual(0);
      expect(await giacenza(s, SMM, a.id)).toBe(await giacenzaAttesa(s, SMM, a.id));
    }
  });

  test('stesso articolo in due vendite che si incrociano con articoli in ordine diverso: nessuno si blocca per sempre (niente deadlock)', async () => {
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await carico(computer[0], SMM, a.id, 50); await carico(computer[0], SMM, b.id, 50);
    const esiti = await insieme((c, i) => vendita(c, SMM, i % 2 ? [{ articolo_id: a.id, quantita: 1 }, { articolo_id: b.id, quantita: 1 }]
                                                            : [{ articolo_id: b.id, quantita: 1 }, { articolo_id: a.id, quantita: 1 }]), 10);
    expect(riusciti(esiti)).toBe(10);
    expect(await giacenza(s, SMM, a.id)).toBe(40);
  });
});

describe('Giornata di vendite e numeri di bolla', () => {
  test('la giornata di oggi creata da 10 computer insieme nasce una volta sola (gli altri ricevono GIORNATA_ESISTE)', async () => {
    const sede = SEDI.pa;
    await s.query('delete from movimenti where sede_id = $1', [sede]);
    const a = await nuovoArticolo(s);
    await carico(computer[0], sede, a.id, 100);
    const esiti = await insieme(c => salva(c, { tipo: 'vendite_giornaliere', sede_id: sede, causale: 'Vendite del giorno' }, [{ articolo_id: a.id, quantita: 1 }]));
    expect(riusciti(esiti)).toBe(1);
    esiti.filter(Boolean).forEach(e => expect(e).toMatch(/GIORNATA_ESISTE\|\d+/));
    expect((await s.query(`select count(*) from movimenti where sede_id = $1 and tipo = 'vendite_giornaliere' and stato <> 'Annullato'`, [sede])).rows[0].count).toBe('1');
  });

  test('negozio ed e-commerce sono due giornate diverse nello stesso giorno', async () => {
    const sede = SEDI.fi;
    await s.query('delete from movimenti where sede_id = $1', [sede]);
    const a = await nuovoArticolo(s);
    await carico(computer[0], sede, a.id, 10);
    await salva(computer[0], { tipo: 'vendite_giornaliere', sede_id: sede, causale: 'Vendite del giorno' }, [{ articolo_id: a.id, quantita: 1 }]);
    await salva(computer[1], { tipo: 'vendite_giornaliere', sede_id: sede, causale: 'E-COMMERCE – giornata' }, [{ articolo_id: a.id, quantita: 1 }]);
    expect(await giacenza(s, sede, a.id)).toBe(8);
  });

  test('10 scarichi a cliente insieme: numeri di bolla tutti diversi e senza buchi', async () => {
    const sede = SEDI.ba;
    const a = await nuovoArticolo(s);
    await carico(computer[0], sede, a.id, 100);
    const ids = await Promise.all(computer.map(c => salva(c, { tipo: 'scarico_cliente', sede_id: sede, data_movimento: '2032-03-03' }, [{ articolo_id: a.id, quantita: 1 }])));
    const numeri = (await s.query('select numero_documento from movimenti where id = any($1::bigint[])', [ids])).rows.map(r => Number(r.numero_documento.split('/')[0])).sort((x, y) => x - y);
    expect(numeri).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe('Modifiche della stessa scheda da due computer', () => {
  test('chi salva per secondo con una versione vecchia riceve CONFLITTO e non cancella il lavoro del primo', async () => {
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    const id = await salva(computer[0], { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Provvisorio' }, [{ articolo_id: a.id, quantita: 1 }]);
    const versione = (await s.query('select modificato_il from movimenti where id = $1', [id])).rows[0].modificato_il.toISOString();
    await salva(computer[1], { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Provvisorio', _versione: versione }, [{ articolo_id: a.id, quantita: 2 }], id);
    const err = await errore(salva(computer[2], { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Provvisorio', _versione: versione }, [{ articolo_id: b.id, quantita: 9 }], id));
    expect(err).toMatch(/CONFLITTO/);
    expect((await s.query('select articolo_id, quantita from movimenti_righe where movimento_id = $1', [id])).rows).toEqual([{ articolo_id: a.id, quantita: '2.00' }]);
  });

  test('due computer salvano insieme con la stessa versione: ne vale uno solo', async () => {
    const a = await nuovoArticolo(s);
    const id = await salva(computer[0], { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Provvisorio' }, [{ articolo_id: a.id, quantita: 1 }]);
    const versione = (await s.query('select modificato_il from movimenti where id = $1', [id])).rows[0].modificato_il.toISOString();
    const esiti = await insieme((c, i) => salva(c, { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Provvisorio', _versione: versione }, [{ articolo_id: a.id, quantita: i + 2 }], id), 4);
    expect(riusciti(esiti)).toBe(1);
    esiti.filter(Boolean).forEach(e => expect(e).toMatch(/CONFLITTO/));
  });
});

describe('Ricezioni e ordini preparati in contemporanea', () => {
  test('"Conferma ricevuto" premuto da 5 computer insieme: la merce entra una volta sola', async () => {
    const a = await nuovoArticolo(s);
    await carico(computer[0], MC, a.id, 10);
    const t = await salva(computer[0], { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: a.id, quantita: 4 }]);
    const esiti = await insieme(c => rpc(c, 'conferma_ricezione', [t], ['bigint']), 5);
    expect(riusciti(esiti)).toBe(1);
    expect(await giacenza(s, SMM, a.id)).toBe(4);
  });

  test('lo stesso ordine di una filiale preparato da 5 computer insieme: si manda una volta sola', async () => {
    const a = await nuovoArticolo(s);
    const forn = await nuovoFornitore(s, { sede_collegata: MC });
    await carico(computer[0], MC, a.id, 50);
    const ord = await salva(computer[0], { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: forn }, [{ articolo_id: a.id, quantita: 10 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [ord])).rows[0].id;
    const esiti = await insieme(c => salva(c, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM },
      [{ articolo_id: a.id, quantita: 10, ordine_riga_id: riga }]), 5);
    expect(riusciti(esiti)).toBe(1);
    esiti.filter(Boolean).forEach(e => expect(e).toMatch(/ORDINE_GIA_PREPARATO/));
    expect(await giacenza(s, MC, a.id)).toBe(40);
  });

  test('stesso inevaso cancellato da 5 computer insieme: non si cancella più del residuo', async () => {
    const a = await nuovoArticolo(s);
    const forn = await nuovoFornitore(s, { sede_collegata: MC });
    const ord = await salva(computer[0], { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: forn }, [{ articolo_id: a.id, quantita: 10 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [ord])).rows[0].id;
    const esiti = await insieme(c => rpc(c, 'annulla_inevaso', [riga, 6, 'prova'], ['bigint', 'numeric', 'text']), 5);
    expect(riusciti(esiti)).toBe(1);
    expect(Number((await s.query('select residuo from inevasi where ordine_riga_id = $1', [riga])).rows[0].residuo)).toBe(4);
  });
});
