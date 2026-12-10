// Collaudo del 10/12/2026: articoli per sede (database/56, 61, 62) e fornitori per sede (database/23) insieme ai flussi principali.
// Solo database temporaneo o Supabase locale (REGOLA ZERO), solo dati di prova creati qui.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, salva, carico, vendita, giacenza, nuovoArticolo, nuovoFornitore, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const { smm: SMM, mc: MC, fi: FI } = SEDI;
let u, s, estraneo, fornMC;
beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');
  u = await utente(inject('dbUrl'), 'admin@prova.test');
  s = await servizio(inject('dbUrl'));
  estraneo = await utente(inject('dbUrl'), 'estraneo@prova.test');
  const r = (await s.query('select id from fornitori where sede_collegata = $1 limit 1', [MC])).rows[0];
  fornMC = r ? r.id : await nuovoFornitore(s, { sede_collegata: MC });
});
afterAll(async () => { await u.end(); await s.end(); await estraneo.end(); });

const nellElenco = async (sede, a) => (await s.query('select 1 from articoli_sedi where sede_id = $1 and articolo_id = $2', [sede, a])).rowCount === 1;
const elencoPagina = async (sede, testo, altre = false) =>
  (await u.query('select codice from articoli_elenco(p_sede => $1, p_cerca => $2, p_quanti => 500, p_anche_altre => $3)', [sede, testo, altre])).rows.map((r) => r.codice);
const cerca = async (testo, sede, fornitore = null, soloForn = false, sedeAltra = null) =>
  (await u.query('select codice, altro_fornitore from cerca_articoli($1, $2, $3, $4, $5)', [testo, sede, fornitore, soloForn, sedeAltra])).rows;

describe('Articoli per sede: niente effetti sulle altre sedi', () => {
  test('carico al Centrale: elenco e giacenza solo del Centrale; SMM non lo vede né lo ha in giacenza', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 7);
    expect(await nellElenco(MC, a.id)).toBe(true);
    expect(await nellElenco(SMM, a.id)).toBe(false);
    expect(await giacenza(u, MC, a.id)).toBe(7);
    expect(await giacenza(u, SMM, a.id)).toBe(0);
    expect(await elencoPagina(SMM, a.codice)).toEqual([]);
    expect(await elencoPagina(MC, a.codice)).toEqual([a.codice]);
  });

  test('SMM non può vendere un articolo che non ha: la vendita è rifiutata e l\'articolo NON entra nel suo elenco', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 3);
    const e = await errore(vendita(u, SMM, [{ articolo_id: a.id, quantita: 1 }]));
    expect(e).toBeTruthy();
    expect(await nellElenco(SMM, a.id)).toBe(false);
    expect(await giacenza(u, MC, a.id)).toBe(3);
  });

  test('trasferimento Centrale → SMM: fino alla conferma del ricevuto SMM non lo ha (né elenco né giacenza), poi sì', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 5);
    const tr = await salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: a.id, quantita: 2 }]);
    expect(await giacenza(u, MC, a.id)).toBe(3);
    expect(await giacenza(u, SMM, a.id)).toBe(0);
    expect(await nellElenco(SMM, a.id)).toBe(false);
    await rpc(u, 'conferma_ricezione', [tr], ['bigint']);
    expect(await giacenza(u, SMM, a.id)).toBe(2);
    expect(await nellElenco(SMM, a.id)).toBe(true);
    expect(await nellElenco(FI, a.id)).toBe(false);
  });

  test('eliminato da SMM e poi ricaricato da SMM: rientra da solo nel suo elenco', async () => {
    const a = await nuovoArticolo(s);
    await s.query('insert into articoli_sedi (articolo_id, sede_id) values ($1, $2)', [a.id, SMM]);
    expect(await rpc(u, 'togli_articolo_da_sede', [a.id, SMM], ['uuid', 'text'])).toBe('cancellato');
    const b = await nuovoArticolo(s);
    await s.query('insert into articoli_sedi (articolo_id, sede_id) values ($1, $2), ($1, $3)', [b.id, SMM, MC]);
    expect(await rpc(u, 'togli_articolo_da_sede', [b.id, SMM], ['uuid', 'text'])).toBe('tolto');
    await carico(u, SMM, b.id, 1);
    expect(await nellElenco(SMM, b.id)).toBe(true);
  });

  test('articolo disattivato: non compare nella pagina Articoli anche se è nell\'elenco della sede', async () => {
    const a = await nuovoArticolo(s, { attivo: false });
    await s.query('insert into articoli_sedi (articolo_id, sede_id) values ($1, $2)', [a.id, SMM]);
    expect(await elencoPagina(SMM, a.codice)).toEqual([]);
  });

  test('ordine SMM → Centrale: si trova ogni articolo dell\'elenco del Centrale, qualunque fornitore; non quelli di un\'altra sede', async () => {
    const fEst = await nuovoFornitore(s, { ragione_sociale: 'Fornitore esterno collaudo' });
    const delCentrale = await nuovoArticolo(s, { descrizione: 'Casula collaudo centrale', fornitore_id: fEst });
    const diFirenze = await nuovoArticolo(s, { descrizione: 'Casula collaudo firenze', fornitore_id: fEst });
    await s.query('insert into articoli_sedi (articolo_id, sede_id) values ($1, $2), ($3, $4)', [delCentrale.id, MC, diFirenze.id, FI]);
    const r = await cerca('casula collaudo', SMM, fornMC, true, MC);
    expect(r.map((x) => x.codice)).toEqual([delCentrale.codice]);
    expect(r[0].altro_fornitore).toBe(false);
  });

  test('chi non è autorizzato non vede gli elenchi delle sedi né i fornitori delle sedi', async () => {
    expect((await estraneo.query('select count(*)::int n from articoli_sedi')).rows[0].n).toBe(0);
    expect((await estraneo.query('select count(*)::int n from fornitori_sedi')).rows[0].n).toBe(0);
    expect(await errore(rpc(estraneo, 'articolo_in_sede', ['00000000-0000-4000-a000-000000000000', SMM], ['uuid', 'text']))).toMatch(/NON_AUTORIZZATO/);
  });
});

describe('Fornitori per sede', () => {
  test('lo stesso fornitore non si collega due volte alla stessa sede; può essere di più sedi', async () => {
    const f = await nuovoFornitore(s);
    await u.query('insert into fornitori_sedi (fornitore_id, sede_id) values ($1, $2), ($1, $3)', [f, SMM, MC]);
    expect(await errore(u.query('insert into fornitori_sedi (fornitore_id, sede_id) values ($1, $2)', [f, SMM]))).toMatch(/duplicate key|unique/i);
    expect((await s.query('select count(*)::int n from fornitori_sedi where fornitore_id = $1', [f])).rows[0].n).toBe(2);
  });

  test('cancellando un fornitore senza articoli né movimenti spariscono anche i suoi collegamenti alle sedi', async () => {
    const f = await nuovoFornitore(s);
    await s.query('insert into fornitori_sedi (fornitore_id, sede_id) values ($1, $2)', [f, SMM]);
    await s.query('delete from fornitori where id = $1', [f]);
    expect((await s.query('select count(*)::int n from fornitori_sedi where fornitore_id = $1', [f])).rows[0].n).toBe(0);
  });

  test('ordine e carico di SMM con un suo fornitore: giacenza solo a SMM, articolo nell\'elenco di SMM, non del Centrale', async () => {
    const f = await nuovoFornitore(s);
    await s.query('insert into fornitori_sedi (fornitore_id, sede_id) values ($1, $2)', [f, SMM]);
    const a = await nuovoArticolo(s, { fornitore_id: f });
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: f }, [{ articolo_id: a.id, quantita: 4, quantita_ordinata: 4 }]);
    const rOrd = (await s.query('select id from movimenti_righe where movimento_id = $1', [ord])).rows[0].id;
    // come la scheda Carico da un ordine: salva_carico mette l'ordine Evaso
    await rpc(u, 'salva_carico', [null, { tipo: 'carico_fornitore', sede_id: SMM, stato: 'Definitivo', fornitore_id: f, ordine_collegato_id: ord },
      [{ articolo_id: a.id, quantita: 4, prezzo: 10, ordine_riga_id: rOrd }], [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
    expect(await giacenza(u, SMM, a.id)).toBe(4);
    expect(await giacenza(u, MC, a.id)).toBe(0);
    expect(await nellElenco(SMM, a.id)).toBe(true);
    expect(await nellElenco(MC, a.id)).toBe(false);
    expect((await s.query('select stato from movimenti where id = $1', [ord])).rows[0].stato).toBe('Evaso');
  });

  test('ordine di SMM a un fornitore esterno: la ricerca propone gli articoli di quel fornitore', async () => {
    const f = await nuovoFornitore(s);
    const a = await nuovoArticolo(s, { descrizione: 'Stola collaudo fornitore', fornitore_id: f });
    const r = await cerca('stola collaudo fornitore', SMM, f, true, null);
    expect(r.map((x) => x.codice)).toContain(a.codice);
  });
});
