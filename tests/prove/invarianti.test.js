// Prove casuali: migliaia di operazioni a caso (carichi, vendite, trasferimenti, annullamenti, modifiche, inventari).
// Dopo OGNI operazione, accettata o rifiutata, devono valere sempre tre regole:
//   1. la giacenza non è mai negativa;
//   2. la giacenza è sempre la somma algebrica dei movimenti (calcolata qui a mano, non con la vista del database);
//   3. la somma dei lotti per anno di acquisto è uguale alla giacenza.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, nuovoArticolo, salva, giacenza, giacenzaAttesa, giacenzaPerAnno, unico, SEDI } from '../support/helpers.js';

let u, s;
beforeAll(async () => { u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
afterAll(async () => { await u.end(); await s.end(); });

const prng = (seme) => () => { seme |= 0; seme = (seme + 0x6D2B79F5) | 0; let t = Math.imul(seme ^ (seme >>> 15), 1 | seme); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const OPERAZIONI = 120;
// di solito 6 sequenze; con  SEMI_EXTRA=30  ne fa 30 in più (prova lunga, qualche minuto)
const SEMI = [11, 22, 33, 44, 55, 66, ...Array.from({ length: Number(process.env.SEMI_EXTRA ?? 0) }, (_, i) => Number(process.env.SEME_BASE ?? 1000) + i * 17)];

describe('Operazioni casuali', () => {
  test.each(SEMI)('sequenza casuale con seme %i', async (seme) => {
    const caso = prng(seme);
    const scegli = (lista) => lista[Math.floor(caso() * lista.length)];
    const intero = (a, b) => a + Math.floor(caso() * (b - a + 1));
    const sedi = [SEDI.smm, SEDI.mc, SEDI.fi];
    const articoli = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s)];
    const movimenti = [];   // { id, tipo, sede, altra, art, q }
    const inViaggio = [];   // trasferimenti non ancora ricevuti
    let accettate = 0, rifiutate = 0, giorno = 0;
    const prova = async (fn) => { try { const r = await fn(); accettate++; return r; } catch { rifiutate++; return null; } };

    for (let i = 0; i < OPERAZIONI; i++) {
      const sede = scegli(sedi), art = scegli(articoli), q = intero(1, 8);
      const scelta = caso();
      let descrizione = '';
      if (scelta < 0.22) {
        descrizione = `carico ${q} di ${art.codice} in ${sede}`;
        const id = await prova(() => salva(u, { tipo: 'carico_fornitore', sede_id: sede }, [{ articolo_id: art.id, quantita: q, anno_acquisto: scegli([2018, 2021, 2025]) }]));
        if (id) movimenti.push({ id, tipo: 'carico_fornitore', sede, art, q });
      } else if (scelta < 0.42) {
        descrizione = `vendita ${q} di ${art.codice} in ${sede}`;
        const id = await prova(() => salva(u, { tipo: 'vendite_giornaliere', sede_id: sede, causale: unico('V'), _doppia_ok: true }, [{ articolo_id: art.id, quantita: q }]));
        if (id) movimenti.push({ id, tipo: 'vendite_giornaliere', sede, art, q });
      } else if (scelta < 0.56) {
        const altra = scegli(sedi.filter(x => x !== sede));
        descrizione = `trasferimento ${q} di ${art.codice} da ${sede} a ${altra}`;
        const id = await prova(() => salva(u, { tipo: 'trasferimento_a_filiale', sede_id: sede, sede_altra_id: altra }, [{ articolo_id: art.id, quantita: q }]));
        if (id) { movimenti.push({ id, tipo: 'trasferimento_a_filiale', sede, altra, art, q }); inViaggio.push(id); }
      } else if (scelta < 0.66 && inViaggio.length) {
        const id = inViaggio.splice(Math.floor(caso() * inViaggio.length), 1)[0];
        descrizione = `ricezione del trasferimento ${id}`;
        await prova(() => rpc(u, 'conferma_ricezione', [id], ['bigint']));
      } else if (scelta < 0.74 && movimenti.length) {
        const m = scegli(movimenti);
        descrizione = `annulla movimento ${m.id} (${m.tipo})`;
        await prova(() => rpc(u, 'annulla_movimento', [m.id], ['bigint']));
      } else if (scelta < 0.80 && movimenti.length) {
        const m = scegli(movimenti);
        descrizione = `elimina movimento ${m.id} (${m.tipo})`;
        const ok = await prova(() => rpc(u, 'elimina_movimento', [m.id], ['bigint']).then(() => true));
        if (ok) movimenti.splice(movimenti.indexOf(m), 1);
      } else if (scelta < 0.90 && movimenti.length) {
        const m = scegli(movimenti);
        const nuova = intero(0, 10);
        descrizione = `modifica movimento ${m.id} (${m.tipo}) da ${m.q} a ${nuova} pezzi`;
        await prova(() => salva(u, { tipo: m.tipo, sede_id: m.sede, ...(m.altra ? { sede_altra_id: m.altra } : {}), ...(m.tipo === 'vendite_giornaliere' ? { causale: unico('V'), _doppia_ok: true } : {}) },
          nuova ? [{ articolo_id: m.art.id, quantita: nuova }] : [], m.id));
      } else if (scelta < 0.95) {
        descrizione = `aumento ${q} di ${art.codice} in ${sede}`;
        const id = await prova(() => salva(u, { tipo: 'aumento_giacenza', sede_id: sede, motivo: 'Altro' }, [{ articolo_id: art.id, quantita: q, anno_acquisto: 2019 }]));
        if (id) movimenti.push({ id, tipo: 'aumento_giacenza', sede, art, q });
      } else {
        descrizione = `diminuzione ${q} di ${art.codice} in ${sede}`;
        const id = await prova(() => salva(u, { tipo: 'diminuzione_giacenza', sede_id: sede, motivo: 'Rotta' }, [{ articolo_id: art.id, quantita: q }]));
        if (id) movimenti.push({ id, tipo: 'diminuzione_giacenza', sede, art, q });
      }
      // le tre regole, per ogni sede e articolo
      for (const sd of sedi) for (const a of articoli) {
        const g = await giacenza(s, sd, a.id);
        const contesto = `dopo l'operazione ${i + 1} (${descrizione}) — ${sd} / ${a.codice}`;
        expect(g, 'giacenza negativa ' + contesto).toBeGreaterThanOrEqual(0);
        expect(g, 'giacenza diversa dalla somma dei movimenti ' + contesto).toBeCloseTo(await giacenzaAttesa(s, sd, a.id), 2);
        const lotti = Object.values(await giacenzaPerAnno(s, sd, a.id)).reduce((t, x) => t + x, 0);
        expect(lotti, 'lotti per anno diversi dalla giacenza ' + contesto).toBeCloseTo(g, 2);
      }
    }
    console.log(`seme ${seme}: ${accettate} operazioni accettate, ${rifiutate} rifiutate dal database`);
    expect(accettate).toBeGreaterThan(20);
  });
});
