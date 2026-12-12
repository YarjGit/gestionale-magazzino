// Inventario "Solo una parte" riaperto dall'amministratore (database/69 + 73): resta il segno della riapertura, lo modifica e lo
// riconferma solo un amministratore, e dopo "Salva e conferma di nuovo" torna Definitivo con la giacenza giusta.
// Solo database temporaneo o Supabase locale, solo dati inventati (utenti TINV-…@prova.test), tutto ripulito alla fine.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { utente, servizio, rpc, errore, nuovoArticolo, salva, carico, giacenza, giacenzaPerAnno, stato, SEDI, pulisciSede } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const SEDE = SEDI.pa, ALTRA = SEDI.ca, VECCHIA = SEDI.zu;
const ANNO = new Date().getFullYear();
const OPER = 'tinv-oper@prova.test', RESP = 'tinv-resp@prova.test';
let u, s, op, resp;

beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');
  u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl'));
  for (const sd of [SEDE, ALTRA, VECCHIA]) await pulisciSede(s, sd);
  // utenti che lavorano davvero in queste sedi (non amministratori)
  await s.query(`insert into utenti_autorizzati (email, nome, ruolo, ruoli, sedi, bloccato) values
    ($1, 'TINV Operatore', 'operatore', '{operatore}', $3, false), ($2, 'TINV Responsabile', 'operatore', '{responsabile_magazzino}', $3, false)
    on conflict (email) do update set ruoli = excluded.ruoli, sedi = excluded.sedi, bloccato = false`, [OPER, RESP, [SEDE, ALTRA]]);
  op = await utente(inject('dbUrl'), OPER); resp = await utente(inject('dbUrl'), RESP);
});
afterAll(async () => {
  for (const sd of [SEDE, ALTRA, VECCHIA]) await pulisciSede(s, sd);
  await op.end(); await resp.end();
  await s.query('delete from utenti_autorizzati where email in ($1, $2)', [OPER, RESP]);
  await u.end(); await s.end();
});

const riga = (a, contati, anno = ANNO) => ({ articolo_id: a.id, quantita: 0, quantita_contata: contati, anno_acquisto: anno, prezzo: 5, etichette: 0 });
const salvaInv = (c, sede, righe, id = null) => salva(c, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: 'Solo una parte' }, righe, id);
const conferma = (id, c = u) => rpc(c, 'conferma_inventario', [id], ['bigint']);
const riapri = (id, c = u) => rpc(c, 'riapri_inventario', [id], ['bigint']);
const segno = async (id) => (await s.query('select riaperto_il is not null as riaperto, riaperto_da from movimenti where id = $1', [id])).rows[0];

describe('Inventario "Solo una parte" riaperto (database/73)', () => {
  let a, b, vetro, id;

  test('confermato da un responsabile: ancora nessun segno di riapertura', async () => {
    [a, b, vetro] = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s, { descrizione: 'TINV vetro rosso santissimo' })];
    await carico(u, SEDE, a.id, 10, {}, { anno_acquisto: 2020 }); await carico(u, SEDE, b.id, 4); await carico(u, SEDE, vetro.id, 6);
    id = await salvaInv(op, SEDE, [riga(a, 8, 2020), riga(b, 4)]);
    await conferma(id, resp);                                           // un inventario normale lo conferma anche il responsabile
    expect(await stato(s, id)).toBe('Definitivo');
    expect(await segno(id)).toEqual({ riaperto: false, riaperto_da: null });
    expect([await giacenza(s, SEDE, a.id), await giacenza(s, SEDE, b.id), await giacenza(s, SEDE, vetro.id)]).toEqual([8, 4, 6]);
  });

  test('riaprire: solo l\'amministratore; resta il segno di chi e quando', async () => {
    expect(await errore(riapri(id, op))).toMatch(/Solo l'amministratore/);
    expect(await errore(riapri(id, resp))).toMatch(/Solo l'amministratore/);
    await riapri(id);
    expect(await stato(s, id)).toBe('Provvisorio');
    expect(await segno(id)).toEqual({ riaperto: true, riaperto_da: 'admin@prova.test' });
    expect([await giacenza(s, SEDE, a.id), await giacenza(s, SEDE, vetro.id)]).toEqual([10, 6]);   // come prima dell'inventario
  });

  test('riaperto: chi non è amministratore non lo modifica, non lo conferma, non lo annulla e non lo elimina (anche scrivendo nelle tabelle)', async () => {
    const solo = /SOLO_AMMINISTRATORE/;
    expect(await errore(salvaInv(op, SEDE, [riga(a, 8, 2020), riga(b, 4), riga(vetro, 6)], id))).toMatch(solo);
    expect(await errore(salvaInv(resp, SEDE, [riga(a, 8, 2020), riga(b, 4), riga(vetro, 6)], id))).toMatch(solo);
    expect(await errore(conferma(id, resp))).toMatch(solo);
    expect(await errore(rpc(resp, 'annulla_movimento', [id], ['bigint']))).not.toBeNull();
    expect(await errore(op.query(`update movimenti set stato = 'Annullato' where id = $1`, [id]))).toMatch(solo);
    expect(await errore(op.query('insert into movimenti_righe (movimento_id, articolo_id, quantita, quantita_contata, anno_acquisto, prezzo) values ($1, $2, 0, 1, $3, 1)', [id, vetro.id, ANNO]))).toMatch(solo);
    expect(await errore(op.query('update movimenti_righe set quantita_contata = 99 where movimento_id = $1', [id]))).toMatch(solo);
    expect(await errore(op.query('delete from movimenti_righe where movimento_id = $1', [id]))).toMatch(solo);
    expect(await errore(op.query('delete from movimenti where id = $1', [id]))).toMatch(solo);
    // niente è cambiato
    expect(await stato(s, id)).toBe('Provvisorio');
    expect((await s.query('select count(*)::int n from movimenti_righe where movimento_id = $1', [id])).rows[0].n).toBe(2);
  });

  test('l\'amministratore aggiunge "vetro rosso santissimo", salva e conferma di nuovo: torna Definitivo con la giacenza contata', async () => {
    // "💾 Salva e conferma di nuovo" della pagina = salva le righe, poi conferma_inventario
    await salvaInv(u, SEDE, [riga(a, 8, 2020), riga(b, 4), riga(vetro, 5)], id);
    expect(await stato(s, id)).toBe('Provvisorio');
    await conferma(id);
    expect(await stato(s, id)).toBe('Definitivo');
    expect([await giacenza(s, SEDE, a.id), await giacenza(s, SEDE, b.id), await giacenza(s, SEDE, vetro.id)]).toEqual([8, 4, 5]);
    expect(await giacenzaPerAnno(s, SEDE, a.id)).toEqual({ 2020: 8 });
    // confermato: la sede lavora di nuovo e le regole normali tornano valide
    await carico(op, SEDE, b.id, 1);
    expect(await giacenza(s, SEDE, b.id)).toBe(5);
  });

  test('le altre sedi e gli inventari normali non cambiano: il responsabile conferma ancora i suoi', async () => {
    const c = await nuovoArticolo(s);
    await carico(resp, ALTRA, c.id, 3);
    const altro = await salvaInv(op, ALTRA, [riga(c, 2)]);
    await salvaInv(op, ALTRA, [riga(c, 1)], altro);                    // bozza normale: la modifica anche l'operatore
    await conferma(altro, resp);
    expect(await stato(s, altro)).toBe('Definitivo');
    expect(await giacenza(s, ALTRA, c.id)).toBe(1);
    expect(await giacenza(s, SEDE, c.id)).toBe(0);
  });

  test('inventario già riaperto prima del 73 (senza segno): il file lo riconosce dal registro delle attività', async () => {
    const d = await nuovoArticolo(s);
    await carico(u, VECCHIA, d.id, 2);
    const vecchio = await salvaInv(u, VECCHIA, [riga(d, 2)]);
    await conferma(vecchio);
    await riapri(vecchio);
    await s.query('update movimenti set riaperto_il = null, riaperto_da = null where id = $1', [vecchio]);   // com'era col solo 69
    expect(await segno(vecchio)).toEqual({ riaperto: false, riaperto_da: null });
    await s.query(fs.readFileSync(path.resolve(qui, '../../database/73-inventario-riaperto-solo-amministratore.sql'), 'utf8'));
    expect((await segno(vecchio)).riaperto).toBe(true);
    expect(await errore(conferma(vecchio, resp))).not.toBeNull();
    await conferma(vecchio);
    expect(await stato(s, vecchio)).toBe('Definitivo');
  });
});
