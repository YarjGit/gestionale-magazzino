// Prova di STRESS: tanti computer che lavorano TUTTI INSIEME sugli stessi pochi articoli, con operazioni miste
// (carichi, vendite, trasferimenti, ricezioni anche con articoli non arrivati, annullamenti, eliminazioni, modifiche con versione).
// Dopo ogni ondata devono valere sempre le regole:
//   1. nessuna giacenza negativa;
//   2. giacenza = somma dei movimenti (calcolata qui, non con la vista);
//   3. somma dei lotti per anno = giacenza;
//   4. nessun errore "strano" (deadlock, colonne inesistenti, vincoli violati...): solo rifiuti previsti dalle regole.
// Database temporaneo con dati inventati, mai Supabase.
// Più lunga:  $env:ONDATE=100; $env:COMPUTER=50; npx vitest run prove/stress.test.js
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, nuovoArticolo, salva, giacenza, giacenzaAttesa, giacenzaPerAnno, unico, SEDI } from '../support/helpers.js';

const COMPUTER = Number(process.env.COMPUTER ?? 30);
const ONDATE = Number(process.env.ONDATE ?? 25);
let s, pc = [];
beforeAll(async () => {
  s = await servizio(inject('dbUrl'));
  pc = await Promise.all(Array.from({ length: COMPUTER }, () => utente(inject('dbUrl'))));
});
afterAll(async () => { await s.end(); await Promise.all(pc.map(c => c.end())); });

// rifiuti previsti dalle regole del gestionale (non sono bug)
const PREVISTI = /Giacenza insufficiente|CONFLITTO|già ricevuto|già stato ricevuto|non si può|non è eliminabile|Non si può|non può|annullat|eliminat|non trovato|collegat|sotto zero|ricevut|al massimo|Inventario in corso|non è ancora stato spedito|non è più|ORDINE_GIA_PREPARATO|GIORNATA_ESISTE/i;

describe('Stress: tanti computer insieme', () => {
  test(`${COMPUTER} computer × ${ONDATE} ondate di operazioni miste: i conti tornano sempre`, async () => {
    const sedi = [SEDI.smm, SEDI.mc, SEDI.fi];
    const articoli = await Promise.all(Array.from({ length: 5 }, () => nuovoArticolo(s)));
    // giacenza di partenza, così le vendite hanno qualcosa da togliere
    for (const sede of sedi) for (const a of articoli)
      await salva(pc[0], { tipo: 'carico_fornitore', sede_id: sede }, [{ articolo_id: a.id, quantita: 30, anno_acquisto: 2024 }]);

    const movimenti = [];      // { id, tipo }
    const inViaggio = new Set();
    const strani = new Map();  // messaggio -> quante volte
    const previsti = new Map();
    let fatte = 0, riuscite = 0;
    let seme = 4242;
    const caso = () => { seme = (seme * 1103515245 + 12345) & 0x7fffffff; return seme / 0x7fffffff; };
    const scegli = l => l[Math.floor(caso() * l.length)];
    const conta = (m, e) => { const k = e.replace(/\d+/g, 'N').slice(0, 120); m.set(k, (m.get(k) ?? 0) + 1); };

    const inizio = Date.now();
    for (let ondata = 0; ondata < ONDATE; ondata++) {
      const lavori = pc.map(c => {
        const sede = scegli(sedi), art = scegli(articoli), q = 1 + Math.floor(caso() * 6), r = caso();
        if (r < 0.20) return async () => {
          const id = await salva(c, { tipo: 'carico_fornitore', sede_id: sede }, [{ articolo_id: art.id, quantita: q, anno_acquisto: scegli([2019, 2023, 2026]) }]);
          movimenti.push({ id, tipo: 'carico' });
        };
        if (r < 0.45) return async () => {
          // vendita con due articoli in ordine casuale (incroci che potrebbero bloccarsi a vicenda)
          const altro = scegli(articoli);
          const righe = altro.id === art.id ? [{ articolo_id: art.id, quantita: q }] : [{ articolo_id: art.id, quantita: q }, { articolo_id: altro.id, quantita: 1 }];
          const id = await salva(c, { tipo: 'vendite_giornaliere', sede_id: sede, causale: unico('V'), _doppia_ok: true }, caso() < 0.5 ? righe : righe.reverse());
          movimenti.push({ id, tipo: 'vendita' });
        };
        if (r < 0.60) return async () => {
          const altra = scegli(sedi.filter(x => x !== sede));
          const id = await salva(c, { tipo: 'trasferimento_a_filiale', sede_id: sede, sede_altra_id: altra }, [{ articolo_id: art.id, quantita: q }]);
          movimenti.push({ id, tipo: 'trasferimento' }); inViaggio.add(id);
        };
        if (r < 0.72 && inViaggio.size) return async () => {
          const id = scegli([...inViaggio]);
          if (caso() < 0.5) await rpc(c, 'conferma_ricezione', [id], ['bigint']);
          else {
            // ricezione con articoli non arrivati (alcuni pezzi tornano a chi manda)
            const righe = (await s.query('select id, quantita from movimenti_righe where movimento_id = $1', [id])).rows;
            await rpc(c, 'ricevi_con_mancanti', [id, righe.slice(0, 1).map(x => ({ riga: x.id, quantita: Math.max(1, Math.floor(Number(x.quantita) / 2)), scelta: 'inevaso', motivo: 'prova stress' }))], ['bigint', 'jsonb']);
          }
          inViaggio.delete(id);
        };
        if (r < 0.82 && movimenti.length) return async () => { await rpc(c, 'annulla_movimento', [scegli(movimenti).id], ['bigint']); };
        if (r < 0.88 && movimenti.length) return async () => {
          const m = scegli(movimenti);
          await rpc(c, 'elimina_movimento', [m.id], ['bigint']);
          const i = movimenti.indexOf(m); if (i >= 0) movimenti.splice(i, 1);
          inViaggio.delete(m.id);
        };
        if (movimenti.length) return async () => {
          // modifica di un carico o di una vendita con la versione letta prima (due computer sulla stessa scheda → CONFLITTO)
          const m = scegli(movimenti.filter(x => x.tipo !== 'trasferimento').length ? movimenti.filter(x => x.tipo !== 'trasferimento') : movimenti);
          const mov = (await s.query('select tipo, sede_id, sede_altra_id, stato, modificato_il, causale from movimenti where id = $1', [m.id])).rows[0];
          if (!mov || mov.stato !== 'Definitivo' || mov.tipo === 'trasferimento_a_filiale') return;
          const righe = (await s.query('select articolo_id, quantita, prezzo, anno_acquisto from movimenti_righe where movimento_id = $1', [m.id])).rows;
          await salva(c, { tipo: mov.tipo, sede_id: mov.sede_id, causale: mov.causale, _doppia_ok: true, _versione: mov.modificato_il },
            righe.map(x => ({ articolo_id: x.articolo_id, quantita: Math.max(1, Number(x.quantita) + scegli([-1, 1])), prezzo: Number(x.prezzo), anno_acquisto: x.anno_acquisto })), m.id);
        };
        return async () => {};
      });
      const esiti = await Promise.all(lavori.map(f => errore(f())));
      for (const e of esiti) {
        fatte++;
        if (e === null) riuscite++;
        else if (PREVISTI.test(e)) conta(previsti, e);
        else conta(strani, e);
      }
      // regole dopo ogni ondata
      for (const sede of sedi) for (const a of articoli) {
        const g = await giacenza(s, sede, a.id);
        expect(g, `giacenza negativa ${sede} ondata ${ondata}`).toBeGreaterThanOrEqual(0);
        expect(g, `giacenza ≠ somma movimenti ${sede} ondata ${ondata}`).toBe(await giacenzaAttesa(s, sede, a.id));
        const lotti = Object.values(await giacenzaPerAnno(s, sede, a.id)).reduce((x, y) => x + y, 0);
        expect(Math.round(lotti * 100) / 100, `lotti ≠ giacenza ${sede} ondata ${ondata}`).toBe(g);
      }
    }
    const secondi = (Date.now() - inizio) / 1000;
    console.log(`\nSTRESS: ${fatte} operazioni in ${secondi.toFixed(1)} s (${(fatte / secondi).toFixed(0)} al secondo), riuscite ${riuscite}`);
    console.log('Rifiuti previsti:', Object.fromEntries(previsti));
    if (strani.size) console.log('ERRORI STRANI:', Object.fromEntries(strani));
    expect(Object.fromEntries(strani)).toEqual({});
    expect(riuscite).toBeGreaterThan(fatte * 0.3);
  });

  test('numeri di bolla: 30 scarichi a cliente insieme in sedi diverse, mai doppioni nella stessa sede', async () => {
    const a = await nuovoArticolo(s);
    const sedi = [SEDI.smm, SEDI.mc];
    for (const sede of sedi) await salva(pc[0], { tipo: 'carico_fornitore', sede_id: sede }, [{ articolo_id: a.id, quantita: 100 }]);
    const cliente = (await s.query(`insert into clienti (codice, nome) values ($1, 'Cliente stress') returning id`, [unico('C')])).rows[0].id;
    const ids = await Promise.all(pc.map((c, i) => salva(c, { tipo: 'scarico_cliente', sede_id: sedi[i % 2], cliente_id: cliente }, [{ articolo_id: a.id, quantita: 1 }])));
    const r = (await s.query('select sede_id, numero_documento from movimenti where id = any($1::bigint[])', [ids])).rows;
    for (const sede of sedi) {
      const numeri = r.filter(x => x.sede_id === sede).map(x => x.numero_documento);
      expect(new Set(numeri).size, `bolle doppie in ${sede}`).toBe(numeri.length);
    }
  });
});
