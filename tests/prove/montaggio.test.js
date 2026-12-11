// Articoli composti (montaggio): il calcolo vero del prototipo (js/movimenti-db.js, caricato in sola lettura, NON modificato)
// collegato al database di prova, più le regole del database sul movimento "montaggio".
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { utente, servizio, rpc, errore, nuovoArticolo, salva, carico, vendita, giacenza, giacenzaAttesa, giacenzaPerAnno, stato, SEDI } from '../support/helpers.js';
import { pulisciSede } from '../support/helpers.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const codice = fs.readFileSync(path.resolve(qui, '../../prototipo/js/movimenti-db.js'), 'utf8');
// ogni "computer" ha la sua pagina: il codice del prototipo caricato in un contesto suo (il codice di invio è per pagina, database/70)
function paginaPrototipo() {
  const contesto = vm.createContext({ console, Math, Date, JSON, Promise, Map, Set, Array, Object, String, Number, RegExp, Error,
    window: {}, document: { createElement: () => ({}), getElementById: () => null, body: { classList: { contains: () => false } } },
    sessionStorage: { getItem: () => null, setItem() {} }, location: { pathname: '', search: '' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {}, length: 0 },
    avviso() {}, registra() {}, numero: String, dbPronto: null });
  vm.runInContext(codice + '\nthis.montaggiPossibiliDb = montaggiPossibiliDb; this.salvaMontaggioDb = salvaMontaggioDb; this.costoMontato = costoMontato;', contesto);
  return contesto;
}
const contesto = paginaPrototipo();
const { montaggiPossibiliDb, salvaMontaggioDb, costoMontato } = contesto;

/** Piccolo "client Supabase" sopra il database di prova: solo le chiamate che usa il montaggio. */
function clientSupabase(c) {
  return {
    from(tabella) {
      const f = [], v = [];
      const q = {
        select() { return q; },
        neq(col, val) { v.push(val); f.push(`${col}::text <> $${v.length}`); return q; },
        eq(col, val) { v.push(val); f.push(`${col} = $${v.length}`); return q; },
        in(col, val) { v.push(val); f.push(`${col}::text = any($${v.length}::text[])`); return q; },
        then(ok, ko) { return c.query(`select * from ${tabella}${f.length ? ' where ' + f.join(' and ') : ''}`, v).then(r => ({ data: r.rows, error: null }), e => ({ data: null, error: e })).then(ok, ko); }
      };
      return q;
    },
    async rpc(nome, a) {
      try { return { data: await rpc(c, nome, [a.p_id, a.p_mov, a.p_righe], ['bigint', 'jsonb', 'jsonb']), error: null }; }
      catch (e) { return { data: null, error: e }; }
    }
  };
}

let u, s, db;
const MC = SEDI.mc, SMM = SEDI.smm;
beforeAll(async () => { u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); db = clientSupabase(u); });
afterAll(async () => { await u.end(); await s.end(); });

const prodotto = (extra = {}) => nuovoArticolo(s, extra);
const ricetta = async (art, parti) => { await s.query('update articoli set componenti = $1::jsonb where id = $2', [JSON.stringify(parti.map(([a, q]) => ({ articolo_id: a.id, quantita: q }))), art.id]); };
const caricaTutti = async (sede, coppie) => { for (const [a, q] of coppie) if (q > 0) await carico(u, sede, a.id, q); };
const massimo = async (sede, art) => { const r = await montaggiPossibiliDb(db, sede, [], art.id); return r.length ? r[0].massimo : null; };
async function monta(sede, art, n) {
  const [voce] = await montaggiPossibiliDb(db, sede, [], art.id);
  return salvaMontaggioDb(db, sede, [{ voce, n }], null, 'carico');
}
async function coerente(articoli, sedi) {
  for (const a of articoli) for (const sd of sedi) {
    const g = await giacenza(s, sd, a.id);
    expect(g).toBeCloseTo(await giacenzaAttesa(s, sd, a.id), 2);
    expect(g).toBeGreaterThanOrEqual(0);
    expect(Object.values(await giacenzaPerAnno(s, sd, a.id)).reduce((t, x) => t + x, 0)).toBeCloseTo(g, 2);
  }
}
const sedePulita = async (sede) => { await pulisciSede(s, sede); return sede; };

describe('Calcolo dei pezzi montabili e montaggio (codice vero del prototipo)', () => {
  test('1 ASS = 1 ABB + 1 ADD + 1 AVV: con 30/30/30 si montano 30 e i componenti vanno a zero', async () => {
    const sede = await sedePulita(SEDI.lc);
    const [ass, abb, add, avv] = [await prodotto(), await prodotto(), await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1], [add, 1], [avv, 1]]);
    await caricaTutti(sede, [[abb, 30], [add, 30], [avv, 30]]);
    expect(await massimo(sede, ass)).toBe(30);
    await monta(sede, ass, 30);
    expect([await giacenza(s, sede, ass.id), await giacenza(s, sede, abb.id), await giacenza(s, sede, add.id), await giacenza(s, sede, avv.id)]).toEqual([30, 0, 0, 0]);
    await coerente([ass, abb, add, avv], [sede]);
  });

  test('avanzi: 32 ABB, 30 ADD, 31 AVV → si montano 30 e restano 2 ABB e 1 AVV', async () => {
    const sede = await sedePulita(SEDI.ls);
    const [ass, abb, add, avv] = [await prodotto(), await prodotto(), await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1], [add, 1], [avv, 1]]);
    await caricaTutti(sede, [[abb, 32], [add, 30], [avv, 31]]);
    expect(await massimo(sede, ass)).toBe(30);
    await monta(sede, ass, 30);
    expect([await giacenza(s, sede, ass.id), await giacenza(s, sede, abb.id), await giacenza(s, sede, add.id), await giacenza(s, sede, avv.id)]).toEqual([30, 2, 0, 1]);
    expect(await massimo(sede, ass)).toBe(0);
    await coerente([ass, abb, add, avv], [sede]);
  });

  test('rapporti diversi da 1:1 (2 ABB + 3 ADD per uno): 7 e 10 → 3 pezzi, avanzano 1 e 1', async () => {
    const sede = await sedePulita(SEDI.cf);
    const [ass, abb, add] = [await prodotto(), await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 2], [add, 3]]);
    await caricaTutti(sede, [[abb, 7], [add, 10]]);
    expect(await massimo(sede, ass)).toBe(3);
    await monta(sede, ass, 3);
    expect([await giacenza(s, sede, abb.id), await giacenza(s, sede, add.id), await giacenza(s, sede, ass.id)]).toEqual([1, 1, 3]);
    await coerente([ass, abb, add], [sede]);
  });

  test('quantità non multiple: 5 ABB per 2 per uno → 2 pezzi; con 1 ABB → 0', async () => {
    const sede = await sedePulita(SEDI.ce);
    const [ass, abb] = [await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 2]]);
    await carico(u, sede, abb.id, 1);
    expect(await massimo(sede, ass)).toBe(0);
    await carico(u, sede, abb.id, 4);
    expect(await massimo(sede, ass)).toBe(2);
  });

  test('niente decimali (51, 09/12/2026): mezzo pezzo per montato e carichi con la virgola rifiutati; 2 m per pezzo con 9 m → 4, resta 1', async () => {
    const sede = await sedePulita(SEDI.se);
    const [ass, nastro] = [await prodotto(), await prodotto()];
    expect(await errore(ricetta(ass, [[nastro, 0.5]]))).toMatch(/componenti_senza_decimali/);
    expect(await errore(carico(u, sede, nastro.id, 2.3))).toMatch(/QUANTITA_DECIMALE/);
    await ricetta(ass, [[nastro, 2]]);
    await carico(u, sede, nastro.id, 9);
    expect(await massimo(sede, ass)).toBe(4);
    await monta(sede, ass, 4);
    expect(await giacenza(s, sede, nastro.id)).toBe(1);
    await coerente([ass, nastro], [sede]);
  });

  test('componente mancante (zero o mai caricato): niente da montare', async () => {
    const sede = await sedePulita(SEDI.fl);
    const [ass, abb, add] = [await prodotto(), await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1], [add, 1]]);
    await carico(u, sede, abb.id, 10);   // ADD mai caricato
    expect(await massimo(sede, ass)).toBe(0);
    await carico(u, sede, add.id, 4);
    await vendita(u, sede, [{ articolo_id: add.id, quantita: 4 }]);   // ADD tornato a zero
    expect(await massimo(sede, ass)).toBe(0);
  });

  test('articolo composto senza componenti: ignorato; componente che non esiste più: zero', async () => {
    const sede = await sedePulita(SEDI.li);
    const vuoto = await prodotto();
    await s.query(`update articoli set componenti = '[]' where id = $1`, [vuoto.id]);
    expect(await massimo(sede, vuoto)).toBeNull();
    const ass = await prodotto();
    await s.query(`update articoli set componenti = $1::jsonb where id = $2`, [JSON.stringify([{ articolo_id: '00000000-0000-0000-0000-000000000001', quantita: 1 }]), ass.id]);
    expect(await massimo(sede, ass)).toBe(0);
  });

  test('differenze tra sedi: i pezzi del Magazzino Centrale non servono a montare a SMM, e viceversa', async () => {
    const [ass, abb] = [await prodotto(), await prodotto()];
    await sedePulita(MC); await sedePulita(SMM);
    await ricetta(ass, [[abb, 1]]);
    await carico(u, MC, abb.id, 5);
    expect(await massimo(MC, ass)).toBe(5);
    expect(await massimo(SMM, ass)).toBe(0);
    await monta(MC, ass, 5);
    expect([await giacenza(s, MC, ass.id), await giacenza(s, SMM, ass.id)]).toEqual([5, 0]);
    await coerente([ass, abb], [MC, SMM]);
  });

  test('i montati si possono trasferire a un\'altra sede e ricevere: i pezzi non ricompaiono', async () => {
    const [ass, abb] = [await prodotto(), await prodotto()];
    await sedePulita(MC); await sedePulita(SMM);
    await ricetta(ass, [[abb, 2]]);
    await carico(u, MC, abb.id, 8);
    await monta(MC, ass, 4);
    const t = await salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: ass.id, quantita: 3 }]);
    await rpc(u, 'conferma_ricezione', [t], ['bigint']);
    expect([await giacenza(s, MC, ass.id), await giacenza(s, SMM, ass.id), await giacenza(s, MC, abb.id)]).toEqual([1, 3, 0]);
    await coerente([ass, abb], [MC, SMM]);
  });

  test('costo del montato = somma dei pezzi × quantità (arrotondata al centesimo)', async () => {
    const sede = await sedePulita(SEDI.mi);
    const [ass, abb, add] = [await prodotto(), await prodotto({ costo_netto: 3.333 }), await prodotto({ costo_netto: 1.1 })];
    await ricetta(ass, [[abb, 3], [add, 2]]);
    await caricaTutti(sede, [[abb, 3], [add, 2]]);
    const [voce] = await montaggiPossibiliDb(db, sede, [], ass.id);
    expect(costoMontato(voce)).toBeCloseTo(3 * 3.33 + 2 * 1.1, 2)   // il costo si salva ai centesimi: 3,333 diventa 3,33;
  });
});

describe('Montaggio: modifiche, annulli e cambi di composizione dopo i movimenti', () => {
  test('cambio ricetta DOPO il montaggio: annullando il vecchio montaggio tornano i pezzi che aveva usato, non quelli della ricetta nuova', async () => {
    const sede = await sedePulita(SEDI.pa);
    const [ass, abb, add] = [await prodotto(), await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1]]);
    await carico(u, sede, abb.id, 6);
    const m = await monta(sede, ass, 3);
    await ricetta(ass, [[abb, 2], [add, 5]]);        // ricetta cambiata
    await rpc(u, 'annulla_movimento', [m], ['bigint']);
    expect([await giacenza(s, sede, abb.id), await giacenza(s, sede, add.id), await giacenza(s, sede, ass.id)]).toEqual([6, 0, 0]);
    await coerente([ass, abb, add], [sede]);
  });

  test('cambio ricetta tra due montaggi: ognuno usa la ricetta del suo momento, i conti restano esatti', async () => {
    const sede = await sedePulita(SEDI.ba);
    const [ass, abb, add] = [await prodotto(), await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1]]);
    await caricaTutti(sede, [[abb, 10], [add, 10]]);
    await monta(sede, ass, 4);                        // usa 4 ABB
    await ricetta(ass, [[abb, 2], [add, 1]]);
    await monta(sede, ass, 3);                        // usa 6 ABB e 3 ADD
    expect([await giacenza(s, sede, abb.id), await giacenza(s, sede, add.id), await giacenza(s, sede, ass.id)]).toEqual([0, 7, 7]);
    await coerente([ass, abb, add], [sede]);
  });

  test('montaggio e vendita dei pezzi: i pezzi già venduti non si montano; annullare la vendita li rende di nuovo disponibili', async () => {
    const sede = await sedePulita(SEDI.ca);
    const [ass, abb] = [await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1]]);
    await carico(u, sede, abb.id, 5);
    const v = await vendita(u, sede, [{ articolo_id: abb.id, quantita: 5 }]);
    expect(await massimo(sede, ass)).toBe(0);
    await rpc(u, 'annulla_movimento', [v], ['bigint']);
    expect(await massimo(sede, ass)).toBe(5);
  });

  test('annullare il CARICO dei pezzi dopo il montaggio: bloccato (i pezzi sono già dentro i montati)', async () => {
    const sede = await sedePulita(SEDI.zu);
    const [ass, abb] = [await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1]]);
    const car = await carico(u, sede, abb.id, 5);
    await monta(sede, ass, 5);
    expect(await errore(rpc(u, 'annulla_movimento', [car], ['bigint']))).toMatch(/Non si può annullare|insufficiente|sotto zero/);
    expect(await giacenza(s, sede, ass.id)).toBe(5);
    await coerente([ass, abb], [sede]);
  });

  test('montaggio parziale dopo un montaggio già fatto con gli stessi pezzi: la somma non supera mai i pezzi', async () => {
    const sede = await sedePulita(SEDI.es);
    const [ass, abb] = [await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1]]);
    await carico(u, sede, abb.id, 5);
    await monta(sede, ass, 3);
    expect(await massimo(sede, ass)).toBe(2);
    await monta(sede, ass, 2);
    expect(await massimo(sede, ass)).toBe(0);
    await coerente([ass, abb], [sede]);
  });

  test('un articolo che è pezzo di due montati: i pezzi si dividono, mai più di quelli che ci sono', async () => {
    const sede = await sedePulita(SEDI.ci);
    const [a1, a2, abb] = [await prodotto(), await prodotto(), await prodotto()];
    await ricetta(a1, [[abb, 1]]); await ricetta(a2, [[abb, 1]]);
    await carico(u, sede, abb.id, 5);
    const [v1] = await montaggiPossibiliDb(db, sede, [], a1.id), [v2] = await montaggiPossibiliDb(db, sede, [], a2.id);
    await salvaMontaggioDb(db, sede, [{ voce: v1, n: 5 }], null, 'carico');
    // v2 era calcolato con 5 pezzi che ora non ci sono più: il database deve rifiutare
    const err = await errore(salvaMontaggioDb(db, sede, [{ voce: v2, n: 5 }], null, 'carico'));
    expect(err).toMatch(/Giacenza insufficiente/);
    await coerente([a1, a2, abb], [sede]);
  });

  test('due montaggi contemporanei dagli stessi pezzi (due computer): ne riesce uno solo', async () => {
    const sede = await sedePulita(SEDI.mi);
    const [ass, abb] = [await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1]]);
    await carico(u, sede, abb.id, 5);
    const u2 = await utente(inject('dbUrl')), u3 = await utente(inject('dbUrl'));
    try {
      const [v2] = await montaggiPossibiliDb(clientSupabase(u2), sede, [], ass.id);
      const [v3] = await montaggiPossibiliDb(clientSupabase(u3), sede, [], ass.id);
      const altroComputer = paginaPrototipo();
      const esiti = await Promise.all([errore(salvaMontaggioDb(clientSupabase(u2), sede, [{ voce: v2, n: 5 }], null, 'carico')),
                                       errore(altroComputer.salvaMontaggioDb(clientSupabase(u3), sede, [{ voce: v3, n: 5 }], null, 'carico'))]);
      expect(esiti.filter(x => x === null)).toHaveLength(1);
      expect([await giacenza(s, sede, ass.id), await giacenza(s, sede, abb.id)]).toEqual([5, 0]);
    } finally { await u2.end(); await u3.end(); }
  });
});

describe('Composizioni strane in anagrafica', () => {
  test('ciclo A = B e B = A: il calcolo non si blocca e i conti restano esatti', async () => {
    const sede = await sedePulita(SEDI.lc);
    const [a, b] = [await prodotto(), await prodotto()];
    await ricetta(a, [[b, 1]]); await ricetta(b, [[a, 1]]);
    await carico(u, sede, a.id, 3);
    expect(await massimo(sede, b)).toBe(3);
    await monta(sede, b, 3);                       // B nasce dalla A
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, b.id)]).toEqual([0, 3]);
    await coerente([a, b], [sede]);
  });

  test('articolo composto da se stesso: il database lo rifiuta (anche se la scheda fosse aggirata)', async () => {
    const a = await prodotto();
    expect(await errore(ricetta(a, [[a, 1]]))).toMatch(/articoli_non_composto_da_se_stesso|violates check/);
    expect((await s.query('select componenti from articoli where id = $1', [a.id])).rows[0].componenti).toEqual([]);
    // anche insieme ad altri pezzi
    const b = await prodotto();
    expect(await errore(ricetta(a, [[b, 1], [a, 2]]))).toMatch(/articoli_non_composto_da_se_stesso|violates check/);
    // un pezzo diverso resta ammesso
    await ricetta(a, [[b, 1]]);
  });

  test('quantità del componente zero o mancante in anagrafica: il prototipo la legge come 1 (non divide per zero)', async () => {
    const sede = await sedePulita(SEDI.cf);
    const [ass, abb] = [await prodotto(), await prodotto()];
    await s.query(`update articoli set componenti = $1::jsonb where id = $2`, [JSON.stringify([{ articolo_id: abb.id, quantita: 0 }]), ass.id]);
    await carico(u, sede, abb.id, 3);
    expect(await massimo(sede, ass)).toBe(3);
  });
});

describe('Il database controlla il montaggio (non si fida della pagina)', () => {
  const righe = (parti, n) => parti;
  test('montaggio con SOLO la riga dei montati (nessun pezzo che esce): rifiutato, sarebbe merce dal nulla', async () => {
    const sede = await sedePulita(SEDI.ce);
    const [ass, abb] = [await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1]]);
    expect(await errore(salva(u, { tipo: 'montaggio', sede_id: sede, anno_acquisto: 2026 }, [{ articolo_id: ass.id, quantita: 50 }]))).not.toBeNull();
    expect(await giacenza(s, sede, ass.id)).toBe(0);
  });

  test('montaggio che usa meno pezzi di quelli della composizione: rifiutato', async () => {
    const sede = await sedePulita(SEDI.se);
    const [ass, abb, add] = [await prodotto(), await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1], [add, 1]]);
    await caricaTutti(sede, [[abb, 5], [add, 5]]);
    expect(await errore(salva(u, { tipo: 'montaggio', sede_id: sede, anno_acquisto: 2026 },
      [{ articolo_id: ass.id, quantita: 5 }, { articolo_id: abb.id, quantita: -5 }]))).not.toBeNull();   // manca ADD
    expect(await errore(salva(u, { tipo: 'montaggio', sede_id: sede, anno_acquisto: 2026 },
      [{ articolo_id: ass.id, quantita: 5 }, { articolo_id: abb.id, quantita: -2 }, { articolo_id: add.id, quantita: -5 }]))).not.toBeNull();   // ABB troppo pochi
  });

  test('montaggio di un articolo senza composizione: rifiutato', async () => {
    const sede = await sedePulita(SEDI.fl);
    const [ass, abb] = [await prodotto(), await prodotto()];
    await carico(u, sede, abb.id, 5);
    expect(await errore(salva(u, { tipo: 'montaggio', sede_id: sede, anno_acquisto: 2026 },
      [{ articolo_id: ass.id, quantita: 5 }, { articolo_id: abb.id, quantita: -5 }]))).not.toBeNull();
  });

  test('montaggio con pezzi in più della composizione (consumo extra): rifiutato', async () => {
    const sede = await sedePulita(SEDI.li);
    const [ass, abb] = [await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 1]]);
    await carico(u, sede, abb.id, 10);
    expect(await errore(salva(u, { tipo: 'montaggio', sede_id: sede, anno_acquisto: 2026 },
      [{ articolo_id: ass.id, quantita: 5 }, { articolo_id: abb.id, quantita: -8 }]))).not.toBeNull();
  });

  test('un montaggio corretto, ridotto dopo (meno pezzi), è accettato e i pezzi non usati tornano', async () => {
    const sede = await sedePulita(SEDI.pa);
    const [ass, abb] = [await prodotto(), await prodotto()];
    await ricetta(ass, [[abb, 2]]);
    await carico(u, sede, abb.id, 10);
    const id = await salva(u, { tipo: 'montaggio', sede_id: sede, anno_acquisto: 2026 }, [{ articolo_id: ass.id, quantita: 5 }, { articolo_id: abb.id, quantita: -10 }]);
    await salva(u, { tipo: 'montaggio', sede_id: sede, anno_acquisto: 2026 }, [{ articolo_id: ass.id, quantita: 3 }, { articolo_id: abb.id, quantita: -6 }], id);
    expect([await giacenza(s, sede, ass.id), await giacenza(s, sede, abb.id)]).toEqual([3, 4]);
    expect(await stato(s, id)).toBe('Definitivo');
  });
});
