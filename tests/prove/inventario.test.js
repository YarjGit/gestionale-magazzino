// Inventari di prova: tutto il magazzino / solo una parte, anno di acquisto, non sparati, eliminati, permessi, concorrenza e prove casuali.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, salva, carico, vendita, giacenza, giacenzaAttesa, giacenzaPerAnno, stato, SEDI } from '../support/helpers.js';

let u, s;
beforeAll(async () => { u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
afterAll(async () => { await u.end(); await s.end(); });

const ANNO = new Date().getFullYear();
/** Una sede "pulita" per ogni prova (l'inventario di "tutto il magazzino" tocca tutti gli articoli della sede). */
async function sedePulita(sede) {
  await s.query('delete from movimenti where sede_id = $1 or sede_altra_id = $1', [sede]);
  return sede;
}
/** Bozza di inventario (Provvisorio): righe = [{ articolo, contati, anno?, azione? }] */
function bozza(sede, righe, tutto = true) {
  return salva(u, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: tutto ? 'Tutto il magazzino' : 'Solo una parte' },
    righe.map(r => ({ articolo_id: r.articolo.id, quantita: 0, quantita_contata: r.azione ? null : r.contati, azione: r.azione ?? null, prezzo: 5,
      ...(r.anno ? { anno_acquisto: r.anno } : {}) })));
}
const conferma = (id, c = u) => rpc(c, 'conferma_inventario', [id], ['bigint']);

describe('Inventario di tutto il magazzino', () => {
  test('i contati sostituiscono la giacenza; i non sparati vanno a zero; "lascia" resta com\'è', async () => {
    const sede = await sedePulita(SEDI.ba);
    const [a, b, c] = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s)];
    await carico(u, sede, a.id, 10); await carico(u, sede, b.id, 5); await carico(u, sede, c.id, 3);
    const id = await bozza(sede, [{ articolo: a, contati: 8 }, { articolo: c, azione: 'lascia' }]);
    // finché è in corso (Provvisorio) la giacenza non cambia
    expect(await giacenza(s, sede, a.id)).toBe(10);
    const esito = await conferma(id);
    expect(esito).toMatchObject({ contati: 1, azzerati: 1, lasciati: 1, eliminati: 0 });
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, b.id), await giacenza(s, sede, c.id)]).toEqual([8, 0, 3]);
    expect(await stato(s, id)).toBe('Definitivo');
  });

  test('pezzi contati per anno di acquisto: i lotti vecchi spariscono e restano solo gli anni contati', async () => {
    const sede = await sedePulita(SEDI.ca);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 5, {}, { anno_acquisto: 2019 });
    await carico(u, sede, a.id, 5, {}, { anno_acquisto: 2021 });
    const id = await bozza(sede, [{ articolo: a, contati: 3, anno: 2018 }, { articolo: a, contati: 4, anno: ANNO }]);
    await conferma(id);
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2018: 3, [ANNO]: 4 });
    expect(await giacenza(s, sede, a.id)).toBe(7);
  });

  test('stesso articolo sparato in più righe dello stesso anno: le quantità si sommano', async () => {
    const sede = await sedePulita(SEDI.zu);
    const a = await nuovoArticolo(s);
    const id = await bozza(sede, [{ articolo: a, contati: 2, anno: 2022 }, { articolo: a, contati: 3, anno: 2022 }, { articolo: a, contati: 1, anno: 2023 }]);
    await conferma(id);
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2022: 5, 2023: 1 });
  });

  test('contati più della giacenza, e articolo che non c\'era in giacenza: la giacenza diventa quella contata', async () => {
    const sede = await sedePulita(SEDI.ce);
    const a = await nuovoArticolo(s), nuovo = await nuovoArticolo(s);
    await carico(u, sede, a.id, 2);
    await conferma(await bozza(sede, [{ articolo: a, contati: 9 }, { articolo: nuovo, contati: 4 }]));
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, nuovo.id)]).toEqual([9, 4]);
  });

  test('articolo sparato ma contato 0 pezzi: va a zero', async () => {
    const sede = await sedePulita(SEDI.lc);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 6);
    await conferma(await bozza(sede, [{ articolo: a, contati: 0 }]));
    expect(await giacenza(s, sede, a.id)).toBe(0);
  });

  test('giacenza di partenza NEGATIVA (errore del passato): l\'inventario la corregge, sia per i contati sia per i non sparati', async () => {
    const sede = await sedePulita(SEDI.cf);
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    for (const art of [a, b]) {   // uscite senza carico, scritte direttamente (come venivano dal vecchio gestionale)
      const m = (await s.query(`insert into movimenti (tipo, stato, sede_id, data_movimento) values ('vendite_giornaliere', 'Definitivo', $1, current_date) returning id`, [sede])).rows[0].id;
      await s.query('insert into movimenti_righe (movimento_id, articolo_id, quantita) values ($1, $2, 3)', [m, art.id]);
    }
    expect(await giacenza(s, sede, a.id)).toBe(-3);
    await conferma(await bozza(sede, [{ articolo: a, contati: 2 }]));
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, b.id)]).toEqual([2, 0]);
  });

  test('(regola del 03/12/2026) durante l\'inventario la vendita è bloccata: la giacenza non cambia tra bozza e conferma', async () => {
    const sede = await sedePulita(SEDI.ls);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 10);
    const id = await bozza(sede, [{ articolo: a, contati: 7 }]);
    expect(await errore(vendita(u, sede, [{ articolo_id: a.id, quantita: 4 }]))).toMatch(/Inventario in corso/);
    expect(await giacenza(s, sede, a.id)).toBe(10);
    await conferma(id);
    expect(await giacenza(s, sede, a.id)).toBe(7);
  });

  describe('Vendite bloccate durante l\'inventario', () => {
    test('anche per un inventario di una sola parte; un\'altra sede continua a vendere', async () => {
      const sede = await sedePulita(SEDI.cf), altra = await sedePulita(SEDI.ce);
      const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
      await carico(u, sede, a.id, 5); await carico(u, sede, b.id, 5); await carico(u, altra, a.id, 5);
      const id = await bozza(sede, [{ articolo: a, contati: 4 }], false);
      expect(await errore(vendita(u, sede, [{ articolo_id: b.id, quantita: 1 }]))).toMatch(/Inventario in corso/);   // anche un articolo non contato
      await vendita(u, altra, [{ articolo_id: a.id, quantita: 1 }]);
      expect(await giacenza(s, altra, a.id)).toBe(4);
      await conferma(id);
      await vendita(u, sede, [{ articolo_id: b.id, quantita: 1 }]);   // chiuso: si vende di nuovo
      expect(await giacenza(s, sede, b.id)).toBe(4);
    });

    test('vendite e-commerce incluse; modificare, annullare o eliminare una vendita già salvata: bloccato', async () => {
      const sede = await sedePulita(SEDI.se);
      const a = await nuovoArticolo(s);
      await carico(u, sede, a.id, 10);
      const ven = await vendita(u, sede, [{ articolo_id: a.id, quantita: 2 }]);
      const id = await bozza(sede, [{ articolo: a, contati: 8 }]);
      expect(await errore(vendita(u, sede, [{ articolo_id: a.id, quantita: 1 }], { causale: 'E-COMMERCE – vendite online del giorno' }))).toMatch(/Inventario in corso/);
      expect(await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: sede, _doppia_ok: true, causale: unico('V') }, [{ articolo_id: a.id, quantita: 5 }], ven))).toMatch(/Inventario in corso/);
      expect(await errore(rpc(u, 'annulla_movimento', [ven], ['bigint']))).toMatch(/Inventario in corso/);
      expect(await errore(rpc(u, 'elimina_movimento', [ven], ['bigint']))).toMatch(/Inventario in corso/);
      expect(await giacenza(s, sede, a.id)).toBe(8);
      await conferma(id);
      await rpc(u, 'annulla_movimento', [ven], ['bigint']);   // inventario chiuso: ora si può
    });

    test('inventario annullato: le vendite ripartono; una vendita Provvisoria (bozza) si può salvare anche durante', async () => {
      const sede = await sedePulita(SEDI.fl);
      const a = await nuovoArticolo(s);
      await carico(u, sede, a.id, 5);
      const id = await bozza(sede, [{ articolo: a, contati: 5 }]);
      await vendita(u, sede, [{ articolo_id: a.id, quantita: 1 }], { stato: 'Provvisorio' });
      expect(await giacenza(s, sede, a.id)).toBe(5);
      await rpc(u, 'annulla_movimento', [id], ['bigint']);
      await vendita(u, sede, [{ articolo_id: a.id, quantita: 1 }]);
      expect(await giacenza(s, sede, a.id)).toBe(4);
    });

    test('la regola riguarda solo le vendite: un carico durante l\'inventario resta possibile', async () => {
      const sede = await sedePulita(SEDI.li);
      const a = await nuovoArticolo(s);
      await bozza(sede, [{ articolo: a, contati: 0 }]);
      await carico(u, sede, a.id, 3);
      expect(await giacenza(s, sede, a.id)).toBe(3);
    });
  });

  test('dopo l\'inventario le vendite tolgono dal lotto più vecchio contato', async () => {
    const sede = await sedePulita(SEDI.li);
    const a = await nuovoArticolo(s);
    await conferma(await bozza(sede, [{ articolo: a, contati: 2, anno: 2018 }, { articolo: a, contati: 5, anno: 2024 }]));
    await vendita(u, sede, [{ articolo_id: a.id, quantita: 3 }]);
    expect(await giacenzaPerAnno(s, sede, a.id)).toEqual({ 2024: 4 });   // il lotto 2018 è finito: non compare più
  });

  test('le altre sedi non vengono toccate', async () => {
    const sede = await sedePulita(SEDI.fl), altra = SEDI.se;
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 5); await carico(u, altra, a.id, 7);
    await conferma(await bozza(sede, [{ articolo: a, contati: 1 }]));
    expect([await giacenza(s, sede, a.id), await giacenza(s, altra, a.id)]).toEqual([1, 7]);
  });

  test('i conti tornano: la somma dei movimenti è la giacenza, anche per anno', async () => {
    const sede = await sedePulita(SEDI.es);
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await carico(u, sede, a.id, 9, {}, { anno_acquisto: 2020 }); await carico(u, sede, b.id, 2);
    await conferma(await bozza(sede, [{ articolo: a, contati: 6, anno: 2021 }, { articolo: b, azione: 'lascia' }]));
    for (const x of [a, b]) {
      expect(await giacenza(s, sede, x.id)).toBeCloseTo(await giacenzaAttesa(s, sede, x.id), 2);
      const lotti = await giacenzaPerAnno(s, sede, x.id);
      expect(Object.values(lotti).reduce((t, q) => t + q, 0)).toBeCloseTo(await giacenza(s, sede, x.id), 2);
    }
  });
});

describe('Inventario di una parte', () => {
  test('cambiano solo gli articoli sparati; gli altri restano com\'erano', async () => {
    const sede = await sedePulita(SEDI.ci);
    const a = await nuovoArticolo(s), b = await nuovoArticolo(s);
    await carico(u, sede, a.id, 10); await carico(u, sede, b.id, 10);
    const esito = await conferma(await bozza(sede, [{ articolo: a, contati: 4 }], false));
    expect(esito).toMatchObject({ contati: 1, azzerati: 0 });
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, b.id)]).toEqual([4, 10]);
  });
});

describe('Articoli eliminati dall\'inventario', () => {
  test('"elimina": giacenza a zero e articolo disattivato se nessun\'altra sede ne ha', async () => {
    const sede = await sedePulita(SEDI.mi);
    const a = await nuovoArticolo(s), tieni = await nuovoArticolo(s);
    await carico(u, sede, a.id, 4); await carico(u, sede, tieni.id, 1);
    const esito = await conferma(await bozza(sede, [{ articolo: tieni, contati: 1 }, { articolo: a, azione: 'elimina' }]));
    expect(esito.eliminati).toBe(1);
    expect(await giacenza(s, sede, a.id)).toBe(0);
    expect((await s.query('select attivo from articoli where id = $1', [a.id])).rows[0].attivo).toBe(false);
    expect((await s.query('select attivo from articoli where id = $1', [tieni.id])).rows[0].attivo).toBe(true);
  });

  test('"elimina" ma un\'altra sede ne ha ancora: giacenza a zero qui, articolo resta attivo e viene segnalato', async () => {
    const sede = await sedePulita(SEDI.pa);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 4); await carico(u, SEDI.mc, a.id, 2);
    const esito = await conferma(await bozza(sede, [{ articolo: a, azione: 'elimina' }]));
    expect(esito.non_disattivati).toEqual([a.codice]);
    expect(await giacenza(s, sede, a.id)).toBe(0);
    expect((await s.query('select attivo from articoli where id = $1', [a.id])).rows[0].attivo).toBe(true);
    expect(await giacenza(s, SEDI.mc, a.id)).toBeGreaterThanOrEqual(2);
  });
});

describe('Chi può confermare e quante volte', () => {
  test('un operatore semplice non può confermare; amministratore e responsabile magazzino sì', async () => {
    const sede = await sedePulita(SEDI.smm);
    const a = await nuovoArticolo(s);
    const id = await bozza(sede, [{ articolo: a, contati: 3 }]);
    const op = await utente(inject('dbUrl'), 'oper@prova.test');
    expect(await errore(conferma(id, op))).toMatch(/Solo l'amministratore o il responsabile/);
    expect(await stato(s, id)).toBe('Provvisorio');
    const resp = await utente(inject('dbUrl'), 'resp@prova.test');
    await conferma(id, resp);
    expect(await giacenza(s, sede, a.id)).toBe(3);
    await op.end(); await resp.end();
  });

  test('un inventario già confermato non si conferma di nuovo, e un movimento qualsiasi non è un inventario', async () => {
    const sede = await sedePulita(SEDI.mc);
    const a = await nuovoArticolo(s);
    const id = await bozza(sede, [{ articolo: a, contati: 3 }]);
    await conferma(id);
    expect(await errore(conferma(id))).toMatch(/non è in corso/);
    const altro = await carico(u, sede, a.id, 1);
    expect(await errore(conferma(altro))).toMatch(/non trovato/);
    expect(await errore(conferma(999999999))).toMatch(/non trovato/);
    expect(await giacenza(s, sede, a.id)).toBe(4);
  });

  test('due persone confermano lo stesso inventario insieme: ne vale una sola', async () => {
    const sede = await sedePulita(SEDI.fi);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 10);
    const id = await bozza(sede, [{ articolo: a, contati: 6 }]);
    const clients = await Promise.all([1, 2, 3, 4].map(() => utente(inject('dbUrl'))));
    const esiti = await Promise.all(clients.map(c => errore(conferma(id, c))));
    await Promise.all(clients.map(c => c.end()));
    expect(esiti.filter(e => e === null)).toHaveLength(1);
    expect(await giacenza(s, sede, a.id)).toBe(6);
  });

  test('un inventario annullato prima della conferma non si può confermare', async () => {
    const sede = await sedePulita(SEDI.mc);
    const a = await nuovoArticolo(s);
    await carico(u, sede, a.id, 5);
    const id = await bozza(sede, [{ articolo: a, contati: 1 }]);
    await rpc(u, 'annulla_movimento', [id], ['bigint']);
    expect(await errore(conferma(id))).toMatch(/non è in corso/);
    expect(await giacenza(s, sede, a.id)).toBe(5);
  });
});

describe('Inventari casuali (le regole valgono per qualsiasi combinazione)', () => {
  // generatore con seme fisso: se una prova fallisce si può rifare identica
  const prng = (seme) => () => { seme |= 0; seme = (seme + 0x6D2B79F5) | 0; let t = Math.imul(seme ^ (seme >>> 15), 1 | seme); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  test.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('inventario casuale numero %i', async (seme) => {
    const caso = prng(seme * 7919);
    const sede = await sedePulita(SEDI.lc);
    const n = 3 + Math.floor(caso() * 5);
    const articoli = [];
    for (let i = 0; i < n; i++) articoli.push(await nuovoArticolo(s));
    // giacenza di partenza casuale su due anni
    for (const a of articoli) {
      const q1 = Math.floor(caso() * 10), q2 = Math.floor(caso() * 10);
      if (q1) await carico(u, sede, a.id, q1, {}, { anno_acquisto: 2018 });
      if (q2) await carico(u, sede, a.id, q2, {}, { anno_acquisto: 2023 });
    }
    const atteso = new Map();      // articolo → { anno: quantità }
    const righe = [];
    for (const a of articoli) {
      const sorte = caso();
      if (sorte < 0.2) continue;                                   // non sparato → a zero
      if (sorte < 0.3) { righe.push({ articolo: a, azione: 'lascia' }); atteso.set(a.id, 'lascia'); continue; }
      const lotti = {};
      for (const anno of [2015, 2018, ANNO]) { const q = Math.floor(caso() * 6); if (q) { righe.push({ articolo: a, contati: q, anno }); lotti[anno] = q; } }
      if (!Object.keys(lotti).length) righe.push({ articolo: a, contati: 0 });
      atteso.set(a.id, lotti);
    }
    const prima = new Map();
    for (const a of articoli) prima.set(a.id, await giacenza(s, sede, a.id));
    if (!righe.length) righe.push({ articolo: articoli[0], contati: 1, anno: ANNO }), atteso.set(articoli[0].id, { [ANNO]: 1 });
    await conferma(await bozza(sede, righe));
    for (const a of articoli) {
      const att = atteso.get(a.id);
      if (att === 'lascia') { expect(await giacenza(s, sede, a.id)).toBe(prima.get(a.id)); continue; }
      const lotti = await giacenzaPerAnno(s, sede, a.id);
      const senzaZeri = Object.fromEntries(Object.entries(lotti).filter(([, q]) => q !== 0));
      const cont = Object.fromEntries(Object.entries(att ?? {}).map(([k, q]) => [k, q]));
      expect(senzaZeri).toEqual(cont);
      expect(await giacenza(s, sede, a.id)).toBeCloseTo(Object.values(cont).reduce((t, q) => t + q, 0), 2);
      expect(await giacenza(s, sede, a.id)).toBeCloseTo(await giacenzaAttesa(s, sede, a.id), 2);
    }
  });
});
