// Anagrafica articoli: creazione, modifica, ricerca, codici doppi, campi obbligatori, barcode e prezzi.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, unico, nuovoArticolo } from '../support/helpers.js';

let u, s;
beforeAll(async () => { u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
afterAll(async () => { await u.end(); await s.end(); });

const salvaArticolo = (id, dati, versione = null) => rpc(u, 'salva_articolo', [id, dati, versione], ['uuid', 'jsonb', 'timestamptz']);
const eanValido = (c) => /^\d{13}$/.test(c) && ((10 - [...c.slice(0, 12)].reduce((t, x, i) => t + Number(x) * (i % 2 ? 3 : 1), 0) % 10) % 10) === Number(c[12]);

describe('Creazione articolo', () => {
  test('un articolo nuovo si salva e riceve da solo un barcode EAN-13 valido della serie 200', async () => {
    const codice = unico('NUOVO');
    const id = await salvaArticolo(null, { codice, descrizione: 'Candela di prova', costo_netto: 5, aliquota_iva: '22' });
    const a = (await s.query('select * from articoli where id = $1', [id])).rows[0];
    expect(a.codice).toBe(codice);
    expect(a.attivo).toBe(true);
    expect(a.barcode).toMatch(/^200\d{10}$/);
    expect(eanValido(a.barcode)).toBe(true);
  });

  test('codice mancante o fatto di soli spazi: rifiutato', async () => {
    expect(await errore(salvaArticolo(null, { descrizione: 'Senza codice' }))).toMatch(/codice è obbligatorio/i);
    expect(await errore(salvaArticolo(null, { codice: '   ', descrizione: 'Spazi' }))).toMatch(/codice è obbligatorio/i);
  });

  test('descrizione mancante: rifiutato e niente resta salvato', async () => {
    const codice = unico('SENZADESC');
    expect(await errore(salvaArticolo(null, { codice }))).not.toBeNull();
    expect((await s.query('select 1 from articoli where codice = $1', [codice])).rowCount).toBe(0);
  });

  test('codice doppio identico: rifiutato', async () => {
    const codice = unico('DOPPIO');
    await salvaArticolo(null, { codice, descrizione: 'Primo' });
    expect(await errore(salvaArticolo(null, { codice, descrizione: 'Secondo' }))).toMatch(/duplicate|unique|esiste/i);
  });

  test('stesso codice scritto con maiuscole diverse: non deve creare un secondo articolo (la pistola cerca senza badare alle maiuscole)', async () => {
    const codice = unico('Maiusc');
    await salvaArticolo(null, { codice, descrizione: 'Primo' });
    const err = await errore(salvaArticolo(null, { codice: codice.toUpperCase(), descrizione: 'Secondo' }));
    expect(err).not.toBeNull();
  });

  test('codici quasi uguali (spazi, slash, punti) vengono segnalati da articoli_simili', async () => {
    const base = unico('F06P');
    await salvaArticolo(null, { codice: base + ' AV', descrizione: 'Uno' });
    const r = await s.query(`select * from articoli_simili($1, null, null)`, [base.slice(0, 3) + ' ' + base.slice(3) + '/AV']);
    expect(r.rows.some(x => x.codice === base + ' AV' && x.motivo === 'codice')).toBe(true);
  });

  test('barcode scritto a mano e già usato: viene segnalato', async () => {
    const barcode = '2999999999990';
    const codice = unico('BC');
    await salvaArticolo(null, { codice, descrizione: 'Con barcode', barcode });
    const r = await s.query(`select * from articoli_simili(null, $1, null)`, [barcode]);
    expect(r.rows.some(x => x.codice === codice && x.motivo === 'barcode')).toBe(true);
  });

  test('40 articoli creati nello stesso istante da collegamenti diversi: barcode tutti diversi e validi', async () => {
    const utenti = await Promise.all(Array.from({ length: 8 }, () => utente(inject('dbUrl'))));
    const risultati = await Promise.all(Array.from({ length: 40 }, (_, i) =>
      rpc(utenti[i % 8], 'salva_articolo', [null, { codice: unico('PAR'), descrizione: 'Parallelo' }, null], ['uuid', 'jsonb', 'timestamptz'])));
    await Promise.all(utenti.map(c => c.end()));
    const barcode = (await s.query('select barcode from articoli where id = any($1::uuid[])', [risultati])).rows.map(r => r.barcode);
    expect(new Set(barcode).size).toBe(40);
    barcode.forEach(b => expect(eanValido(b)).toBe(true));
  });
});

describe('Modifica articolo', () => {
  test('codice e barcode non cambiano in modifica, il resto sì', async () => {
    const codice = unico('MOD');
    const id = await salvaArticolo(null, { codice, descrizione: 'Prima' });
    const prima = (await s.query('select barcode from articoli where id = $1', [id])).rows[0];
    await salvaArticolo(id, { codice: 'ALTRO-CODICE', barcode: '2111111111116', descrizione: 'Dopo', scorta_minima: 3 });
    const a = (await s.query('select * from articoli where id = $1', [id])).rows[0];
    expect(a.codice).toBe(codice);
    expect(a.barcode).toBe(prima.barcode);
    expect(a.descrizione).toBe('Dopo');
    expect(a.scorta_minima).toBe(3);
  });

  test('due persone modificano lo stesso articolo: la seconda riceve CONFLITTO e non cancella il lavoro della prima', async () => {
    const id = await salvaArticolo(null, { codice: unico('CONF'), descrizione: 'Originale' });
    const versione = (await s.query('select modificato_il from articoli where id = $1', [id])).rows[0].modificato_il;
    await salvaArticolo(id, { descrizione: 'Modifica della prima persona' }, versione);
    expect(await errore(salvaArticolo(id, { descrizione: 'Modifica della seconda' }, versione))).toMatch(/CONFLITTO/);
    expect((await s.query('select descrizione from articoli where id = $1', [id])).rows[0].descrizione).toBe('Modifica della prima persona');
  });

  test('modifica di un articolo inesistente: rifiutata', async () => {
    expect(await errore(salvaArticolo('00000000-0000-0000-0000-000000000000', { descrizione: 'X' }))).toMatch(/non trovato/i);
  });

  test('un utente non autorizzato (bloccato o sconosciuto) non può salvare articoli', async () => {
    for (const mail of ['bloccato@prova.test', 'sconosciuto@prova.test']) {
      const x = await utente(inject('dbUrl'), mail);
      expect(await errore(rpc(x, 'salva_articolo', [null, { codice: unico('NOPE'), descrizione: 'No' }, null], ['uuid', 'jsonb', 'timestamptz']))).toMatch(/non autorizzato/i);
      await x.end();
    }
  });
});

describe('Prezzo di vendita ai 10 centesimi (regola del database)', () => {
  test.each([[10.00, 10.00], [10.03, 10.00], [10.04, 10.00], [10.05, 10.10], [10.06, 10.10], [10.94, 10.90], [10.95, 11.00], [0.04, 0.00], [0.05, 0.10], [99.99, 100.00]])(
    'prezzo scritto %s → in etichetta %s', async (scritto, atteso) => {
      const id = await salvaArticolo(null, { codice: unico('PR'), descrizione: 'Prezzo', prezzo_vendita_ivato: scritto });
      const a = (await s.query('select prezzo_vendita_ivato from articoli where id = $1', [id])).rows[0];
      expect(Number(a.prezzo_vendita_ivato)).toBeCloseTo(atteso, 2);
    });

  test('anche cambiando il prezzo di un articolo esistente', async () => {
    const id = await salvaArticolo(null, { codice: unico('PR2'), descrizione: 'Prezzo', prezzo_vendita_ivato: 5 });
    await salvaArticolo(id, { prezzo_vendita_ivato: 12.03 });
    expect(Number((await s.query('select prezzo_vendita_ivato from articoli where id = $1', [id])).rows[0].prezzo_vendita_ivato)).toBe(12);
  });

  test('prezzi o costi negativi: rifiutati', async () => {
    expect(await errore(salvaArticolo(null, { codice: unico('NEG1'), descrizione: 'Negativo', prezzo_vendita_ivato: -5 }))).not.toBeNull();
    expect(await errore(salvaArticolo(null, { codice: unico('NEG2'), descrizione: 'Negativo', costo_netto: -1 }))).not.toBeNull();
    expect(await errore(salvaArticolo(null, { codice: unico('NEG3'), descrizione: 'Negativo', scorta_minima: -2 }))).not.toBeNull();
  });
});

describe('Ricerca articoli', () => {
  test('per codice esatto, per barcode, per parte della descrizione e a più parole', async () => {
    const cod = unico('RIC');
    const id = await salvaArticolo(null, { codice: cod, descrizione: 'Calice dorato grande' });
    const barcode = (await s.query('select barcode from articoli where id = $1', [id])).rows[0].barcode;
    const cerca = async (t) => (await s.query('select * from cerca_articoli($1, $2)', [t, 'cal-smm-roma'])).rows;
    expect((await cerca(cod.toLowerCase())).find(x => x.id === id)?.esatto).toBe(true);
    expect((await cerca(barcode)).find(x => x.id === id)?.esatto).toBe(true);
    expect((await cerca('dorato')).some(x => x.id === id)).toBe(true);
    expect((await cerca('calice grande')).some(x => x.id === id)).toBe(true);
    expect((await cerca('calice argento')).some(x => x.id === id)).toBe(false);
  });

  test('un articolo disattivato non compare nella ricerca né con la pistola', async () => {
    const a = await nuovoArticolo(s, { descrizione: 'Disattivato unico xyz', attivo: false });
    expect((await s.query('select * from cerca_articoli($1, $2)', [a.codice, 'cal-smm-roma'])).rows).toHaveLength(0);
    const el = await s.query('select * from articoli_elenco($1, $2)', ['cal-smm-roma', a.codice]);
    expect(el.rows).toHaveLength(0);
  });

  test('i caratteri speciali % e _ nella ricerca sono letti come testo, non come jolly', async () => {
    const a = await nuovoArticolo(s, { descrizione: 'Normale senza simboli' });
    const el = await s.query('select * from articoli_elenco($1, $2, null, null, null, null, null, null, null, $3, false, $4, true, 0, 500)', ['cal-smm-roma', '%', '', 'codice']);
    expect(el.rows.some(x => x.id === a.id)).toBe(false);
  });

  test('l\'elenco è paginato nel database e il totale resta quello giusto', async () => {
    const pref = unico('PAG');
    for (let i = 0; i < 7; i++) await nuovoArticolo(s, { codice: `${pref}-${i}`, descrizione: 'Pagina' });
    // articoli nuovi, in nessun elenco di sede: con "anche articoli di altre sedi" (p_anche_altre, database/62)
    const p1 = (await s.query('select * from articoli_elenco($1, $2, null, null, null, null, null, null, null, $3, false, $4, true, 0, 3, true)', ['cal-smm-roma', pref, '', 'codice'])).rows;
    const p3 = (await s.query('select * from articoli_elenco($1, $2, null, null, null, null, null, null, null, $3, false, $4, true, 6, 3, true)', ['cal-smm-roma', pref, '', 'codice'])).rows;
    expect(p1).toHaveLength(3);
    expect(Number(p1[0].totale)).toBe(7);
    expect(p3).toHaveLength(1);
  });
});
