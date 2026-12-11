// "Articoli non inventariati finora" (database/67): quali articoli dell'elenco della sede nessun inventario ha ancora contato.
// Solo database temporaneo o Supabase locale, solo dati inventati.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, nuovoArticolo, salva, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

let u, s;
beforeAll(async () => { soloLocale(inject('dbUrl'), 'database delle prove'); u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
afterAll(async () => { await u.end(); await s.end(); });

const elenco = async (sede, ids) => { for (const id of ids) await s.query('insert into articoli_sedi (articolo_id, sede_id) values ($1,$2) on conflict do nothing', [id, sede]); };
const non = async (sede, contati = [], cerca = null, da = null, a = null) =>
  (await u.query('select id, codice, barcode, totale from articoli_non_inventariati($1, $2::uuid[], $3, $4, $5, 0, 500)', [sede, contati, cerca, da, a])).rows;
const bozza = (sede, righe, tutto) => salva(u, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: tutto ? 'Tutto il magazzino' : 'Solo una parte' },
  righe.map((a) => ({ articolo_id: a.id, quantita: 0, quantita_contata: 1, prezzo: 5 })));

describe('Articoli non inventariati finora', () => {
  test('parte dall\'elenco della sede; i contati della pagina (anche non salvati) escono; l\'inventario confermato "solo una parte" toglie solo i suoi', async () => {
    const sede = SEDI.fi;
    await s.query('delete from articoli_sedi where sede_id = $1', [sede]);
    await s.query(`update movimenti set stato = 'Annullato' where sede_id = $1 and tipo = 'riallineamento' and stato = 'Provvisorio'`, [sede]);
    const A = [await nuovoArticolo(s, { codice: 'NIF-A' + Date.now() }), await nuovoArticolo(s, { codice: 'NIF-B' + Date.now() }), await nuovoArticolo(s, { codice: 'NIF-C' + Date.now() })];
    await elenco(sede, A.map((a) => a.id));
    expect((await non(sede)).map((r) => r.id).sort()).toEqual(A.map((a) => a.id).sort());
    expect((await non(sede, [A[0].id])).length).toBe(2);                              // A contato nella pagina, non ancora salvato
    const id = await bozza(sede, [A[0]], false);
    expect((await non(sede)).length).toBe(3);                                          // provvisorio: non conta ancora
    await rpc(u, 'conferma_inventario', [id], ['bigint']);
    const dopo = await non(sede);
    expect(dopo.map((r) => r.id).sort()).toEqual([A[1].id, A[2].id].sort());          // confermato: A non c'è più
    expect(dopo[0].totale).toBe('2');
  });

  test('"Tutto il magazzino" confermato: tutti gli articoli dell\'elenco di quel momento sono inventariati; quelli aggiunti dopo no', async () => {
    const sede = SEDI.mi;
    await s.query('delete from articoli_sedi where sede_id = $1', [sede]);
    await s.query(`update movimenti set stato = 'Annullato' where sede_id = $1 and tipo = 'riallineamento' and stato = 'Provvisorio'`, [sede]);
    const [a, b] = [await nuovoArticolo(s), await nuovoArticolo(s)];
    await elenco(sede, [a.id, b.id]);
    const id = await bozza(sede, [a], true);
    await rpc(u, 'conferma_inventario', [id], ['bigint']);
    expect(await non(sede)).toEqual([]);
    const c = await nuovoArticolo(s);
    await new Promise((r) => setTimeout(r, 20));
    await elenco(sede, [c.id]);
    expect((await non(sede)).map((r) => r.id)).toEqual([c.id]);
  });

  test('inventario annullato non conta; ricerca per codice, per intervallo e per barcode della sede', async () => {
    const sede = SEDI.pa;
    await s.query('delete from articoli_sedi where sede_id = $1', [sede]);
    await s.query(`update movimenti set stato = 'Annullato' where sede_id = $1 and tipo = 'riallineamento' and stato = 'Provvisorio'`, [sede]);
    const t = 'NIQ' + Date.now();
    const [a, b] = [await nuovoArticolo(s, { codice: t + '-A1', descrizione: 'CALICE prova' }), await nuovoArticolo(s, { codice: t + '-B1', descrizione: 'PIVIALE prova' })];
    await elenco(sede, [a.id, b.id]);
    await s.query('insert into barcode_per_sede (articolo_id, sede_id, barcode, principale) values ($1,$2,$3,true)', [b.id, sede, '9770009998887']);
    const id = await bozza(sede, [a], false);
    await s.query(`update movimenti set stato = 'Annullato' where id = $1`, [id]);
    expect((await non(sede)).length).toBe(2);
    expect((await non(sede, [], 'calice')).map((r) => r.id)).toEqual([a.id]);
    expect((await non(sede, [], null, t + '-B', t + '-B')).map((r) => r.id)).toEqual([b.id]);
    const perBc = await non(sede, [], '9770009998887');
    expect(perBc.map((r) => r.id)).toEqual([b.id]);
    expect(perBc[0].barcode).toBe('9770009998887');
  });
});
