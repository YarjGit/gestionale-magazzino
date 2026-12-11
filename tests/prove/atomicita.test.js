// "Tutto o niente": ogni funzione del database che scrive deve salvare tutto oppure niente.
// Per ogni operazione del gestionale (carichi, inventario, trasferimenti, vendite, ordini, clienti, aumento/diminuzione,
// articoli, fornitori, montaggio, annulli/eliminazioni…):
//   1) si scopre in quali tabelle scrive (prova dentro una transazione poi annullata);
//   2) si fa scoppiare un errore a metà (alla 1ª e all'ultima scrittura in ognuna di quelle tabelle) e anche al momento
//      del salvataggio finale (COMMIT), quando la funzione ha già fatto tutto il suo lavoro;
//   3) dopo ogni errore si confronta TUTTO il database (ogni tabella e le viste giacenze/inevasi) con la fotografia di prima:
//      deve essere identico, niente testate, righe, giacenze, inevasi o anagrafiche a metà;
//   4) alla fine l'operazione si fa davvero (senza errori) e si controlla che abbia fatto il suo lavoro.
// Gira sul PostgreSQL temporaneo (npm test) o sul Supabase LOCALE ($env:DB='locale'): MAI sul database vero.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { soloLocale } from '../support/sicurezza.js';
import { utente, servizio, rpc, errore, salva, carico, vendita, giacenza, giacenzaAttesa, nuovoArticolo, nuovoFornitore, nuovoCliente,
  unico, OGGI, SEDI, pulisciSede } from '../support/helpers.js';

const url = soloLocale(inject('dbUrl'), 'database delle prove');
const SMM = SEDI.smm, MC = SEDI.mc, FI = SEDI.fi;
const ANNO = new Date().getFullYear();
let s, u;
const R = { quando: new Date().toISOString(), database: process.env.DB === 'locale' ? 'Supabase locale (Docker)' : 'PostgreSQL temporaneo', operazioni: [] };

// ---------- "bomba": un errore che scoppia dentro la transazione, dove vogliamo noi ----------
// prova.bomba = 'tabella:N' → errore alla N-esima scrittura (insert/update/delete) in quella tabella;
// prova.bomba = 'fine'      → errore al COMMIT (vincolo differito), dopo che la funzione ha finito tutto;
// prova.bomba = 'conta'     → nessun errore, annota le scritture in _prova_scritture (si usa solo dentro una transazione annullata).
const INSTALLA = `
create table if not exists public._prova_scritture (tabella text);
grant all on public._prova_scritture to anon, authenticated, service_role;
create or replace function public._prova_bomba() returns trigger language plpgsql as $f$
declare b text := coalesce(current_setting('prova.bomba', true), ''); t text; n int; c int;
begin
  if b = '' or b = 'fine' then return null; end if;
  if b = 'conta' then insert into public._prova_scritture values (TG_TABLE_NAME); return null; end if;
  t := split_part(b, ':', 1); n := coalesce(nullif(split_part(b, ':', 2), '')::int, 1);
  if t <> TG_TABLE_NAME then return null; end if;
  c := coalesce(nullif(current_setting('prova.conta_' || TG_TABLE_NAME, true), '')::int, 0) + 1;
  perform set_config('prova.conta_' || TG_TABLE_NAME, c::text, true);
  if c >= n then raise exception 'BOMBA_PROVA: errore forzato alla scrittura n. % in %', c, TG_TABLE_NAME; end if;
  return null;
end $f$;
create or replace function public._prova_bomba_fine() returns trigger language plpgsql as $f$
begin
  if coalesce(current_setting('prova.bomba', true), '') = 'fine' then raise exception 'BOMBA_PROVA: errore forzato al COMMIT'; end if;
  return null;
end $f$;`;
let TABELLE = [];

async function installaBombe() {
  await s.query(INSTALLA);
  TABELLE = (await s.query(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'
    and table_name not like '\\_prova%' order by 1`)).rows.map(r => r.table_name);
  for (const t of TABELLE) {
    await s.query(`drop trigger if exists zzz_prova_bomba on public."${t}"; drop trigger if exists zzz_prova_bomba_fine on public."${t}";
      create trigger zzz_prova_bomba after insert or update or delete on public."${t}" for each row execute function public._prova_bomba();
      create constraint trigger zzz_prova_bomba_fine after insert or update or delete on public."${t}" deferrable initially deferred
        for each row execute function public._prova_bomba_fine();`);
  }
}
async function togliBombe() {
  for (const t of TABELLE) await s.query(`drop trigger if exists zzz_prova_bomba on public."${t}"; drop trigger if exists zzz_prova_bomba_fine on public."${t}";`);
  await s.query('drop function if exists public._prova_bomba() cascade; drop function if exists public._prova_bomba_fine() cascade; drop table if exists public._prova_scritture;');
}
const bomba = (valore) => u.query(`select set_config('prova.bomba', $1, false)`, [valore]);

/** Fotografia di tutto il database: per ogni tabella e per le viste giacenze/inevasi, numero di righe e impronta del contenuto. */
async function foto() {
  const nomi = (await s.query(`select table_name from information_schema.tables where table_schema = 'public' and table_name not like '\\_prova%' order by 1`)).rows.map(r => r.table_name);
  const f = {};
  for (const t of nomi) f[t] = (await s.query(`select count(*)::int n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') h from public."${t}" x`)).rows[0];
  return f;
}
const differenze = (a, b) => Object.keys({ ...a, ...b }).filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

/** Quante scritture fa l'operazione, tabella per tabella (transazione annullata: non resta niente). */
async function scritture(op) {
  await u.query('begin');
  try {
    await bomba('conta');
    await op();
    const r = (await u.query('select tabella, count(*)::int n from public._prova_scritture group by 1 order by 1')).rows;
    return Object.fromEntries(r.map(x => [x.tabella, x.n]));
  } finally { await u.query('rollback'); await bomba(''); }
}

/**
 * La prova "tutto o niente" di un'operazione.
 * op: () => Promise (UNA chiamata a una funzione del database, come fa la pagina); verifica: async (esito) => controlli dopo l'operazione vera.
 */
async function tuttoONiente(sezione, nome, op, verifica = async () => {}) {
  const voce = { sezione, nome, scrive_in: {}, errori_forzati: [], ok: true, note: [] };
  R.operazioni.push(voce);
  voce.scrive_in = await scritture(op);
  expect(Object.keys(voce.scrive_in).length, `${nome}: l'operazione non scrive niente?`).toBeGreaterThan(0);
  const punti = ['fine'];
  for (const [t, n] of Object.entries(voce.scrive_in)) { punti.push(`${t}:1`); if (n > 1) punti.push(`${t}:${n}`); }
  for (const p of punti) {
    const prima = await foto();
    await bomba(p);
    const e = await errore(op());
    await bomba('');
    const dopo = await foto();
    const diff = differenze(prima, dopo);
    const esito = { punto: p === 'fine' ? 'al COMMIT (tutto già fatto)' : `scrittura ${p.split(':')[1]} di ${p.split(':')[0]}`, errore: e ? e.slice(0, 90) : null, tabelle_cambiate: diff };
    voce.errori_forzati.push(esito);
    if (!e || !/BOMBA_PROVA/.test(e) || diff.length) voce.ok = false;
    expect(e, `${nome} – errore forzato ${p}: l'operazione doveva fallire`).toMatch(/BOMBA_PROVA/);
    expect(diff, `${nome} – errore forzato ${p}: dati rimasti a metà`).toEqual([]);
  }
  const esito = await op();
  await verifica(esito);
  return esito;
}
/** Errore "naturale" (giacenza insufficiente, quantità con la virgola, conflitto…): l'operazione è rifiutata e non resta niente. */
async function rifiutoPulito(sezione, nome, op, attesa) {
  const prima = await foto();
  const e = await errore(op());
  const diff = differenze(prima, await foto());
  R.operazioni.push({ sezione, nome, rifiutata_con: e ? e.slice(0, 120) : null, tabelle_cambiate: diff, ok: !!e && diff.length === 0 && (!attesa || attesa.test(e)) });
  expect(e, `${nome}: doveva essere rifiutata`).not.toBeNull();
  if (attesa) expect(e).toMatch(attesa);
  expect(diff, `${nome}: dati rimasti a metà`).toEqual([]);
}

const righe = (m) => s.query('select * from movimenti_righe where movimento_id = $1 order by id', [m]).then(r => r.rows);
const mov = (m) => s.query('select * from movimenti where id = $1', [m]).then(r => r.rows[0]);
const controllaGiacenze = async (sede, articoli) => { for (const a of articoli) expect(await giacenza(s, sede, a)).toBe(await giacenzaAttesa(s, sede, a)); };

beforeAll(async () => {
  s = await servizio(url);
  u = await utente(url, 'admin@prova.test');
  await togliBombe().catch(() => {});
  for (const sede of [SMM, MC, FI]) await pulisciSede(s, sede);
  await installaBombe();
});
afterAll(async () => {
  await bomba('').catch(() => {});
  await togliBombe();
  for (const sede of [SMM, MC, FI]) await pulisciSede(s, sede);
  fs.writeFileSync(new URL('../rapporto-atomicita.json', import.meta.url), JSON.stringify(R, null, 2));
  await u?.end(); await s?.end();
});

// =====================================================================================================================
describe('Carichi da fornitore', () => {
  test('carico di 3 articoli (uno nuovo per la sede): tutto o niente', async () => {
    const [a, b, c] = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s)];
    await tuttoONiente('Carichi', 'Carico da fornitore (3 righe)', () => salva(u, { tipo: 'carico_fornitore', sede_id: SMM, fornitore_id: null, causale: 'Atomicità' },
      [{ articolo_id: a.id, quantita: 5 }, { articolo_id: b.id, quantita: 3, anno_acquisto: 2024 }, { articolo_id: c.id, quantita: 2 }]),
    async (id) => {
      expect((await righe(id)).length).toBe(3);
      expect(await giacenza(s, SMM, a.id)).toBe(5);
      await controllaGiacenze(SMM, [a.id, b.id, c.id]);
    });
  });
  test('carico da un ordine (salva_carico mette anche l\'ordine Evaso): tutto o niente', async () => {
    const f = await nuovoFornitore(s), a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: f }, [{ articolo_id: a.id, quantita: 10 }, { articolo_id: b.id, quantita: 4 }]);
    const ro = await righe(ord);
    await tuttoONiente('Carichi', 'Carico da ordine a fornitore (salva_carico + ordine Evaso)', () => rpc(u, 'salva_carico', [null,
      { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: SMM, fornitore_id: f, ordine_collegato_id: ord, data_movimento: OGGI },
      [{ articolo_id: a.id, quantita: 6, prezzo: 10, ordine_riga_id: ro[0].id }, { articolo_id: b.id, quantita: 4, prezzo: 10, ordine_riga_id: ro[1].id }], [ord]],
      ['bigint', 'jsonb', 'jsonb', 'bigint[]']),
    async () => {
      expect((await mov(ord)).stato).toBe('Evaso');
      expect(await giacenza(s, SMM, a.id)).toBe(6);
      const inev = (await s.query('select coalesce(sum(residuo),0)::int n from inevasi_fornitori where ordine_riga_id = $1', [ro[0].id])).rows[0].n;
      expect(inev).toBe(4);
    });
  });
  test('carico con una quantità con la virgola alla 3ª riga: rifiutato, niente salvato', async () => {
    const [a, b, c] = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s)];
    await rifiutoPulito('Carichi', 'Carico con quantità 1,5 alla 3ª riga', () => salva(u, { tipo: 'carico_fornitore', sede_id: SMM },
      [{ articolo_id: a.id, quantita: 5 }, { articolo_id: b.id, quantita: 3 }, { articolo_id: c.id, quantita: 1.5 }]), /QUANTITA_DECIMALE|intere|decimal/i);
  });
});

// =====================================================================================================================
describe('Inventario (sede CAL Firenze, così non blocca le altre prove)', () => {
  let a, b, c, d, inv;
  beforeAll(async () => {
    [a, b, c, d] = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s)];
    await carico(u, FI, a.id, 10, {}, { anno_acquisto: 2023 });
    await carico(u, FI, b.id, 4);
    await carico(u, FI, c.id, 7);   // non sparato: va a zero (Tutto il magazzino)
    await carico(u, FI, d.id, 3);   // non sparato ma "Lascia"
  });
  const rigaInv = (art, contati, anno = ANNO) => ({ articolo_id: art.id, quantita: 0, quantita_contata: contati, anno_acquisto: anno, prezzo: 5, etichette: 0 });
  test('apertura (primo salvataggio dell\'inventario in corso): tutto o niente', async () => {
    inv = await tuttoONiente('Inventario', 'Apertura inventario "Tutto il magazzino" (primo salvataggio)', () => salva(u,
      { tipo: 'riallineamento', sede_id: FI, stato: 'Provvisorio', motivo: 'Tutto il magazzino' }, [rigaInv(a, 8, 2023), rigaInv(b, 2)]),
    async (id) => { expect((await mov(id)).stato).toBe('Provvisorio'); expect(await giacenza(s, FI, a.id)).toBe(10); });
  });
  test('conteggio (nuovi pezzi sparati e salvati sullo stesso inventario): tutto o niente, i conteggi già salvati restano', async () => {
    await tuttoONiente('Inventario', 'Conteggio: risalvataggio con altri articoli e anni', () => salva(u,
      { tipo: 'riallineamento', sede_id: FI, stato: 'Provvisorio', motivo: 'Tutto il magazzino' },
      [rigaInv(a, 8, 2023), rigaInv(a, 1), rigaInv(b, 5), { articolo_id: d.id, quantita: 0, azione: 'lascia', prezzo: 5, etichette: 0 }], inv),
    async () => { expect((await righe(inv)).length).toBe(4); expect(await giacenza(s, FI, b.id)).toBe(4); });
  });
  test('durante l\'inventario un carico nella sede è rifiutato e non lascia niente', async () => {
    await rifiutoPulito('Inventario', 'Carico nella sede con inventario in corso', () => carico(u, FI, a.id, 1));
  });
  test('conferma (giacenza = contati per anno, non sparati a zero, "Lascia" resta): tutto o niente', async () => {
    await tuttoONiente('Inventario', 'Conferma inventario (con non sparati: azzera e lascia)', () => rpc(u, 'conferma_inventario', [inv], ['bigint']),
      async () => {
        expect((await mov(inv)).stato).toBe('Definitivo');
        expect(await giacenza(s, FI, a.id)).toBe(9);
        expect(await giacenza(s, FI, b.id)).toBe(5);
        expect(await giacenza(s, FI, c.id)).toBe(0);
        expect(await giacenza(s, FI, d.id)).toBe(3);
        await controllaGiacenze(FI, [a.id, b.id, c.id, d.id]);
      });
  });
  test('inventario "Solo una parte" confermato e poi riaperto da un amministratore: tutto o niente', async () => {
    const parte = await salva(u, { tipo: 'riallineamento', sede_id: FI, stato: 'Provvisorio', motivo: 'Solo una parte' }, [rigaInv(b, 6)]);
    await rpc(u, 'conferma_inventario', [parte], ['bigint']);
    await tuttoONiente('Inventario', 'Riapri per modificare (inventario Solo una parte confermato)', () => rpc(u, 'riapri_inventario', [parte], ['bigint']),
      async () => { expect((await mov(parte)).stato).toBe('Provvisorio'); expect(await giacenza(s, FI, b.id)).toBe(5); });
    await rpc(u, 'conferma_inventario', [parte], ['bigint']);
    expect(await giacenza(s, FI, b.id)).toBe(6);
  });
});

// =====================================================================================================================
describe('Trasferimenti a filiali e da filiali', () => {
  let a, b, tr, fornMC;
  beforeAll(async () => {
    [a, b] = [await nuovoArticolo(s), await nuovoArticolo(s)];
    await carico(u, MC, a.id, 20); await carico(u, MC, b.id, 20);
    fornMC = await nuovoFornitore(s, { ragione_sociale: 'MAGAZZINO CENTRALE (prova atomicità)', sede_collegata: MC });
  });
  test('trasferimento MC → SMM (2 righe): tutto o niente', async () => {
    tr = await tuttoONiente('Trasferimenti', 'Trasferimento a filiale MC → SMM', () => salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM },
      [{ articolo_id: a.id, quantita: 3, etichette: 3 }, { articolo_id: b.id, quantita: 2, etichette: 2 }]),
    async () => { expect(await giacenza(s, MC, a.id)).toBe(17); expect(await giacenza(s, SMM, a.id)).toBe(0); });
  });
  test('trasferimento con più pezzi di quelli in giacenza alla 2ª riga: rifiutato, niente salvato', async () => {
    await rifiutoPulito('Trasferimenti', 'Trasferimento oltre la giacenza alla 2ª riga', () => salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM },
      [{ articolo_id: a.id, quantita: 1 }, { articolo_id: b.id, quantita: 999 }]));
  });
  test('ricezione (Conferma ricevuto): tutto o niente', async () => {
    await tuttoONiente('Trasferimenti', 'Ricezione trasferimento (conferma_ricezione)', () => rpc(u, 'conferma_ricezione', [tr], ['bigint']),
      async () => { expect(await giacenza(s, SMM, a.id)).toBe(3); await controllaGiacenze(SMM, [a.id, b.id]); await controllaGiacenze(MC, [a.id, b.id]); });
  });
  let tr2, rt2;
  test('ordine SMM → MC preparato (trasferimento + ordine Evaso con salva_movimento_ed_evadi): tutto o niente', async () => {
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: a.id, quantita: 5 }, { articolo_id: b.id, quantita: 4 }]);
    const ro = await righe(ord);
    tr2 = await tuttoONiente('Trasferimenti', 'Preparazione ordine SMM → MC (trasferimento + ordine Evaso)', () => rpc(u, 'salva_movimento_ed_evadi', [null,
      { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: MC, sede_altra_id: SMM, data_movimento: OGGI },
      [{ articolo_id: a.id, quantita: 5, quantita_ordinata: 5, prezzo: 10, ordine_riga_id: ro[0].id, etichette: 5 },
       { articolo_id: b.id, quantita: 4, quantita_ordinata: 4, prezzo: 10, ordine_riga_id: ro[1].id, etichette: 4 }], [ord]],
      ['bigint', 'jsonb', 'jsonb', 'bigint[]']),
    async () => { expect((await mov(ord)).stato).toBe('Evaso'); });
    rt2 = await righe(tr2);
  });
  test('ricezione con articoli non arrivati (uno negli inevasi, uno cancellato col motivo): tutto o niente', async () => {
    await tuttoONiente('Trasferimenti', 'Ricezione con mancanti (ricevi_con_mancanti)', () => rpc(u, 'ricevi_con_mancanti', [tr2,
      [{ riga: rt2[0].id, quantita: 2, scelta: 'inevaso' }, { riga: rt2[1].id, quantita: 1, scelta: 'cancella', motivo: 'Rotto nel viaggio' }]], ['bigint', 'jsonb']),
    async () => {
      expect((await mov(tr2)).ricevuto_il).not.toBeNull();
      await controllaGiacenze(SMM, [a.id, b.id]); await controllaGiacenze(MC, [a.id, b.id]);
    });
  });
});

// =====================================================================================================================
describe('Vendite giornaliere e e-commerce di CAL SMM', () => {
  let a, b, c;
  beforeAll(async () => {
    [a, b, c] = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s)];
    for (const x of [a, b, c]) await carico(u, SMM, x.id, 10);
  });
  test('giornata del negozio (3 righe): tutto o niente', async () => {
    await tuttoONiente('Vendite', 'Vendite giornaliere negozio CAL SMM', () => vendita(u, SMM, [{ articolo_id: a.id, quantita: 2 }, { articolo_id: b.id, quantita: 1 }, { articolo_id: c.id, quantita: 3 }]),
      async () => { expect(await giacenza(s, SMM, c.id)).toBe(7); await controllaGiacenze(SMM, [a.id, b.id, c.id]); });
  });
  test('giornata e-commerce (righe con l\'ora): tutto o niente', async () => {
    const ora = new Date().toISOString();
    await tuttoONiente('Vendite', 'Vendite e-commerce CAL SMM', () => vendita(u, SMM, [{ articolo_id: a.id, quantita: 1, aggiunto_il: ora }, { articolo_id: b.id, quantita: 1, aggiunto_il: ora }],
      { causale: 'E-COMMERCE – ' + unico('') }), async () => { expect(await giacenza(s, SMM, a.id)).toBe(7); });
  });
  test('vendita con più pezzi di quelli in giacenza alla 3ª riga: rifiutata, niente salvato', async () => {
    await rifiutoPulito('Vendite', 'Vendita oltre la giacenza alla 3ª riga', () => vendita(u, SMM, [{ articolo_id: a.id, quantita: 1 }, { articolo_id: b.id, quantita: 1 }, { articolo_id: c.id, quantita: 500 }]));
  });
});

// =====================================================================================================================
describe('Ordini a fornitore (esterni e al Magazzino Centrale)', () => {
  let a, b, fornMC, ordEst;
  beforeAll(async () => { [a, b] = [await nuovoArticolo(s), await nuovoArticolo(s)]; fornMC = await nuovoFornitore(s, { ragione_sociale: 'MC (ordini atomicità)', sede_collegata: MC }); });
  test('ordine a un fornitore esterno: tutto o niente', async () => {
    const f = await nuovoFornitore(s);
    ordEst = await tuttoONiente('Ordini', 'Ordine a fornitore esterno', () => salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: f }, [{ articolo_id: a.id, quantita: 6 }, { articolo_id: b.id, quantita: 2 }]),
      async (id) => { expect((await righe(id)).length).toBe(2); });
  });
  test('ordine di CAL SMM al Magazzino Centrale: tutto o niente', async () => {
    await tuttoONiente('Ordini', 'Ordine SMM → Magazzino Centrale', () => salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: a.id, quantita: 1 }, { articolo_id: b.id, quantita: 1 }]));
  });
  test('annulla ordine: tutto o niente', async () => {
    await tuttoONiente('Ordini', 'Annulla ordine (annulla_ordine)', () => rpc(u, 'annulla_ordine', [ordEst], ['bigint']), async () => { expect((await mov(ordEst)).stato).toBe('Annullato'); });
  });
});

// =====================================================================================================================
describe('Ordini da clienti e scarichi a clienti', () => {
  let a, b, cli, oc;
  beforeAll(async () => { [a, b] = [await nuovoArticolo(s), await nuovoArticolo(s)]; await carico(u, SMM, a.id, 10); await carico(u, SMM, b.id, 10); });
  test('nuovo cliente: tutto o niente', async () => {
    cli = await tuttoONiente('Clienti', 'Nuovo cliente (salva_cliente)', () => rpc(u, 'salva_cliente', [null, { nome: unico('Cliente atomicità ') }], ['uuid', 'jsonb']));
  });
  test('ordine da cliente (numero bolla dato dal database): tutto o niente', async () => {
    oc = await tuttoONiente('Clienti', 'Ordine da cliente', () => salva(u, { tipo: 'ordine_cliente', sede_id: SMM, cliente_id: cli }, [{ articolo_id: a.id, quantita: 2 }, { articolo_id: b.id, quantita: 3 }]),
      async (id) => { expect((await mov(id)).numero_documento).toMatch(/^\d+\/\d{4}$/); expect(await giacenza(s, SMM, a.id)).toBe(10); });
  });
  test('"Scalare dalla giacenza" (scarico + ordine Evaso, prima del DDT): tutto o niente', async () => {
    await tuttoONiente('Clienti', 'Scala ordine cliente (scala_ordine_cliente)', () => rpc(u, 'scala_ordine_cliente', [oc], ['bigint']),
      async () => { expect((await mov(oc)).stato).toBe('Evaso'); expect(await giacenza(s, SMM, a.id)).toBe(8); await controllaGiacenze(SMM, [a.id, b.id]); });
  });
  test('scarico a cliente diretto: tutto o niente', async () => {
    await tuttoONiente('Clienti', 'Scarico a cliente', () => salva(u, { tipo: 'scarico_cliente', sede_id: SMM, cliente_id: cli }, [{ articolo_id: a.id, quantita: 1 }, { articolo_id: b.id, quantita: 1 }]),
      async () => { expect(await giacenza(s, SMM, b.id)).toBe(6); });
  });
  test('dati del documento (corriere, annotazioni) di un ordine già scalato: tutto o niente', async () => {
    await tuttoONiente('Clienti', 'Aggiorna dati documento DDT', () => rpc(u, 'aggiorna_documento_movimento', [oc, { annotazioni: 'Colli 2', spedizioniere: 'Corriere prova' }], ['bigint', 'jsonb']));
  });
});

// =====================================================================================================================
describe('Aumento e diminuzione giacenza', () => {
  let a, b;
  beforeAll(async () => { [a, b] = [await nuovoArticolo(s), await nuovoArticolo(s)]; });
  test('aumento giacenza (anno scelto a mano): tutto o niente', async () => {
    await tuttoONiente('Aumento/Diminuzione', 'Aumento giacenza', () => salva(u, { tipo: 'aumento_giacenza', sede_id: SMM, motivo: 'Donazione', anno_acquisto: 2022 },
      [{ articolo_id: a.id, quantita: 4 }, { articolo_id: b.id, quantita: 2 }]), async () => { expect(await giacenza(s, SMM, a.id)).toBe(4); });
  });
  test('diminuzione giacenza: tutto o niente', async () => {
    await tuttoONiente('Aumento/Diminuzione', 'Diminuzione giacenza', () => salva(u, { tipo: 'diminuzione_giacenza', sede_id: SMM, motivo: 'Rotta' },
      [{ articolo_id: a.id, quantita: 1 }, { articolo_id: b.id, quantita: 1 }]), async () => { expect(await giacenza(s, SMM, a.id)).toBe(3); await controllaGiacenze(SMM, [a.id, b.id]); });
  });
  test('diminuzione oltre la giacenza alla 2ª riga: rifiutata, niente salvato', async () => {
    await rifiutoPulito('Aumento/Diminuzione', 'Diminuzione oltre la giacenza alla 2ª riga', () => salva(u, { tipo: 'diminuzione_giacenza', sede_id: SMM, motivo: 'Rotta' },
      [{ articolo_id: a.id, quantita: 1 }, { articolo_id: b.id, quantita: 50 }]));
  });
});

// =====================================================================================================================
describe('Articoli (nuovi, modifiche, barcode, sede)', () => {
  let id;
  test('articolo nuovo (barcode dato dal database): tutto o niente', async () => {
    const codice = unico('ATOM');
    id = await tuttoONiente('Articoli', 'Nuovo articolo (salva_articolo, barcode automatico)', () => rpc(u, 'salva_articolo', [null, { codice, descrizione: 'Articolo atomicità', costo_netto: 7.5 }], ['uuid', 'jsonb']),
      async (nuovo) => { const r = (await s.query('select barcode from articoli where id = $1', [nuovo])).rows[0]; expect(r.barcode).toMatch(/^\d{13}$/); });
  });
  test('modifica articolo (prezzi, descrizione): tutto o niente', async () => {
    await tuttoONiente('Articoli', 'Modifica articolo (prezzi)', () => rpc(u, 'salva_articolo', [id, { descrizione: 'Articolo atomicità cambiato', costo_netto: 9.9, ricarico: 80 }], ['uuid', 'jsonb']),
      async () => { expect(Number((await s.query('select costo_netto from articoli where id = $1', [id])).rows[0].costo_netto)).toBe(9.9); });
  });
  test('articolo nell\'elenco della sede (articolo_in_sede): tutto o niente', async () => {
    await tuttoONiente('Articoli', 'Aggiunta articolo all\'elenco della sede', () => rpc(u, 'articolo_in_sede', [id, SMM], ['uuid', 'text']));
  });
  test('Crea/Cambia barcode per la sede: tutto o niente', async () => {
    await tuttoONiente('Articoli', 'Cambia barcode nella sede (crea_barcode)', () => rpc(u, 'crea_barcode', [id, null, 'Etichetta rovinata', SMM], ['uuid', 'text', 'text', 'text']));
  });
  test('togli articolo dalla sede: tutto o niente', async () => {
    await tuttoONiente('Articoli', 'Togli articolo dalla sede', () => rpc(u, 'togli_articolo_da_sede', [id, SMM], ['uuid', 'text']));
  });
});

// =====================================================================================================================
describe('Fornitori (nuovi, modifiche, sedi)', () => {
  let id;
  test('fornitore nuovo usato da 2 sedi: tutto o niente', async () => {
    id = await tuttoONiente('Fornitori', 'Nuovo fornitore con 2 sedi (salva_fornitore)', () => rpc(u, 'salva_fornitore', [null, { ragione_sociale: unico('Fornitore atomicità ') }, [SMM, MC]], ['uuid', 'jsonb', 'text[]']),
      async (f) => { expect((await s.query('select count(*)::int n from fornitori_sedi where fornitore_id = $1', [f])).rows[0].n).toBe(2); });
  });
  test('modifica fornitore e cambio delle sedi: tutto o niente', async () => {
    await tuttoONiente('Fornitori', 'Modifica fornitore e sedi', () => rpc(u, 'salva_fornitore', [id, { ragione_sociale: 'Fornitore atomicità cambiato', citta: 'ROMA' }, [MC, FI]], ['uuid', 'jsonb', 'text[]']),
      async () => { expect((await s.query('select array_agg(sede_id order by sede_id) s from fornitori_sedi where fornitore_id = $1', [id])).rows[0].s).toEqual([FI, MC].sort()); });
  });
  test('"Usalo anche a…" (aggiungi_fornitore_sede): tutto o niente', async () => {
    await tuttoONiente('Fornitori', 'Fornitore usato anche da un\'altra sede', () => rpc(u, 'aggiungi_fornitore_sede', [id, SMM], ['uuid', 'text']));
  });
});

// =====================================================================================================================
describe('Carico dei pezzi e montaggio di un articolo assemblato', () => {
  let calice, nodo, coppa;
  beforeAll(async () => {
    [calice, nodo, coppa] = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s)];
    await s.query('update articoli set componenti = $1::jsonb where id = $2', [JSON.stringify([{ articolo_id: nodo.id, quantita: 1 }, { articolo_id: coppa.id, quantita: 1 }]), calice.id]);
  });
  test('carico dei pezzi (nodo + coppa): tutto o niente', async () => {
    await tuttoONiente('Montaggio', 'Carico dei pezzi da montare', () => salva(u, { tipo: 'carico_fornitore', sede_id: MC }, [{ articolo_id: nodo.id, quantita: 5 }, { articolo_id: coppa.id, quantita: 5 }]));
  });
  test('montaggio (pezzi tolti e calice montato nello stesso movimento): tutto o niente', async () => {
    await tuttoONiente('Montaggio', 'Montaggio: −pezzi, +articolo montato', () => salva(u, { tipo: 'montaggio', sede_id: MC, anno_acquisto: ANNO },
      [{ articolo_id: calice.id, quantita: 3 }, { articolo_id: nodo.id, quantita: -3 }, { articolo_id: coppa.id, quantita: -3 }]),
    async () => {
      expect(await giacenza(s, MC, calice.id)).toBe(3); expect(await giacenza(s, MC, nodo.id)).toBe(2); expect(await giacenza(s, MC, coppa.id)).toBe(2);
      await controllaGiacenze(MC, [calice.id, nodo.id, coppa.id]);
    });
  });
  test('montaggio con più pezzi di quelli in giacenza: rifiutato, niente salvato', async () => {
    await rifiutoPulito('Montaggio', 'Montaggio oltre i pezzi in giacenza', () => salva(u, { tipo: 'montaggio', sede_id: MC, anno_acquisto: ANNO },
      [{ articolo_id: calice.id, quantita: 9 }, { articolo_id: nodo.id, quantita: -9 }, { articolo_id: coppa.id, quantita: -9 }]));
  });
});

// =====================================================================================================================
describe('Altre operazioni che scrivono (annulli, eliminazioni, inevasi, utenti, conflitti)', () => {
  test('annulla movimento (carico): tutto o niente', async () => {
    const a = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 5);
    await tuttoONiente('Altro', 'Annulla movimento (annulla_movimento)', () => rpc(u, 'annulla_movimento', [id], ['bigint']),
      async () => { expect((await mov(id)).stato).toBe('Annullato'); expect(await giacenza(s, SMM, a.id)).toBe(0); });
  });
  test('elimina movimento (carico da ordine: l\'ordine torna da caricare): tutto o niente', async () => {
    const f = await nuovoFornitore(s), a = await nuovoArticolo(s);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: f }, [{ articolo_id: a.id, quantita: 3 }]);
    const ro = await righe(ord);
    const car = await rpc(u, 'salva_carico', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: SMM, fornitore_id: f, ordine_collegato_id: ord, data_movimento: OGGI },
      [{ articolo_id: a.id, quantita: 3, prezzo: 10, ordine_riga_id: ro[0].id }], [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
    await tuttoONiente('Altro', 'Elimina movimento (carico da ordine)', () => rpc(u, 'elimina_movimento', [car], ['bigint']),
      async () => { expect(await mov(car)).toBeUndefined(); expect((await mov(ord)).stato).toBe('Definitivo'); });
  });
  test('cancella un inevaso col motivo: tutto o niente', async () => {
    const f = await nuovoFornitore(s), a = await nuovoArticolo(s);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: f }, [{ articolo_id: a.id, quantita: 8 }]);
    const ro = await righe(ord);
    await rpc(u, 'salva_carico', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: SMM, fornitore_id: f, ordine_collegato_id: ord, data_movimento: OGGI },
      [{ articolo_id: a.id, quantita: 2, prezzo: 10, ordine_riga_id: ro[0].id }], [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
    await tuttoONiente('Altro', 'Cancella inevaso (annulla_inevaso)', () => rpc(u, 'annulla_inevaso', [ro[0].id, 6, 'Fuori produzione'], ['bigint', 'numeric', 'text']));
  });
  test('ordine di una filiale chiuso senza mandare niente: tutto o niente', async () => {
    const fornMC = await nuovoFornitore(s, { ragione_sociale: 'MC (evadi atomicità)', sede_collegata: MC }), a = await nuovoArticolo(s);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: a.id, quantita: 2 }]);
    await tuttoONiente('Altro', 'Ordine evaso senza trasferimento', () => rpc(u, 'evadi_ordini_senza_trasferimento', [[ord]], ['bigint[]']));
  });
  test('nuovo utente del sito: tutto o niente', async () => {
    await tuttoONiente('Altro', 'Nuovo utente sito (salva_utente)', () => rpc(u, 'salva_utente', [unico('nuovo') + '@prova.test', { nome: 'Nuovo', ruoli: ['operatore'], sedi: [SMM] }, true], ['text', 'jsonb', 'boolean']));
  });
  test('scheda cambiata da un altro computer (CONFLITTO): rifiutata, niente salvato', async () => {
    const a = await nuovoArticolo(s);
    const id = await carico(u, SMM, a.id, 2);
    await rifiutoPulito('Altro', 'Salvataggio con versione vecchia (CONFLITTO)', () => salva(u, { tipo: 'carico_fornitore', sede_id: SMM, _versione: '2000-01-01T00:00:00Z' },
      [{ articolo_id: a.id, quantita: 9 }], id), /CONFLITTO/);
  });
});

// =====================================================================================================================
// Correzioni dell'11/12/2026 (database/70): codice di invio unico e salvataggio in un solo passaggio di articoli e fornitori
describe('Codice di invio (database/70): lo stesso invio ripetuto (blocco, doppio clic, pagina ricaricata) non registra due volte', () => {
  const contaCausale = async (c) => (await s.query('select count(*)::int n from movimenti where causale = $1', [c])).rows[0].n;
  test('carico, vendita, trasferimento, ordine, aumento, diminuzione, montaggio: stesso codice due volte → un solo movimento, giacenza contata una volta', async () => {
    const [a, b, nodo, coppa, calice] = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s)];
    await s.query('update articoli set componenti = $1::jsonb where id = $2', [JSON.stringify([{ articolo_id: nodo.id, quantita: 1 }, { articolo_id: coppa.id, quantita: 1 }]), calice.id]);
    await carico(u, SMM, a.id, 50); await carico(u, MC, b.id, 50); await carico(u, MC, nodo.id, 5); await carico(u, MC, coppa.id, 5);
    const f = await nuovoFornitore(s);
    const casi = [
      ['Carico', SMM, a.id, { tipo: 'carico_fornitore', sede_id: SMM }, [{ articolo_id: a.id, quantita: 4 }]],
      ['Vendita', SMM, a.id, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true }, [{ articolo_id: a.id, quantita: 2 }]],
      ['Vendita e-commerce', SMM, a.id, { tipo: 'vendite_giornaliere', sede_id: SMM, _doppia_ok: true }, [{ articolo_id: a.id, quantita: 1, aggiunto_il: new Date().toISOString() }]],
      ['Trasferimento', MC, b.id, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: b.id, quantita: 3, etichette: 3 }]],
      ['Ordine a fornitore', SMM, a.id, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: f }, [{ articolo_id: a.id, quantita: 7 }]],
      ['Aumento giacenza', SMM, a.id, { tipo: 'aumento_giacenza', sede_id: SMM, motivo: 'Donazione', anno_acquisto: 2023 }, [{ articolo_id: a.id, quantita: 2 }]],
      ['Diminuzione giacenza', SMM, a.id, { tipo: 'diminuzione_giacenza', sede_id: SMM, motivo: 'Rotta' }, [{ articolo_id: a.id, quantita: 1 }]],
      ['Montaggio', MC, calice.id, { tipo: 'montaggio', sede_id: MC, anno_acquisto: ANNO }, [{ articolo_id: calice.id, quantita: 2 }, { articolo_id: nodo.id, quantita: -2 }, { articolo_id: coppa.id, quantita: -2 }]]
    ];
    for (const [nome, sede, art, m, r] of casi) {
      const causale = unico('Invio ' + nome + ' '), k = randomUUID();
      const prima = await giacenza(s, sede, art);
      const id1 = await salva(u, { ...m, causale, _invio: k }, r);
      const dopo1 = await giacenza(s, sede, art);
      const id2 = await salva(u, { ...m, causale, _invio: k }, r);   // stesso invio ripetuto
      expect(String(id2), nome).toBe(String(id1));
      expect(await contaCausale(causale), nome).toBe(1);
      expect(await giacenza(s, sede, art), nome).toBe(dopo1);
      await controllaGiacenze(sede, [art]);
      R.operazioni.push({ sezione: 'Codice di invio', nome: `${nome}: stesso invio due volte`, ok: true, movimenti: 1, giacenza: { prima, dopo: dopo1 } });
    }
  });
  test('carico da ordine (salva_carico) e preparazione ordine (salva_movimento_ed_evadi) ripetuti: una volta sola, niente errore "già caricato"', async () => {
    const f = await nuovoFornitore(s), a = await nuovoArticolo(s);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: f }, [{ articolo_id: a.id, quantita: 5 }]);
    const ro = await righe(ord), k = randomUUID();
    const car = () => rpc(u, 'salva_carico', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: SMM, fornitore_id: f, ordine_collegato_id: ord, data_movimento: OGGI, _invio: k },
      [{ articolo_id: a.id, quantita: 5, prezzo: 10, ordine_riga_id: ro[0].id }], [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
    const c1 = await car(), c2 = await car();
    expect(String(c2)).toBe(String(c1));
    expect(await giacenza(s, SMM, a.id)).toBe(5);
    const fornMC = await nuovoFornitore(s, { ragione_sociale: 'MC (invio)', sede_collegata: MC });
    await carico(u, MC, a.id, 10);
    const ord2 = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: a.id, quantita: 3 }]);
    const ro2 = await righe(ord2), k2 = randomUUID();
    const prep = () => rpc(u, 'salva_movimento_ed_evadi', [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: MC, sede_altra_id: SMM, data_movimento: OGGI, _invio: k2 },
      [{ articolo_id: a.id, quantita: 3, quantita_ordinata: 3, prezzo: 10, ordine_riga_id: ro2[0].id, etichette: 3 }], [ord2]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
    const t1 = await prep(), t2 = await prep();
    expect(String(t2)).toBe(String(t1));
    expect(await giacenza(s, MC, a.id)).toBe(7);
    R.operazioni.push({ sezione: 'Codice di invio', nome: 'Carico da ordine e preparazione ordine ripetuti', ok: true });
  });
  test('doppio clic: due richieste con lo stesso codice nello stesso istante → un solo movimento', async () => {
    const a = await nuovoArticolo(s), causale = unico('Doppio clic '), k = randomUUID();
    const u2 = await utente(url, 'admin@prova.test');
    const [x, y] = await Promise.all([u, u2].map(c => salva(c, { tipo: 'carico_fornitore', sede_id: SMM, causale, _invio: k }, [{ articolo_id: a.id, quantita: 6 }])));
    await u2.end();
    expect(String(x)).toBe(String(y));
    expect(await contaCausale(causale)).toBe(1);
    expect(await giacenza(s, SMM, a.id)).toBe(6);
    R.operazioni.push({ sezione: 'Codice di invio', nome: 'Doppio clic (due richieste insieme)', ok: true });
  });
  test('modifica ripetuta dopo una risposta persa: niente CONFLITTO, niente righe doppie; codici diversi = movimenti diversi', async () => {
    const a = await nuovoArticolo(s), causale = unico('Modifica ripetuta ');
    const id = await salva(u, { tipo: 'carico_fornitore', sede_id: SMM, causale }, [{ articolo_id: a.id, quantita: 2 }]);
    const v = (await mov(id)).modificato_il.toISOString(), k = randomUUID();
    const modifica = () => salva(u, { tipo: 'carico_fornitore', sede_id: SMM, causale, _versione: v, _invio: k }, [{ articolo_id: a.id, quantita: 5 }], id);
    await modifica();
    expect(String(await modifica())).toBe(String(id));   // senza codice sarebbe CONFLITTO (versione vecchia)
    expect(await giacenza(s, SMM, a.id)).toBe(5);
    expect((await righe(id)).length).toBe(1);
    const c2 = unico('Codici diversi ');
    await salva(u, { tipo: 'carico_fornitore', sede_id: SMM, causale: c2, _invio: randomUUID() }, [{ articolo_id: a.id, quantita: 1 }]);
    await salva(u, { tipo: 'carico_fornitore', sede_id: SMM, causale: c2, _invio: randomUUID() }, [{ articolo_id: a.id, quantita: 1 }]);
    expect(await contaCausale(c2)).toBe(2);
    R.operazioni.push({ sezione: 'Codice di invio', nome: 'Modifica ripetuta e codici diversi', ok: true });
  });
  test('esito_invio: dice se un invio è arrivato; dopo l\'eliminazione del movimento lo stesso codice salva di nuovo', async () => {
    const a = await nuovoArticolo(s), k = randomUUID(), causale = unico('Esito ');
    expect(await rpc(u, 'esito_invio', [k], ['uuid'])).toBeNull();
    const id = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: await nuovoFornitore(s), causale, _invio: k }, [{ articolo_id: a.id, quantita: 1 }]);
    expect(await rpc(u, 'esito_invio', [k], ['uuid'])).toBe(String(id));
    await rpc(u, 'elimina_movimento', [id], ['bigint']);
    expect(await rpc(u, 'esito_invio', [k], ['uuid'])).toBeNull();
    const id2 = await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: await nuovoFornitore(s), causale, _invio: k }, [{ articolo_id: a.id, quantita: 1 }]);
    expect(String(id2)).not.toBe(String(id));
    expect(await contaCausale(causale)).toBe(1);
    R.operazioni.push({ sezione: 'Codice di invio', nome: 'esito_invio ed eliminazione', ok: true });
  });
  test('vendita con il codice di invio: tutto o niente anche con la tabella dei codici (errore forzato anche lì)', async () => {
    const a = await nuovoArticolo(s); await carico(u, SMM, a.id, 10);
    const k = randomUUID();
    await tuttoONiente('Codice di invio', 'Vendita con codice di invio (anche errore nella tabella invii)', () => vendita(u, SMM, [{ articolo_id: a.id, quantita: 2 }], { _invio: k }),
      async (id) => { expect(await rpc(u, 'esito_invio', [k], ['uuid'])).toBe(String(id)); expect(await giacenza(s, SMM, a.id)).toBe(8); });
  });
});

describe('Articoli e fornitori del prototipo in un solo salvataggio (database/70)', () => {
  test('articolo nuovo + elenco della sede insieme: tutto o niente; ripetuto con lo stesso codice → lo stesso articolo', async () => {
    const codice = unico('ATOMSEDE'), k = randomUUID();
    const id = await tuttoONiente('Articoli', 'Articolo nuovo + elenco della sede (un solo salvataggio)', () => rpc(u, 'salva_articolo',
      [null, { codice, descrizione: 'Articolo con sede', costo_netto: 4, _sede: SMM, _invio: k }], ['uuid', 'jsonb']),
    async (nuovo) => { expect((await s.query('select 1 from articoli_sedi where articolo_id = $1 and sede_id = $2', [nuovo, SMM])).rows.length).toBe(1); });
    expect(await rpc(u, 'salva_articolo', [null, { codice, descrizione: 'Articolo con sede', costo_netto: 4, _sede: SMM, _invio: k }], ['uuid', 'jsonb'])).toBe(id);
    expect((await s.query('select count(*)::int n from articoli where codice = $1', [codice])).rows[0].n).toBe(1);
  });
  test('modifica articolo + Crea barcode della sede nello stesso salvataggio: tutto o niente', async () => {
    const { id } = await nuovoArticolo(s);   // articolo senza barcode: il tasto "Crea barcode" della scheda
    await tuttoONiente('Articoli', 'Modifica articolo + Crea barcode della sede (un solo salvataggio)', () => rpc(u, 'salva_articolo',
      [id, { descrizione: 'Barcode insieme cambiato', _crea_barcode: SMM }], ['uuid', 'jsonb']),
    async () => { expect((await s.query('select count(*)::int n from barcode_per_sede where articolo_id = $1 and sede_id = $2', [id, SMM])).rows[0].n).toBeGreaterThan(0); });
  });
  test('fornitore nuovo + sedi con il codice di invio: tutto o niente; ripetuto → un solo fornitore', async () => {
    const nome = unico('Fornitore invio '), k = randomUUID();
    const id = await tuttoONiente('Fornitori', 'Fornitore nuovo + sedi con codice di invio', () => rpc(u, 'salva_fornitore', [null, { ragione_sociale: nome, _invio: k }, [SMM, MC]], ['uuid', 'jsonb', 'text[]']));
    expect(await rpc(u, 'salva_fornitore', [null, { ragione_sociale: nome, _invio: k }, [SMM, MC]], ['uuid', 'jsonb', 'text[]'])).toBe(id);
    expect((await s.query('select count(*)::int n from fornitori where ragione_sociale = $1', [nome])).rows[0].n).toBe(1);
    expect((await s.query('select count(*)::int n from fornitori_sedi where fornitore_id = $1', [id])).rows[0].n).toBe(2);
  });
});
