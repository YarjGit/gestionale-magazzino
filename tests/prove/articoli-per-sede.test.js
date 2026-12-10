// Articoli per sede (database/56-articoli-per-sede.sql, deciso dall'utente il 10/12/2026): ogni sede ha il suo elenco di articoli,
// ordinando al Magazzino Centrale si vedono tutti gli articoli del suo elenco qualunque sia il fornitore; un articolo entra da solo
// nell'elenco quando la sede lo carica/vende/… o riceve un trasferimento; ordinarlo a un'altra sede non basta.
// Solo database temporaneo o Supabase locale.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, salva, carico, nuovoArticolo, nuovoFornitore, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const { smm: SMM, mc: MC, fi: FI } = SEDI;
let u, s, fornMC;
beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');
  u = await utente(inject('dbUrl'), 'admin@prova.test');
  s = await servizio(inject('dbUrl'));
  const r = (await s.query('select id from fornitori where sede_collegata = $1 limit 1', [MC])).rows[0];
  fornMC = r ? r.id : await nuovoFornitore(s, { sede_collegata: MC });
});
afterAll(async () => { await u.end(); await s.end(); });

const sedi = async (articolo) => (await s.query('select sede_id from articoli_sedi where articolo_id = $1 order by sede_id', [articolo])).rows.map((r) => r.sede_id);
const nellElenco = async (sede, articolo) => (await u.query('select 1 from articoli_sedi where sede_id = $1 and articolo_id = $2', [sede, articolo])).rowCount === 1;
/** ricerca della scheda ordine: chi ordina, a quale fornitore, solo articoli del fornitore, sede a cui si ordina */
const cercaOrdine = async (testo, fornitore, sedeAltra) =>
  (await u.query('select id, altro_fornitore from cerca_articoli($1, $2, $3, true, $4)', [testo, SMM, fornitore, sedeAltra])).rows;

describe('Elenco di articoli per sede', () => {
  test('un articolo nuovo non è di nessuna sede; caricato da una sede entra solo nel suo elenco', async () => {
    const a = await nuovoArticolo(s);
    expect(await sedi(a.id)).toEqual([]);
    await carico(u, MC, a.id, 5);
    expect(await sedi(a.id)).toEqual([MC]);
  });

  test('ordinare al Magazzino Centrale non lo mette nell\'elenco di chi ordina; riceverlo sì', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 6);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: a.id, quantita: 2, quantita_ordinata: 2 }]);
    expect(await nellElenco(SMM, a.id)).toBe(false);
    const rOrd = (await s.query('select id from movimenti_righe where movimento_id = $1', [ord])).rows[0].id;
    const tr = await salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: a.id, quantita: 2, ordine_riga_id: rOrd }]);
    expect(await nellElenco(SMM, a.id)).toBe(false);          // in viaggio: non ancora
    await rpc(u, 'conferma_ricezione', [tr], ['bigint']);
    expect(await sedi(a.id)).toEqual([SMM, MC].sort());
  });

  test('ordinando al Magazzino Centrale si trovano tutti gli articoli del suo elenco, qualunque fornitore; gli altri no', async () => {
    const esterno = await nuovoFornitore(s);
    const delCentrale = await nuovoArticolo(s, { fornitore_id: esterno, descrizione: 'Stola del centrale con fornitore esterno' });
    const nonDelCentrale = await nuovoArticolo(s, { fornitore_id: esterno, descrizione: 'Stola di un\'altra sede' });
    await rpc(u, 'articolo_in_sede', [delCentrale.id, MC], ['uuid', 'text']);
    await rpc(u, 'articolo_in_sede', [nonDelCentrale.id, FI], ['uuid', 'text']);
    const trovati = await cercaOrdine('stola', fornMC, MC);
    expect(trovati.find((r) => r.id === delCentrale.id)).toMatchObject({ altro_fornitore: false });
    expect(trovati.some((r) => r.id === nonDelCentrale.id)).toBe(false);
    // anche senza giacenza al Centrale (dopo l'azzeramento delle giacenze)
    expect((await s.query('select count(*)::int n from giacenze where sede_id = $1 and articolo_id = $2', [MC, delCentrale.id])).rows[0].n).toBe(0);
  });

  test('vendita, aumento e inventario mettono l\'articolo nell\'elenco della sede', async () => {
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await salva(u, { tipo: 'aumento_giacenza', sede_id: FI, anno_acquisto: 2026 }, [{ articolo_id: a.id, quantita: 3 }]);
    expect(await sedi(a.id)).toEqual([FI]);
    await rpc(u, 'articolo_in_sede', [b.id, FI], ['uuid', 'text']);
    expect(await nellElenco(FI, b.id)).toBe(true);
    expect(await nellElenco(SMM, b.id)).toBe(false);
  });

  test('articolo_in_sede: si può ripetere senza doppioni; non autorizzati respinti; cancellando l\'articolo sparisce dagli elenchi', async () => {
    const a = await nuovoArticolo(s);
    await rpc(u, 'articolo_in_sede', [a.id, SMM], ['uuid', 'text']);
    await rpc(u, 'articolo_in_sede', [a.id, SMM], ['uuid', 'text']);
    expect(await sedi(a.id)).toEqual([SMM]);
    const estraneo = await utente(inject('dbUrl'), 'estraneo@prova.test');
    expect(await errore(rpc(estraneo, 'articolo_in_sede', [a.id, MC], ['uuid', 'text']))).toMatch(/NON_AUTORIZZATO|permesso|permission|policy/i);
    await estraneo.end();
    await s.query('delete from articoli where id = $1', [a.id]);
    expect((await s.query('select count(*)::int n from articoli_sedi where articolo_id = $1', [a.id])).rows[0].n).toBe(0);
  });
});
