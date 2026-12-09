// Verifica completa (09/12/2026): le parti che le altre prove non coprivano ancora.
// Gira sul database temporaneo (npm test) o sul Supabase locale su Docker ($env:DB='locale'; npm test). Mai sul database vero.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, salva, carico, vendita, giacenza, giacenzaAttesa, giacenzaPerAnno, stato, SEDI, OGGI } from '../support/helpers.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const radice = path.resolve(qui, '../..');
const SMM = SEDI.smm, MC = SEDI.mc;
const ANNO = +OGGI.slice(0, 4);
let u, s;
beforeAll(async () => { u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
afterAll(async () => { await u.end(); await s.end(); });

const nuovoArt = (dati = {}) => rpc(u, 'salva_articolo', [null, { codice: unico('VC'), descrizione: 'Verifica completa', costo_netto: 10, prezzo_vendita_ivato: 20, ...dati }, null], ['uuid', 'jsonb', 'timestamptz']);
const nuovoForn = (dati = {}, sedi = null) => rpc(u, 'salva_fornitore', [null, { ragione_sociale: unico('Fornitore VC '), ...dati }, sedi], ['uuid', 'jsonb', 'text[]']);
const annoPositivi = async (sede, art) => Object.fromEntries(Object.entries(await giacenzaPerAnno(s, sede, art)).filter(([, q]) => q !== 0));
const contiTornano = async (sede, art) => {
  const g = await giacenza(s, sede, art);
  expect(g).toBeCloseTo(await giacenzaAttesa(s, sede, art), 2);
  expect(Object.values(await giacenzaPerAnno(s, sede, art)).reduce((t, x) => t + x, 0)).toBeCloseTo(g, 2);
  return g;
};

// ======================================================================================================
describe('1 – Anagrafiche: fornitore2 e provenienza tolti senza lasciare riferimenti', () => {
  test('nel database: nessuna colonna, funzione o vista li nomina', async () => {
    const col = await s.query(`select table_name, column_name from information_schema.columns where table_schema = 'public'
      and column_name in ('fornitore2_id', 'provenienza') and table_name not like 'bak\\_%'`);
    expect(col.rows).toEqual([]);
    const fun = await s.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and (p.prosrc ilike '%fornitore2%' or p.prosrc ilike '%provenienza%')`);
    expect(fun.rows.map(r => r.proname)).toEqual([]);
    const viste = await s.query(`select viewname from pg_views where schemaname = 'public' and (definition ilike '%fornitore2%' or definition ilike '%provenienza%')`);
    expect(viste.rows).toEqual([]);
  });

  test('nelle pagine del prototipo e di Angular: nessun riferimento', () => {
    const trovati = [];
    const scorri = (dir, filtro) => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) { if (!['node_modules', 'dist', '.angular'].includes(f.name)) scorri(p, filtro); }
      // "Sede di provenienza" dei trasferimenti è un'altra cosa (da dove arriva la merce): si cercano solo campo e costanti dell'articolo
      else if (filtro(f.name) && /fornitore2|[."'`]provenienza\b|PROVENIENZE/.test(fs.readFileSync(p, 'utf8'))) trovati.push(path.relative(radice, p));
    } };
    // esclusi: articoli veri di questo PC, prova ERPNext (sospesa), tipi generati (contengono la tabella di backup bak_…)
    scorri(path.join(radice, 'prototipo'), n => /\.(html|js)$/.test(n) && !/^dati-articoli-reali|^erpnext/.test(n));
    scorri(path.join(radice, 'frontend-angular', 'src'), n => /\.(ts|html)$/.test(n) && n !== 'supabase.generated.ts');
    expect(trovati).toEqual([]);
  });

  test('scrivere fornitore2_id o provenienza su un articolo è impossibile (colonne sparite)', async () => {
    expect(await errore(s.query(`update articoli set fornitore2_id = null where false`))).toMatch(/fornitore2_id/);
    // salva_articolo ignora i campi che non esistono più (una pagina vecchia rimasta aperta non rompe niente)
    const id = await nuovoArt({ fornitore2_id: null, provenienza: 'Italia' });
    expect(id).toBeTruthy();
  });
});

describe('1 – Fornitori: nuovo, modifica, sedi, cancellazione', () => {
  test('nuovo con le sedi, modifica, sedi tolte e aggiunte', async () => {
    const id = await nuovoForn({ partita_iva: '' }, [SMM, MC]);
    const sedi = async () => (await s.query('select sede_id from fornitori_sedi where fornitore_id = $1 order by 1', [id])).rows.map(r => r.sede_id);
    expect(await sedi()).toEqual([MC, SMM].sort());
    await rpc(u, 'salva_fornitore', [id, { ragione_sociale: 'Nome cambiato VC' }, [SMM]], ['uuid', 'jsonb', 'text[]']);
    expect(await sedi()).toEqual([SMM]);
    expect((await s.query('select ragione_sociale from fornitori where id = $1', [id])).rows[0].ragione_sociale).toBe('Nome cambiato VC');
  });

  test('cancellazione: bloccata se un articolo o un movimento lo usa; libero si cancella con le sue sedi', async () => {
    const usato = await nuovoForn({}, [SMM]);
    const art = await nuovoArt({ fornitore_id: usato });
    expect(await errore(s.query('delete from fornitori where id = $1', [usato]))).toMatch(/foreign key|viola|violates/i);
    // spostato l'articolo su un altro fornitore: si cancella, e le sue sedi spariscono con lui
    const altro = await nuovoForn({}, [SMM]);
    await rpc(u, 'salva_articolo', [art, { fornitore_id: altro }, null], ['uuid', 'jsonb', 'timestamptz']);
    await s.query('delete from fornitori where id = $1', [usato]);
    expect((await s.query('select count(*)::int n from fornitori_sedi where fornitore_id = $1', [usato])).rows[0].n).toBe(0);
    // con un ordine (movimento) collegato: bloccato
    const conOrdine = await nuovoForn({}, [SMM]);
    await salva(u, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: conOrdine }, [{ articolo_id: art, quantita: 1 }]);
    expect(await errore(s.query('delete from fornitori where id = $1', [conOrdine]))).toMatch(/foreign key|viola|violates/i);
  });

  test('articolo: codice, costo, prezzo ai 10 centesimi e barcode; cancellazione bloccata se ha movimenti', async () => {
    const id = await nuovoArt({ costo_netto: 12.345, prezzo_vendita_ivato: 10.04 });
    const a = (await s.query('select * from articoli where id = $1', [id])).rows[0];
    expect(Number(a.prezzo_vendita_ivato)).toBe(10);
    expect(a.barcode).toMatch(/^200\d{10}$/);
    expect(a.numero_interno).not.toBeNull();
    await carico(u, SMM, id, 3);
    expect(await errore(s.query('delete from articoli where id = $1', [id]))).toMatch(/foreign key|viola|violates/i);
    const libero = await nuovoArt();
    await s.query('delete from articoli where id = $1', [libero]);
    expect((await s.query('select count(*)::int n from articoli where id = $1', [libero])).rows[0].n).toBe(0);
  });

  test('giacenza iniziale (movimento "esistenza") sull\'anno indicato', async () => {
    const id = await nuovoArt();
    const tipi = (await s.query(`select codice from tipi_movimento where codice = 'esistenza'`)).rows;
    expect(tipi.length).toBe(1);
    await salva(u, { tipo: 'esistenza', sede_id: SMM, anno_acquisto: 2023, data_movimento: '2023-12-31' }, [{ articolo_id: id, quantita: 5, anno_acquisto: 2023 }]);
    expect(await contiTornano(SMM, id)).toBe(5);
    expect(await annoPositivi(SMM, id)).toEqual({ 2023: 5 });
  });
});

// ======================================================================================================
describe('3 – Vendite CAL SMM: pistola (barcode con anno o di oggi) e codice a mano danno lo stesso risultato', () => {
  test('tre vendite di 1 pezzo, una per modo: escono sempre dal lotto più vecchio', async () => {
    const id = await nuovoArt();
    const a = (await s.query('select codice, barcode from articoli where id = $1', [id])).rows[0];
    await carico(u, SMM, id, 2, { data_movimento: '2024-05-02' });
    await carico(u, SMM, id, 3);
    expect(await annoPositivi(SMM, id)).toEqual({ 2024: 2, [ANNO]: 3 });

    const conAnno = (await u.query('select barcode_con_anno($1::uuid, $2::int) b', [id, ANNO])).rows[0].b;
    const dallaPistola = async b => (await u.query('select articolo_id from leggi_barcode($1)', [b])).rows.map(r => r.articolo_id);
    const aMano = async c => (await u.query('select id from articoli where upper(codice) = upper($1) and attivo', [c])).rows.map(r => r.id);
    const trovati = [await dallaPistola(conAnno), await dallaPistola(a.barcode), await aMano(a.codice.toLowerCase())];
    for (const t of trovati) expect(t).toEqual([id]);

    await vendita(u, SMM, [{ articolo_id: trovati[0][0], quantita: 1 }]);             // etichetta del lotto nuovo
    expect(await annoPositivi(SMM, id)).toEqual({ 2024: 1, [ANNO]: 3 });              // ma esce dal vecchio
    await vendita(u, SMM, [{ articolo_id: trovati[1][0], quantita: 1 }]);
    await vendita(u, SMM, [{ articolo_id: trovati[2][0], quantita: 1 }]);
    expect(await annoPositivi(SMM, id)).toEqual({ [ANNO]: 2 });
    expect(await contiTornano(SMM, id)).toBe(2);
  });

  test('negozio ed e-commerce sullo stesso articolo: giornate separate, stessa giacenza, Definitivo', async () => {
    const id = await nuovoArt();
    await carico(u, SMM, id, 10);
    const neg = await vendita(u, SMM, [{ articolo_id: id, quantita: 3, prezzo: 20 }]);
    const eco = await vendita(u, SMM, [{ articolo_id: id, quantita: 2, prezzo: 20 }], { causale: 'E-COMMERCE – ' + unico('prova ') });
    expect(neg).not.toBe(eco);
    expect([await stato(s, neg), await stato(s, eco)]).toEqual(['Definitivo', 'Definitivo']);
    expect(await contiTornano(SMM, id)).toBe(5);
    await rpc(u, 'annulla_movimento', [eco], ['bigint']);
    expect(await contiTornano(SMM, id)).toBe(7);
  });

  test('(osservazione) quantità con decimali su un articolo a pezzi: il database le accetta', async () => {
    const id = await nuovoArt();
    await carico(u, SMM, id, 2);
    const e = await errore(vendita(u, SMM, [{ articolo_id: id, quantita: 0.5 }]));
    // oggi nessuna regola distingue articoli a pezzi da quelli a metri: la vendita di mezzo pezzo passa
    expect(e).toBeNull();
    expect(await contiTornano(SMM, id)).toBe(1.5);
  });
});

// ======================================================================================================
describe('5 – Magazzino Centrale: semilavorati A99/ e montaggio', () => {
  test('semilavorati A99/… del fornitore MAGAZZINO CENTRALE montati in un articolo finito', async () => {
    const fornMC = await nuovoForn({ ragione_sociale: unico('MAGAZZINO CENTRALE VC '), sede_collegata: MC }, [MC]);
    const parte = unico('');
    const nodo = await nuovoArt({ codice: `A99/${parte}N`, fornitore_id: fornMC, costo_netto: 4 });
    const coppa = await nuovoArt({ codice: `A99/${parte}C`, fornitore_id: fornMC, costo_netto: 6 });
    const calice = await nuovoArt({ codice: `A0110/${parte}`, fornitore_id: fornMC,
      componenti: [{ articolo_id: nodo, quantita: 1 }, { articolo_id: coppa, quantita: 2 }] });
    // il codice con lo slash resta com'è (non diventa A99-…)
    expect((await s.query('select codice from articoli where id = $1', [nodo])).rows[0].codice).toBe(`A99/${parte}N`);

    await carico(u, MC, nodo, 5); await carico(u, MC, coppa, 8);
    const m = await salva(u, { tipo: 'montaggio', sede_id: MC, anno_acquisto: ANNO },
      [{ articolo_id: calice, quantita: 3 }, { articolo_id: nodo, quantita: -3 }, { articolo_id: coppa, quantita: -6 }]);
    expect(await contiTornano(MC, calice)).toBe(3);
    expect(await contiTornano(MC, nodo)).toBe(2);
    expect(await contiTornano(MC, coppa)).toBe(2);
    expect(await annoPositivi(MC, calice)).toEqual({ [ANNO]: 3 });
    // un quarto calice non si monta: manca la coppa
    expect(await errore(salva(u, { tipo: 'montaggio', sede_id: MC, anno_acquisto: ANNO },
      [{ articolo_id: calice, quantita: 1 }, { articolo_id: nodo, quantita: -1 }, { articolo_id: coppa, quantita: -2 }])))
      .toBeNull();   // 2 coppe ci sono ancora: il quarto riesce
    expect(await errore(salva(u, { tipo: 'montaggio', sede_id: MC, anno_acquisto: ANNO },
      [{ articolo_id: calice, quantita: 1 }, { articolo_id: nodo, quantita: -1 }, { articolo_id: coppa, quantita: -2 }])))
      .toMatch(/Giacenza insufficiente/);
    // il montato va a SMM con un trasferimento e arriva solo alla ricezione
    const t = await salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: calice, quantita: 2 }]);
    expect(await giacenza(s, SMM, calice)).toBe(0);
    await rpc(u, 'conferma_ricezione', [t], ['bigint']);
    expect(await contiTornano(SMM, calice)).toBe(2);
    expect(await contiTornano(MC, calice)).toBe(2);
    // annullare il montaggio dopo che i montati sono partiti: bloccato (i calici non ci sono più tutti)
    expect(await errore(rpc(u, 'annulla_movimento', [m], ['bigint']))).not.toBeNull();
  });

  test('(osservazione) vendita nel Magazzino Centrale: il database la blocca?', async () => {
    const id = await nuovoArt();
    await carico(u, MC, id, 2);
    const e = await errore(vendita(u, MC, [{ articolo_id: id, quantita: 1 }]));
    // la regola "il Magazzino Centrale non fa vendite" (05/12/2026) è solo nelle pagine: il database accetta
    expect(e).toBeNull();
  });
});

// ======================================================================================================
describe('6 – Dopo tutte le prove insieme: niente inevasi negativi', () => {
  test('inevasi tra sedi e dei fornitori mai sotto zero', async () => {
    expect((await s.query('select count(*)::int n from inevasi where residuo < 0')).rows[0].n).toBe(0);
    expect((await s.query('select count(*)::int n from inevasi_fornitori where residuo < 0')).rows[0].n).toBe(0);
  });
});
