// Movimenti e giacenze: carico, vendita, scarico, rettifiche, casi limite, annulla/elimina, utenti non autorizzati.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, nuovoFornitore, salva, carico, vendita, giacenza, giacenzaAttesa, giacenzaPerAnno, stato, SEDI, OGGI } from '../support/helpers.js';

let u, s;
const SMM = SEDI.smm, MC = SEDI.mc;
beforeAll(async () => { u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
afterAll(async () => { await u.end(); await s.end(); });

/** Dopo ogni prova: la giacenza della vista deve essere uguale alla somma dei movimenti fatta a mano */
async function tornaIConti(sede, ...articoli) {
  for (const a of articoli) expect(await giacenza(s, sede, a.id)).toBeCloseTo(await giacenzaAttesa(s, sede, a.id), 2);
}

describe('Carico e vendita', () => {
  test('il carico aumenta la giacenza, la vendita la diminuisce, e i conti tornano', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 10);
    expect(await giacenza(s, SMM, a.id)).toBe(10);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 3 }]);
    expect(await giacenza(s, SMM, a.id)).toBe(7);
    await tornaIConti(SMM, a);
  });

  test('un movimento Provvisorio non tocca la giacenza finché non diventa Definitivo', async () => {
    const a = await nuovoArticolo(s);
    const id = await salva(u, { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Provvisorio' }, [{ articolo_id: a.id, quantita: 5 }]);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
    await salva(u, { tipo: 'carico_fornitore', sede_id: SMM }, [{ articolo_id: a.id, quantita: 5 }], id);
    expect(await giacenza(s, SMM, a.id)).toBe(5);
  });

  test('ordini a fornitore, ordini clienti e preventivi non cambiano la giacenza', async () => {
    const a = await nuovoArticolo(s);
    for (const tipo of ['ordine_fornitore', 'ordine_cliente', 'preventivo'])
      await salva(u, { tipo, sede_id: SMM, ...(tipo === 'ordine_cliente' ? { numero_documento: unico('1/') } : {}) }, [{ articolo_id: a.id, quantita: 4 }]);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('ogni sede ha la sua giacenza: il carico a una sede non si vede nell\'altra', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 6);
    await carico(u, MC, a.id, 2);
    expect(await giacenza(s, SMM, a.id)).toBe(6);
    expect(await giacenza(s, MC, a.id)).toBe(2);
  });

  test('quantità con la virgola (anche metri): rifiutate in carico, vendita, inventario e annullo inevasi (51, 09/12/2026)', async () => {
    const a = await nuovoArticolo(s);
    expect(await errore(carico(u, SMM, a.id, 2.5))).toMatch(/QUANTITA_DECIMALE/);
    await carico(u, SMM, a.id, 3);
    expect(await errore(vendita(u, SMM, [{ articolo_id: a.id, quantita: 0.75 }]))).toMatch(/QUANTITA_DECIMALE/);
    expect(await errore(salva(u, { tipo: 'riallineamento', stato: 'Provvisorio', sede_id: SMM }, [{ articolo_id: a.id, quantita: 0, quantita_contata: 1.5 }]))).toMatch(/QUANTITA_DECIMALE/);
    // anche scrivendo direttamente nella tabella
    const r = (await s.query(`select r.id from movimenti_righe r join movimenti m on m.id = r.movimento_id where r.articolo_id = $1 limit 1`, [a.id])).rows[0];
    expect(await errore(s.query('update movimenti_righe set quantita = 2.5 where id = $1', [r.id]))).toMatch(/QUANTITA_DECIMALE/);
    // composizione di un montato con mezzo pezzo: rifiutata
    const montato = await nuovoArticolo(s);
    expect(await errore(s.query('update articoli set componenti = $1::jsonb where id = $2', [JSON.stringify([{ articolo_id: a.id, quantita: 0.5 }]), montato.id])))
      .toMatch(/componenti_senza_decimali/);
    expect(await giacenza(s, SMM, a.id)).toBe(3);
  });
});

describe('Vendita oltre la giacenza', () => {
  test('più pezzi di quelli in giacenza: bloccato, con messaggio, e niente resta salvato', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 3);
    const prima = (await s.query('select count(*) from movimenti')).rows[0].count;
    expect(await errore(vendita(u, SMM, [{ articolo_id: a.id, quantita: 4 }]))).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, SMM, a.id)).toBe(3);
    expect((await s.query('select count(*) from movimenti')).rows[0].count).toBe(prima);
  });

  test('esattamente la giacenza: permesso, e si arriva a zero', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 3);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 3 }]);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('articolo mai caricato in quella sede: non si può vendere', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 50);   // c'è in un'altra sede, ma non in questa
    expect(await errore(vendita(u, SMM, [{ articolo_id: a.id, quantita: 1 }]))).toMatch(/Giacenza insufficiente/);
  });

  test('lo stesso articolo su due righe della stessa vendita: si sommano e il totale non può superare la giacenza', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 3);
    expect(await errore(vendita(u, SMM, [{ articolo_id: a.id, quantita: 2 }, { articolo_id: a.id, quantita: 2 }]))).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, SMM, a.id)).toBe(3);
  });

  test('vendita con un articolo buono e uno senza giacenza: tutto o niente', async () => {
    const buono = await nuovoArticolo(s), vuoto = await nuovoArticolo(s);
    await carico(u, SMM, buono.id, 5);
    expect(await errore(vendita(u, SMM, [{ articolo_id: buono.id, quantita: 2 }, { articolo_id: vuoto.id, quantita: 1 }]))).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, SMM, buono.id)).toBe(5);
  });

  test('scarico a cliente, diminuzione e altro scarico seguono la stessa regola', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 2);
    for (const tipo of ['scarico_cliente', 'diminuzione_giacenza', 'altro_scarico'])
      expect(await errore(salva(u, { tipo, sede_id: SMM, numero_documento: '9/2026' }, [{ articolo_id: a.id, quantita: 3 }]))).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, SMM, a.id)).toBe(2);
  });
});

describe('Quantità e valori non validi', () => {
  test.each(['carico_fornitore', 'vendite_giornaliere', 'trasferimento_a_filiale', 'aumento_giacenza', 'diminuzione_giacenza', 'scarico_cliente'])(
    'quantità negativa in %s: rifiutata (altrimenti una vendita "negativa" crea merce dal nulla)', async (tipo) => {
      const a = await nuovoArticolo(s);
      await carico(u, SMM, a.id, 5);
      const mov = { tipo, sede_id: SMM, causale: unico('neg'), numero_documento: '7/2026', ...(tipo === 'trasferimento_a_filiale' ? { sede_altra_id: MC } : {}) };
      const err = await errore(salva(u, mov, [{ articolo_id: a.id, quantita: -4 }]));
      expect(err).not.toBeNull();
      expect(await giacenza(s, SMM, a.id)).toBe(5);
    });

  test('quantità zero: la giacenza non cambia', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 5);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 0 }]).catch(() => {});
    expect(await giacenza(s, SMM, a.id)).toBe(5);
  });

  test('quantità non numerica o enorme: rifiutata senza lasciare niente a metà', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 5);
    expect(await errore(vendita(u, SMM, [{ articolo_id: a.id, quantita: 'molti' }]))).not.toBeNull();
    expect(await errore(carico(u, SMM, a.id, 1e15))).not.toBeNull();
    expect(await giacenza(s, SMM, a.id)).toBe(5);
  });

  test('articolo inesistente: rifiutato', async () => {
    expect(await errore(vendita(u, SMM, [{ articolo_id: '00000000-0000-0000-0000-000000000001', quantita: 1 }]))).not.toBeNull();
  });

  test('tipo di movimento, stato o sede inesistenti: rifiutati', async () => {
    const a = await nuovoArticolo(s);
    expect(await errore(salva(u, { tipo: 'tipo_inventato', sede_id: SMM }, [{ articolo_id: a.id, quantita: 1 }]))).not.toBeNull();
    expect(await errore(salva(u, { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Quasi' }, [{ articolo_id: a.id, quantita: 1 }]))).not.toBeNull();
    expect(await errore(salva(u, { tipo: 'carico_fornitore', sede_id: 'sede-che-non-esiste' }, [{ articolo_id: a.id, quantita: 1 }]))).not.toBeNull();
  });

  test('data non valida: rifiutata', async () => {
    const a = await nuovoArticolo(s);
    expect(await errore(carico(u, SMM, a.id, 1, { data_movimento: '31/02/2026' }))).not.toBeNull();
  });
});

describe('Modifica di un movimento già salvato', () => {
  test('togliere da un carico una riga già venduta: bloccato (la giacenza non può scendere sotto zero)', async () => {
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    const id = await salva(u, { tipo: 'carico_fornitore', sede_id: SMM }, [{ articolo_id: a.id, quantita: 10 }, { articolo_id: b.id, quantita: 1 }]);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 10 }]);
    const err = await errore(salva(u, { tipo: 'carico_fornitore', sede_id: SMM }, [{ articolo_id: b.id, quantita: 1 }], id));
    expect(err).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
    await tornaIConti(SMM, a, b);
  });

  test('svuotare del tutto un carico già venduto: bloccato', async () => {
    const a = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 4);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 4 }]);
    expect(await errore(salva(u, { tipo: 'carico_fornitore', sede_id: SMM }, [], id))).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('ridurre la quantità di un carico già venduto: bloccato', async () => {
    const a = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 4);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 4 }]);
    expect(await errore(salva(u, { tipo: 'carico_fornitore', sede_id: SMM }, [{ articolo_id: a.id, quantita: 1 }], id))).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('cambiare l\'articolo di una riga di carico già venduto: bloccato', async () => {
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 4);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 4 }]);
    expect(await errore(salva(u, { tipo: 'carico_fornitore', sede_id: SMM }, [{ articolo_id: b.id, quantita: 4 }], id))).toMatch(/Giacenza insufficiente/);
  });

  test('rimettere Provvisorio un carico già venduto: bloccato', async () => {
    const a = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 4);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 4 }]);
    expect(await errore(salva(u, { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Provvisorio' }, [{ articolo_id: a.id, quantita: 4 }], id))).toMatch(/Giacenza insufficiente/);
  });

  test('cambiare la sede di un carico già venduto: bloccato', async () => {
    const a = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 4);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 4 }]);
    expect(await errore(salva(u, { tipo: 'carico_fornitore', sede_id: MC }, [{ articolo_id: a.id, quantita: 4 }], id))).not.toBeNull();
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('aumentare la quantità di una vendita oltre la giacenza: bloccato', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 5);
    const id = await vendita(u, SMM, [{ articolo_id: a.id, quantita: 2 }], { causale: unico('V') });
    expect(await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true }, [{ articolo_id: a.id, quantita: 9 }], id))).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, SMM, a.id)).toBe(3);
  });

  test('un movimento Annullato non si può riportare in vita modificandolo (si rifà da capo)', async () => {
    const a = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 4);
    await rpc(u, 'annulla_movimento', [id], ['bigint']);
    expect(await stato(s, id)).toBe('Annullato');
    expect(await errore(salva(u, { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Definitivo' }, [{ articolo_id: a.id, quantita: 4 }], id))).not.toBeNull();
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('modifica di un movimento che non esiste: rifiutata', async () => {
    const a = await nuovoArticolo(s);
    expect(await errore(salva(u, { tipo: 'carico_fornitore', sede_id: SMM }, [{ articolo_id: a.id, quantita: 1 }], 999999999))).toMatch(/non trovato/);
  });
});

describe('Annulla ed elimina', () => {
  test('annullare una vendita rimette i pezzi in giacenza; annullare due volte non cambia niente', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 5);
    const id = await vendita(u, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    await rpc(u, 'annulla_movimento', [id], ['bigint']);
    expect(await giacenza(s, SMM, a.id)).toBe(5);
    await rpc(u, 'annulla_movimento', [id], ['bigint']);
    expect(await giacenza(s, SMM, a.id)).toBe(5);
  });

  test('annullare un carico già venduto: bloccato', async () => {
    const a = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 5);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    expect(await errore(rpc(u, 'annulla_movimento', [id], ['bigint']))).toMatch(/Non si può annullare/);
    expect(await stato(s, id)).toBe('Definitivo');
  });

  test('annullare un carico venduto solo in parte: permesso solo se la giacenza resta ≥ 0', async () => {
    const a = await nuovoArticolo(s);
    const id1 = await carico(u, SMM, a.id, 5);
    await carico(u, SMM, a.id, 5);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 4 }]);
    await rpc(u, 'annulla_movimento', [id1], ['bigint']);
    expect(await giacenza(s, SMM, a.id)).toBe(1);
  });

  test('eliminare un carico già venduto: bloccato; eliminare quello libero: sparisce del tutto', async () => {
    const a = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 5);
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    expect(await errore(rpc(u, 'elimina_movimento', [id], ['bigint']))).toMatch(/Non si può eliminare/);
    const b = await nuovoArticolo(s);
    const id2 = await carico(u, SMM, b.id, 5);
    await rpc(u, 'elimina_movimento', [id2], ['bigint']);
    expect(await stato(s, id2)).toBeUndefined();
    expect(await giacenza(s, SMM, b.id)).toBe(0);
    expect((await s.query('select count(*) from movimenti_righe where movimento_id = $1', [id2])).rows[0].count).toBe('0');
  });

  test('eliminare o annullare un movimento che non esiste: rifiutato', async () => {
    expect(await errore(rpc(u, 'elimina_movimento', [999999999], ['bigint']))).toMatch(/non trovato/);
    expect(await errore(rpc(u, 'annulla_movimento', [999999999], ['bigint']))).toMatch(/non trovato/);
  });

  test('i movimenti eliminati e annullati restano nel registro delle attività', async () => {
    const a = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 1);
    await rpc(u, 'elimina_movimento', [id], ['bigint']);
    const r = await s.query(`select attivita from registro_attivita where tabella = 'movimenti' and riferimento = $1`, [String(id)]);
    expect(r.rows.map(x => x.attivita).join(' ')).toMatch(/eliminat/i);
  });
});

describe('Lotti per anno di acquisto', () => {
  test('le uscite tolgono dal lotto più vecchio e la somma dei lotti è la giacenza', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 5, {}, { anno_acquisto: 2019 });
    await carico(u, SMM, a.id, 5, {}, { anno_acquisto: 2024 });
    await vendita(u, SMM, [{ articolo_id: a.id, quantita: 7 }]);
    const lotti = await giacenzaPerAnno(s, SMM, a.id);
    expect(lotti[2019] ?? 0).toBe(0);
    expect(lotti[2024]).toBe(3);
    expect(Object.values(lotti).reduce((t, x) => t + x, 0)).toBe(await giacenza(s, SMM, a.id));
  });

  test('un carico con l\'anno di acquisto scelto a mano resta su quell\'anno', async () => {
    const a = await nuovoArticolo(s);
    await salva(u, { tipo: 'aumento_giacenza', sede_id: SMM, motivo: 'Inventario' }, [{ articolo_id: a.id, quantita: 8, anno_acquisto: 2017 }]);
    expect(await giacenzaPerAnno(s, SMM, a.id)).toEqual({ 2017: 8 });
  });
});

describe('Utenti non autorizzati', () => {
  test.each(['bloccato@prova.test', 'sconosciuto@prova.test'])('%s non può salvare movimenti', async (mail) => {
    const x = await utente(inject('dbUrl'), mail);
    const a = await nuovoArticolo(s);
    expect(await errore(carico(x, SMM, a.id, 1))).toMatch(/non autorizzato/i);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
    await x.end();
  });

  test('chi non è autorizzato non vede nemmeno le giacenze', async () => {
    const x = await utente(inject('dbUrl'), 'sconosciuto@prova.test');
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 3);
    expect((await x.query('select * from giacenze where articolo_id = $1', [a.id])).rows).toHaveLength(0);
    await x.end();
  });
});

describe('Numero di bolla di ordini e scarichi a cliente', () => {
  test('il numero è progressivo per sede e anno, senza buchi né doppioni', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 30);
    const numeri = [];
    for (let i = 0; i < 5; i++) {
      const id = await salva(u, { tipo: 'scarico_cliente', sede_id: SMM, data_movimento: '2031-05-10' }, [{ articolo_id: a.id, quantita: 1 }]);
      numeri.push((await s.query('select numero_documento from movimenti where id = $1', [id])).rows[0].numero_documento);
    }
    expect(numeri).toEqual(['1/2031', '2/2031', '3/2031', '4/2031', '5/2031']);
    const altraSede = await salva(u, { tipo: 'ordine_cliente', sede_id: MC, data_movimento: '2031-05-10' }, [{ articolo_id: a.id, quantita: 1 }]);
    expect((await s.query('select numero_documento from movimenti where id = $1', [altraSede])).rows[0].numero_documento).toBe('1/2031');
  });
});
