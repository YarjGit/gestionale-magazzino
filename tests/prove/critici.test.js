// Punti critici: trasferimenti in due fasi, lotti per anno e modifiche al passato, ordini a cliente, inevasi, montaggio.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, nuovoFornitore, nuovoCliente, salva, carico, vendita, giacenza, giacenzaAttesa, giacenzaPerAnno, stato, SEDI } from '../support/helpers.js';

let u, s, computer = [], fornMC;
const SMM = SEDI.smm, MC = SEDI.mc, FI = SEDI.fi;
const N = 8;
beforeAll(async () => {
  u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl'));
  computer = await Promise.all(Array.from({ length: N }, () => utente(inject('dbUrl'))));
  fornMC = await nuovoFornitore(s, { ragione_sociale: 'MAGAZZINO CENTRALE (prove critiche)', sede_collegata: MC });
});
afterAll(async () => { await u.end(); await s.end(); await Promise.all(computer.map(c => c.end())); });

const trasferisci = (da, a, righe, extra = {}, id = null, c = u) => salva(c, { tipo: 'trasferimento_a_filiale', sede_id: da, sede_altra_id: a, ...extra }, righe, id);
const ricevi = (id, c = u) => rpc(c, 'conferma_ricezione', [id], ['bigint']);
const annulla = (id, c = u) => rpc(c, 'annulla_movimento', [id], ['bigint']);
const elimina = (id, c = u) => rpc(c, 'elimina_movimento', [id], ['bigint']);
const righeDi = async (id) => (await s.query('select id, articolo_id, quantita, ordine_riga_id from movimenti_righe where movimento_id = $1 order by id', [id])).rows;
const sedePulita = async (sede) => { await s.query('delete from movimenti where sede_id = $1 or sede_altra_id = $1', [sede]); return sede; };
async function conti(articoli, sedi) {
  for (const a of articoli) for (const sd of sedi) {
    const g = await giacenza(s, sd, a.id);
    expect(g).toBeCloseTo(await giacenzaAttesa(s, sd, a.id), 2);
    expect(g).toBeGreaterThanOrEqual(0);
    expect(Object.values(await giacenzaPerAnno(s, sd, a.id)).reduce((t, x) => t + x, 0)).toBeCloseTo(g, 2);
  }
}

// ======================================================================================================
describe('Trasferimenti in due fasi: dopo la ricezione parziale', () => {
  async function ricevutoParziale() {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 6 }]);
    const [riga] = await righeDi(id);
    await rpc(u, 'ricevi_con_mancanti', [id, [{ riga: riga.id, quantita: 2, scelta: 'inevaso' }]], ['bigint', 'jsonb']);
    return { a, id };
  }

  test('arrivano 4 su 6: chi riceve ha 4, chi manda ne ha 6 (4 restano a lui) e i conti tornano', async () => {
    const { a } = await ricevutoParziale();
    expect([await giacenza(s, MC, a.id), await giacenza(s, SMM, a.id)]).toEqual([6, 4]);
    await conti([a], [MC, SMM]);
  });

  test('dopo la ricezione parziale: non si annulla, non si elimina, non si cambiano le quantità né la sede', async () => {
    const { a, id } = await ricevutoParziale();
    expect(await errore(annulla(id))).toMatch(/Non si può annullare/);
    expect(await errore(elimina(id))).toMatch(/Non si può eliminare/);
    expect(await errore(trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 1 }], {}, id))).toMatch(/già stato ricevuto/);
    expect(await errore(trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 9 }], {}, id))).toMatch(/già stato ricevuto/);
    expect(await errore(trasferisci(MC, FI, [{ articolo_id: a.id, quantita: 4 }], {}, id))).toMatch(/già stato ricevuto/);
    expect(await errore(trasferisci(MC, SMM, [], {}, id))).toMatch(/già stato ricevuto/);
    expect(await errore(trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 4 }], { stato: 'Annullato' }, id))).toMatch(/già stato ricevuto/);
    await conti([a], [MC, SMM, FI]);
  });

  test('dopo la ricezione si possono ancora cambiare i dati del documento (note), senza toccare la merce', async () => {
    const { a, id } = await ricevutoParziale();
    await rpc(u, 'aggiorna_documento_movimento', [id, { annotazioni: 'Colli aperti in magazzino' }], ['bigint', 'jsonb']);
    await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 4 }], { annotazioni: 'Stesse righe, nota nuova' }, id);
    expect((await s.query('select annotazioni from movimenti where id = $1', [id])).rows[0].annotazioni).toBe('Stesse righe, nota nuova');
    expect(await giacenza(s, SMM, a.id)).toBe(4);
  });

  test('una seconda ricezione (anche con altri mancanti) è rifiutata', async () => {
    const { a, id } = await ricevutoParziale();
    const [riga] = await righeDi(id);
    expect(await errore(ricevi(id))).toMatch(/già ricevuto/);
    expect(await errore(rpc(u, 'ricevi_con_mancanti', [id, [{ riga: riga.id, quantita: 1, scelta: 'inevaso' }]], ['bigint', 'jsonb']))).toMatch(/già ricevuto/);
    expect(await giacenza(s, SMM, a.id)).toBe(4);
  });

  test('quantità non arrivate negative o zero vengono ignorate: la ricezione è completa', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    const [riga] = await righeDi(id);
    await rpc(u, 'ricevi_con_mancanti', [id, [{ riga: riga.id, quantita: -3, scelta: 'inevaso' }, { riga: riga.id, quantita: 0, scelta: 'inevaso' }]], ['bigint', 'jsonb']);
    expect(await giacenza(s, SMM, a.id)).toBe(5);
  });

  test('riga indicata di un altro trasferimento: rifiutata', async () => {
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5); await carico(u, MC, b.id, 5);
    const t1 = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    const t2 = await trasferisci(MC, SMM, [{ articolo_id: b.id, quantita: 5 }]);
    const [rigaDiT2] = await righeDi(t2);
    expect(await errore(rpc(u, 'ricevi_con_mancanti', [t1, [{ riga: rigaDiT2.id, quantita: 1, scelta: 'inevaso' }]], ['bigint', 'jsonb']))).toMatch(/non trovata/);
    expect((await s.query('select ricevuto_il from movimenti where id = $1', [t1])).rows[0].ricevuto_il).toBeNull();
  });

  test('non arrivati su un ordine a una sede: tornano negli inevasi; "cancella" li registra col motivo', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: a.id, quantita: 10 }]);
    const [rigaOrd] = await righeDi(ord);
    const t = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 10, ordine_riga_id: rigaOrd.id }]);
    const [rigaT] = await righeDi(t);
    await rpc(u, 'ricevi_con_mancanti', [t, [{ riga: rigaT.id, quantita: 4, scelta: 'inevaso' }]], ['bigint', 'jsonb']);
    const residuo = async () => Number((await s.query('select residuo from inevasi where ordine_riga_id = $1', [rigaOrd.id])).rows[0].residuo);
    expect(await residuo()).toBe(4);
    expect(await giacenza(s, SMM, a.id)).toBe(6);
    // altro caso: non arriverà più
    const b = await nuovoArticolo(s);
    await carico(u, MC, b.id, 10);
    const ord2 = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: b.id, quantita: 10 }]);
    const [rigaOrd2] = await righeDi(ord2);
    const t2 = await trasferisci(MC, SMM, [{ articolo_id: b.id, quantita: 10, ordine_riga_id: rigaOrd2.id }]);
    const [rigaT2] = await righeDi(t2);
    await rpc(u, 'ricevi_con_mancanti', [t2, [{ riga: rigaT2.id, quantita: 3, scelta: 'cancella', motivo: 'Rotti nel trasporto' }]], ['bigint', 'jsonb']);
    expect(Number((await s.query('select residuo from inevasi where ordine_riga_id = $1', [rigaOrd2.id])).rows[0].residuo)).toBe(0);
    expect((await s.query('select quantita, motivo from inevasi_annullati where ordine_riga_id = $1', [rigaOrd2.id])).rows[0]).toEqual({ quantita: '3.00', motivo: 'Rotti nel trasporto' });
    await conti([a, b], [MC, SMM]);
  });
});

describe('Trasferimento in viaggio (non ancora ricevuto): si può correggere', () => {
  test('ridurre, togliere una riga, cambiare articolo o destinazione: la merce di chi manda torna a posto', async () => {
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10); await carico(u, MC, b.id, 10);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 6 }, { articolo_id: b.id, quantita: 3 }]);
    expect([await giacenza(s, MC, a.id), await giacenza(s, MC, b.id)]).toEqual([4, 7]);
    await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 2 }], {}, id);          // ridotto e tolta la riga b
    expect([await giacenza(s, MC, a.id), await giacenza(s, MC, b.id)]).toEqual([8, 10]);
    await trasferisci(MC, FI, [{ articolo_id: b.id, quantita: 5 }], {}, id);           // altra destinazione e altro articolo
    expect([await giacenza(s, MC, a.id), await giacenza(s, MC, b.id)]).toEqual([10, 5]);
    await ricevi(id);
    expect([await giacenza(s, FI, b.id), await giacenza(s, SMM, a.id)]).toEqual([5, 0]);
    await conti([a, b], [MC, SMM, FI]);
  });

  test('aumentare oltre la giacenza di chi manda: bloccato, e il trasferimento resta com\'era', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 3 }]);
    expect(await errore(trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 6 }], {}, id))).toMatch(/Giacenza insufficiente/);
    expect((await righeDi(id))[0].quantita).toBe('3.00');
    expect(await giacenza(s, MC, a.id)).toBe(2);
  });

  test('annullare e poi rimandare la stessa merce: i conti tornano', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5);
    const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
    await annulla(id);
    await ricevi(await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]));
    expect([await giacenza(s, MC, a.id), await giacenza(s, SMM, a.id)]).toEqual([0, 5]);
    expect(await errore(ricevi(id))).not.toBeNull();   // quello annullato non si può ricevere
    await conti([a], [MC, SMM]);
  });
});

describe('Trasferimenti: operazioni in contemporanea sullo stesso trasferimento', () => {
  test('ricezione e annullamento insieme (10 volte): vince uno solo e i conti tornano sempre', async () => {
    for (let giro = 0; giro < 10; giro++) {
      const a = await nuovoArticolo(s);
      await carico(u, MC, a.id, 5);
      const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
      const [er, ea] = await Promise.all([errore(ricevi(id, computer[0])), errore(annulla(id, computer[1]))]);
      expect([er, ea].filter(x => x === null), `giro ${giro}: ${er} / ${ea}`).toHaveLength(1);
      const st = await stato(s, id);
      if (er === null) { expect(st).not.toBe('Annullato'); expect([await giacenza(s, MC, a.id), await giacenza(s, SMM, a.id)]).toEqual([0, 5]); }
      else { expect(st).toBe('Annullato'); expect([await giacenza(s, MC, a.id), await giacenza(s, SMM, a.id)]).toEqual([5, 0]); }
      await conti([a], [MC, SMM]);
    }
  });

  test('ricezione e modifica della quantità insieme: o si riceve il vecchio o il nuovo, mai un mezzo e mezzo', async () => {
    for (let giro = 0; giro < 8; giro++) {
      const a = await nuovoArticolo(s);
      await carico(u, MC, a.id, 10);
      const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 5 }]);
      const [er, em] = await Promise.all([errore(ricevi(id, computer[0])), errore(trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 2 }], {}, id, computer[1]))]);
      expect(er, `ricezione: ${er}`).toBeNull();
      const ricevuti = await giacenza(s, SMM, a.id);
      expect([5, 2]).toContain(ricevuti);
      expect(await giacenza(s, MC, a.id)).toBe(10 - ricevuti);
      if (em !== null) expect(em).toMatch(/già stato ricevuto/);
      await conti([a], [MC, SMM]);
    }
  });

  test('ricezione piena e ricezione con mancanti insieme: una sola vale', async () => {
    for (let giro = 0; giro < 6; giro++) {
      const a = await nuovoArticolo(s);
      await carico(u, MC, a.id, 10);
      const id = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 6 }]);
      const [riga] = await righeDi(id);
      const esiti = await Promise.all([errore(ricevi(id, computer[0])), errore(rpc(computer[1], 'ricevi_con_mancanti', [id, [{ riga: riga.id, quantita: 2, scelta: 'inevaso' }]], ['bigint', 'jsonb']))]);
      expect(esiti.filter(x => x === null)).toHaveLength(1);
      expect([6, 4]).toContain(await giacenza(s, SMM, a.id));
      await conti([a], [MC, SMM]);
    }
  });

  test('stessa merce mandata a due sedi insieme dallo stesso magazzino: parte solo quanto c\'è', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5);
    const esiti = await Promise.all([errore(trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 4 }], {}, null, computer[0])),
                                     errore(trasferisci(MC, FI, [{ articolo_id: a.id, quantita: 4 }], {}, null, computer[1]))]);
    expect(esiti.filter(x => x === null)).toHaveLength(1);
    expect(await giacenza(s, MC, a.id)).toBe(1);
  });
});

// ======================================================================================================
describe('Lotti per anno e modifiche a movimenti passati', () => {
  test('annullare una vendita vecchia rimette i pezzi nel lotto giusto (i lotti si ricalcolano da capo)', async () => {
    const sede = await sedePulita(SEDI.ba);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 4, {}, { anno_acquisto: 2018 });
    await carico(u, sede, a.id, 6, {}, { anno_acquisto: 2023 });
    const v1 = await vendita(u, sede, [{ articolo_id: a.id, quantita: 3 }]);     // esce dal 2018
    await vendita(u, sede, [{ articolo_id: a.id, quantita: 3 }]);                // 1 dal 2018, 2 dal 2023
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2023: 4 });
    await annulla(v1);
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2018: 1, 2023: 6 });   // la seconda vendita (3 pezzi) ora prende dal 2018: è il lotto più vecchio
    await conti([a], [sede]);
  });

  test('cambiare l\'anno di acquisto di un carico passato sposta il lotto, non la giacenza', async () => {
    const sede = await sedePulita(SEDI.ca);
    const a = await nuovoArticolo(s);
    const id = await carico(u, sede, a.id, 5, {}, { anno_acquisto: 2019 });
    await carico(u, sede, a.id, 5, {}, { anno_acquisto: 2024 });
    await carico(u, sede, a.id, 5, {}, { anno_acquisto: 2024 }).then(() => vendita(u, sede, [{ articolo_id: a.id, quantita: 7 }]));
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2024: 8 });
    await salva(u, { tipo: 'carico_fornitore', sede_id: sede }, [{ articolo_id: a.id, quantita: 5, anno_acquisto: 2025 }], id);
    expect(await giacenza(s, sede, a.id)).toBe(8);
    expect(Object.values(await giacenzaPerAnno(s, sede, a.id)).reduce((t, x) => t + x, 0)).toBe(8);
    await conti([a], [sede]);
  });

  test('inventario di un articolo con più anni, poi vendite: i lotti contati si consumano dal più vecchio', async () => {
    const sede = await sedePulita(SEDI.zu);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 5, {}, { anno_acquisto: 2016 });
    await carico(u, sede, a.id, 5, {}, { anno_acquisto: 2022 });
    await vendita(u, sede, [{ articolo_id: a.id, quantita: 2 }]);
    const inv = await salva(u, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: 'Tutto il magazzino' },
      [{ articolo_id: a.id, quantita: 0, quantita_contata: 4, anno_acquisto: 2020, prezzo: 5 }, { articolo_id: a.id, quantita: 0, quantita_contata: 3, anno_acquisto: 2024, prezzo: 5 }]);
    await rpc(u, 'conferma_inventario', [inv], ['bigint']);
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2020: 4, 2024: 3 });
    await vendita(u, sede, [{ articolo_id: a.id, quantita: 5 }]);
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2024: 2 });
    await conti([a], [sede]);
  });

  test('DECISIONE APERTA: annullare una vendita fatta PRIMA di un inventario è permesso; la giacenza cambia ma resta coerente con i lotti', async () => {
    // Nessuna regola scritta del progetto lo vieta: questo test fotografa il comportamento attuale (non lo approva).
    const sede = await sedePulita(SEDI.cinisello ?? SEDI.ci);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 5);
    const ven = await vendita(u, sede, [{ articolo_id: a.id, quantita: 1 }]);
    const inv = await salva(u, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: 'Tutto il magazzino' },
      [{ articolo_id: a.id, quantita: 0, quantita_contata: 3, prezzo: 5 }]);
    await rpc(u, 'conferma_inventario', [inv], ['bigint']);
    expect(await giacenza(s, sede, a.id)).toBe(3);
    await annulla(ven);
    expect(await giacenza(s, sede, a.id)).toBe(4);   // sopra il numero contato: da decidere se vietarlo
    await conti([a], [sede]);
  });

  test('un movimento fatto DOPO l\'inventario si annulla normalmente', async () => {
    const sede = await sedePulita(SEDI.fl);
    const a = await nuovoArticolo(s);
    const inv = await salva(u, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: 'Tutto il magazzino' },
      [{ articolo_id: a.id, quantita: 0, quantita_contata: 5, prezzo: 5 }]);
    await rpc(u, 'conferma_inventario', [inv], ['bigint']);
    const ven = await vendita(u, sede, [{ articolo_id: a.id, quantita: 2 }]);
    await annulla(ven);
    expect(await giacenza(s, sede, a.id)).toBe(5);
  });

  test('inventario di una parte con più anni: gli altri articoli e i loro lotti non cambiano', async () => {
    const sede = await sedePulita(SEDI.es);
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await carico(u, sede, a.id, 5, {}, { anno_acquisto: 2017 }); await carico(u, sede, b.id, 4, {}, { anno_acquisto: 2017 });
    await carico(u, sede, b.id, 4, {}, { anno_acquisto: 2021 });
    const inv = await salva(u, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: 'Solo una parte' },
      [{ articolo_id: a.id, quantita: 0, quantita_contata: 2, anno_acquisto: 2024, prezzo: 5 }]);
    await rpc(u, 'conferma_inventario', [inv], ['bigint']);
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2024: 2 });
    expect(await giacenzaPerAnno(s, sede, b.id)).toEqual({ 2017: 4, 2021: 4 });
  });

  test('un trasferimento ricevuto dopo l\'inventario del ricevente conta nel suo lotto di quest\'anno e non viene azzerato', async () => {
    const sede = await sedePulita(SEDI.li);
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    const t = await trasferisci(MC, sede, [{ articolo_id: a.id, quantita: 4 }]);
    const inv = await salva(u, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: 'Tutto il magazzino' },
      [{ articolo_id: a.id, quantita: 0, quantita_contata: 1, prezzo: 5 }]);
    await rpc(u, 'conferma_inventario', [inv], ['bigint']);
    await ricevi(t);
    expect(await giacenza(s, sede, a.id)).toBe(5);
    await conti([a], [sede, MC]);
  });
});

// ======================================================================================================
describe('Ordini a cliente e scarichi', () => {
  const ordineCliente = async (sede, righe) => salva(u, { tipo: 'ordine_cliente', sede_id: sede, cliente_id: await nuovoCliente(s) }, righe);
  const scala = (o, c = u) => rpc(c, 'scala_ordine_cliente', [o], ['bigint']);

  test('evasione parziale: meno pezzi nello scarico restituiscono i pezzi, l\'ordine resta evaso e non si scala una seconda volta', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 10);
    const o = await ordineCliente(SMM, [{ articolo_id: a.id, quantita: 10 }]);
    const sc = await scala(o);
    expect(await giacenza(s, SMM, a.id)).toBe(0);
    const [riga] = await righeDi(sc);
    await salva(u, { tipo: 'scarico_cliente', sede_id: SMM }, [{ articolo_id: a.id, quantita: 6, ordine_riga_id: riga.ordine_riga_id }], sc);
    expect(await giacenza(s, SMM, a.id)).toBe(4);
    expect(await stato(s, o)).toBe('Evaso');
    expect(String(await scala(o))).toBe(String(sc));      // stesso scarico, niente doppioni
    expect(await giacenza(s, SMM, a.id)).toBe(4);
  });

  test('annullare lo scarico riapre l\'ordine, che si può scalare di nuovo una volta sola', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 10);
    const o = await ordineCliente(SMM, [{ articolo_id: a.id, quantita: 4 }]);
    const sc = await scala(o);
    await annulla(sc);
    expect(await stato(s, o)).toBe('Definitivo');
    expect(await giacenza(s, SMM, a.id)).toBe(10);
    const sc2 = await scala(o);
    expect(String(sc2)).not.toBe(String(sc));
    expect(await scala(o)).toBe(sc2);
    expect(await giacenza(s, SMM, a.id)).toBe(6);
  });

  test('un ordine già scalato non si annulla né si elimina finché c\'è lo scarico', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 10);
    const o = await ordineCliente(SMM, [{ articolo_id: a.id, quantita: 4 }]);
    const sc = await scala(o);
    expect(await errore(annulla(o))).toMatch(/Non si può annullare/);
    expect(await errore(elimina(o))).toMatch(/Non si può eliminare/);
    expect(await stato(s, o)).toBe('Evaso');
    expect(await giacenza(s, SMM, a.id)).toBe(6);
    await annulla(sc);
    await annulla(o);   // ora sì
    expect(await stato(s, o)).toBe('Annullato');
  });

  test('modificare le righe di un ordine già scalato (si perderebbe il collegamento con lo scarico): rifiutato, e non nasce un secondo scarico', async () => {
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 10); await carico(u, SMM, b.id, 10);
    const o = await ordineCliente(SMM, [{ articolo_id: a.id, quantita: 4 }]);
    const sc = await scala(o);
    const err = await errore(salva(u, { tipo: 'ordine_cliente', sede_id: SMM, stato: 'Definitivo' }, [{ articolo_id: a.id, quantita: 4 }, { articolo_id: b.id, quantita: 2 }], o));
    expect(err).not.toBeNull();
    expect(String(await scala(o))).toBe(String(sc));
    expect(await giacenza(s, SMM, a.id)).toBe(6);
    expect(await giacenza(s, SMM, b.id)).toBe(10);
  });

  test('anche risalvare lo stesso ordine con le stesse righe, dopo lo scarico, non deve perdere il collegamento', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 10);
    const o = await ordineCliente(SMM, [{ articolo_id: a.id, quantita: 4 }]);
    const sc = await scala(o);
    await errore(salva(u, { tipo: 'ordine_cliente', sede_id: SMM, stato: 'Evaso' }, [{ articolo_id: a.id, quantita: 4 }], o));
    expect(String(await scala(o))).toBe(String(sc));
    expect(await giacenza(s, SMM, a.id)).toBe(6);
    expect((await s.query(`select count(*) from movimenti where tipo = 'scarico_cliente' and stato <> 'Annullato' and causale like $1`, [`%ordine da cliente #${o}`])).rows[0].count).toBe('1');
  });

  test('ordine a cliente: esattamente la giacenza passa, un pezzo in più no (e l\'ordine resta da evadere)', async () => {
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 4); await carico(u, SMM, b.id, 4);
    const ok = await ordineCliente(SMM, [{ articolo_id: a.id, quantita: 4 }]);
    const troppo = await ordineCliente(SMM, [{ articolo_id: b.id, quantita: 5 }]);
    await scala(ok);
    expect(await errore(scala(troppo))).toMatch(/Giacenza insufficiente/);
    expect([await giacenza(s, SMM, a.id), await giacenza(s, SMM, b.id), await stato(s, troppo)]).toEqual([0, 4, 'Definitivo']);
  });
});

describe('Ordini a fornitore, carichi collegati e inevasi', () => {
  async function ordineForn(sede, articolo, q) {
    const forn = await nuovoFornitore(s);
    const id = await salva(u, { tipo: 'ordine_fornitore', sede_id: sede, fornitore_id: forn }, [{ articolo_id: articolo.id, quantita: q }]);
    return { id, forn, riga: (await righeDi(id))[0] };
  }
  const caricaDa = (o, art, q, ordini = [o.id]) => rpc(u, 'salva_carico', [null,
    { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Definitivo', fornitore_id: o.forn, ordine_collegato_id: o.id },
    [{ articolo_id: art.id, quantita: q, prezzo: 10, ordine_riga_id: o.riga.id }], ordini], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);

  test('due carichi parziali completano l\'ordine: giacenza = somma, e gli inevasi del fornitore si azzerano', async () => {
    const a = await nuovoArticolo(s);
    const o = await ordineForn(SMM, a, 10);
    await caricaDa(o, a, 6);
    const dopoPrimo = (await s.query('select residuo from inevasi_fornitori where ordine_riga_id = $1', [o.riga.id])).rows[0];
    expect(Number(dopoPrimo.residuo)).toBe(4);
    await caricaDa(o, a, 4, []);
    expect(await giacenza(s, SMM, a.id)).toBe(10);
    expect((await s.query('select 1 from inevasi_fornitori where ordine_riga_id = $1 and residuo > 0', [o.riga.id])).rowCount).toBe(0);
  });

  test('annullare un carico collegato riporta i pezzi negli inevasi e riapre l\'ordine', async () => {
    const a = await nuovoArticolo(s);
    const o = await ordineForn(SMM, a, 10);
    const car = await caricaDa(o, a, 10);
    expect(await stato(s, o.id)).toBe('Evaso');
    await annulla(car);
    expect(await stato(s, o.id)).toBe('Definitivo');
    expect(await giacenza(s, SMM, a.id)).toBe(0);
  });

  test('un ordine con un carico collegato non si annulla né si elimina; prima si annulla il carico', async () => {
    const a = await nuovoArticolo(s);
    const o = await ordineForn(SMM, a, 10);
    const car = await caricaDa(o, a, 3);
    expect(await errore(annulla(o.id))).toMatch(/Non si può annullare/);
    expect(await errore(elimina(o.id))).toMatch(/Non si può eliminare/);
    await annulla(car);
    await elimina(o.id);
    expect(await stato(s, o.id)).toBeUndefined();
  });

  test('risalvare le righe di un ordine che ha già un carico collegato non deve spezzare il collegamento', async () => {
    const a = await nuovoArticolo(s);
    const o = await ordineForn(SMM, a, 10);
    await caricaDa(o, a, 6);
    // stesse righe: va bene, ma il collegamento resta
    await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: o.forn, stato: 'Definitivo', annotazioni: 'nota' }, [{ articolo_id: a.id, quantita: 10 }], o.id);
    // righe cambiate: rifiutato
    expect(await errore(salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: o.forn, stato: 'Definitivo' }, [{ articolo_id: a.id, quantita: 12 }], o.id))).toMatch(/merce collegata/);
    const collegate = (await s.query('select count(*) from movimenti_righe where ordine_riga_id = $1', [o.riga.id])).rows[0].count;
    expect(collegate).toBe('1');
  });

  test('ordine con merce già entrata: prezzi, sconto, fornitore, sede e stato non si cambiano; note e documento sì', async () => {
    const a = await nuovoArticolo(s);
    const o = await ordineForn(SMM, a, 10);
    await caricaDa(o, a, 4);
    const base = { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: o.forn, stato: 'Definitivo' };
    const riga = { articolo_id: a.id, quantita: 10 };
    expect(await errore(salva(u, base, [{ ...riga, prezzo: 99 }], o.id))).toMatch(/merce collegata/);
    expect(await errore(salva(u, base, [{ ...riga, sconto: 5 }], o.id))).toMatch(/merce collegata/);
    expect(await errore(salva(u, { ...base, fornitore_id: await nuovoFornitore(s) }, [riga], o.id))).toMatch(/merce collegata/);
    expect(await errore(salva(u, { ...base, sede_id: FI }, [riga], o.id))).toMatch(/merce collegata/);
    expect(await errore(salva(u, { ...base, stato: 'Annullato' }, [riga], o.id))).toMatch(/merce collegata/);
    expect(await errore(salva(u, { ...base, stato: 'Provvisorio' }, [riga], o.id))).toMatch(/merce collegata/);
    await salva(u, { ...base, annotazioni: 'solo una nota' }, [riga], o.id);
    expect((await s.query('select annotazioni from movimenti where id = $1', [o.id])).rows[0].annotazioni).toBe('solo una nota');
    expect(await giacenza(s, SMM, a.id)).toBe(4);
    expect((await s.query('select count(*) from movimenti_righe where ordine_riga_id = $1', [o.riga.id])).rows[0].count).toBe('1');
  });

  test('ordine annullato il cui carico è stato annullato: le righe tornano modificabili', async () => {
    const a = await nuovoArticolo(s);
    const o = await ordineForn(SMM, a, 10);
    const car = await caricaDa(o, a, 4);
    await annulla(car);
    await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: o.forn, stato: 'Definitivo' }, [{ articolo_id: a.id, quantita: 7, prezzo: 12 }], o.id);
    expect((await righeDi(o.id))[0].quantita).toBe('7.00');
  });

  test('inevasi tra sedi su più trasferimenti: parziale, annullo di uno, cancellazione del resto', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 20);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: a.id, quantita: 10 }]);
    const [rigaOrd] = await righeDi(ord);
    const residuo = async () => Number((await s.query('select residuo from inevasi where ordine_riga_id = $1', [rigaOrd.id])).rows[0].residuo);
    const t1 = await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 4, ordine_riga_id: rigaOrd.id }]);
    await trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 3, ordine_riga_id: rigaOrd.id }]);
    expect(await residuo()).toBe(3);
    await annulla(t1);
    expect(await residuo()).toBe(7);
    await rpc(u, 'annulla_inevaso', [rigaOrd.id, 7, 'Non serve più'], ['bigint', 'numeric', 'text']);
    expect(await residuo()).toBe(0);
    expect(await errore(trasferisci(MC, SMM, [{ articolo_id: a.id, quantita: 1, ordine_riga_id: rigaOrd.id }]))).toMatch(/ORDINE_GIA_PREPARATO/);
  });
});

// ======================================================================================================
describe('Montaggio', () => {
  // la composizione dell'articolo montato (pezzi per uno) viene scritta in anagrafica prima del montaggio, come nel gestionale
  const conRicetta = (montato, n, pezzi) => s.query('update articoli set componenti = $1::jsonb where id = $2',
    [JSON.stringify(pezzi.map(([p, q]) => ({ articolo_id: p.id, quantita: q / n }))), montato.id]);
  const monta = async (sede, montato, n, pezzi, extra = {}) => { await conRicetta(montato, n, pezzi);
    return salva(u, { tipo: 'montaggio', sede_id: sede, anno_acquisto: 2026, ...extra },
      [{ articolo_id: montato.id, quantita: n }, ...pezzi.map(([p, q]) => ({ articolo_id: p.id, quantita: -q }))]); };

  test('annullare un montaggio rimette i pezzi e toglie i montati', async () => {
    const calice = await nuovoArticolo(s), nodo = await nuovoArticolo(s), coppa = await nuovoArticolo(s);
    await carico(u, MC, nodo.id, 10); await carico(u, MC, coppa.id, 10);
    const m = await monta(MC, calice, 4, [[nodo, 4], [coppa, 4]]);
    expect([await giacenza(s, MC, calice.id), await giacenza(s, MC, nodo.id)]).toEqual([4, 6]);
    await annulla(m);
    expect([await giacenza(s, MC, calice.id), await giacenza(s, MC, nodo.id), await giacenza(s, MC, coppa.id)]).toEqual([0, 10, 10]);
    await conti([calice, nodo, coppa], [MC]);
  });

  test('montaggio già venduto: non si annulla (i calici non ci sono più)', async () => {
    const calice = await nuovoArticolo(s), nodo = await nuovoArticolo(s);
    await carico(u, MC, nodo.id, 5);
    const m = await monta(MC, calice, 3, [[nodo, 3]]);
    await vendita(u, MC, [{ articolo_id: calice.id, quantita: 3 }]);
    expect(await errore(annulla(m))).toMatch(/Non si può annullare/);
    expect(await errore(elimina(m))).toMatch(/Non si può eliminare/);
    expect([await giacenza(s, MC, calice.id), await giacenza(s, MC, nodo.id)]).toEqual([0, 2]);
  });

  test('componente che c\'è solo in un\'altra sede: bloccato', async () => {
    const calice = await nuovoArticolo(s), nodo = await nuovoArticolo(s);
    await carico(u, SMM, nodo.id, 10);
    expect(await errore(monta(MC, calice, 1, [[nodo, 1]]))).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, MC, calice.id)).toBe(0);
  });

  test('due montaggi insieme che si contendono gli stessi pezzi: ne riesce uno solo', async () => {
    const calice = await nuovoArticolo(s), nodo = await nuovoArticolo(s);
    await carico(u, MC, nodo.id, 5);
    await conRicetta(calice, 3, [[nodo, 3]]);
    const esiti = await Promise.all(computer.slice(0, 4).map(c => errore(salva(c, { tipo: 'montaggio', sede_id: MC, anno_acquisto: 2026 },
      [{ articolo_id: calice.id, quantita: 3 }, { articolo_id: nodo.id, quantita: -3 }]))));
    expect(esiti.filter(x => x === null)).toHaveLength(1);
    expect([await giacenza(s, MC, calice.id), await giacenza(s, MC, nodo.id)]).toEqual([3, 2]);
  });

  test('ridurre un montaggio già fatto: i pezzi non usati tornano; ingrandirlo oltre i pezzi no', async () => {
    const calice = await nuovoArticolo(s), nodo = await nuovoArticolo(s);
    await carico(u, MC, nodo.id, 6);
    const m = await monta(MC, calice, 4, [[nodo, 4]]);
    await salva(u, { tipo: 'montaggio', sede_id: MC, anno_acquisto: 2026 }, [{ articolo_id: calice.id, quantita: 2 }, { articolo_id: nodo.id, quantita: -2 }], m);
    expect([await giacenza(s, MC, calice.id), await giacenza(s, MC, nodo.id)]).toEqual([2, 4]);
    expect(await errore(salva(u, { tipo: 'montaggio', sede_id: MC, anno_acquisto: 2026 }, [{ articolo_id: calice.id, quantita: 9 }, { articolo_id: nodo.id, quantita: -9 }], m))).toMatch(/Giacenza insufficiente/);
    expect([await giacenza(s, MC, calice.id), await giacenza(s, MC, nodo.id)]).toEqual([2, 4]);
  });

  test('il montato nasce nell\'anno del montaggio e i pezzi escono dal lotto più vecchio', async () => {
    const calice = await nuovoArticolo(s), nodo = await nuovoArticolo(s);
    await carico(u, MC, nodo.id, 3, {}, { anno_acquisto: 2015 });
    await carico(u, MC, nodo.id, 3, {}, { anno_acquisto: 2024 });
    await monta(MC, calice, 4, [[nodo, 4]], { anno_acquisto: 2026 }).then(id => s.query('update movimenti_righe set anno_acquisto = 2026 where movimento_id = $1 and quantita > 0', [id]));
    expect(await giacenzaPerAnno(s, MC, nodo.id)).toEqual({ 2024: 2 });
    expect(await giacenzaPerAnno(s, MC, calice.id)).toEqual({ 2026: 4 });
    await conti([calice, nodo], [MC]);
  });
});
