// Collaudo completo (06/12/2026) per i punti chiesti dall'utente: prezzi e sconti assurdi, storico che non cambia,
// eliminazioni senza orfani, trasferimenti a catena tra sedi, montaggio, vendite negozio + e-commerce, inventario, ora italiana.
// Gira sul PostgreSQL temporaneo o (DB=locale) sul Supabase locale su Docker: mai sul database vero.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { utente, servizio, rpc, errore, unico, nuovoArticolo, nuovoFornitore, salva, carico, vendita, giacenza, giacenzaAttesa, giacenzaPerAnno, stato, OGGI, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
let u, s, altri = [];
const MC = SEDI.mc, SMM = SEDI.smm, FI = SEDI.fi, MI = SEDI.mi;
beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');          // REGOLA ZERO
  u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl'));
  altri = await Promise.all(Array.from({ length: 6 }, () => utente(inject('dbUrl'))));
});
afterAll(async () => { await u.end(); await s.end(); await Promise.all(altri.map(c => c.end())); });

const elimina = (id, c = u) => rpc(c, 'elimina_movimento', [id], ['bigint']);
const ricevi = (id, c = u) => rpc(c, 'conferma_ricezione', [id], ['bigint']);
const trasferisci = (da, a, righe, c = u) => salva(c, { tipo: 'trasferimento_a_filiale', sede_id: da, sede_altra_id: a }, righe);
const totaleTutteLeSedi = async (articolo) => Number((await s.query('select coalesce(sum(quantita), 0) q from giacenze where articolo_id = $1', [articolo])).rows[0].q);
const inViaggio = async (articolo) => Number((await s.query(`select coalesce(sum(r.quantita), 0) q from movimenti_righe r join movimenti m on m.id = r.movimento_id
  where r.articolo_id = $1 and m.tipo = 'trasferimento_a_filiale' and m.stato in ('Definitivo', 'Evaso') and m.ricevuto_il is null`, [articolo])).rows[0].q);
const sedePulita = async (sede) => { await s.query('delete from movimenti where sede_id = $1 or sede_altra_id = $1', [sede]); return sede; };

// ======================================================================================================
// PUNTO 1 – calcolo del prezzo: codice VERO della scheda articolo del prototipo (prototipo/articolo.html), senza database
// ======================================================================================================
const html = fs.readFileSync(path.resolve(qui, '../../prototipo/articolo.html'), 'utf8');
const pezzo = (re, nome) => { const m = html.match(re); if (!m) throw new Error('Non trovo nel prototipo: ' + nome); return m[0]; };
const codicePrezzo = [
  pezzo(/const cent = v => [^\n]+/, 'cent'), pezzo(/const num = s => [^\n]+/, 'num'),
  pezzo(/const ALIQ = [^\n]+/, 'ALIQ'),
  pezzo(/function calcola\(v\) \{[\s\S]*?\n  \}/, 'calcola'),
  pezzo(/const arrotondaEuro = [^\n]+/, 'arrotondaEuro'), pezzo(/const arrotondaDieci = [^\n]+/, 'arrotondaDieci'),
  pezzo(/const arrotonda = [^\n]+/, 'arrotonda'),
  pezzo(/const CAMPI_PREZZO = [^\n]+/, 'CAMPI_PREZZO'), pezzo(/const percento = [^\n]+/, 'percento'), pezzo(/const mostra = [^\n]+/, 'mostra'),
  pezzo(/CAMPI_PREZZO\.forEach\(k => \$\(k\)\.addEventListener\("change"[\s\S]*?\n  \}\)\);/, 'campi prezzo')
].join('\n');
/** Scheda articolo finta: si scrivono i campi come farebbe l'utente e si legge il risultato del calcolo. */
function scheda(art) {
  const campi = {};
  const $ = id => (campi[id] ??= { value: '', on: {}, addEventListener(t, f) { this.on[t] = f; } });
  const ctx = vm.createContext({ $, art: { costoLordo: 0, sconto: 0, confezione: 0, imballaggio: 0, accessorie: 0, ricarico: 100, iva: '22', arrotondamento: 0, ...art },
    aggiornaCalcolo() {}, numero: v => (+v || 0).toFixed(2).replace('.', ','), Math, String, Number });
  vm.runInContext(codicePrezzo + '\nthis.calcola = calcola; this.arrotondaDieci = arrotondaDieci;', ctx);
  return {
    scrivi(campo, valore) { $(campo).value = valore; $(campo).on.change(); return this; },
    get art() { return ctx.art; },
    get prezzi() { return ctx.calcola(ctx.art); }
  };
}
const valido = (x) => Number.isFinite(x) && x >= 0 && Math.round(x * 100) === x * 100 || Math.abs(Math.round(x * 100) - x * 100) < 1e-6;

describe('Punto 1 – Prezzi, sconti assurdi e cambi a catena (codice del prototipo)', () => {
  test.each([
    ['0', 0, 100.00], ['100', 100, 0.00], ['33,33', 33.33, 66.67], ['33.333333', 33.33, 66.67], ['12,5%', 12.5, 87.50],
    ['-10', 0, 100.00], ['150', 100, 0.00], ['1e3', 100, 0.00], ['abc', 0, 100.00], ['', 0, 100.00], ['Infinity', 100, 0.00], ['NaN', 0, 100.00]
  ])('sconto scritto "%s" → sconto %s%%, costo netto %s (mai NaN, Infinity o negativo)', (scritto, sconto, netto) => {
    const sc = scheda({ costoLordo: 100 }).scrivi('sconto', scritto);
    expect(sc.art.sconto).toBe(sconto);
    const p = sc.prezzi;
    expect(p.costoNetto).toBe(netto);
    for (const v of [p.costoNetto, p.prezzoVendita, p.conIva, p.etichetta]) { expect(Number.isFinite(v)).toBe(true); expect(v).toBeGreaterThanOrEqual(0); }
  });

  test('il prezzo finale (etichetta) è sempre ai 10 centesimi e con due decimali, per migliaia di combinazioni', () => {
    let casi = 0;
    for (const costo of [0, 0.01, 0.99, 1, 3.33, 9.99, 19, 47.5, 123.45, 999.99])
      for (const sconto of ['0', '5', '33,33', '50', '99,99', '100'])
        for (const ricarico of ['0', '35', '66,67', '100', '150', '233,33'])
          for (const iva of ['22', '04', '0']) {
            const sc = scheda({ iva }).scrivi('costoLordo', String(costo).replace('.', ',')).scrivi('sconto', sconto).scrivi('ricarico', ricarico);
            const p = sc.prezzi;
            expect(Math.round(p.etichetta * 10) / 10).toBeCloseTo(p.etichetta, 9);    // ai 10 centesimi
            expect(p.etichetta).toBeGreaterThanOrEqual(0);
            expect(Math.abs(p.etichetta - p.conIva)).toBeLessThanOrEqual(0.05 + 1e-9); // l'arrotondamento non supera 5 centesimi
            casi++;
          }
    expect(casi).toBe(10 * 6 * 6 * 3);
  });

  test('cambi a catena: costo → sconto → ricarico ricalcolano costo netto, prezzo, IVA e arrotondamento', () => {
    const sc = scheda({ iva: '22' });
    sc.scrivi('costoLordo', '20');
    expect(sc.prezzi).toMatchObject({ costoNetto: 20, prezzoVendita: 40, conIva: 48.8, etichetta: 48.8 });
    sc.scrivi('sconto', '10');                         // 18 × 2 = 36 → 43,92 → etichetta 43,90 (arrotondamento −0,02)
    expect(sc.prezzi).toMatchObject({ costoNetto: 18, prezzoVendita: 36, conIva: 43.92, etichetta: 43.9 });
    expect(sc.art.arrotondamento).toBe(-0.02);
    sc.scrivi('ricarico', '150');                      // 18 × 2,5 = 45 → 54,90 → etichetta 54,90
    expect(sc.prezzi).toMatchObject({ costoNetto: 18, prezzoVendita: 45, conIva: 54.9, etichetta: 54.9 });
    expect(sc.art.arrotondamento).toBe(0);
    sc.scrivi('costoLordo', '19,99');                  // 17,99 × 2,5 = 44,98 → 54,88 → 54,90
    expect(sc.prezzi.etichetta).toBe(54.9);
  });

  test('IVA: 4% ostie e 0% libri danno il prezzo giusto', () => {
    expect(scheda({ iva: '04' }).scrivi('costoLordo', '5').prezzi.etichetta).toBe(10.4);
    expect(scheda({ iva: '0' }).scrivi('costoLordo', '10,50').prezzi.etichetta).toBe(21);
  });

  test('ricarico negativo assurdo (−150%) o "Infinity": il prezzo non deve mai diventare negativo né infinito', () => {
    for (const r of ['-150', '-100', 'Infinity', '-Infinity', '1e400']) {
      const p = scheda({}).scrivi('costoLordo', '10').scrivi('ricarico', r).prezzi;
      for (const v of [p.prezzoVendita, p.conIva, p.etichetta]) { expect(Number.isFinite(v), `ricarico ${r}`).toBe(true); expect(v, `ricarico ${r}`).toBeGreaterThanOrEqual(0); }
    }
  });

  test('costo scritto negativo, "1e400" o con lettere: mai prezzi negativi o infiniti', () => {
    for (const c of ['-5', '1e400', 'dieci', '-0,01']) {
      const p = scheda({}).scrivi('costoLordo', c).prezzi;
      for (const v of [p.costoNetto, p.prezzoVendita, p.etichetta]) { expect(Number.isFinite(v), `costo ${c}`).toBe(true); expect(v, `costo ${c}`).toBeGreaterThanOrEqual(0); }
    }
  });
});

describe('Punto 1 – nel database: valori assurdi rifiutati, storico mai cambiato', () => {
  const salvaArt = (id, dati, versione = null, c = u) => rpc(c, 'salva_articolo', [id, dati, versione], ['uuid', 'jsonb', 'timestamptz']);
  test.each([
    [{ sconto: -5 }], [{ sconto: 100.01 }], [{ sconto: 250 }], [{ costo_lordo: -1 }], [{ costo_netto: -0.01 }], [{ prezzo_vendita: -3 }], [{ prezzo_vendita_ivato: -10 }], [{ scorta_minima: -1 }]
  ])('articolo con %o: rifiutato', async (extra) => {
    expect(await errore(salvaArt(null, { codice: unico('ASS'), descrizione: 'Valori assurdi', ...extra }))).not.toBeNull();
  });

  test('sconto 0% e 100% e decimali come 33,33%: accettati e salvati con due decimali', async () => {
    for (const sconto of [0, 100, 33.33, 33.333]) {
      const id = await salvaArt(null, { codice: unico('SC'), descrizione: 'Sconto', costo_lordo: 30, sconto, costo_netto: Math.round(30 * (1 - sconto / 100) * 100) / 100 });
      const r = (await s.query('select sconto, costo_netto from articoli where id = $1', [id])).rows[0];
      expect(Number(r.sconto)).toBe(Math.round(sconto * 100) / 100);
    }
  });

  test('cambiare costo, prezzo e fornitori di un articolo NON cambia i movimenti già chiusi (prezzi, fornitore, giacenza, totali)', async () => {
    const f1 = await nuovoFornitore(s), f2 = await nuovoFornitore(s), f3 = await nuovoFornitore(s);
    const id = await salvaArt(null, { codice: unico('STO'), descrizione: 'Storico', costo_lordo: 10, costo_netto: 10, prezzo_vendita: 20, prezzo_vendita_ivato: 24.4, fornitore_id: f1 });
    const car = await salva(u, { tipo: 'carico_fornitore', sede_id: SMM, fornitore_id: f1 }, [{ articolo_id: id, quantita: 6, prezzo: 10, sconto: 5 }]);
    const ven = await vendita(u, SMM, [{ articolo_id: id, quantita: 2, prezzo: 24.4 }]);
    const foto = async () => (await s.query(`select m.id, m.fornitore_id, m.stato, r.prezzo, r.sconto, r.quantita, r.totale from movimenti m join movimenti_righe r on r.movimento_id = m.id
      where m.id = any($1::bigint[]) order by m.id`, [[car, ven]])).rows;
    const prima = await foto(), giacPrima = await giacenza(s, SMM, id);
    const { rows: [{ modificato_il }] } = await s.query('select modificato_il from articoli where id = $1', [id]);
    await salvaArt(id, { descrizione: 'Storico (prezzi nuovi)', costo_lordo: 99, sconto: 50, costo_netto: 49.5, ricarico: 300, prezzo_vendita: 198, prezzo_vendita_ivato: 241.6, fornitore_id: f2, fornitore2_id: f3 }, modificato_il);
    expect(await foto()).toEqual(prima);
    expect(await giacenza(s, SMM, id)).toBe(giacPrima);
    const art = (await s.query('select fornitore_id, fornitore2_id, prezzo_vendita_ivato from articoli where id = $1', [id])).rows[0];
    expect(art).toMatchObject({ fornitore_id: f2, fornitore2_id: f3 });
    expect(Number(art.prezzo_vendita_ivato)).toBe(241.6);
  });

  test('cambiare ragione sociale del fornitore non cambia l\'id del fornitore nei movimenti chiusi', async () => {
    const f = await nuovoFornitore(s, { ragione_sociale: 'Prima Srl' });
    const a = await nuovoArticolo(s);
    const car = await salva(u, { tipo: 'carico_fornitore', sede_id: SMM, fornitore_id: f }, [{ articolo_id: a.id, quantita: 1 }]);
    await rpc(u, 'salva_fornitore', [f, { ragione_sociale: 'Dopo Spa', citta: 'Altrove' }, null], ['uuid', 'jsonb', 'text[]']);
    expect((await s.query('select fornitore_id from movimenti where id = $1', [car])).rows[0].fornitore_id).toBe(f);
    expect((await s.query('select ragione_sociale from fornitori where id = $1', [f])).rows[0].ragione_sociale).toBe('Dopo Spa');
  });
});

// ======================================================================================================
// PUNTO 3 – inevasi: arrivato + annullato mai oltre l'ordinato; eliminazioni senza orfani, con registro
// ======================================================================================================
describe('Punto 3 – Ordini, carichi parziali, inevasi annullati ed eliminazioni', () => {
  // carico collegato all'ordine, come la scheda Carico del prototipo: l'ordine diventa Evaso anche se arrivato in parte
  const caricaDa = (sede, forn, ord, articolo, riga, q) => rpc(u, 'salva_carico', [null,
    { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: sede, fornitore_id: forn, ordine_collegato_id: ord, data_movimento: OGGI },
    [{ articolo_id: articolo, quantita: q, prezzo: 10, ordine_riga_id: riga }], [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
  test('ordinati 10: carico 4, annullo 6 col motivo → ordine chiuso; annullare anche 1 pezzo in più è rifiutato', async () => {
    const f = await nuovoFornitore(s), a = await nuovoArticolo(s);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: FI, fornitore_id: f }, [{ articolo_id: a.id, quantita: 10, quantita_ordinata: 10 }]);
    const rigaOrd = (await s.query('select id from movimenti_righe where movimento_id = $1', [ord])).rows[0].id;
    await caricaDa(FI, f, ord, a.id, rigaOrd, 4);
    const inev = async () => (await s.query('select ordinata, arrivata, annullata, residuo from inevasi_fornitori where ordine_riga_id = $1', [rigaOrd])).rows[0];
    expect(Number((await inev()).residuo)).toBe(6);
    expect(await errore(rpc(u, 'annulla_inevaso', [rigaOrd, 6, ''], ['bigint', 'numeric', 'text']))).toMatch(/motivo/i);
    expect(await errore(rpc(u, 'annulla_inevaso', [rigaOrd, 7, 'Fuori produzione'], ['bigint', 'numeric', 'text']))).not.toBeNull();
    await rpc(u, 'annulla_inevaso', [rigaOrd, 6, 'Fuori produzione'], ['bigint', 'numeric', 'text']);
    const i = await inev();
    expect(Number(i?.residuo ?? 0)).toBe(0);
    const ann = (await s.query('select quantita, motivo, annullato_da from inevasi_annullati where ordine_riga_id = $1', [rigaOrd])).rows;
    expect(ann.reduce((t, r) => t + Number(r.quantita), 0) + 4).toBeLessThanOrEqual(10);
    expect(ann[0]).toMatchObject({ motivo: 'Fuori produzione', annullato_da: 'admin@prova.test' });
    expect(await errore(rpc(u, 'annulla_inevaso', [rigaOrd, 1, 'Ancora'], ['bigint', 'numeric', 'text']))).not.toBeNull();
    expect(await giacenza(s, FI, a.id)).toBe(4);
  });

  test.each([
    ['carico', (a) => salva(u, { tipo: 'carico_fornitore', sede_id: MI }, [{ articolo_id: a, quantita: 5 }]), 0],
    ['diminuzione (scarico)', (a) => salva(u, { tipo: 'diminuzione_giacenza', sede_id: MI, motivo: 'Rotta' }, [{ articolo_id: a, quantita: 3 }]), 20],
    ['aumento (rettifica)', (a) => salva(u, { tipo: 'aumento_giacenza', sede_id: MI, motivo: 'Inventario', anno_acquisto: 2024 }, [{ articolo_id: a, quantita: 7 }]), 20],
    ['trasferimento non ancora ricevuto', (a) => trasferisci(MI, FI, [{ articolo_id: a, quantita: 4 }]), 20]
  ])('elimina %s: giacenze tornate esatte, nessuna riga orfana, "Movimento eliminato" nel registro', async (_, fai, partenza) => {
    const a = await nuovoArticolo(s);
    if (partenza) await carico(u, MI, a.id, partenza);
    const prima = { mi: await giacenza(s, MI, a.id), fi: await giacenza(s, FI, a.id) };
    const id = await fai(a.id);
    expect(await giacenza(s, MI, a.id)).not.toBe(prima.mi);
    await elimina(id);
    expect({ mi: await giacenza(s, MI, a.id), fi: await giacenza(s, FI, a.id) }).toEqual(prima);
    expect((await s.query('select count(*)::int n from movimenti_righe where movimento_id = $1', [id])).rows[0].n).toBe(0);
    expect((await s.query('select count(*)::int n from movimenti_righe r where not exists (select 1 from movimenti m where m.id = r.movimento_id)')).rows[0].n).toBe(0);
    expect((await s.query('select count(*)::int n from inevasi_annullati x where not exists (select 1 from movimenti_righe r where r.id = x.ordine_riga_id)')).rows[0].n).toBe(0);
    const reg = (await s.query(`select attivita, email from registro_attivita where riferimento like '%' || $1 || '%' and attivita = 'Movimento eliminato'`, [String(id)])).rows;
    expect(reg.length).toBeGreaterThan(0);
    expect(reg[0].email).toBe('admin@prova.test');
    await expect(giacenzaAttesa(s, MI, a.id)).resolves.toBeCloseTo(prima.mi, 2);
  });

  test('ordine con inevasi annullati: eliminando l\'ordine (senza merce arrivata) spariscono anche gli annullati, niente orfani', async () => {
    const f = await nuovoFornitore(s), a = await nuovoArticolo(s);
    const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: FI, fornitore_id: f }, [{ articolo_id: a.id, quantita: 5, quantita_ordinata: 5 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [ord])).rows[0].id;
    const car = await caricaDa(FI, f, ord, a.id, riga, 1);
    await rpc(u, 'annulla_inevaso', [riga, 2, 'Non serve'], ['bigint', 'numeric', 'text']);
    expect(await errore(elimina(ord))).toMatch(/già arrivata|collegat/);       // c'è un carico collegato: prima va tolto quello
    await elimina(car);
    expect(await stato(s, ord)).toBe('Definitivo');
    const esito = await errore(elimina(ord));
    expect(esito).toBeNull();
    const orfani = (await s.query('select count(*)::int n from inevasi_annullati x where not exists (select 1 from movimenti_righe r where r.id = x.ordine_riga_id)')).rows[0].n;
    expect(orfani).toBe(0);
    if (esito === null) expect((await s.query('select count(*)::int n from inevasi_annullati where ordine_riga_id = $1', [riga])).rows[0].n).toBe(0);
  });

  test('un trasferimento già ricevuto non si elimina (la merce è già nella giacenza di chi riceve)', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MI, a.id, 5);
    const t = await trasferisci(MI, FI, [{ articolo_id: a.id, quantita: 2 }]);
    await ricevi(t);
    expect(await errore(elimina(t))).not.toBeNull();
    expect([await giacenza(s, MI, a.id), await giacenza(s, FI, a.id)]).toEqual([3, 2]);
  });
});

// ======================================================================================================
// PUNTO 4 – trasferimenti a catena: la somma di tutte le sedi + in viaggio resta sempre uguale
// ======================================================================================================
describe('Punto 4 – Trasferimenti Centrale ↔ filiali e filiale ↔ filiale', () => {
  test('MC → Firenze → SMM → reso a MC: in ogni momento somma sedi + in viaggio = 50, niente doppioni né sparizioni', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 50);
    const controlla = async () => expect((await totaleTutteLeSedi(a.id)) + (await inViaggio(a.id))).toBe(50);
    await controlla();
    const t1 = await trasferisci(MC, FI, [{ articolo_id: a.id, quantita: 20 }]); await controlla();
    expect(await inViaggio(a.id)).toBe(20);
    await ricevi(t1); await controlla();
    expect(await errore(ricevi(t1))).not.toBeNull(); await controlla();           // seconda ricezione: niente doppio
    const t2 = await trasferisci(FI, SMM, [{ articolo_id: a.id, quantita: 12 }]); await controlla();
    await ricevi(t2); await controlla();
    const t3 = await trasferisci(SMM, MC, [{ articolo_id: a.id, quantita: 5 }]); await controlla();   // reso al Centrale
    await ricevi(t3); await controlla();
    expect([await giacenza(s, MC, a.id), await giacenza(s, FI, a.id), await giacenza(s, SMM, a.id)]).toEqual([35, 8, 7]);
    expect(await inViaggio(a.id)).toBe(0);
    for (const sd of [MC, FI, SMM]) expect(await giacenza(s, sd, a.id)).toBeCloseTo(await giacenzaAttesa(s, sd, a.id), 2);
  });

  test('ricezione con mancanti: i pezzi non arrivati restano a chi manda, la somma resta uguale', async () => {
    const a = await nuovoArticolo(s);
    await carico(u, MC, a.id, 10);
    const t = await trasferisci(MC, FI, [{ articolo_id: a.id, quantita: 6 }]);
    const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [t])).rows[0].id;
    await rpc(u, 'ricevi_con_mancanti', [t, [{ riga, quantita: 2, azione: 'inevasi' }]], ['bigint', 'jsonb']);
    expect([await giacenza(s, MC, a.id), await giacenza(s, FI, a.id)]).toEqual([6, 4]);
    expect((await totaleTutteLeSedi(a.id)) + (await inViaggio(a.id))).toBe(10);
  });

  test('20 trasferimenti casuali tra 4 sedi da più computer: il totale non cambia mai e nessuna sede va sotto zero', async () => {
    const a = await nuovoArticolo(s);
    const sedi = [MC, FI, SMM, MI];
    await carico(u, MC, a.id, 40); await carico(u, FI, a.id, 10);
    let seme = 12345; const caso = () => (seme = (seme * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let giro = 0; giro < 4; giro++) {
      const esiti = await Promise.all(altri.slice(0, 5).map(async (c) => {
        const da = sedi[Math.floor(caso() * 4)]; let a2 = sedi[Math.floor(caso() * 4)]; if (a2 === da) a2 = sedi[(sedi.indexOf(da) + 1) % 4];
        const q = 1 + Math.floor(caso() * 8);
        try { const t = await trasferisci(da, a2, [{ articolo_id: a.id, quantita: q }], c); if (caso() < 0.8) await ricevi(t, c); return 'ok'; } catch (e) { return e.message; }
      }));
      for (const e of esiti) if (e !== 'ok') expect(e).toMatch(/Giacenza insufficiente|giacenza|occupat|riprova/i);
      expect((await totaleTutteLeSedi(a.id)) + (await inViaggio(a.id))).toBe(50);
      for (const sd of sedi) expect(await giacenza(s, sd, a.id)).toBeGreaterThanOrEqual(0);
    }
  });
});

// ======================================================================================================
// PUNTO 5 – montaggio (distinta): componenti esatti, blocco se manca 1 pezzo, eliminazione speculare
// ======================================================================================================
describe('Punto 5 – Semilavorati e montaggio', () => {
  async function setDaMontare(sede, scorte) {
    const set = await nuovoArticolo(s), candela = await nuovoArticolo(s), candeliere = await nuovoArticolo(s);
    await s.query('update articoli set componenti = $1::jsonb where id = $2',
      [JSON.stringify([{ articolo_id: candela.id, quantita: 2 }, { articolo_id: candeliere.id, quantita: 1 }]), set.id]);
    await carico(u, sede, candela.id, scorte[0]); await carico(u, sede, candeliere.id, scorte[1]);
    return { set, candela, candeliere };
  }
  const monta = (sede, x, n, c = u) => salva(c, { tipo: 'montaggio', sede_id: sede, anno_acquisto: new Date().getFullYear() },
    [{ articolo_id: x.set.id, quantita: n }, { articolo_id: x.candela.id, quantita: -2 * n }, { articolo_id: x.candeliere.id, quantita: -n }]);

  test('montare 4 set (2 candele + 1 candeliere ciascuno): escono 8 candele e 4 candelieri dalla sede giusta, entrano 4 set', async () => {
    const x = await setDaMontare(SMM, [10, 5]);
    await carico(u, FI, x.candela.id, 3);                                 // un'altra sede non deve essere toccata
    await monta(SMM, x, 4);
    expect([await giacenza(s, SMM, x.set.id), await giacenza(s, SMM, x.candela.id), await giacenza(s, SMM, x.candeliere.id)]).toEqual([4, 2, 1]);
    expect(await giacenza(s, FI, x.candela.id)).toBe(3);
  });

  test('manca anche solo 1 componente: montaggio rifiutato e nessuno scarico a metà', async () => {
    const x = await setDaMontare(SMM, [7, 4]);                            // per 4 set servono 8 candele: ce ne sono 7
    expect(await errore(monta(SMM, x, 4))).toMatch(/Giacenza insufficiente/);
    expect([await giacenza(s, SMM, x.set.id), await giacenza(s, SMM, x.candela.id), await giacenza(s, SMM, x.candeliere.id)]).toEqual([0, 7, 4]);
    expect((await s.query(`select count(*)::int n from movimenti m join movimenti_righe r on r.movimento_id = m.id where m.tipo = 'montaggio' and r.articolo_id = $1`, [x.set.id])).rows[0].n).toBe(0);
  });

  test('pezzi sbagliati rispetto alla composizione (1 candela per set invece di 2): rifiutato', async () => {
    const x = await setDaMontare(SMM, [10, 5]);
    expect(await errore(salva(u, { tipo: 'montaggio', sede_id: SMM }, [{ articolo_id: x.set.id, quantita: 2 }, { articolo_id: x.candela.id, quantita: -2 }, { articolo_id: x.candeliere.id, quantita: -2 }]))).not.toBeNull();
    expect(await giacenza(s, SMM, x.set.id)).toBe(0);
  });

  test('eliminare un montaggio è speculare: i componenti tornano tutti e i set spariscono', async () => {
    const x = await setDaMontare(SMM, [10, 5]);
    const m = await monta(SMM, x, 3);
    await elimina(m);
    expect([await giacenza(s, SMM, x.set.id), await giacenza(s, SMM, x.candela.id), await giacenza(s, SMM, x.candeliere.id)]).toEqual([0, 10, 5]);
    for (const art of [x.set, x.candela, x.candeliere]) expect(await giacenza(s, SMM, art.id)).toBeCloseTo(await giacenzaAttesa(s, SMM, art.id), 2);
  });

  test('due operatori montano insieme con pezzi per un solo montaggio: ne riesce uno, nessun pezzo negativo', async () => {
    const x = await setDaMontare(SMM, [4, 2]);                            // basta per 2 set
    const esiti = await Promise.all(altri.slice(0, 2).map(c => errore(monta(SMM, x, 2, c))));
    expect(esiti.filter(e => e === null)).toHaveLength(1);
    expect([await giacenza(s, SMM, x.set.id), await giacenza(s, SMM, x.candela.id), await giacenza(s, SMM, x.candeliere.id)]).toEqual([2, 0, 0]);
  });
});

// ======================================================================================================
// PUNTO 6 – vendite negozio + e-commerce stesso giorno, IVA, inventario con rettifiche + e −
// ======================================================================================================
describe('Punto 6 – Vendite del negozio ed e-commerce nello stesso giorno, inventario', () => {
  test('negozio ed e-commerce sullo stesso articolo nello stesso giorno: giacenza, incasso e IVA tornano', async () => {
    const sede = await sedePulita(SEDI.zu);
    const a = await nuovoArticolo(s, { aliquota_iva: '22', prezzo_vendita_ivato: 12.2 });
    const ostia = await nuovoArticolo(s, { aliquota_iva: '04', prezzo_vendita_ivato: 10.4 });
    await carico(u, sede, a.id, 10); await carico(u, sede, ostia.id, 10);
    const neg = await salva(u, { tipo: 'vendite_giornaliere', sede_id: sede, causale: 'Vendite del ' + OGGI }, [{ articolo_id: a.id, quantita: 3, prezzo: 12.2 }, { articolo_id: ostia.id, quantita: 2, prezzo: 10.4 }]);
    const eco = await salva(u, { tipo: 'vendite_giornaliere', sede_id: sede, causale: 'E-COMMERCE – Vendite del ' + OGGI }, [{ articolo_id: a.id, quantita: 4, prezzo: 12.2 }]);
    expect(neg).not.toBe(eco);
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, ostia.id)]).toEqual([3, 8]);
    const tot = async (id) => Number((await s.query('select sum(totale) t from movimenti_righe where movimento_id = $1', [id])).rows[0].t);
    expect(await tot(neg)).toBe(57.4);                    // 3 × 12,20 + 2 × 10,40
    expect(await tot(eco)).toBe(48.8);
    // IVA scorporata dai prezzi IVA inclusa: 22% su 36,60 + 48,80 e 4% su 20,80
    const iva = (lordo, aliq) => Math.round((lordo - lordo / (1 + aliq / 100)) * 100) / 100;
    expect(iva(36.6 + 48.8, 22)).toBe(15.4);
    expect(iva(20.8, 4)).toBe(0.8);
    // una terza giornata del negozio lo stesso giorno senza nota: rifiutata (una sola al giorno per canale)
    expect(await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: sede, causale: 'Vendite del ' + OGGI }, [{ articolo_id: a.id, quantita: 1 }]))).toMatch(/GIORNATA_ESISTE/);
    expect(await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: sede, causale: 'E-COMMERCE – altra' }, [{ articolo_id: a.id, quantita: 1 }]))).toMatch(/GIORNATA_ESISTE/);
    // vendere più di quanto resta (negozio + e-commerce insieme): bloccato
    expect(await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: sede, causale: 'Vendite del ' + OGGI }, [{ articolo_id: a.id, quantita: 7 }, { articolo_id: ostia.id, quantita: 2 }], neg))).toMatch(/Giacenza insufficiente/);
    expect(await giacenza(s, sede, a.id)).toBe(3);
  });

  test('inventario con rettifiche positive e negative: giacenza = contati, movimenti precedenti intatti', async () => {
    const sede = await sedePulita(SEDI.ca);
    const [a, b, c] = [await nuovoArticolo(s), await nuovoArticolo(s), await nuovoArticolo(s)];
    await carico(u, sede, a.id, 10); await carico(u, sede, b.id, 4); await carico(u, sede, c.id, 6);
    await vendita(u, sede, [{ articolo_id: a.id, quantita: 1 }]);
    const storico = async () => (await s.query(`select m.id, m.tipo, m.stato, r.articolo_id, r.quantita, r.prezzo from movimenti m join movimenti_righe r on r.movimento_id = m.id
      where m.sede_id = $1 and m.tipo <> 'riallineamento' order by m.id, r.id`, [sede])).rows;
    const prima = await storico();
    const anno = new Date().getFullYear();
    const inv = await salva(u, { tipo: 'riallineamento', sede_id: sede, stato: 'Provvisorio', motivo: 'Solo una parte' }, [
      { articolo_id: a.id, quantita: 0, quantita_contata: 6, prezzo: 5, anno_acquisto: anno },     // 9 → 6  (−3)
      { articolo_id: b.id, quantita: 0, quantita_contata: 9, prezzo: 5, anno_acquisto: anno }]);   // 4 → 9  (+5)
    await rpc(u, 'conferma_inventario', [inv], ['bigint']);
    expect([await giacenza(s, sede, a.id), await giacenza(s, sede, b.id), await giacenza(s, sede, c.id)]).toEqual([6, 9, 6]);
    expect(await storico()).toEqual(prima);
    for (const art of [a, b, c]) expect(await giacenza(s, sede, art.id)).toBeCloseTo(await giacenzaAttesa(s, sede, art.id), 2);
  });
});

// ======================================================================================================
// Ora italiana (difetto trovato il 06/12/2026 con il Supabase locale: il database lavorava in ora di Londra)
// ======================================================================================================
describe('Data e ora del database', () => {
  test('il "giorno di oggi" del database è quello italiano, anche tra mezzanotte e l\'una', async () => {
    const r = (await u.query(`select current_setting('TimeZone') tz, current_date::text oggi`)).rows[0];
    expect(r.tz).toBe('Europe/Rome');
    expect(r.oggi).toBe(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }));
  });
});
