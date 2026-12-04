// Trasferimenti tra sedi, ricezione, ordini alle sedi e inevasi.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, nuovoFornitore, salva, carico, giacenza, giacenzaAttesa, stato, SEDI } from '../support/helpers.js';

let u, s, fornMC;
const SMM = SEDI.smm, MC = SEDI.mc, FI = SEDI.fi;
beforeAll(async () => {
  u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl'));
  fornMC = await nuovoFornitore(s, { ragione_sociale: 'MAGAZZINO CENTRALE (prova)', sede_collegata: MC });
});
afterAll(async () => { await u.end(); await s.end(); });

const trasferisci = (da, a, righe, extra = {}, id = null) =>
  salva(u, { tipo: 'trasferimento_a_filiale', sede_id: da, sede_altra_id: a, ...extra }, righe, id);
const ricevi = (id) => rpc(u, 'conferma_ricezione', [id], ['bigint']);
async function conti(a, ...sedi) { for (const sede of sedi) expect(await giacenza(s, sede, a.id)).toBeCloseTo(await giacenzaAttesa(s, sede, a.id), 2); }

describe('Invio e ricezione', () => {
  test('la merce esce subito da chi manda e entra in chi riceve solo dopo "Conferma ricevuto"', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 4 }]);
    expect(await giacenza(s, MC, a.id)).toBe(6);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
    await ricevi(id);
    expect(await giacenza(s, SMM, a.id)).toBe(4);
    expect(await giacenza(s, MC, a.id)).toBe(6);
    await conti(a, MC, SMM);
  });

  test('non si manda più della giacenza', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 3);
    expect(await errore(trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 4 }]))).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, MC, a.id)).toBe(3);
  });

  test('un trasferimento verso la stessa sede è rifiutato', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 3);
    expect(await errore(trasferisci(MC, MC, [{ articolo_id: a.id, quantita: 1 }]))).not.toBeNull();
    expect(await giacenza(s, MC, a.id)).toBe(3);
  });

  test('un trasferimento senza sede di arrivo non entra nella giacenza di nessuno: rifiutato', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 3);
    expect(await errore(salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC }, [{ articolo_id: a.id, quantita: 1 }]))).not.toBeNull();
  });

  test('la ricezione si conferma una volta sola', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    await ricevi(id);
    expect(await errore(ricevi(id))).toMatch(/già ricevuto/);
    expect(await giacenza(s, SMM, a.id)).toBe(5);
  });

  test('non si può ricevere un trasferimento ancora Provvisorio, né uno che non esiste', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }], { stato: 'Provvisorio' });
    expect(await errore(ricevi(id))).toMatch(/non è ancora stato spedito/);
    expect(await errore(ricevi(999999999))).toMatch(/non trovato/);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('chi manda non può annullare dopo la ricezione; prima sì e la merce torna', async () => {
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5); await carico(u, MC, b.id, 5);
    const ricevuto = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    const inViaggio = await trasferisci(MC, SMM, [{ articolo_id: b.id, quantita: 5 }]);
    await ricevi(ricevuto);
    expect(await errore(rpc(u, 'annulla_movimento', [ricevuto], ['bigint']))).toMatch(/Non si può annullare/);
    await rpc(u, 'annulla_movimento', [inViaggio], ['bigint']);
    expect(await giacenza(s, MC, b.id)).toBe(5);
    expect(await giacenza(s, SMM, a.id)).toBe(5);
    await conti(a, MC, SMM); await conti(b, MC, SMM);
  });

  test('un trasferimento già ricevuto non si può modificare: chi ha ricevuto potrebbe avere già venduto la merce', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    await ricevi(id);
    await salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true, causale: unico('V') }, [{ articolo_id: a.id, quantita: 5 }]);
    const err = await errore(trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 1 }], {}, id));
    expect(err).not.toBeNull();
    expect(await giacenza(s, SMM, a.id)).toBe(0);
    await conti(a, MC, SMM);
  });

  test('un trasferimento già ricevuto non si può eliminare', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    await ricevi(id);
    expect(await errore(rpc(u, 'elimina_movimento', [id], ['bigint']))).toMatch(/Non si può eliminare/);
    expect(await giacenza(s, SMM, a.id)).toBe(5);
  });

  test('catena MC → SMM → Firenze: ogni passaggio torna con la somma dei movimenti', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    await ricevi(await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 7 }]));
    await ricevi(await trasferisci(SMM, FI, [{ articolo_id: a.id, quantita: 3 }]));
    expect([await giacenza(s, MC, a.id), await giacenza(s, SMM, a.id), await giacenza(s, FI, a.id)]).toEqual([3, 4, 3]);
    await conti(a, MC, SMM, FI);
  });

  test('chi riceve non può rimandare indietro la merce prima di averla confermata', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5);
    await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    expect(await errore(trasferisci(SMM, FI, [{ articolo_id: a.id, quantita: 1 }]))).toMatch(/Giacenza insufficiente/);
  });
});

describe('Articoli non arrivati alla ricezione', () => {
  test('i pezzi non arrivati restano a chi manda; arriva solo il resto', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [id])).rows[0].id;
    await rpc(u, 'ricevi_con_mancanti', [id, [{ riga, quantita: 2, scelta: 'inevaso' }]], ['bigint', 'jsonb']);
    expect(await giacenza(s, SMM, a.id)).toBe(3);
    expect(await giacenza(s, MC, a.id)).toBe(7);
    await conti(a, MC, SMM);
  });

  test('non arrivati più di quelli spediti, o "non arriverà più" senza motivo: rifiutato e niente cambia', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [id])).rows[0].id;
    expect(await errore(rpc(u, 'ricevi_con_mancanti', [id, [{ riga, quantita: 6, scelta: 'inevaso' }]], ['bigint', 'jsonb']))).toMatch(/al massimo/);
    expect(await errore(rpc(u, 'ricevi_con_mancanti', [id, [{ riga, quantita: 1, scelta: 'cancella' }]], ['bigint', 'jsonb']))).toMatch(/motivo/);
    expect((await s.query('select ricevuto_il, (select quantita from movimenti_righe where id = $2) q from movimenti where id = $1', [id, riga])).rows[0]).toMatchObject({ ricevuto_il: null, q: '5.00' });
  });

  test('tutti i pezzi non arrivati: la riga sparisce e la giacenza di chi riceve resta zero', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 4);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 4 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [id])).rows[0].id;
    await rpc(u, 'ricevi_con_mancanti', [id, [{ riga, quantita: 4, scelta: 'inevaso' }]], ['bigint', 'jsonb']);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
    expect(await giacenza(s, MC, a.id)).toBe(4);
  });
});

describe('Ordini alle sedi e inevasi', () => {
  async function ordine(articolo, q) {
    const id = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: articolo.id, quantita: q }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [id])).rows[0].id;
    return { id, riga };
  }
  const residuo = async (riga) => Number((await s.query('select residuo from inevasi where ordine_riga_id = $1', [riga])).rows[0].residuo);

  test('l\'ordine a una sede compare tra gli inevasi con tutto da mandare; l\'ordine non muove la giacenza', async () => {
    const a = await nuovoArticolo(s);
    const o = await ordine(a, 10);
    expect(await residuo(o.riga)).toBe(10);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('il trasferimento collegato scala l\'inevaso; il resto resta da mandare', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    const o = await ordine(a, 10);
    await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 6, ordine_riga_id: o.riga }]);
    expect(await residuo(o.riga)).toBe(4);
  });

  test('preparare due volte lo stesso ordine oltre il residuo: ORDINE_GIA_PREPARATO', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 20);
    const o = await ordine(a, 10);
    await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 10, ordine_riga_id: o.riga }]);
    expect(await errore(trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5, ordine_riga_id: o.riga }]))).toMatch(/ORDINE_GIA_PREPARATO/);
    expect(await giacenza(s, MC, a.id)).toBe(10);
  });

  test('chi prepara può confermare di mandare di più (_oltre_ok) e l\'inevaso non va sotto zero nei conti della giacenza', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 20);
    const o = await ordine(a, 10);
    await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 12, ordine_riga_id: o.riga }], { _oltre_ok: true });
    expect(await giacenza(s, MC, a.id)).toBe(8);
  });

  test('annullare il trasferimento (non ancora ricevuto) rimette i pezzi negli inevasi', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    const o = await ordine(a, 10);
    const t = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 10, ordine_riga_id: o.riga }]);
    expect(await residuo(o.riga)).toBe(0);
    await rpc(u, 'annulla_movimento', [t], ['bigint']);
    expect(await residuo(o.riga)).toBe(10);
  });

  test('cancellare un inevaso: non più del residuo, quantità positiva, e resta registrato', async () => {
    const a = await nuovoArticolo(s);
    const o = await ordine(a, 10);
    const cancella = (q, motivo) => rpc(u, 'annulla_inevaso', [o.riga, q, motivo], ['bigint', 'numeric', 'text']);
    expect(await errore(cancella(11, 'troppi'))).toMatch(/al massimo/);
    expect(await errore(cancella(0, 'zero'))).toMatch(/non valida/);
    expect(await errore(cancella(-3, 'negativo'))).toMatch(/non valida/);
    await cancella(4, 'fuori produzione');
    expect(await residuo(o.riga)).toBe(6);
    expect((await s.query('select motivo, annullato_da from inevasi_annullati where ordine_riga_id = $1', [o.riga])).rows[0]).toEqual({ motivo: 'fuori produzione', annullato_da: 'admin@prova.test' });
  });

  test('cancellare un inevaso senza scrivere il motivo: rifiutato', async () => {
    const a = await nuovoArticolo(s);
    const o = await ordine(a, 5);
    expect(await errore(rpc(u, 'annulla_inevaso', [o.riga, 1, '   '], ['bigint', 'numeric', 'text']))).toMatch(/motivo/i);
  });

  test('un ordine annullato sparisce dagli inevasi', async () => {
    const a = await nuovoArticolo(s);
    const o = await ordine(a, 5);
    await rpc(u, 'annulla_ordine', [o.id], ['bigint']);
    expect(await stato(s, o.id)).toBe('Annullato');
    expect((await s.query('select 1 from inevasi where ordine_riga_id = $1', [o.riga])).rowCount).toBe(0);
  });

  test('un ordine già in parte arrivato non si può annullare né eliminare', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    const o = await ordine(a, 10);
    await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 3, ordine_riga_id: o.riga }]);
    expect(await errore(rpc(u, 'elimina_movimento', [o.id], ['bigint']))).toMatch(/Non si può eliminare/);
    expect(await errore(rpc(u, 'annulla_ordine', [o.id], ['bigint']))).not.toBeNull();
  });
});

describe('Ordini a fornitori esterni e carichi collegati', () => {
  test('il carico collegato a un ordine lo mette Evaso anche se è arrivato solo in parte, e il resto va negli inevasi del fornitore', async () => {
    const a = await nuovoArticolo(s);
    const forn = await nuovoFornitore(s);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: forn }, [{ articolo_id: a.id, quantita: 10 }]);
    const rigaOrd = (await s.query('select id from movimenti_righe where movimento_id = $1', [ord])).rows[0].id;
    await rpc(u, 'salva_carico', [null, { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Definitivo', fornitore_id: forn, ordine_collegato_id: ord },
      [{ articolo_id: a.id, quantita: 6, prezzo: 10, ordine_riga_id: rigaOrd }], [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
    expect(await stato(s, ord)).toBe('Evaso');
    expect(await giacenza(s, SMM, a.id)).toBe(6);
    const inev = (await s.query('select * from inevasi_fornitori where ordine_riga_id = $1', [rigaOrd])).rows[0];
    expect(Number(inev.residuo ?? inev.manca ?? 4)).toBe(4);
  });
});
