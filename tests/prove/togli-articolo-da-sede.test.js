// Togliere un articolo dall'elenco di una sede (database/61-togli-articolo-da-sede.sql, deciso dall'utente il 10/12/2026):
// esce solo da quella sede; sparisce del tutto se non è più di nessuna sede, non ha movimenti e non è un pezzo di un montato;
// bloccato con giacenza nella sede o con un trasferimento in arrivo. Solo database temporaneo o Supabase locale.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, salva, carico, nuovoArticolo, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const { smm: SMM, mc: MC } = SEDI;
let u, s, estraneo;
beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');
  u = await utente(inject('dbUrl'), 'admin@prova.test');
  s = await servizio(inject('dbUrl'));
  estraneo = await utente(inject('dbUrl'), 'estraneo@prova.test');
});
afterAll(async () => { await u.end(); await s.end(); await estraneo.end(); });

const togli = (c, a, sede) => rpc(c, 'togli_articolo_da_sede', [a, sede], ['uuid', 'text']);
const sedi = async (a) => (await s.query('select sede_id from articoli_sedi where articolo_id = $1 order by sede_id', [a])).rows.map((r) => r.sede_id);
const esiste = async (a) => (await s.query('select 1 from articoli where id = $1', [a])).rowCount === 1;

describe('Togli articolo da una sede', () => {
  test('esce solo dalla sede; senza altre sedi e senza movimenti sparisce del tutto', async () => {
    const a = await nuovoArticolo(s);
    await s.query('insert into articoli_sedi (articolo_id, sede_id) values ($1, $2), ($1, $3)', [a.id, SMM, MC]);
    expect(await togli(u, a.id, SMM)).toBe('tolto');
    expect(await sedi(a.id)).toEqual([MC]);
    expect(await esiste(a.id)).toBe(true);
    expect(await togli(u, a.id, MC)).toBe('cancellato');
    expect(await esiste(a.id)).toBe(false);
  });

  test('con giacenza nella sede è bloccato; a giacenza zero esce ma resta nell\'anagrafica (ha movimenti)', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, SMM, a.id, 3);
    expect(await errore(togli(u, a.id, SMM))).toMatch(/GIACENZA_PRESENTE/);
    await salva(u, { tipo: 'diminuzione_giacenza', sede_id: SMM, motivo: 'Rotto' }, [{ articolo_id: a.id, quantita: 3 }]);
    expect(await togli(u, a.id, SMM)).toBe('tolto');
    expect(await sedi(a.id)).toEqual([]);
    expect(await esiste(a.id)).toBe(true);
  });

  test('con un trasferimento in arrivo alla sede è bloccato', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 4);
    await s.query('insert into articoli_sedi (articolo_id, sede_id) values ($1, $2) on conflict do nothing', [a.id, SMM]);
    await salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: a.id, quantita: 2 }]);
    expect(await errore(togli(u, a.id, SMM))).toMatch(/IN_ARRIVO/);
  });

  test('pezzo di un articolo montato: esce dalla sede ma non sparisce; chi non è autorizzato è rifiutato', async () => {
    const pezzo = await nuovoArticolo(s);
    await nuovoArticolo(s, { componenti: JSON.stringify([{ articolo_id: pezzo.id, quantita: 1 }]) });
    await s.query('insert into articoli_sedi (articolo_id, sede_id) values ($1, $2)', [pezzo.id, MC]);
    expect(await errore(togli(estraneo, pezzo.id, MC))).toMatch(/NON_AUTORIZZATO/);
    expect(await togli(u, pezzo.id, MC)).toBe('tolto');
    expect(await esiste(pezzo.id)).toBe(true);
  });
});
