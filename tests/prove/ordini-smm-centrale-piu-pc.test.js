// Ordini di CAL SMM al Magazzino Centrale fatti da più computer insieme (chiesto dall'utente il 10/12/2026).
// 4 computer a CAL SMM e 3 al Magazzino Centrale, ognuno col suo utente, lavorano nello stesso momento:
//   1. i 4 PC di SMM creano ordini al Magazzino Centrale;
//   2. mentre il Centrale prepara, SMM prova ad annullare o cambiare lo stesso ordine;
//   3. i 3 PC del Centrale aprono gli ordini e preparano i trasferimenti (ogni ordine aperto da due PC insieme);
//   4. i 4 PC di SMM confermano il ricevuto (ogni trasferimento premuto da tutti), qualcuno segna pezzi non arrivati;
//   5. il Centrale carica dal fornitore quello che mancava e due PC mandano gli inevasi insieme; SMM riceve.
// Ad ogni passo: stati degli ordini e dei trasferimenti, inevasi, giacenze delle due sedi (mai sotto zero, sempre uguali
// alla somma dei movimenti). Solo database di prova (PostgreSQL temporaneo o Supabase locale con DB=locale), dati inventati.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, nuovoFornitore, salva, giacenza, giacenzaAttesa, OGGI, SEDI } from '../support/helpers.js';

const SMM = SEDI.smm, MC = SEDI.mc;
const PC_SMM = ['pc1.smm@prova.test', 'pc2.smm@prova.test', 'pc3.smm@prova.test', 'pc4.smm@prova.test'];
const PC_MC = ['pc1.mc@prova.test', 'pc2.mc@prova.test', 'pc3.mc@prova.test'];
const N_ORDINI = 6;   // per ogni PC di SMM → 24 ordini

let s, smm = [], mc = [], fornMC, fornEst;
let abbondanti = [], scarsi = [], assente;            // articoli del Centrale: tanti pezzi, pochi pezzi, nessuno
const iniziale = {};                                    // giacenza del Centrale all'inizio, per articolo
let ordini = [];                                        // ordini creati al passo 1
let trasferimenti = [];                                 // trasferimenti creati al passo 3 (e al passo 2)
const ordiniExtra = [];                                 // ordini del passo 2 (annullati o cambiati mentre si preparavano)
const GIRI = 20;

// numeri "a caso" ma sempre uguali a ogni prova (così un errore si ripete uguale)
let seme = 20261210;
const caso = (n) => { seme = (seme * 1103515245 + 12345) % 2147483648; return Math.floor(seme / 65536) % n; };   // bit alti: quelli bassi si ripetono

beforeAll(async () => {
  s = await servizio(inject('dbUrl'));
  // gli utenti dei 7 computer (finti, @prova.test), ognuno con la sua sede
  for (const [email, sede] of [...PC_SMM.map((e) => [e, SMM]), ...PC_MC.map((e) => [e, MC])]) {
    await s.query(`insert into utenti_autorizzati (email, nome, ruolo, ruoli, sedi, bloccato) values ($1, $2, 'operatore', '{operatore}', $3, false)
      on conflict (email) do update set bloccato = false, sedi = excluded.sedi`, [email, 'Prova ' + email.split('@')[0], `{${sede}}`]);
  }
  smm = await Promise.all(PC_SMM.map((e) => utente(inject('dbUrl'), e)));
  mc = await Promise.all(PC_MC.map((e) => utente(inject('dbUrl'), e)));
  fornMC = await nuovoFornitore(s, { ragione_sociale: 'MAGAZZINO CENTRALE (prova più PC)', sede_collegata: MC });
  fornEst = await nuovoFornitore(s, { ragione_sociale: 'Fornitore esterno (prova più PC)' });
  const art = (n) => nuovoArticolo(s, { descrizione: 'Prova più PC ' + n, fornitore_id: fornMC });
  for (let i = 0; i < 8; i++) abbondanti.push(await art('abbondante ' + i));
  for (let i = 0; i < 2; i++) scarsi.push(await art('scarso ' + i));
  assente = await art('assente');
  // la merce di partenza del Centrale (carico da un fornitore esterno)
  await salva(mc[0], { tipo: 'carico_fornitore', sede_id: MC, fornitore_id: fornEst, numero_documento: unico('BOL-') },
    [...abbondanti.map((a) => ({ articolo_id: a.id, quantita: 200 })), ...scarsi.map((a) => ({ articolo_id: a.id, quantita: 6 }))]);
  for (const a of tutti()) iniziale[a.id] = await giacenza(s, MC, a.id);
});
afterAll(async () => { await s.end(); await Promise.all([...smm, ...mc].map((c) => c.end())); });

const tutti = () => [...abbondanti, ...scarsi, assente];
const ordina = (pc, righe) => salva(pc, { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC },
  righe.map((r) => ({ ...r, quantita_ordinata: r.quantita })));
const righeDi = async (mov) => (await s.query('select id, articolo_id, quantita::int q, ordine_riga_id from movimenti_righe where movimento_id = $1 order by id', [mov])).rows;
const statoDi = async (mov) => (await s.query('select stato from movimenti where id = $1', [mov])).rows[0]?.stato;
/** Pezzi mandati (trasferimenti non annullati) per riga d'ordine */
const mandati = async (righeOrdine) => Object.fromEntries((await s.query(`select r.ordine_riga_id id, sum(r.quantita)::int q from movimenti_righe r
  join movimenti m on m.id = r.movimento_id where m.tipo = 'trasferimento_a_filiale' and m.stato <> 'Annullato' and r.ordine_riga_id = any($1::bigint[])
  group by r.ordine_riga_id`, [righeOrdine])).rows.map((r) => [r.id, r.q]));

/** Un PC del Centrale apre l'ordine e prepara il trasferimento come la pagina: manda quello che c'è, il resto va negli inevasi.
 *  Se un altro PC ha appena tolto la merce riprova rileggendo (come chi ricarica la pagina); se l'ordine è già preparato si ferma. */
async function prepara(pc, ordine) {
  for (let tentativo = 0; tentativo < 6; tentativo++) {
    const inev = (await pc.query(`select ordine_riga_id, articolo_id, residuo::int r, stato_ordine from inevasi where ordine_id = $1`, [ordine])).rows;
    if (!inev.length || inev[0].stato_ordine !== 'Definitivo') return { esito: 'già preparato' };
    const giac = Object.fromEntries((await pc.query(`select articolo_id, quantita::int q from giacenze where sede_id = $1 and articolo_id = any($2::uuid[])`,
      [MC, inev.map((x) => x.articolo_id)])).rows.map((g) => [g.articolo_id, g.q]));
    const righe = inev.map((x) => ({ articolo_id: x.articolo_id, quantita: Math.min(x.r, giac[x.articolo_id] || 0), prezzo: 10, ordine_riga_id: x.ordine_riga_id }))
      .filter((x) => x.quantita > 0);
    try {
      if (!righe.length) { await rpc(pc, 'evadi_ordini_senza_trasferimento', [[ordine]], ['bigint[]']); return { esito: 'senza merce' }; }
      const id = await rpc(pc, 'salva_movimento_ed_evadi', [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: MC, sede_altra_id: SMM, data_movimento: OGGI }, righe, [ordine]],
        ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
      return { esito: 'mandato', id: Number(id) };
    } catch (e) {
      if (/ORDINE_GIA_PREPARATO/.test(e.message)) return { esito: 'già preparato', errore: e.message };
      if (/ORDINE_ANNULLATO/.test(e.message)) return { esito: 'annullato', errore: e.message };
      // un altro PC ha tolto la merce o SMM ha appena cambiato l'ordine: si ricarica la pagina e si riprova
      if (/Giacenza insufficiente|ORDINE_CAMBIATO/i.test(e.message)) continue;
      return { esito: 'errore', errore: e.message };
    }
  }
  return { esito: 'errore', errore: 'troppi tentativi' };
}

/** Controlli che devono valere sempre, dopo ogni passo */
async function controllaGiacenze() {
  for (const a of tutti()) for (const sede of [SMM, MC]) {
    const g = await giacenza(s, sede, a.id);
    expect(g, `giacenza ${sede} ${a.codice}`).toBeGreaterThanOrEqual(0);
    expect(g, `giacenza ${sede} ${a.codice} = somma dei movimenti`).toBe(await giacenzaAttesa(s, sede, a.id));
  }
}
async function controllaInevasi(listaOrdini) {
  const r = (await s.query(`select r.id, case when m.stato = 'Annullato' then 0 else r.quantita::int end ordinata, coalesce(i.residuo, 0)::int residuo
    from movimenti_righe r join movimenti m on m.id = r.movimento_id
    left join inevasi i on i.ordine_riga_id = r.id where r.movimento_id = any($1::bigint[])`, [listaOrdini])).rows;   // ordine annullato: niente da mandare
  const m = await mandati(r.map((x) => x.id));
  const ann = Object.fromEntries((await s.query(`select ordine_riga_id id, sum(quantita)::int q from inevasi_annullati where ordine_riga_id = any($1::bigint[]) group by 1`,
    [r.map((x) => x.id)])).rows.map((x) => [x.id, x.q]));
  for (const x of r) {
    expect(m[x.id] || 0, `riga ${x.id}: mai mandato più dell'ordinato`).toBeLessThanOrEqual(x.ordinata);
    expect(x.residuo, `riga ${x.id}: inevaso = ordinato − mandato − cancellato`).toBe(x.ordinata - (m[x.id] || 0) - (ann[x.id] || 0));
  }
}

describe('1. Quattro PC di CAL SMM creano ordini al Magazzino Centrale nello stesso momento', () => {
  test('24 ordini (6 per PC) salvati insieme: tutti Definitivi, ognuno col suo autore e le sue righe', async () => {
    const piani = PC_SMM.map(() => Array.from({ length: N_ORDINI }, () => {
      const scelti = new Set([scarsi[caso(2)], abbondanti[caso(8)], abbondanti[caso(8)]]);
      if (caso(4) === 0) scelti.add(assente);
      return [...scelti].map((a) => ({ articolo_id: a.id, quantita: 1 + caso(4), prezzo: 10 }));
    }));
    const esiti = await Promise.all(smm.map(async (pc, i) => {
      const fatti = [];
      for (const righe of piani[i]) fatti.push({ id: Number(await ordina(pc, righe)), righe, pc: PC_SMM[i] });
      return fatti;
    }));
    ordini = esiti.flat();
    expect(ordini.length).toBe(PC_SMM.length * N_ORDINI);
    expect(new Set(ordini.map((o) => o.id)).size).toBe(ordini.length);
    const salvati = (await s.query(`select id, stato, sede_id, fornitore_id, creato_da, numero_documento from movimenti where id = any($1::bigint[])`, [ordini.map((o) => o.id)])).rows;
    for (const o of ordini) {
      const m = salvati.find((x) => Number(x.id) === o.id);
      expect(m).toMatchObject({ stato: 'Definitivo', sede_id: SMM, fornitore_id: fornMC, creato_da: o.pc });
      const r = await righeDi(o.id);
      expect(r.map((x) => [x.articolo_id, x.q]).sort()).toEqual(o.righe.map((x) => [x.articolo_id, x.quantita]).sort());
    }
    const numeri = salvati.map((m) => m.numero_documento).filter(Boolean);
    expect(new Set(numeri).size, 'numeri di documento senza doppioni').toBe(numeri.length);
  });

  test('l\'ordine non muove la merce; tutto negli inevasi; il Centrale li vede "da preparare", SMM "in attesa"', async () => {
    for (const a of tutti()) {
      expect(await giacenza(s, MC, a.id)).toBe(iniziale[a.id]);
      expect(await giacenza(s, SMM, a.id)).toBe(0);
    }
    await controllaInevasi(ordini.map((o) => o.id));
    const daPreparare = (await mc[1].query('select id from ordini_da_preparare($1)', [MC])).rows.map((r) => Number(r.id));
    for (const o of ordini) expect(daPreparare, `ordine ${o.id} nel riquadro del Centrale`).toContain(o.id);
    const inAttesa = (await smm[2].query('select id, stato, trasferimento_da_ricevere from ordini_alle_sedi_in_attesa($1)', [SMM])).rows;
    for (const o of ordini) expect(inAttesa.find((x) => Number(x.id) === o.id), `ordine ${o.id} in attesa a SMM`).toMatchObject({ stato: 'Definitivo', trasferimento_da_ricevere: null });
    // gli ordini a una sede non si caricano come un fornitore: non compaiono in "Ordini a fornitori da caricare"
    const daCaricare = (await smm[0].query('select id from ordini_da_caricare($1)', [SMM])).rows.map((r) => Number(r.id));
    for (const o of ordini) expect(daCaricare).not.toContain(o.id);
    // gli articoli ordinati sono nell'elenco degli articoli di SMM? (solo informativo: l'ordine a un'altra sede non li aggiunge)
  });
});

describe('2. SMM annulla o cambia un ordine proprio mentre il Centrale lo sta preparando', () => {
  test(`annulla e prepara insieme (${GIRI} volte): o l'ordine è annullato senza merce partita, o la merce è partita e l'ordine non è annullato`, async () => {
    const a = abbondanti[0];
    const problemi = [];
    for (let giro = 0; giro < GIRI; giro++) {
      const ord = Number(await ordina(smm[giro % 4], [{ articolo_id: a.id, quantita: 2, prezzo: 10 }]));
      ordiniExtra.push(ord);
      const [ann, prep] = await Promise.all([errore(rpc(smm[(giro + 1) % 4], 'annulla_ordine', [ord], ['bigint'])), prepara(mc[giro % 3], ord)]);
      const st = await statoDi(ord);
      const partiti = Object.values(await mandati((await righeDi(ord)).map((r) => r.id))).reduce((x, y) => x + y, 0);
      if (st === 'Annullato' ? partiti !== 0 : (st !== 'Evaso' || partiti !== 2 || !/non si può più annullare|già arrivata/.test(ann)))
        problemi.push({ giro, ordine: ord, stato: st, partiti, annulla: ann, prepara: prep });
    }
    expect(problemi, 'ordine annullato con merce partita: ' + JSON.stringify(problemi)).toEqual([]);
    await controllaGiacenze();
  });

  test(`cambia le quantità e prepara insieme (${GIRI} volte): mai più merce dell'ordinato, righe sempre collegate`, async () => {
    const a = abbondanti[1];
    const problemi = [];
    for (let giro = 0; giro < GIRI; giro++) {
      const ord = Number(await ordina(smm[giro % 4], [{ articolo_id: a.id, quantita: 5, prezzo: 10 }]));
      ordiniExtra.push(ord);
      const ver = (await s.query('select modificato_il from movimenti where id = $1', [ord])).rows[0].modificato_il.toISOString();
      const [mod, prep] = await Promise.all([
        errore(salva(smm[(giro + 2) % 4], { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC, _versione: ver }, [{ articolo_id: a.id, quantita: 1, quantita_ordinata: 1 }], ord)),
        prepara(mc[(giro + 1) % 3], ord)]);
      const righe = await righeDi(ord);
      const m = await mandati(righe.map((r) => r.id));
      if (prep.esito === 'errore') problemi.push({ giro, ordine: ord, prep, mod });
      for (const r of righe) if ((m[r.id] || 0) > r.q) problemi.push({ giro, ordine: ord, riga: r.id, ordinati: r.q, mandati: m[r.id], mod, prep });
      // il trasferimento (se partito) resta collegato a una riga di questo ordine: se il collegamento si perde, l'ordine torna "da preparare" e si manda due volte
      if (prep.id) {
        const scollegate = (await s.query(`select count(*)::int n from movimenti_righe t where t.movimento_id = $1
          and (t.ordine_riga_id is null or t.ordine_riga_id not in (select id from movimenti_righe where movimento_id = $2))`, [prep.id, ord])).rows[0].n;
        if (scollegate) problemi.push({ giro, ordine: ord, trasferimento: prep.id, scollegate, mod });
      }
    }
    expect(problemi, JSON.stringify(problemi)).toEqual([]);
    await controllaGiacenze();
  });

  // Le stesse cose con i tempi fissati: il primo PC ha premuto Salva e il database sta ancora salvando quando preme il secondo
  /** Il PC del Centrale preme "Salva" sul trasferimento dell'ordine: il salvataggio resta a metà finché non si chiama finisci() */
  async function trasferimentoAMeta(pc, ord) {
    const inev = (await pc.query('select ordine_riga_id, articolo_id, residuo::int r from inevasi where ordine_id = $1', [ord])).rows;
    await pc.query('begin');
    const id = Number(await rpc(pc, 'salva_movimento_ed_evadi', [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: MC, sede_altra_id: SMM, data_movimento: OGGI },
      inev.map((x) => ({ articolo_id: x.articolo_id, quantita: x.r, prezzo: 10, ordine_riga_id: x.ordine_riga_id })), [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']));
    return { id, finisci: () => pc.query('commit') };
  }
  const aspetta = (ms) => new Promise((r) => setTimeout(r, ms));
  const nuovoOrdine = async (q = 3) => { const o = Number(await ordina(smm[0], [{ articolo_id: abbondanti[2].id, quantita: q, prezzo: 10 }])); ordiniExtra.push(o); return o; };

  test('il Centrale sta salvando il trasferimento e SMM annulla l\'ordine: l\'annullamento aspetta e viene rifiutato', async () => {
    for (const annulla of [(o) => rpc(smm[1], 'annulla_ordine', [o], ['bigint']), (o) => rpc(smm[1], 'annulla_movimento', [o], ['bigint']),
      // il prototipo annulla scrivendo direttamente nella tabella
      (o) => smm[1].query(`update movimenti set stato = 'Annullato', modificato_il = now() where id = $1 and stato = 'Definitivo'`, [o]).then((r) => { if (!r.rowCount) throw new Error('nessuna riga: ordine non più Definitivo, non annullato'); })]) {
      const ord = await nuovoOrdine();
      const t = await trasferimentoAMeta(mc[0], ord);
      const ann = errore(annulla(ord));
      await aspetta(300); await t.finisci();
      expect(await ann).toMatch(/già (partita|arrivata)|non si può più annullare|merce collegata|non più Definitivo/);
      expect(await statoDi(ord)).toBe('Evaso');
    }
  });

  test('SMM sta annullando l\'ordine e il Centrale salva il trasferimento: il trasferimento viene rifiutato (ORDINE_ANNULLATO)', async () => {
    const ord = await nuovoOrdine();
    const inev = (await mc[1].query('select ordine_riga_id, articolo_id, residuo::int r from inevasi where ordine_id = $1', [ord])).rows;   // pagina aperta prima
    await smm[2].query('begin');
    await rpc(smm[2], 'annulla_ordine', [ord], ['bigint']);
    const tr = errore(rpc(mc[1], 'salva_movimento_ed_evadi', [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: MC, sede_altra_id: SMM, data_movimento: OGGI },
      inev.map((x) => ({ articolo_id: x.articolo_id, quantita: x.r, prezzo: 10, ordine_riga_id: x.ordine_riga_id })), [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']));
    await aspetta(300); await smm[2].query('commit');
    expect(await tr).toMatch(/ORDINE_ANNULLATO/);
    expect(await statoDi(ord)).toBe('Annullato');
    expect(Object.keys(await mandati((await righeDi(ord)).map((r) => r.id))).length).toBe(0);
  });

  test('il Centrale sta salvando e SMM cambia le quantità dell\'ordine: la modifica viene rifiutata, il trasferimento resta collegato', async () => {
    const ord = await nuovoOrdine(4);
    const t = await trasferimentoAMeta(mc[2], ord);
    const mod = errore(salva(smm[3], { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: abbondanti[2].id, quantita: 1, quantita_ordinata: 1 }], ord));
    await aspetta(300); await t.finisci();
    expect(await mod).toMatch(/merce collegata/);
    const righe = await righeDi(ord);
    expect(righe.map((r) => r.q)).toEqual([4]);
    expect((await righeDi(t.id)).map((r) => r.ordine_riga_id)).toEqual([righe[0].id]);
  });

  test('SMM sta cambiando l\'ordine e il Centrale salva il trasferimento con la pagina vecchia: rifiutato con un messaggio chiaro, poi si rifà giusto', async () => {
    const ord = await nuovoOrdine(4);
    const inev = (await mc[0].query('select ordine_riga_id, articolo_id, residuo::int r from inevasi where ordine_id = $1', [ord])).rows;   // pagina aperta prima
    await smm[1].query('begin');
    await salva(smm[1], { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: abbondanti[2].id, quantita: 2, quantita_ordinata: 2 }], ord);
    const tr = errore(rpc(mc[0], 'salva_movimento_ed_evadi', [null, { tipo: 'trasferimento_a_filiale', stato: 'Definitivo', sede_id: MC, sede_altra_id: SMM, data_movimento: OGGI },
      inev.map((x) => ({ articolo_id: x.articolo_id, quantita: x.r, prezzo: 10, ordine_riga_id: x.ordine_riga_id })), [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']));
    await aspetta(300); await smm[1].query('commit');
    expect(await tr).toMatch(/ORDINE_CAMBIATO/);
    expect(await statoDi(ord)).toBe('Definitivo');
    // ricaricata la pagina, il Centrale manda i 2 pezzi giusti
    const p = await prepara(mc[0], ord);
    expect(p.esito).toBe('mandato');
    expect((await righeDi(p.id)).map((r) => r.q)).toEqual([2]);
    await controllaGiacenze();
  });
});

describe('3. Tre PC del Magazzino Centrale preparano i 24 ordini insieme (ogni ordine aperto da due PC)', () => {
  test('ogni ordine si prepara una volta sola, la merce che manca resta negli inevasi', async () => {
    const lista = (k) => ordini.filter((_, i) => i % 3 === k || (i + 1) % 3 === k).map((o) => o.id);
    const esiti = await Promise.all(mc.map(async (pc, k) => {
      const fatti = [];
      for (const ord of lista(k)) fatti.push({ ord, pc: PC_MC[k], ...(await prepara(pc, ord)) });
      return fatti;
    }));
    const tutti_esiti = esiti.flat();
    const errori = tutti_esiti.filter((e) => e.esito === 'errore');
    expect(errori, JSON.stringify(errori)).toEqual([]);
    trasferimenti = tutti_esiti.filter((e) => e.esito === 'mandato');
    // nessun ordine preparato due volte per intero
    for (const o of ordini) {
      expect(await statoDi(o.id), `ordine ${o.id}`).toBe('Evaso');
      const n = trasferimenti.filter((t) => t.ord === o.id).length;
      expect(n, `ordine ${o.id}: trasferimenti`).toBeLessThanOrEqual(1);
    }
    await controllaInevasi(ordini.map((o) => o.id));
    // gli articoli scarsi sono finiti tutti (mandati a chi è arrivato prima), quello assente non è partito
    for (const a of scarsi) expect(await giacenza(s, MC, a.id)).toBe(0);
    expect(await giacenza(s, MC, assente.id)).toBe(0);
    await controllaGiacenze();
  });

  test('trasferimenti partiti e non ancora ricevuti: SMM li vede "da ricevere", la merce non è ancora nella sua giacenza', async () => {
    for (const t of trasferimenti) {
      const m = (await s.query('select stato, sede_id, sede_altra_id, ricevuto_il, creato_da from movimenti where id = $1', [t.id])).rows[0];
      expect(m).toMatchObject({ stato: 'Definitivo', sede_id: MC, sede_altra_id: SMM, ricevuto_il: null, creato_da: t.pc });
      // ogni riga è lo stesso articolo della riga d'ordine
      for (const r of await righeDi(t.id)) {
        const o = (await s.query('select articolo_id, movimento_id from movimenti_righe where id = $1', [r.ordine_riga_id])).rows[0];
        expect(o.articolo_id).toBe(r.articolo_id);
        expect(Number(o.movimento_id)).toBe(t.ord);
      }
    }
    for (const a of tutti()) expect(await giacenza(s, SMM, a.id)).toBe(0);
    const dash = (await smm[3].query('select dashboard_sede($1) d', [SMM])).rows[0].d;
    const arrivi = dash.arrivi.map((x) => Number(x.id));
    for (const t of trasferimenti) expect(arrivi, `trasferimento ${t.id} in Dashboard di SMM`).toContain(t.id);
    // "Ordini alle sedi in attesa": l'ordine con merce partita porta al trasferimento da ricevere (tasto "Ricevi")
    const inAttesa = (await smm[0].query('select id, trasferimento_da_ricevere from ordini_alle_sedi_in_attesa($1)', [SMM])).rows;
    for (const t of trasferimenti) {
      const riga = inAttesa.find((x) => Number(x.id) === t.ord);
      if (riga) expect(Number(riga.trasferimento_da_ricevere)).toBe(t.id);
    }
    // il Centrale non li vede più "da preparare"
    const daPreparare = (await mc[0].query('select id from ordini_da_preparare($1)', [MC])).rows.map((r) => Number(r.id));
    for (const o of ordini) expect(daPreparare).not.toContain(o.id);
  });

  test('chi ha mandato non può più cambiare l\'ordine di SMM (merce collegata)', async () => {
    const t = trasferimenti[0];
    const err = await errore(salva(smm[0], { tipo: 'ordine_fornitore', sede_id: SMM, fornitore_id: fornMC }, [{ articolo_id: abbondanti[0].id, quantita: 99 }], t.ord));
    expect(err).toMatch(/merce collegata/);
  });
});

describe('4. I quattro PC di SMM confermano il ricevuto insieme', () => {
  test('ogni trasferimento premuto da tutti e 4: entra una volta sola; i pezzi segnati "non arrivati" tornano negli inevasi', async () => {
    // anche quelli partiti al passo 2
    const giaNoti = new Set(trasferimenti.map((t) => t.id));
    const altri = (await s.query(`select distinct m.id from movimenti m join movimenti_righe r on r.movimento_id = m.id join movimenti_righe o on o.id = r.ordine_riga_id
      where m.tipo = 'trasferimento_a_filiale' and m.stato <> 'Annullato' and m.ricevuto_il is null and o.movimento_id = any($1::bigint[])`, [ordiniExtra])).rows;
    for (const x of altri) if (!giaNoti.has(Number(x.id))) trasferimenti.push({ id: Number(x.id), extra: true });
    const mancanti = new Set(trasferimenti.filter((_, i) => i % 4 === 0).map((t) => t.id));
    const esiti = await Promise.all(smm.map(async (pc, k) => {
      const fatti = [];
      const giro = [...trasferimenti.slice(k * 3), ...trasferimenti.slice(0, k * 3)];   // ognuno parte da un punto diverso
      for (const t of giro) {
        if (k === 0 && mancanti.has(t.id)) {
          const r = (await righeDi(t.id))[0];
          fatti.push({ t: t.id, err: await errore(rpc(pc, 'ricevi_con_mancanti', [t.id, [{ riga: r.id, quantita: 1, scelta: 'inevaso' }]], ['bigint', 'jsonb'])) });
        } else fatti.push({ t: t.id, err: await errore(rpc(pc, 'conferma_ricezione', [t.id], ['bigint'])) });
      }
      return fatti;
    }));
    for (const t of trasferimenti) {
      const tent = esiti.flat().filter((e) => e.t === t.id);
      expect(tent.filter((e) => e.err === null).length, `trasferimento ${t.id}: conferme riuscite`).toBe(1);
      tent.filter((e) => e.err).forEach((e) => expect(e.err).toMatch(/già ricevuto/));
      const m = (await s.query('select ricevuto_il, ricevuto_da from movimenti where id = $1', [t.id])).rows[0];
      expect(m.ricevuto_il).not.toBeNull();
      expect(PC_SMM).toContain(m.ricevuto_da);
    }
    await controllaGiacenze();
    await controllaInevasi([...ordini.map((o) => o.id), ...ordiniExtra]);
    // la giacenza di SMM = esattamente la merce ricevuta; quella del Centrale = partenza − merce partita
    for (const a of tutti()) {
      const ric = Number((await s.query(`select coalesce(sum(r.quantita), 0) q from movimenti_righe r join movimenti m on m.id = r.movimento_id
        where m.tipo = 'trasferimento_a_filiale' and m.stato <> 'Annullato' and m.sede_altra_id = $1 and m.ricevuto_il is not null and r.articolo_id = $2`, [SMM, a.id])).rows[0].q);
      expect(await giacenza(s, SMM, a.id), a.codice).toBe(ric);
    }
    // dopo la ricezione: niente più "da ricevere" in Dashboard, e la merce ricevuta è nell'elenco articoli di SMM
    const dash = (await smm[1].query('select dashboard_sede($1) d', [SMM])).rows[0].d;
    for (const t of trasferimenti) expect(dash.arrivi.map((x) => Number(x.id))).not.toContain(t.id);
    const nonInElenco = (await s.query(`select distinct a.codice from movimenti_righe r join movimenti m on m.id = r.movimento_id join articoli a on a.id = r.articolo_id
      where m.id = any($1::bigint[]) and not exists (select 1 from articoli_sedi x where x.articolo_id = r.articolo_id and x.sede_id = $2)`, [trasferimenti.map((t) => t.id), SMM])).rows;
    expect(nonInElenco).toEqual([]);
  });

  test('un trasferimento ricevuto non si annulla più (né da chi l\'ha mandato)', async () => {
    const err = await errore(rpc(mc[0], 'annulla_movimento', [trasferimenti[0].id], ['bigint']));
    expect(err).toMatch(/ricevuto/);
  });
});

describe('5. Il Centrale riceve dal fornitore quello che mancava e manda gli inevasi; SMM riceve', () => {
  test('carico dal fornitore, due PC del Centrale preparano gli stessi inevasi insieme: partono una volta sola', async () => {
    const righeOrdini = (await s.query(`select r.id from movimenti_righe r where r.movimento_id = any($1::bigint[])`, [[...ordini.map((o) => o.id), ...ordiniExtra]])).rows.map((r) => r.id);
    const inev = (await s.query(`select ordine_riga_id, articolo_id, residuo::int r from inevasi where ordine_riga_id = any($1::bigint[]) and residuo > 0`, [righeOrdini])).rows;
    expect(inev.length, 'ci sono inevasi (articoli scarsi, assente, pezzi non arrivati)').toBeGreaterThan(0);
    // arriva dal fornitore tutto quello che manca, più 5 pezzi di scorta per articolo
    const perArt = {};
    for (const x of inev) perArt[x.articolo_id] = (perArt[x.articolo_id] || 0) + x.r;
    await salva(mc[2], { tipo: 'carico_fornitore', sede_id: MC, fornitore_id: fornEst, numero_documento: unico('BOL-') },
      Object.entries(perArt).map(([id, q]) => ({ articolo_id: id, quantita: q + 5 })));
    // "Prepara trasferimento" dagli inevasi, premuto da due PC insieme
    const righe = inev.map((x) => ({ articolo_id: x.articolo_id, quantita: x.r, prezzo: 10, ordine_riga_id: x.ordine_riga_id }));
    const manda = (pc) => errore(salva(pc, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, righe));
    const esiti = await Promise.all([manda(mc[0]), manda(mc[1])]);
    expect(esiti.filter((e) => e === null).length, JSON.stringify(esiti)).toBe(1);
    // chi arriva secondo trova la merce già partita: rifiutato (inevaso già mandato, o giacenza non più sufficiente)
    esiti.filter(Boolean).forEach((e) => expect(e).toMatch(/ORDINE_GIA_PREPARATO|Giacenza insufficiente/));
    await controllaInevasi(ordini.map((o) => o.id));
    expect(Number((await s.query('select coalesce(sum(residuo), 0) q from inevasi where ordine_riga_id = any($1::bigint[])', [righeOrdini])).rows[0].q)).toBe(0);
    for (const [id, _] of Object.entries(perArt)) expect(await giacenza(s, MC, id)).toBeGreaterThanOrEqual(5);
    await controllaGiacenze();
  });

  test('SMM riceve gli inevasi (due PC insieme): alla fine SMM ha tutto quello che aveva ordinato', async () => {
    const t = Number((await s.query(`select id from movimenti where tipo = 'trasferimento_a_filiale' and sede_id = $1 and sede_altra_id = $2 and ricevuto_il is null
      and stato <> 'Annullato' order by id desc limit 1`, [MC, SMM])).rows[0].id);
    const esiti = await Promise.all([errore(rpc(smm[1], 'conferma_ricezione', [t], ['bigint'])), errore(rpc(smm[2], 'conferma_ricezione', [t], ['bigint']))]);
    expect(esiti.filter((e) => e === null).length).toBe(1);
    // SMM ha esattamente quanto ordinato nei 24 ordini (più i giri del passo 2 non annullati)
    const ordinato = Object.fromEntries((await s.query(`select r.articolo_id, sum(r.quantita)::int q from movimenti_righe r join movimenti m on m.id = r.movimento_id
      where m.tipo = 'ordine_fornitore' and m.sede_id = $1 and m.fornitore_id = $2 and m.stato <> 'Annullato' group by 1`, [SMM, fornMC])).rows.map((r) => [r.articolo_id, r.q]));
    for (const a of tutti()) expect(await giacenza(s, SMM, a.id), a.codice).toBe(ordinato[a.id] || 0);
    // e la giacenza per anno di SMM è tutta sull'anno della ricezione
    const anno = Number(OGGI.slice(0, 4));
    for (const a of tutti()) {
      const per = (await s.query('select anno, quantita::int q from giacenza_per_anno($1) where articolo_id = $2 and quantita <> 0', [SMM, a.id])).rows;
      if (ordinato[a.id]) expect(per).toEqual([{ anno, q: ordinato[a.id] }]);
    }
    await controllaGiacenze();
    // nessun ordine di SMM al Centrale resta "in attesa"
    const inAttesa = (await smm[0].query('select id from ordini_alle_sedi_in_attesa($1)', [SMM])).rows.map((r) => Number(r.id));
    for (const o of ordini) expect(inAttesa).not.toContain(o.id);
    // ogni operazione è annotata in Attività Utenti con la mail del PC che l'ha fatta
    const chi = (await s.query(`select distinct email from registro_attivita where email = any($1::text[])`, [[...PC_SMM, ...PC_MC]])).rows.map((r) => r.email);
    expect(chi.length).toBeGreaterThanOrEqual(5);
  });
});
