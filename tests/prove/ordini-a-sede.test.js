// Ordini a una sede (database/53, 09/12/2026): ordinando al Magazzino Centrale si vedono subito tutti i suoi articoli,
// anche quelli che in anagrafica hanno un fornitore esterno, senza "anche articoli di altri fornitori".
// Gli ordini a fornitori esterni restano come prima; fornitore dell'articolo, giacenze e inevasi non cambiano.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, unico, nuovoArticolo, nuovoFornitore, salva, carico, giacenza, giacenzaAttesa, SEDI } from '../support/helpers.js';

const SMM = SEDI.smm, MC = SEDI.mc, FI = SEDI.fi;
let u, s, fornMC, fornEst, parola, X, Y, Z, W;
beforeAll(async () => {
  u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl'));
  fornMC = await nuovoFornitore(s, { ragione_sociale: 'MAGAZZINO CENTRALE (prova ordini a sede)', sede_collegata: MC });
  fornEst = await nuovoFornitore(s, { ragione_sociale: 'Fornitore esterno (prova ordini a sede)' });
  parola = unico('OAS').toLowerCase();
  const art = (nome, forn) => nuovoArticolo(s, { descrizione: `${parola} ${nome}`, fornitore_id: forn });
  X = await art('esterno presente in MC', fornEst);       // fornitore esterno, ma il Magazzino Centrale ce l'ha
  Y = await art('del Magazzino Centrale', fornMC);         // fornitore = Magazzino Centrale, mai movimentato
  Z = await art('esterno mai visto in MC', fornEst);       // fornitore esterno, il Magazzino Centrale non l'ha mai avuto
  W = await art('esterno finito in MC', fornEst);          // il Magazzino Centrale l'ha avuto, ora a zero
  await carico(u, MC, X.id, 5);
  await carico(u, MC, W.id, 2);
  await salva(u, { tipo: 'diminuzione_giacenza', sede_id: MC, motivo: 'Rotta' }, [{ articolo_id: W.id, quantita: 2 }]);
});
afterAll(async () => { await u.end(); await s.end(); });

const cerca = async (sede, forn, solo, sedeAltra) => (await u.query(
  `select id, altro_fornitore, giacenza_altra from cerca_articoli($1, $2, $3::uuid, $4, $5, 50)`, [parola, sede, forn, solo, sedeAltra])).rows;
const ids = righe => righe.map(r => r.id).sort();

describe('Ricerca nella scheda ordine', () => {
  test.each([SMM, FI])('ordine al Magazzino Centrale dalla sede %s: tutti gli articoli del Centrale, senza avviso "altro fornitore"', async (sede) => {
    const r = await cerca(sede, fornMC, true, MC);
    expect(ids(r)).toEqual([X.id, Y.id, W.id].sort());
    expect(r.every(x => x.altro_fornitore === false)).toBe(true);
    expect(Number(r.find(x => x.id === X.id).giacenza_altra)).toBe(5);    // accanto si vede quanti ne ha il Centrale
  });

  test('con "anche articoli di altri fornitori": compare anche Z, segnato come altro fornitore', async () => {
    const r = await cerca(SMM, fornMC, false, MC);
    expect(ids(r)).toEqual([X.id, Y.id, Z.id, W.id].sort());
    expect(r.find(x => x.id === Z.id).altro_fornitore).toBe(true);
    expect(r.filter(x => x.id !== Z.id).every(x => x.altro_fornitore === false)).toBe(true);
  });

  test('ordine a un fornitore esterno: come prima, solo i suoi articoli (gli articoli del Centrale non entrano)', async () => {
    const r = await cerca(SMM, fornEst, true, null);
    expect(ids(r)).toEqual([X.id, Z.id, W.id].sort());
    expect(r.every(x => x.altro_fornitore === false)).toBe(true);
    const tutti = await cerca(SMM, fornEst, false, null);
    expect(tutti.find(x => x.id === Y.id).altro_fornitore).toBe(true);
  });

  test('ricerche senza fornitore (vendite, trasferimenti, etichette, inventario): invariate', async () => {
    expect(ids(await cerca(SMM, null, false, null))).toEqual([X.id, Y.id, Z.id, W.id].sort());
  });
});

describe('Ordine al Centrale con un articolo di fornitore esterno: fornitore, giacenze e inevasi giusti', () => {
  test('ordine SMM → MC di X, preparato in parte e ricevuto', async () => {
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: X.id, quantita: 3 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [ord])).rows[0].id;
    const inev = async () => (await s.query('select sede_richiedente, sede_fornitrice, residuo from inevasi where ordine_riga_id = $1', [riga])).rows[0];
    expect(await inev()).toMatchObject({ sede_richiedente: SMM, sede_fornitrice: MC });
    expect(Number((await inev()).residuo)).toBe(3);
    // l'ordine non muove la merce
    expect(await giacenza(s, MC, X.id)).toBe(5);
    expect(await giacenza(s, SMM, X.id)).toBe(0);
    // il Centrale manda 2 pezzi
    const t = await salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: X.id, quantita: 2, ordine_riga_id: riga }]);
    expect(Number((await inev()).residuo)).toBe(1);
    expect(await giacenza(s, MC, X.id)).toBe(3);
    await rpc(u, 'conferma_ricezione', [t], ['bigint']);
    expect(await giacenza(s, SMM, X.id)).toBe(2);
    for (const sd of [MC, SMM]) expect(await giacenza(s, sd, X.id)).toBeCloseTo(await giacenzaAttesa(s, sd, X.id), 2);
    // il fornitore dell'articolo resta quello esterno; quello dell'ordine resta il Centrale
    expect((await s.query('select fornitore_id from articoli where id = $1', [X.id])).rows[0].fornitore_id).toBe(fornEst);
    expect((await s.query('select fornitore_id from movimenti where id = $1', [ord])).rows[0].fornitore_id).toBe(fornMC);
  });
});
