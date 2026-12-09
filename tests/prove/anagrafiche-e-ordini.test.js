// Prove aggiunte il 05/12/2026: anagrafiche create da più computer insieme (articoli con barcode nuovo, fornitori, clienti),
// utenti del sito, ordini delle filiali chiusi senza trasferimento, salvataggio con ordini da evadere, vendite negozio / e-commerce.
// Database temporaneo con dati inventati, mai Supabase.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, nuovoFornitore, salva, carico, vendita, giacenza, giacenzaAttesa, stato, SEDI, OGGI } from '../support/helpers.js';

let s, admin, oper, pc = [];
const N = 15;
beforeAll(async () => {
  s = await servizio(inject('dbUrl'));
  admin = await utente(inject('dbUrl'));
  oper = await utente(inject('dbUrl'), 'oper@prova.test');
  pc = await Promise.all(Array.from({ length: N }, () => utente(inject('dbUrl'))));
});
afterAll(async () => { await s.end(); await admin.end(); await oper.end(); await Promise.all(pc.map(c => c.end())); });

const eanValido = b => {
  if (!/^\d{13}$/.test(b)) return false;
  const somma = [...b.slice(0, 12)].reduce((t, c, i) => t + Number(c) * (i % 2 ? 3 : 1), 0);
  return (10 - somma % 10) % 10 === Number(b[12]);
};

describe('Articoli nuovi da più computer insieme', () => {
  test(`${N} articoli nuovi senza barcode salvati insieme: barcode tutti diversi, EAN-13 veri della serie 200`, async () => {
    const ids = await Promise.all(pc.map((c, i) => rpc(c, 'salva_articolo', [null, { codice: unico('BC'), descrizione: 'Articolo stress ' + i, costo_netto: 5 }], ['uuid', 'jsonb'])));
    const barcode = (await s.query('select barcode from articoli where id = any($1::uuid[])', [ids])).rows.map(r => r.barcode);
    expect(barcode).toHaveLength(N);
    expect(new Set(barcode).size).toBe(N);
    barcode.forEach(b => { expect(b.startsWith('200')).toBe(true); expect(eanValido(b)).toBe(true); });
  });

  test('lo stesso codice articolo salvato da due computer insieme: entra una volta sola', async () => {
    const codice = unico('DOPPIO');
    const esiti = await Promise.all(pc.slice(0, 5).map(c => errore(rpc(c, 'salva_articolo', [null, { codice, descrizione: 'Doppio' }], ['uuid', 'jsonb']))));
    expect(esiti.filter(e => e === null)).toHaveLength(1);
    expect(Number((await s.query('select count(*) from articoli where codice = $1', [codice])).rows[0].count)).toBe(1);
  });

  test('modifica di un articolo: codice e barcode non cambiano, versione vecchia → CONFLITTO', async () => {
    const id = await rpc(admin, 'salva_articolo', [null, { codice: unico('MOD'), descrizione: 'Prima' }], ['uuid', 'jsonb']);
    const prima = (await s.query('select codice, barcode, modificato_il from articoli where id = $1', [id])).rows[0];
    await rpc(admin, 'salva_articolo', [id, { codice: 'CAMBIATO', barcode: '2000000000000', descrizione: 'Dopo' }, prima.modificato_il], ['uuid', 'jsonb', 'timestamptz']);
    const dopo = (await s.query('select codice, barcode, descrizione from articoli where id = $1', [id])).rows[0];
    expect(dopo).toEqual({ codice: prima.codice, barcode: prima.barcode, descrizione: 'Dopo' });
    expect(await errore(rpc(admin, 'salva_articolo', [id, { descrizione: 'Terza' }, prima.modificato_il], ['uuid', 'jsonb', 'timestamptz']))).toMatch(/CONFLITTO/);
  });
});

describe('Fornitori e clienti nuovi da più computer insieme', () => {
  test(`${N} fornitori nuovi insieme: codici automatici tutti diversi, di 6 cifre, sotto 003500`, async () => {
    const ids = await Promise.all(pc.map((c, i) => rpc(c, 'salva_fornitore', [null, { ragione_sociale: 'Fornitore stress ' + i + unico('') }, [SEDI.smm]], ['uuid', 'jsonb', 'text[]'])));
    const codici = (await s.query('select codice from fornitori where id = any($1::uuid[])', [ids])).rows.map(r => r.codice);
    expect(new Set(codici).size).toBe(N);
    codici.forEach(c => { expect(c).toMatch(/^\d{6}$/); expect(Number(c)).toBeLessThan(3500); });
    const sedi = (await s.query('select distinct sede_id from fornitori_sedi where fornitore_id = any($1::uuid[])', [ids])).rows.map(r => r.sede_id);
    expect(sedi).toEqual([SEDI.smm]);
  });

  test('sedi del fornitore: si tolgono e si aggiungono', async () => {
    const id = await rpc(admin, 'salva_fornitore', [null, { ragione_sociale: unico('Forn sedi ') }, [SEDI.smm, SEDI.mc]], ['uuid', 'jsonb', 'text[]']);
    await rpc(admin, 'salva_fornitore', [id, { ragione_sociale: 'Forn sedi cambiate' }, [SEDI.mc, SEDI.fi]], ['uuid', 'jsonb', 'text[]']);
    const sedi = (await s.query('select sede_id from fornitori_sedi where fornitore_id = $1 order by sede_id', [id])).rows.map(r => r.sede_id);
    expect(sedi).toEqual([SEDI.fi, SEDI.mc].sort());
  });

  test(`${N} clienti nuovi insieme: codici automatici tutti diversi`, async () => {
    const ids = await Promise.all(pc.map((c, i) => rpc(c, 'salva_cliente', [null, { nome: 'Cliente stress ' + i }], ['uuid', 'jsonb'])));
    const codici = (await s.query('select codice from clienti where id = any($1::uuid[])', [ids])).rows.map(r => r.codice);
    expect(new Set(codici).size).toBe(N);
  });

  test('fornitori doppi: stesso nome scritto diverso o stessa partita IVA vengono trovati (non la P.IVA comune delle Pie Discepole)', async () => {
    const nome = 'Ditta ' + unico('X');
    const piva = String(10000000000 + Math.floor(Math.random() * 8e10)).slice(0, 11);
    await rpc(admin, 'salva_fornitore', [null, { ragione_sociale: nome, partita_iva: piva }], ['uuid', 'jsonb']);
    const perNome = (await s.query('select * from fornitori_doppi($1, null)', [nome.toLowerCase().replace(' ', '  ')])).rows;
    expect(perNome.length).toBeGreaterThan(0);
    const perPiva = (await s.query('select * from fornitori_doppi($1, $2)', ['Altro nome', 'IT' + piva])).rows;
    expect(perPiva.length).toBeGreaterThan(0);
    expect((await s.query(`select * from fornitori_doppi('Nessuno qui', '00901011007')`)).rows.filter(r => r.ragione_sociale === 'Nessuno qui')).toHaveLength(0);
  });
});

describe('Utenti del sito', () => {
  test('solo un amministratore crea o modifica utenti', async () => {
    expect(await errore(rpc(oper, 'salva_utente', ['nuovo@prova.test', { nome: 'X' }, true], ['text', 'jsonb', 'boolean']))).toMatch(/amministratori/);
    await rpc(admin, 'salva_utente', [' Nuovo.' + unico('U') + '@Prova.test ', { nome: 'Nuovo', ruoli: ['operatore'], sedi: [SEDI.smm] }, true], ['text', 'jsonb', 'boolean']);
  });
  test('un amministratore non può bloccare se stesso né togliersi il ruolo', async () => {
    expect(await errore(rpc(admin, 'salva_utente', ['admin@prova.test', { bloccato: true }, false], ['text', 'jsonb', 'boolean']))).toMatch(/te stesso/);
    expect(await errore(rpc(admin, 'salva_utente', ['ADMIN@prova.test', { ruoli: ['operatore'] }, false], ['text', 'jsonb', 'boolean']))).toMatch(/te stesso/);
  });
  test('un utente bloccato non può salvare movimenti', async () => {
    const a = await nuovoArticolo(s);
    const bloccato = await utente(inject('dbUrl'), 'bloccato@prova.test');
    try { expect(await errore(carico(bloccato, SEDI.smm, a.id, 3))).not.toBeNull(); } finally { await bloccato.end(); }
    expect(await giacenza(s, SEDI.smm, a.id)).toBe(0);
  });
});

describe('Ordini tra sedi', () => {
  async function fornitoreSede(sede) {
    const r = (await s.query('select id from fornitori where sede_collegata = $1 limit 1', [sede])).rows[0];
    return r ? r.id : nuovoFornitore(s, { sede_collegata: sede });
  }
  test('ordine di una filiale chiuso senza trasferimento: solo la sede che deve mandare può farlo', async () => {
    const a = await nuovoArticolo(s);
    const forn = await fornitoreSede(SEDI.mc);
    const ordine = await salva(admin, { tipo: 'ordine_fornitore', sede_id: SEDI.smm, fornitore_id: forn }, [{ articolo_id: a.id, quantita: 4 }]);
    await rpc(admin, 'evadi_ordini_senza_trasferimento', [[ordine]], ['bigint[]']);
    expect(await stato(s, ordine)).toBe('Evaso');
    // un ordine a un fornitore esterno non si chiude da qui
    const esterno = await salva(admin, { tipo: 'ordine_fornitore', sede_id: SEDI.smm, fornitore_id: await nuovoFornitore(s) }, [{ articolo_id: a.id, quantita: 1 }]);
    expect(await errore(rpc(admin, 'evadi_ordini_senza_trasferimento', [[esterno]], ['bigint[]']))).toMatch(/Solo la sede/);
    expect(await stato(s, esterno)).toBe('Definitivo');
  });

  test('ordine SMM → Magazzino Centrale preparato da 5 computer insieme con salva_movimento_ed_evadi: merce mandata una volta sola', async () => {
    const a = await nuovoArticolo(s);
    await carico(admin, SEDI.mc, a.id, 50);
    const forn = await fornitoreSede(SEDI.mc);
    const ordine = await salva(admin, { tipo: 'ordine_fornitore', sede_id: SEDI.smm, fornitore_id: forn }, [{ articolo_id: a.id, quantita: 6 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [ordine])).rows[0].id;
    const esiti = await Promise.all(pc.slice(0, 5).map(c => errore(rpc(c, 'salva_movimento_ed_evadi',
      [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: SEDI.mc, sede_altra_id: SEDI.smm, data_movimento: OGGI },
        [{ articolo_id: a.id, quantita: 6, quantita_ordinata: 6, ordine_riga_id: riga, prezzo: 10 }], [ordine]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']))));
    expect(esiti.filter(e => e === null)).toHaveLength(1);
    expect(await giacenza(s, SEDI.mc, a.id)).toBe(44);
    expect(await stato(s, ordine)).toBe('Evaso');
    expect(await giacenzaAttesa(s, SEDI.mc, a.id)).toBe(44);
  });

  test('ordine fatto da più sedi alla stessa sede nello stesso momento: ognuna riceve il suo', async () => {
    const a = await nuovoArticolo(s);
    await carico(admin, SEDI.mc, a.id, 100);
    const forn = await fornitoreSede(SEDI.mc);
    const filiali = [SEDI.smm, SEDI.fi, SEDI.mi, SEDI.pa, SEDI.ba];
    const ordini = await Promise.all(filiali.map((f, i) => salva(pc[i], { tipo: 'ordine_fornitore', sede_id: f, fornitore_id: forn }, [{ articolo_id: a.id, quantita: 10 }])));
    const trasf = await Promise.all(ordini.map(async (o, i) => {
      const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [o])).rows[0].id;
      return rpc(pc[i + 5], 'salva_movimento_ed_evadi', [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: SEDI.mc, sede_altra_id: filiali[i], data_movimento: OGGI },
        [{ articolo_id: a.id, quantita: 10, quantita_ordinata: 10, ordine_riga_id: riga, prezzo: 10 }], [o]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
    }));
    await Promise.all(trasf.map((t, i) => rpc(pc[i], 'conferma_ricezione', [t], ['bigint'])));
    expect(await giacenza(s, SEDI.mc, a.id)).toBe(50);
    for (const f of filiali) expect(await giacenza(s, f, a.id)).toBe(10);
  });
});

describe('Vendite giornaliere del negozio ed e-commerce', () => {
  test('negozio ed e-commerce aperti da 10 computer insieme: una giornata per canale, giacenza giusta', async () => {
    const a = await nuovoArticolo(s);
    const sede = SEDI.ca;
    await carico(admin, sede, a.id, 40);
    const esiti = await Promise.all(pc.slice(0, 10).map((c, i) => errore(salva(c, { tipo: 'vendite_giornaliere', sede_id: sede,
      causale: i % 2 ? 'E-COMMERCE – vendite del giorno' : 'Vendite del giorno' }, [{ articolo_id: a.id, quantita: 1 }]))));
    const ok = esiti.filter(e => e === null).length;
    esiti.filter(Boolean).forEach(e => expect(e).toMatch(/GIORNATA_ESISTE/));
    const giornate = (await s.query(`select causale from movimenti where tipo = 'vendite_giornaliere' and sede_id = $1 and data_movimento = $2 and stato <> 'Annullato'`, [sede, OGGI])).rows;
    expect(giornate.filter(g => /^E-COMMERCE/.test(g.causale))).toHaveLength(1);
    expect(giornate.filter(g => !/^E-COMMERCE/.test(g.causale))).toHaveLength(1);
    expect(await giacenza(s, sede, a.id)).toBe(40 - ok);
  });

  test('prezzo con troppi decimali: arrotondato al centesimo; quantità con la virgola rifiutata (51, 09/12/2026)', async () => {
    const a = await nuovoArticolo(s);
    await carico(admin, SEDI.smm, a.id, 10);
    const id = await vendita(admin, SEDI.smm, [{ articolo_id: a.id, quantita: 2, prezzo: 3.333 }]);
    const r = (await s.query('select quantita, prezzo from movimenti_righe where movimento_id = $1', [id])).rows[0];
    expect(Number(r.quantita)).toBe(2);
    expect(Number(r.prezzo)).toBe(3.33);
    expect(await errore(vendita(admin, SEDI.smm, [{ articolo_id: a.id, quantita: 2.25 }]))).toMatch(/QUANTITA_DECIMALE/);
    expect(await giacenza(s, SEDI.smm, a.id)).toBe(8);
  });
});
