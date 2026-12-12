// Permessi per sede (database/72, chiesto dall'utente il 12/12/2026): in Utenti Sito l'amministratore decide per ogni utente
// in quali sedi LAVORA (sedi) e in quali può solo GUARDARE (sedi_lettura). Caso vero: un utente del Magazzino Centrale
// che a CAL SMM può solo guardare. Solo database di prova (PostgreSQL temporaneo o Supabase locale), dati e mail inventati.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, nuovoFornitore, salva, carico, vendita, giacenza, stato, SEDI } from '../support/helpers.js';

const SMM = SEDI.smm, MC = SEDI.mc;
let s, mcSolo, smmOp, admin, art, fornMC;

beforeAll(async () => {
  s = await servizio(inject('dbUrl'));
  // utente del Magazzino Centrale: lavora al Centrale, a CAL SMM solo lettura; operatore di SMM che lavora solo a SMM
  for (const [email, sedi, lettura] of [['permessi.mc@prova.test', [MC], [SMM]], ['permessi.smm@prova.test', [SMM], [MC]]]) {
    await s.query(`insert into utenti_autorizzati (email, nome, ruolo, ruoli, sedi, sedi_lettura, bloccato) values ($1, $1, 'operatore', '{operatore}', $2, $3, false)
      on conflict (email) do update set sedi = excluded.sedi, sedi_lettura = excluded.sedi_lettura, bloccato = false`, [email, sedi, lettura]);
  }
  mcSolo = await utente(inject('dbUrl'), 'permessi.mc@prova.test');
  smmOp = await utente(inject('dbUrl'), 'permessi.smm@prova.test');
  admin = await utente(inject('dbUrl'), 'admin@prova.test');
  fornMC = await nuovoFornitore(s, { ragione_sociale: 'MAGAZZINO CENTRALE (prova permessi)', sede_collegata: MC });
  art = await nuovoArticolo(s, { descrizione: 'Prova permessi per sede', fornitore_id: fornMC });
  await carico(admin, SMM, art.id, 20);
  await carico(admin, MC, art.id, 50);
});
afterAll(async () => { await Promise.all([s, mcSolo, smmOp, admin].map((c) => c.end())); });

describe('Utente del Magazzino Centrale con CAL SMM in sola lettura', () => {
  test('nella sua sede lavora: carico, vendita e diminuzione al Centrale', async () => {
    const id = await carico(mcSolo, MC, art.id, 5);
    expect(await stato(s, id)).toBe('Definitivo');
    expect(await giacenza(s, MC, art.id)).toBe(55);
  });

  test('a CAL SMM non salva niente: carico, vendita, diminuzione, inventario, ordine → SEDE_NON_TUA, giacenza invariata', async () => {
    const prima = await giacenza(s, SMM, art.id);
    const contaPrima = (await s.query('select count(*)::int n from movimenti where sede_id = $1', [SMM])).rows[0].n;
    expect(await errore(carico(mcSolo, SMM, art.id, 3))).toMatch(/SEDE_NON_TUA/);
    expect(await errore(vendita(mcSolo, SMM, [{ articolo_id: art.id, quantita: 1 }]))).toMatch(/SEDE_NON_TUA/);
    expect(await errore(salva(mcSolo, { tipo: 'diminuzione_giacenza', sede_id: SMM, motivo: 'Rotta' }, [{ articolo_id: art.id, quantita: 1 }]))).toMatch(/SEDE_NON_TUA/);
    expect(await errore(salva(mcSolo, { tipo: 'riallineamento', sede_id: SMM, stato: 'Provvisorio' }, [{ articolo_id: art.id, quantita: 0, quantita_contata: 1 }]))).toMatch(/SEDE_NON_TUA/);
    expect(await errore(salva(mcSolo, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC, stato: 'Provvisorio' }, [{ articolo_id: art.id, quantita: 1, quantita_ordinata: 1 }]))).toMatch(/SEDE_NON_TUA/);
    expect(await giacenza(s, SMM, art.id)).toBe(prima);
    expect((await s.query('select count(*)::int n from movimenti where sede_id = $1', [SMM])).rows[0].n).toBe(contaPrima);
  });

  test('a CAL SMM non modifica, non annulla e non elimina i movimenti esistenti (anche scrivendo nelle tabelle)', async () => {
    const id = await carico(smmOp, SMM, art.id, 2, { numero_documento: unico('BOL-') });
    expect(await errore(mcSolo.query('update movimenti set causale = $1 where id = $2', ['cambiato da MC', id]))).toMatch(/SEDE_NON_TUA/);
    expect(await errore(mcSolo.query('update movimenti_righe set quantita = 99 where movimento_id = $1', [id]))).toMatch(/SEDE_NON_TUA/);
    expect(await errore(mcSolo.query('delete from movimenti where id = $1', [id]))).toMatch(/SEDE_NON_TUA/);
    expect(await errore(rpc(mcSolo, 'annulla_movimento', [id], ['bigint']))).not.toBeNull();
    expect(await errore(rpc(mcSolo, 'elimina_movimento', [id], ['bigint']))).not.toBeNull();
    expect(await stato(s, id)).toBe('Definitivo');
    expect((await s.query('select causale from movimenti where id = $1', [id])).rows[0].causale).not.toBe('cambiato da MC');
    expect((await s.query('select sum(quantita)::int q from movimenti_righe where movimento_id = $1', [id])).rows[0].q).toBe(2);
  });

  test('a CAL SMM guarda tutto: movimenti, righe e giacenze si leggono', async () => {
    const mov = (await mcSolo.query('select count(*)::int n from movimenti where sede_id = $1', [SMM])).rows[0].n;
    const righe = (await mcSolo.query('select count(*)::int n from movimenti_righe r join movimenti m on m.id = r.movimento_id where m.sede_id = $1', [SMM])).rows[0].n;
    expect(mov).toBeGreaterThan(0);
    expect(righe).toBeGreaterThan(0);
    expect(await giacenza(mcSolo, SMM, art.id)).toBe(await giacenza(s, SMM, art.id));
  });

  test('elenco articoli, fornitori e barcode di CAL SMM: non li cambia; quelli del Centrale sì', async () => {
    const altro = await nuovoArticolo(s, { descrizione: 'Prova permessi elenco' });
    expect(await errore(mcSolo.query('insert into articoli_sedi (articolo_id, sede_id) values ($1, $2)', [altro.id, SMM]))).toMatch(/SEDE_NON_TUA/);
    expect(await errore(mcSolo.query('delete from articoli_sedi where articolo_id = $1 and sede_id = $2', [art.id, SMM]))).toMatch(/SEDE_NON_TUA/);
    expect((await s.query('select count(*)::int n from articoli_sedi where articolo_id = $1 and sede_id = $2', [art.id, SMM])).rows[0].n).toBe(1);
    expect(await errore(mcSolo.query('insert into fornitori_sedi (fornitore_id, sede_id) values ($1, $2)', [fornMC, SMM]))).toMatch(/SEDE_NON_TUA/);
    expect(await errore(mcSolo.query(`insert into barcode_per_sede (articolo_id, sede_id, barcode, principale) values ($1, $2, '2009999999994', true)`, [altro.id, SMM]))).toMatch(/SEDE_NON_TUA/);
    expect(await errore(mcSolo.query('insert into articoli_sedi (articolo_id, sede_id) values ($1, $2)', [altro.id, MC]))).toBeNull();
  });
});

describe('Lavoro tra le due sedi: ordine di SMM preparato dal Centrale', () => {
  test('SMM ordina al Centrale, il Centrale manda (ordine Evaso), SMM riceve; il Centrale non conferma al posto di SMM', async () => {
    const ordine = await salva(smmOp, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: art.id, quantita: 4, quantita_ordinata: 4 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [ordine])).rows[0].id;
    const tr = await salva(mcSolo, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: art.id, quantita: 4, ordine_riga_id: riga }]);
    // la sede che prepara (il Centrale) può mettere Evaso l'ordine di SMM (solo lo stato), come fanno le pagine
    await mcSolo.query(`update movimenti set stato = 'Evaso' where id = $1 and stato = 'Definitivo'`, [ordine]);
    expect(await stato(s, ordine)).toBe('Evaso');
    const smmPrima = await giacenza(s, SMM, art.id);
    expect(await errore(rpc(mcSolo, 'conferma_ricezione', [tr], ['bigint']))).not.toBeNull();
    await rpc(smmOp, 'conferma_ricezione', [tr], ['bigint']);
    expect(await giacenza(s, SMM, art.id)).toBe(smmPrima + 4);
  });

  test('il Centrale annulla un suo trasferimento fatto da un ordine di SMM: l\'ordine di SMM torna Definitivo', async () => {
    const ordine = await salva(smmOp, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: art.id, quantita: 2, quantita_ordinata: 2 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [ordine])).rows[0].id;
    const tr = await salva(mcSolo, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: art.id, quantita: 2, ordine_riga_id: riga }]);
    await mcSolo.query(`update movimenti set stato = 'Evaso' where id = $1 and stato = 'Definitivo'`, [ordine]);
    expect(await stato(s, ordine)).toBe('Evaso');
    await rpc(mcSolo, 'annulla_movimento', [tr], ['bigint']);
    expect(await stato(s, tr)).toBe('Annullato');
    expect(await stato(s, ordine)).toBe('Definitivo');
  });

  test('il Centrale non può mettere Evaso un ordine di SMM a un fornitore esterno', async () => {
    const est = await nuovoFornitore(s, { ragione_sociale: 'Esterno (prova permessi)' });
    const ordine = await salva(smmOp, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: est }, [{ articolo_id: art.id, quantita: 1, quantita_ordinata: 1 }]);
    expect(await errore(mcSolo.query(`update movimenti set stato = 'Evaso' where id = $1`, [ordine]))).toMatch(/SEDE_NON_TUA/);
    expect(await stato(s, ordine)).toBe('Definitivo');
  });
});

describe('Utenti Sito: solo gli amministratori', () => {
  test('chi non è amministratore legge solo la sua riga e non cambia nessun utente', async () => {
    const r = (await mcSolo.query('select email, sedi, sedi_lettura from utenti_autorizzati')).rows;
    expect(r.map((x) => x.email)).toEqual(['permessi.mc@prova.test']);
    expect(r[0].sedi).toEqual([MC]);
    expect(r[0].sedi_lettura).toEqual([SMM]);
    expect(await errore(rpc(mcSolo, 'salva_utente', ['permessi.mc@prova.test', { sedi: [MC, SMM] }, false], ['text', 'jsonb', 'boolean']))).toMatch(/amministratori/);
    await mcSolo.query(`update utenti_autorizzati set sedi = '{cal-smm-roma,magazzino-centrale}' where email = 'permessi.mc@prova.test'`);
    expect((await s.query(`select sedi from utenti_autorizzati where email = 'permessi.mc@prova.test'`)).rows[0].sedi).toEqual([MC]);
  });

  test('l\'amministratore vede tutti e assegna Lavora / Solo lettura; una sede in tutte e due resta solo "Lavora"', async () => {
    const tutti = (await admin.query('select count(*)::int n from utenti_autorizzati')).rows[0].n;
    expect(tutti).toBeGreaterThan(2);
    await rpc(admin, 'salva_utente', ['permessi.nuovo@prova.test', { nome: 'Nuovo', ruoli: ['operatore'], sedi: [SEDI.fi], sedi_lettura: [SEDI.fi, SMM] }, true], ['text', 'jsonb', 'boolean']);
    let u = (await s.query(`select sedi, sedi_lettura from utenti_autorizzati where email = 'permessi.nuovo@prova.test'`)).rows[0];
    expect(u.sedi).toEqual([SEDI.fi]);
    expect(u.sedi_lettura).toEqual([SMM]);
    // da solo lettura a lavora: da quel momento salva a SMM
    await rpc(admin, 'salva_utente', ['permessi.nuovo@prova.test', { sedi: [SEDI.fi, SMM], sedi_lettura: [] }, false], ['text', 'jsonb', 'boolean']);
    u = (await s.query(`select sedi, sedi_lettura from utenti_autorizzati where email = 'permessi.nuovo@prova.test'`)).rows[0];
    expect(u.sedi.sort()).toEqual([SEDI.fi, SMM].sort());
    const nuovo = await utente(inject('dbUrl'), 'permessi.nuovo@prova.test');
    try {
      expect(await errore(carico(nuovo, SMM, art.id, 1))).toBeNull();
      expect(await errore(carico(nuovo, MC, art.id, 1))).toMatch(/SEDE_NON_TUA/);
    } finally { await nuovo.end(); }
  });

  test('utente senza nessuna sede (non amministratore): non salva da nessuna parte', async () => {
    await s.query(`insert into utenti_autorizzati (email, nome, ruolo, ruoli, sedi, sedi_lettura) values ('permessi.niente@prova.test', 'Niente', 'operatore', '{operatore}', '{}', '{}') on conflict (email) do nothing`);
    const c = await utente(inject('dbUrl'), 'permessi.niente@prova.test');
    try {
      expect(await errore(carico(c, MC, art.id, 1))).toMatch(/SEDE_NON_TUA/);
      expect(await errore(carico(c, SMM, art.id, 1))).toMatch(/SEDE_NON_TUA/);
    } finally { await c.end(); }
  });
});
