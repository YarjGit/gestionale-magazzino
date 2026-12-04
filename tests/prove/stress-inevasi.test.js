// Prova di STRESS degli INEVASI (05/12/2026): filiali che riordinano di continuo al Magazzino Centrale, preparazioni parziali,
// inevasi mandati più volte, ricezioni con articoli non arrivati, cancellazioni, annullamenti; in parallelo ordini a un fornitore esterno
// con carichi parziali e carichi dagli inevasi del fornitore. Tutto da tanti computer INSIEME.
// Dopo ogni ondata: inevasi mai negativi, Dashboard (Magazzino Centrale e filiali) coerente con gli inevasi veri, giacenze giuste.
// Più lunga:  $env:ONDATE=80; $env:COMPUTER=40; npx vitest run prove/stress-inevasi.test.js
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, nuovoArticolo, nuovoFornitore, salva, giacenza, giacenzaAttesa, SEDI, OGGI } from '../support/helpers.js';

const COMPUTER = Number(process.env.COMPUTER ?? 20);
const ONDATE = Number(process.env.ONDATE ?? 30);
let s, pc = [];
beforeAll(async () => {
  s = await servizio(inject('dbUrl'));
  pc = await Promise.all(Array.from({ length: COMPUTER }, () => utente(inject('dbUrl'))));
});
afterAll(async () => { await s.end(); await Promise.all(pc.map(c => c.end())); });

const PREVISTI = /ORDINE_GIA_PREPARATO|ORDINE_GIA_CARICATO|Giacenza insufficiente|già ricevuto|già stato ricevuto|al massimo|non trovato|CONFLITTO|non si può|Non si può|non può|annullat|ricevut|non è ancora stato spedito|Quantità da cancellare/i;

describe('Stress degli inevasi', () => {
  test(`${COMPUTER} computer × ${ONDATE} ondate: riordini, preparazioni parziali, inevasi, ricezioni, cancellazioni`, async () => {
    const MC = SEDI.mc, filiali = [SEDI.smm, SEDI.fi, SEDI.mi];
    const fornMC = (await s.query('select id from fornitori where sede_collegata = $1 limit 1', [MC])).rows[0]?.id ?? await nuovoFornitore(s, { sede_collegata: MC });
    const fornEsterno = await nuovoFornitore(s);
    const articoli = await Promise.all(Array.from({ length: 6 }, () => nuovoArticolo(s)));
    for (const a of articoli) await salva(pc[0], { tipo: 'carico_fornitore', sede_id: MC }, [{ articolo_id: a.id, quantita: 60 }]);

    let seme = 777;
    const caso = () => { seme = (seme * 1103515245 + 12345) & 0x7fffffff; return seme / 0x7fffffff; };
    const scegli = l => l[Math.floor(caso() * l.length)];
    const intero = (a, b) => a + Math.floor(caso() * (b - a + 1));
    const strani = new Map(), previsti = new Map();
    let fatte = 0, riuscite = 0;
    const conta = (m, e) => { const k = e.replace(/\d+(\.\d+)?/g, 'N').slice(0, 110); m.set(k, (m.get(k) ?? 0) + 1); };
    const q = (sql, p) => s.query(sql, p).then(r => r.rows);

    const trasferisci = (c, filiale, righe, evadi = []) => rpc(c, 'salva_movimento_ed_evadi',
      [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: MC, sede_altra_id: filiale, data_movimento: OGGI },
        righe.map(r => ({ prezzo: 10, ...r })), evadi], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);

    for (let ondata = 0; ondata < ONDATE; ondata++) {
      // lo stato del momento, letto prima dell'ondata (come la pagina che ognuno ha aperto)
      const daPreparare = await q(`select ordine_id, ordine_riga_id, sede_richiedente, articolo_id, residuo from inevasi where sede_fornitrice = $1 and stato_ordine = 'Definitivo' and residuo > 0`, [MC]);
      const inevasi = await q(`select ordine_id, ordine_riga_id, sede_richiedente, articolo_id, residuo from inevasi where sede_fornitrice = $1 and stato_ordine = 'Evaso' and residuo > 0`, [MC]);
      const inViaggio = await q(`select id from movimenti where tipo = 'trasferimento_a_filiale' and sede_id = $1 and stato in ('Definitivo','Evaso') and ricevuto_il is null`, [MC]);
      const ordiniEsterni = await q(`select m.id from movimenti m where m.tipo = 'ordine_fornitore' and m.fornitore_id = $1 and m.stato = 'Definitivo'`, [fornEsterno]);
      const inevasiForn = await q(`select ordine_riga_id, articolo_id, residuo, prezzo from inevasi_fornitori where fornitore_id = $1 and residuo > 0`, [fornEsterno]);

      const lavori = pc.map(c => {
        const r = caso();
        if (r < 0.20) return async () => {   // riordino di una filiale al Magazzino Centrale
          const art = [...new Set(Array.from({ length: intero(1, 3) }, () => scegli(articoli)))];
          await salva(c, { tipo: 'ordine_fornitore', sede_id: scegli(filiali), fornitore_id: fornMC }, art.map(a => ({ articolo_id: a.id, quantita: intero(1, 8) })));
        };
        if (r < 0.34 && daPreparare.length) return async () => {   // il Magazzino Centrale prepara un ordine, mandando solo una parte
          const ordine = scegli(daPreparare).ordine_id;
          const righe = daPreparare.filter(x => x.ordine_id === ordine);
          const manda = righe.map(x => ({ articolo_id: x.articolo_id, quantita: intero(0, Number(x.residuo)), quantita_ordinata: Number(x.residuo), ordine_riga_id: x.ordine_riga_id })).filter(x => x.quantita > 0);
          if (!manda.length) { await rpc(c, 'evadi_ordini_senza_trasferimento', [[ordine]], ['bigint[]']); return; }
          await trasferisci(c, righe[0].sede_richiedente, manda, [ordine]);
        };
        if (r < 0.48 && inevasi.length) return async () => {   // manda gli inevasi accumulati di una filiale (a volte prova a mandarne troppi)
          const filiale = scegli(inevasi).sede_richiedente;
          const righe = inevasi.filter(x => x.sede_richiedente === filiale).slice(0, 3);
          await trasferisci(c, filiale, righe.map(x => ({ articolo_id: x.articolo_id, quantita: caso() < 0.15 ? Number(x.residuo) + 2 : intero(1, Number(x.residuo)), quantita_ordinata: Number(x.residuo), ordine_riga_id: x.ordine_riga_id })));
        };
        if (r < 0.60 && inViaggio.length) return async () => {   // la filiale riceve (a volte con articoli non arrivati)
          const id = scegli(inViaggio).id;
          if (caso() < 0.6) { await rpc(c, 'conferma_ricezione', [id], ['bigint']); return; }
          const righe = await q('select id, quantita from movimenti_righe where movimento_id = $1', [id]);
          const x = scegli(righe);
          await rpc(c, 'ricevi_con_mancanti', [id, [{ riga: x.id, quantita: intero(1, Math.max(1, Number(x.quantita))), scelta: caso() < 0.5 ? 'inevaso' : 'cancella', motivo: 'non arrivato (prova)' }]], ['bigint', 'jsonb']);
        };
        if (r < 0.68 && inevasi.length) return async () => {   // cancella un inevaso (a volte più del residuo)
          const x = scegli(inevasi);
          await rpc(c, 'annulla_inevaso', [x.ordine_riga_id, caso() < 0.2 ? Number(x.residuo) + 1 : intero(1, Number(x.residuo)), 'non lo produciamo più (prova)'], ['bigint', 'numeric', 'text']);
        };
        if (r < 0.73 && inViaggio.length) return async () => {   // chi ha mandato annulla un trasferimento non ancora ricevuto: gli inevasi tornano
          await rpc(c, 'annulla_movimento', [scegli(inViaggio).id], ['bigint']);
        };
        if (r < 0.80) return async () => {   // ordine a un fornitore esterno
          await salva(c, { tipo: 'ordine_fornitore', sede_id: SEDI.smm, fornitore_id: fornEsterno }, [{ articolo_id: scegli(articoli).id, quantita: intero(2, 10) }]);
        };
        if (r < 0.88 && ordiniEsterni.length) return async () => {   // carico parziale dall'ordine: l'ordine diventa Evaso, il resto va negli inevasi del fornitore
          const o = scegli(ordiniEsterni).id;
          const righe = await q('select id, articolo_id, quantita from movimenti_righe where movimento_id = $1', [o]);
          await rpc(c, 'salva_carico', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: SEDI.smm, fornitore_id: fornEsterno, data_movimento: OGGI },
            righe.map(x => ({ articolo_id: x.articolo_id, quantita: intero(1, Number(x.quantita)), quantita_ordinata: Number(x.quantita), ordine_riga_id: x.id, prezzo: 10 })), [o]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
        };
        if (r < 0.95 && inevasiForn.length) return async () => {   // arriva il resto dal fornitore: carico dagli inevasi
          const x = scegli(inevasiForn);
          await rpc(c, 'salva_carico', [null, { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: SEDI.smm, fornitore_id: fornEsterno, data_movimento: OGGI },
            [{ articolo_id: x.articolo_id, quantita: intero(1, Number(x.residuo)), quantita_ordinata: Number(x.residuo), ordine_riga_id: x.ordine_riga_id, prezzo: 10 }], []], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
        };
        if (inevasiForn.length) return async () => {   // l'inevaso del fornitore non arriverà più
          const x = scegli(inevasiForn);
          await rpc(c, 'annulla_inevaso', [x.ordine_riga_id, intero(1, Number(x.residuo)), 'fuori produzione (prova)'], ['bigint', 'numeric', 'text']);
        };
        return async () => {};
      });
      const esiti = await Promise.all(lavori.map(f => errore(f())));
      for (const e of esiti) { fatte++; if (e === null) riuscite++; else if (PREVISTI.test(e)) conta(previsti, e); else conta(strani, e); }
      // ogni tanto il Magazzino Centrale ricarica la merce
      if (ondata % 5 === 4) for (const a of articoli) await salva(pc[0], { tipo: 'carico_fornitore', sede_id: MC }, [{ articolo_id: a.id, quantita: 25 }]);

      // ---------- controlli ----------
      const ctx = `ondata ${ondata}`;
      // 1. inevasi mai negativi (né delle sedi né del fornitore)
      expect(await q('select ordine_riga_id, residuo from inevasi where residuo < 0'), `inevasi negativi, ${ctx}`).toEqual([]);
      expect(await q('select ordine_riga_id, residuo from inevasi_fornitori where residuo < 0'), `inevasi del fornitore negativi, ${ctx}`).toEqual([]);
      // 2. residuo ricalcolato a mano dalle tabelle
      const sbagliati = await q(`select i.ordine_riga_id from inevasi i join movimenti_righe r on r.id = i.ordine_riga_id
        where i.residuo <> r.quantita
          - coalesce((select sum(x.quantita) from movimenti_righe x join movimenti mx on mx.id = x.movimento_id
                      where x.ordine_riga_id = r.id and mx.tipo = 'trasferimento_a_filiale' and mx.stato in ('Definitivo','Evaso')), 0)
          - coalesce((select sum(a.quantita) from inevasi_annullati a where a.ordine_riga_id = r.id), 0)`);
      expect(sbagliati, `residuo sbagliato, ${ctx}`).toEqual([]);
      // 3. Dashboard del Magazzino Centrale = inevasi veri
      const dash = await rpc(pc[0], 'dashboard_sede', [MC], ['text']);
      const veri = (await q(`select count(distinct ordine_id)::int as n from inevasi where sede_fornitrice = $1 and sede_richiedente <> $1 and stato_ordine = 'Evaso' and residuo > 0`, [MC]))[0].n;
      expect(Number(dash.inevasi.ordini), `Dashboard MC: ordini con inevasi, ${ctx}`).toBe(veri);
      const daPrep = (await q(`select count(distinct ordine_id)::int as n from inevasi where sede_fornitrice = $1 and stato_ordine = 'Definitivo'`, [MC]))[0].n;
      expect(dash.ricevuti.length, `Dashboard MC: ordini da preparare, ${ctx}`).toBe(daPrep);
      // 4. Dashboard delle filiali: un ordine già preparato compare solo se ha merce in viaggio; le pagine inevasi rispondono
      for (const f of filiali) {
        const d = await rpc(pc[1], 'dashboard_sede', [f], ['text']);
        for (const o of d.in_arrivo.filter(x => x.tipo === 'Ordine a sede')) {
          const st = (await q('select stato from movimenti where id = $1', [o.id]))[0].stato;
          expect(st === 'Definitivo' || o.tr !== null, `Dashboard ${f}: ordine evaso senza merce in viaggio, ${ctx}`).toBe(true);
        }
        const attesa = await q('select * from inevasi_in_attesa($1)', [f]);
        attesa.forEach(x => expect(Number(x.residuo)).toBeGreaterThan(0));
        await q('select * from inevasi_dettaglio($1, null, null, $2, true)', [MC, f]);
      }
      // 5. giacenze giuste dappertutto
      for (const sede of [MC, ...filiali]) for (const a of articoli) {
        const g = await giacenza(s, sede, a.id);
        expect(g, `giacenza negativa ${sede}, ${ctx}`).toBeGreaterThanOrEqual(0);
        expect(g, `giacenza ≠ movimenti ${sede}, ${ctx}`).toBe(await giacenzaAttesa(s, sede, a.id));
      }
    }
    const tot = await q(`select (select count(*) from inevasi where residuo > 0)::int as sedi, (select count(*) from inevasi_fornitori where residuo > 0)::int as fornitore,
      (select count(*) from inevasi_annullati)::int as cancellati`);
    console.log(`\nSTRESS INEVASI: ${fatte} operazioni, riuscite ${riuscite}; inevasi aperti alla fine`, tot[0]);
    console.log('Rifiuti previsti:', Object.fromEntries(previsti));
    if (strani.size) console.log('ERRORI STRANI:', Object.fromEntries(strani));
    expect(Object.fromEntries(strani)).toEqual({});
    expect(riuscite).toBeGreaterThan(fatte * 0.3);
  });
});
