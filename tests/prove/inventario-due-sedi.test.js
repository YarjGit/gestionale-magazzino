// COLLAUDO INVENTARIO SU DUE SEDI (10/12/2026): CAL SMM Roma ("Tutto il magazzino") e Magazzino Centrale ("Solo una parte", con annullo e secondo giro).
// 1) perimetro: cosa si blocca nella sede in inventario e cosa no nelle altre; 2) pistola e barcode (mancante, doppio, sbagliato, con l'anno,
// sconosciuto, disattivato) e ricerca a mano; 3) non sparati (a zero, lascia, elimina, contati a 0, negativi); 4) conferma, permessi, annullo, secondo giro;
// 5) giacenze attese = giacenze del database, anno per anno.
// Solo dati inventati (codici TINV-…). Gira sul PostgreSQL temporaneo o sul Supabase LOCALE (DB=locale). MAI sul database vero.
// Rapporto: tests/rapporto-inventario-due-sedi.json
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { utente, servizio, rpc, errore, salva, vendita, nuovoArticolo, giacenza, giacenzaAttesa, pulisciSede, OGGI, SEDI } from '../support/helpers.js';
import { soloLocale } from '../support/sicurezza.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const SMM = SEDI.smm, MC = SEDI.mc, FI = SEDI.fi, ANNO = Number(OGGI.slice(0, 4));
let u, resp, oper, s;
const R = { verifiche: [], osservazioni: [] };
const nota = (sezione, cosa, atteso, ottenuto) => {
  const ok = JSON.stringify(atteso) === JSON.stringify(ottenuto);
  R.verifiche.push({ sezione, cosa, atteso, ottenuto, ok });
  return ok;
};
const osserva = (gravita, titolo, dettaglio) => R.osservazioni.push({ gravita, titolo, dettaglio });

beforeAll(async () => {
  soloLocale(inject('dbUrl'), 'database delle prove');
  u = await utente(inject('dbUrl'), 'admin@prova.test');
  resp = await utente(inject('dbUrl'), 'resp@prova.test');
  oper = await utente(inject('dbUrl'), 'oper@prova.test');
  s = await servizio(inject('dbUrl'));
  // le sedi della prova partono vuote (nella suite completa gli altri file lasciano movimenti e articoli a SMM e al MC)
  for (const sede of [SMM, MC, FI]) await pulisciSede(s, sede);
});
afterAll(async () => {
  fs.writeFileSync(path.resolve(qui, '../rapporto-inventario-due-sedi.json'), JSON.stringify(R, null, 1));
  await Promise.all([u, resp, oper, s].map((c) => c?.end()));
});

// ---------- strumenti ----------
const A = {};   // articoli di prova per nome breve
async function art(nome, extra = {}) {
  const a = await nuovoArticolo(s, { codice: `TINV-${nome}-${Date.now().toString(36)}`, descrizione: `TEST inventario ${nome}`, costo_netto: 5, ...extra });
  A[nome] = a;
  return a;
}
const lotti = async (sede, a) => Object.fromEntries((await s.query('select anno, quantita from giacenza_per_anno($1) where articolo_id = $2 order by anno', [sede, a.id])).rows
  .filter((r) => Number(r.quantita) !== 0).map((r) => [r.anno, Number(r.quantita)]));
const caricoAnno = (sede, a, anno, q) => salva(u, { tipo: 'carico_fornitore', sede_id: sede, anno_acquisto: anno, data_movimento: `${anno}-06-15`, causale: `TEST carico ${anno}` },
  [{ articolo_id: a.id, quantita: q, prezzo: 5, anno_acquisto: anno }]);
// et = etichette da ristampare segnate durante il conteggio (spunta 🏷️ della pagina, database/64)
const riga = (a, anno, contati, et = 0) => ({ articolo_id: a.id, quantita: 0, quantita_contata: contati, anno_acquisto: anno, prezzo: 5, etichette: et });
const azione = (a, az) => ({ articolo_id: a.id, quantita: 0, azione: az, prezzo: 5, etichette: 0 });
const salvaInv = (c, sede, motivo, righe, id = null) => rpc(c, 'salva_movimento', [id, { tipo: 'riallineamento', stato: 'Provvisorio', sede_id: sede, motivo, data_movimento: OGGI,
  anno_acquisto: ANNO, causale: `TEST inventario ${motivo}`, spese: 0 }, righe], ['bigint', 'jsonb', 'jsonb']);
const conferma = (c, id) => rpc(c, 'conferma_inventario', [id], ['bigint']);
const leggi = async (codice) => (await u.query('select articolo_id, anno from leggi_barcode($1)', [codice])).rows;
// S12: barcode di 13 cifre unico per questa prova, con la cifra di controllo SBAGLIATA (quella giusta + 1)
const DODICI = '8' + String(Date.now()).slice(-11);
const BC_S12 = DODICI + String(((10 - [...DODICI].reduce((t, c, i) => t + +c * (i % 2 ? 3 : 1), 0) % 10) % 10 + 1) % 10);
const barcodeDi = async (a) => (await s.query('select barcode from articoli where id = $1', [a.id])).rows[0].barcode;

// =====================================================================================================================
describe('Inventario su CAL SMM Roma e Magazzino Centrale', () => {
  let venditaPrima, invSMM, invSMM2, trMcSmm;
  let venditaMcRiuscita = false;

  test('preparazione: articoli TEST con barcode e giacenze su più anni nelle due sedi', async () => {
    for (const n of ['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10a', 'S10b', 'S11', 'S12', 'S13', 'M01', 'M02', 'M03']) await art(n);
    // barcode veri (serie 200, creati dal database come fa il tasto "Crea barcode"), tranne i casi speciali
    for (const n of Object.keys(A).filter((n) => !['S09', 'S10b', 'S12'].includes(n))) await rpc(u, 'crea_barcode', [A[n].id], ['uuid']);
    await s.query('update articoli set barcode = null where id = $1', [A.S09.id]);                                    // S09: senza barcode
    await s.query('update articoli set barcode = $2 where id = $1', [A.S10b.id, await barcodeDi(A.S10a)]);           // S10a/S10b: stesso barcode (come tra sedi nel vecchio)
    await s.query('update articoli set barcode = $2 where id = $1', [A.S12.id, BC_S12]);                              // S12: cifra di controllo sbagliata

    await caricoAnno(SMM, A.S01, 2024, 5); await caricoAnno(SMM, A.S01, ANNO, 3);
    await caricoAnno(SMM, A.S02, 2025, 10);
    await caricoAnno(SMM, A.S03, ANNO, 4);
    await caricoAnno(SMM, A.S04, ANNO, 6);
    await caricoAnno(SMM, A.S05, 2025, 2);
    await caricoAnno(SMM, A.S06, ANNO, 3);
    await caricoAnno(SMM, A.S07, ANNO, 2); await caricoAnno(MC, A.S07, ANNO, 5);
    await caricoAnno(SMM, A.S09, ANNO, 3);
    await caricoAnno(SMM, A.S10a, ANNO, 2); await caricoAnno(SMM, A.S10b, ANNO, 1);
    await caricoAnno(SMM, A.S11, ANNO, 4);
    await caricoAnno(SMM, A.S12, ANNO, 1);
    await caricoAnno(SMM, A.S13, 2024, 2);
    await caricoAnno(MC, A.M01, 2025, 10); await caricoAnno(MC, A.M01, ANNO, 5);
    await caricoAnno(MC, A.M02, ANNO, 8);
    await caricoAnno(MC, A.M03, 2024, 3);
    await caricoAnno(FI, A.S07, ANNO, 2);
    // S08: giacenza negativa ereditata dal vecchio gestionale (riga "esistenza" come la migrazione)
    const { rows: [m] } = await s.query(`insert into movimenti (tipo, stato, sede_id, data_movimento, causale) values ('esistenza', 'Definitivo', $1, '2025-01-10', 'TEST negativo') returning id`, [SMM]);
    await s.query('insert into movimenti_righe (movimento_id, articolo_id, quantita, prezzo, anno_acquisto) values ($1, $2, -2, 5, 2025)', [m.id, A.S08.id]);
    // S11: articolo con giacenza che poi viene disattivato (es. codice unito)
    await s.query('update articoli set attivo = false where id = $1', [A.S11.id]);
    // una vendita normale prima dell'inventario (S04: 6 → 5)
    venditaPrima = await vendita(u, SMM, [{ articolo_id: A.S04.id, quantita: 1, prezzo: 9 }]);
    expect(await giacenza(s, SMM, A.S04.id)).toBe(5);
    expect(await giacenza(s, SMM, A.S08.id)).toBe(-2);
    expect(await lotti(SMM, A.S01)).toEqual({ 2024: 5, [ANNO]: 3 });
  });

  // ---------------------------------------------------------------------------------------------------------------
  describe('1) Perimetro: inventario aperto su CAL SMM Roma', () => {
    test('apertura (anche un operatore può aprire e salvare)', async () => {
      invSMM = await salvaInv(oper, SMM, 'Tutto il magazzino', [riga(A.S01, 2024, 5)]);
      expect(await giacenza(s, SMM, A.S01.id)).toBe(8);    // in corso: la giacenza non cambia
      nota('perimetro', 'inventario in corso non cambia la giacenza', 8, await giacenza(s, SMM, A.S01.id));
    });

    test('nella sede in inventario: vendite, carichi, diminuzioni, trasferimenti in uscita, annulli bloccati; bozze permesse', async () => {
      const v = await errore(vendita(u, SMM, [{ articolo_id: A.S01.id, quantita: 1, prezzo: 9 }]));
      nota('perimetro', 'vendita SMM bloccata', true, /Inventario in corso/.test(v ?? '')); R.messaggi = { vendita: v };
      const c = await errore(caricoAnno(SMM, A.S01, ANNO, 1));
      nota('perimetro', 'carico SMM bloccato', true, /Inventario in corso/.test(c ?? '')); R.messaggi.carico = c;
      const d = await errore(salva(u, { tipo: 'diminuzione_giacenza', sede_id: SMM, motivo: 'Rotta' }, [{ articolo_id: A.S01.id, quantita: 1, prezzo: 5 }]));
      nota('perimetro', 'diminuzione SMM bloccata', true, /Inventario in corso/.test(d ?? ''));
      const t = await errore(salva(u, { tipo: 'trasferimento_a_filiale', sede_id: SMM, sede_altra_id: MC }, [{ articolo_id: A.S01.id, quantita: 1, prezzo: 5 }]));
      nota('perimetro', 'trasferimento SMM → MC bloccato', true, /Inventario in corso/.test(t ?? '')); R.messaggi.trasferimento = t;
      const an = await errore(rpc(u, 'annulla_movimento', [venditaPrima], ['bigint']));
      nota('perimetro', 'annullare una vendita già fatta a SMM bloccato', true, /Inventario in corso/.test(an ?? ''));
      const diretto = await errore(u.query(`update movimenti set stato = 'Annullato' where id = $1`, [venditaPrima]));
      nota('perimetro', 'annullo scritto direttamente in tabella bloccato', true, /Inventario in corso/.test(diretto ?? ''));
      const bozza = await errore(salva(u, { tipo: 'vendite_giornaliere', sede_id: SMM, stato: 'Provvisorio', causale: 'TEST bozza', _doppia_ok: true }, [{ articolo_id: A.S01.id, quantita: 1, prezzo: 9 }]));
      nota('perimetro', 'vendita in bozza (Provvisorio) a SMM permessa', null, bozza);
      expect(R.verifiche.filter((x) => x.sezione === 'perimetro' && !x.ok)).toEqual([]);
      expect(await giacenza(s, SMM, A.S01.id)).toBe(8);
      // via la bozza (non serve più)
      await s.query(`delete from movimenti where tipo = 'vendite_giornaliere' and stato = 'Provvisorio' and causale = 'TEST bozza'`);
    });

    test('le altre sedi lavorano: MC carica, manda a SMM (resta "da ricevere"), Firenze vende', async () => {
      nota('perimetro', 'carico MC permesso', null, await errore(caricoAnno(MC, A.M02, ANNO, 0 + 1)));
      await s.query(`select 1`);
      trMcSmm = await salva(u, { tipo: 'trasferimento_a_filiale', sede_id: MC, sede_altra_id: SMM }, [{ articolo_id: A.S07.id, quantita: 1, prezzo: 5 }]);
      nota('perimetro', 'MC manda a SMM: la merce parte dal MC', 4, await giacenza(s, MC, A.S07.id));
      const ric = await errore(rpc(u, 'conferma_ricezione', [trMcSmm], ['bigint']));
      nota('perimetro', 'SMM non può ricevere durante l\'inventario', true, /Inventario in corso/.test(ric ?? '')); R.messaggi.ricezione = ric;
      nota('perimetro', 'vendita a Firenze permessa', null, await errore(vendita(u, FI, [{ articolo_id: A.S07.id, quantita: 1, prezzo: 9 }])));
      // il Magazzino Centrale non fa vendite (regola delle pagine): il database lo permette?
      const vmc = await errore(vendita(u, MC, [{ articolo_id: A.M02.id, quantita: 1, prezzo: 9 }]));
      venditaMcRiuscita = vmc === null;
      if (venditaMcRiuscita) osserva('bassa', 'Vendite al Magazzino Centrale bloccate solo dalle pagine',
        'Il database accetta una vendita giornaliera del Magazzino Centrale (la regola "il MC non fa vendite" è solo nel menu e nelle pagine). Nessun effetto sull\'inventario.');
      expect(R.verifiche.filter((x) => x.sezione === 'perimetro' && !x.ok)).toEqual([]);
    });

    test('(64) un secondo inventario nella stessa sede (SMM) è rifiutato con un messaggio chiaro; nell\'altra sede (MC) si può', async () => {
      const e = await errore(salvaInv(u, SMM, 'Solo una parte', [riga(A.S02, 2025, 7)]).then((id) => { invSMM2 = id; }));
      R.secondoInventarioStessaSede = e ?? 'permesso';
      nota('un solo inventario', 'secondo inventario a SMM rifiutato', true, new RegExp(`^INVENTARIO_GIA_APERTO\\|${invSMM}\\|CAL SMM Roma`).test(e ?? ''));
      // un inventario annullato non si riapre accanto a quello in corso
      const { rows: [x] } = await s.query(`insert into movimenti (tipo, stato, sede_id, data_movimento, motivo) values ('riallineamento', 'Annullato', $1, $2, 'Solo una parte') returning id`, [SMM, OGGI]);
      nota('un solo inventario', 'annullato rimesso in corso rifiutato', true, /INVENTARIO_GIA_APERTO|non si riapre|annullat/i.test(await errore(u.query(`update movimenti set stato = 'Provvisorio' where id = $1`, [x.id])) ?? ''));
      // MC: aperto mentre SMM è in corso, poi annullato
      const mc = await salvaInv(u, MC, 'Solo una parte', [riga(A.M01, 2025, 10)]);
      nota('un solo inventario', 'inventario al MC mentre SMM conta: permesso', true, mc > 0);
      await u.query(`update movimenti set stato = 'Annullato', modificato_il = now() where id = $1`, [mc]);
      // due computer aprono insieme l'inventario di Firenze: uno solo ci riesce, l'altro ha il messaggio chiaro (non "duplicate key")
      const altro = await utente(inject('dbUrl'), 'admin@prova.test');
      const esiti = await Promise.allSettled([salvaInv(u, FI, 'Solo una parte', [riga(A.S07, ANNO, 1)]), salvaInv(altro, FI, 'Solo una parte', [riga(A.S07, ANNO, 1)])]);
      await altro.end();
      nota('un solo inventario', 'due aperture insieme: una riuscita', 1, esiti.filter((x) => x.status === 'fulfilled').length);
      nota('un solo inventario', 'l\'altra con il messaggio INVENTARIO_GIA_APERTO', true, esiti.some((x) => x.status === 'rejected' && /^INVENTARIO_GIA_APERTO\|/.test(x.reason.message)));
      const fi = esiti.find((x) => x.status === 'fulfilled')?.value;
      if (fi) await u.query(`update movimenti set stato = 'Annullato', modificato_il = now() where id = $1`, [fi]);
      nota('un solo inventario', 'dopo l\'annullo a Firenze se ne apre uno nuovo', null, await errore(salvaInv(u, FI, 'Solo una parte', [riga(A.S07, ANNO, 1)]).then((id) => u.query(`update movimenti set stato = 'Annullato' where id = $1`, [id]))));
      expect(R.verifiche.filter((x) => x.sezione === 'un solo inventario' && !x.ok)).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------
  describe('2) Pistola e barcode', () => {
    test('ogni articolo con barcode buono: la pistola trova esattamente quell\'articolo', async () => {
      const sbagliati = [];
      for (const [n, a] of Object.entries(A)) {
        if (['S09', 'S10a', 'S10b', 'S12'].includes(n)) continue;
        const r = await leggi(await barcodeDi(a));
        if (r.length !== 1 || r[0].articolo_id !== a.id) sbagliati.push(n);
      }
      nota('barcode', 'barcode buoni letti correttamente', [], sbagliati);
      expect(sbagliati).toEqual([]);
    });

    test('etichetta con l\'anno (dal 2027): articolo + anno', async () => {
      const bc = await rpc(u, 'barcode_con_anno', [A.S13.id, 2024], ['uuid', 'int']);
      nota('barcode', 'barcode con anno → articolo S13 anno 2024', [{ articolo_id: A.S13.id, anno: 2024 }], await leggi(bc));
    });

    test('barcode sconosciuto o storpiato: nessun articolo', async () => {
      nota('barcode', 'barcode inesistente', 0, (await leggi('2999999999999')).length);
      const bc = await barcodeDi(A.S01);
      const storpiato = bc.slice(0, 12) + String((Number(bc[12]) + 1) % 10);
      nota('barcode', 'barcode con ultima cifra letta male', 0, (await leggi(storpiato)).length);
      nota('barcode', 'lettura vuota', 0, (await leggi('   ')).length);
    });

    test('barcode mancante: si trova a mano col codice, il database lo segnala e lo crea', async () => {
      const da = (await u.query('select articolo_id as id, problema from barcode_problemi($1::uuid[])', [Object.values(A).map((a) => a.id)])).rows;
      nota('barcode', 'S09 nella lista "barcode da sistemare" come "manca"', 'manca', da.find((x) => x.id === A.S09.id)?.problema);
      // (64) barcode_problemi: solo gli articoli chiesti, solo quelli con un problema (la pagina inventario la usa per i contati)
      const bp = Object.fromEntries((await u.query('select articolo_id, problema from barcode_problemi($1::uuid[])', [[A.S01.id, A.S09.id, A.S10b.id, A.S12.id]])).rows.map((x) => [x.articolo_id, x.problema]));
      nota('barcode', 'barcode_problemi: S09 manca, S10b doppio, S12 cifra, S01 a posto', ['manca', true, 'cifra di controllo sbagliata', undefined],
        [bp[A.S09.id], /^uguale a/.test(bp[A.S10b.id] ?? ''), bp[A.S12.id], bp[A.S01.id]]);
      const trovati = (await u.query('select id from cerca_articoli($1, $2)', [A.S09.codice, SMM])).rows;
      nota('barcode', 'ricerca a mano col codice trova S09', true, trovati.some((x) => x.id === A.S09.id));
      const parz = (await u.query('select id from cerca_articoli($1, $2)', ['test inventario s09', SMM])).rows;
      nota('barcode', 'ricerca a mano con la descrizione trova S09', true, parz.some((x) => x.id === A.S09.id));
      const nuovo = await rpc(u, 'crea_barcode', [A.S09.id], ['uuid']);
      nota('barcode', 'dopo "Crea barcode" la pistola trova S09', [A.S09.id], (await leggi(nuovo)).map((x) => x.articolo_id));
    });

    test('barcode doppio: la pistola dà due articoli; si sistema cambiando il barcode di uno con il motivo', async () => {
      const bc = await barcodeDi(A.S10a);
      nota('barcode', 'barcode doppio → 2 articoli', 2, (await leggi(bc)).length);
      const da = (await u.query('select articolo_id as id, problema from barcode_problemi($1::uuid[])', [Object.values(A).map((a) => a.id)])).rows;
      nota('barcode', 'S10b segnalato come "uguale a …"', true, /^uguale a/.test(da.find((x) => x.id === A.S10b.id)?.problema ?? ''));
      const senzaMotivo = await errore(rpc(u, 'crea_barcode', [A.S10a.id], ['uuid']));
      nota('barcode', 'cambiare un barcode doppio senza motivo', 'permesso (il barcode doppio conta come "da sistemare")', senzaMotivo ? senzaMotivo : 'permesso (il barcode doppio conta come "da sistemare")');
      // lo si cambia a S10b (in negozio: si ristampa l'etichetta di S10b)
      const nuovo = await rpc(u, 'crea_barcode', [A.S10b.id, null, 'TEST barcode doppio'], ['uuid', 'text', 'text']);
      nota('barcode', 'dopo la correzione il vecchio barcode dà solo S10a', [A.S10a.id], (await leggi(await barcodeDi(A.S10a))).map((x) => x.articolo_id));
      nota('barcode', 'il nuovo barcode dà S10b', [A.S10b.id], (await leggi(nuovo)).map((x) => x.articolo_id));
    });

    test('barcode con cifra di controllo sbagliata: la pistola lo legge (si stampa Code 128), il database lo segnala', async () => {
      nota('barcode', 'S12 letto', [A.S12.id], (await leggi(BC_S12)).map((x) => x.articolo_id));
      const da = (await u.query('select articolo_id as id, problema from barcode_problemi($1::uuid[])', [Object.values(A).map((a) => a.id)])).rows;
      nota('barcode', 'S12 segnalato', 'cifra di controllo sbagliata', da.find((x) => x.id === A.S12.id)?.problema);
    });

    test('articolo disattivato con giacenza (S11)', async () => {
      const r = await leggi(await barcodeDi(A.S11));
      nota('barcode', 'il database legge anche il barcode di un articolo disattivato', 1, r.length);
      const cb = await errore(rpc(u, 'crea_barcode', [A.S11.id, null, 'prova'], ['uuid', 'text', 'text']));
      nota('barcode', 'crea barcode su disattivato rifiutato', true, /DISATTIVATO/.test(cb ?? ''));
      const trovati = (await u.query('select id from cerca_articoli($1, $2)', [A.S11.codice, SMM])).rows;
      R.disattivatoNellaRicerca = trovati.some((x) => x.id === A.S11.id);
    });

    test('barcode scritti a mano rifiutati: con l\'anno, di un altro articolo attivo, con spazi', async () => {
      const conAnno = await rpc(u, 'barcode_con_anno', [A.S01.id, 2025], ['uuid', 'int']);
      nota('barcode', 'barcode con anno dato a un articolo', true, /BARCODE_CON_ANNO/.test(await errore(rpc(u, 'crea_barcode', [A.S12.id, conAnno, 'x'], ['uuid', 'text', 'text'])) ?? ''));
      nota('barcode', 'barcode di un altro articolo attivo', true, /uguale a/.test(await errore(rpc(u, 'crea_barcode', [A.S12.id, await barcodeDi(A.S01), 'x'], ['uuid', 'text', 'text'])) ?? ''));
      nota('barcode', 'barcode con spazi', true, /spazi/.test(await errore(rpc(u, 'crea_barcode', [A.S12.id, '800 123', 'x'], ['uuid', 'text', 'text'])) ?? ''));
      expect(R.verifiche.filter((x) => x.sezione === 'barcode' && !x.ok)).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------
  describe('3) e 4) CAL SMM: conteggio, non sparati, conferma', () => {
    let esito;
    test('conteggio salvato (con differenze, un contato a 0, lascia, elimina); la giacenza non cambia finché non si conferma', async () => {
      await salvaInv(oper, SMM, 'Tutto il magazzino', [
        riga(A.S01, 2024, 5), riga(A.S01, ANNO, 4),        // +1 sull'anno in corso
        riga(A.S02, 2025, 7),                               // −3
        riga(A.S03, ANNO, 0),                               // sparato e poi messo a 0: va a zero
        azione(A.S05, 'lascia'),                            // non sparato, lasciato
        azione(A.S06, 'elimina'),                           // non sparato, eliminato (solo SMM lo ha: si disattiva)
        azione(A.S07, 'elimina'),                           // non sparato, eliminato ma ce l'ha il MC: resta attivo
        riga(A.S09, ANNO, 3, 3),                            // trovato a mano (senza barcode): etichette da ristampare
        riga(A.S10a, ANNO, 2), riga(A.S10b, ANNO, 1, 1),    // barcode doppio: scelti a mano; S10b ha il barcode nuovo, si ristampa
        riga(A.S12, ANNO, 1, 1),
        riga(A.S13, 2024, 2)                                // etichetta con l'anno
        // S04, S08 (negativo), S11 (disattivato): non sparati → a zero
      ], invSMM);
      nota('conteggio', 'S02 resta 10 prima della conferma', 10, await giacenza(s, SMM, A.S02.id));
      // (64) non sparati della pagina Angular: anche il disattivato S11, segnato
      const contatiId = [A.S01, A.S02, A.S03, A.S09, A.S10a, A.S10b, A.S12, A.S13].map((a) => a.id);
      const ns = (await u.query('select id, attivo, totale_disattivati from inventario_non_sparati($1, $2::uuid[], 0, 20000)', [SMM, contatiId])).rows;
      const s11 = ns.find((x) => x.id === A.S11.id);
      nota('conteggio', 'S11 disattivato tra i non sparati (attivo = false)', false, s11?.attivo);
      nota('conteggio', 'non sparati: 1 disattivato in totale', 1, Number(ns[0]?.totale_disattivati));
    });

    test('un operatore non può confermare', async () => {
      const e = await errore(conferma(oper, invSMM));
      nota('conferma', 'operatore rifiutato', true, /Solo l'amministratore o il responsabile/.test(e ?? ''));
      R.messaggi.confermaOperatore = e;
    });

    test('conferma del responsabile magazzino', async () => {
      esito = await conferma(resp, invSMM);
      R.esitoSMM = esito;
      nota('conferma', 'contati', 8, esito.contati);
      nota('conferma', 'azzerati (S04, S08, S11)', 3, esito.azzerati);
      nota('conferma', 'lasciati', 1, esito.lasciati);
      nota('conferma', 'eliminati', 2, esito.eliminati);
      nota('conferma', 'non disattivato perché lo ha un\'altra sede', [A.S07.codice], esito.non_disattivati);
      nota('conferma', '(64) disattivati azzerati elencati', [A.S11.codice], esito.disattivati_azzerati);
      nota('conferma', '(64) articoli con etichette da ristampare', 3, esito.etichette);
      const et = Object.fromEntries((await s.query('select articolo_id, sum(etichette)::int n from movimenti_righe where movimento_id = $1 and etichette > 0 group by articolo_id', [invSMM])).rows.map((x) => [x.articolo_id, x.n]));
      nota('conferma', '(64) etichette conservate dopo la conferma (S09 3, S10b 1, S12 1)', [3, 1, 1], [et[A.S09.id], et[A.S10b.id], et[A.S12.id]]);
      nota('conferma', '(64) nessun altro articolo con etichette', 3, Object.keys(et).length);
      expect(R.verifiche.filter((x) => x.sezione === 'conferma' && !x.ok)).toEqual([]);
    });

    test('confermare due volte: rifiutato', async () => {
      const e = await errore(conferma(resp, invSMM));
      nota('conferma', 'seconda conferma rifiutata', true, /non è in corso/.test(e ?? ''));
    });

    test('dopo la conferma la sede si sblocca (nessun secondo inventario rimasto aperto)', async () => {
      nota('sblocco', 'nessun secondo inventario a SMM', undefined, invSMM2);
      nota('sblocco', 'vendita SMM dopo la conferma permessa', null, await errore(vendita(u, SMM, [{ articolo_id: A.S01.id, quantita: 1, prezzo: 9 }])));
      nota('sblocco', 'ricezione del trasferimento dal MC dopo la conferma', null, await errore(rpc(u, 'conferma_ricezione', [trMcSmm], ['bigint'])));
      nota('sblocco', 'S07 a SMM = il pezzo ricevuto, sull\'anno in corso', { [ANNO]: 1 }, await lotti(SMM, A.S07));
      expect(R.verifiche.filter((x) => x.sezione === 'sblocco' && !x.ok)).toEqual([]);
    });

    test('inventario confermato con movimenti dopo: non si annulla né si elimina', async () => {
      const a = await errore(rpc(u, 'annulla_movimento', [invSMM], ['bigint']));
      nota('conferma', 'annullo SMM rifiutato', true, /altri movimenti/.test(a ?? '')); R.messaggi.annulloConfermato = a;
      nota('conferma', 'eliminazione SMM rifiutata', true, /altri movimenti/.test(await errore(rpc(u, 'elimina_movimento', [invSMM], ['bigint'])) ?? ''));
    });
  });

  // ---------------------------------------------------------------------------------------------------------------
  describe('4) Magazzino Centrale: primo giro annullato, secondo confermato, annullo subito dopo e terzo giro', () => {
    test('primo giro ("Solo una parte") annullato: giacenza intatta, sede sbloccata', async () => {
      const id = await salvaInv(u, MC, 'Solo una parte', [riga(A.M01, 2025, 1), riga(A.M03, 2024, 99)]);
      nota('MC', 'carico MC bloccato durante', true, /Inventario in corso/.test(await errore(caricoAnno(MC, A.M02, ANNO, 1)) ?? ''));
      await u.query(`update movimenti set stato = 'Annullato', modificato_il = now() where id = $1`, [id]);   // come il tasto "⛔ Annulla inventario"
      nota('MC', 'M01 intatto dopo l\'annullo', { 2025: 10, [ANNO]: 5 }, await lotti(MC, A.M01));
      nota('MC', 'carico MC permesso dopo l\'annullo', null, await errore(caricoAnno(MC, A.M02, ANNO, 1)));
      nota('MC', 'un inventario annullato non si conferma', true, /non è in corso/.test(await errore(conferma(u, id)) ?? ''));
    });

    test('secondo giro confermato; annullato subito (nessun movimento dopo): tutto torna com\'era; terzo giro confermato', async () => {
      const prima = { M01: await lotti(MC, A.M01), M02: await lotti(MC, A.M02), M03: await lotti(MC, A.M03) };
      const id2 = await salvaInv(u, MC, 'Solo una parte', [riga(A.M01, 2025, 10), riga(A.M01, ANNO, 6), riga(A.M03, 2024, 2)]);
      const e2 = await conferma(u, id2);
      nota('MC', 'secondo giro: M01', { 2025: 10, [ANNO]: 6 }, await lotti(MC, A.M01));
      nota('MC', 'secondo giro: M02 non contato (solo una parte) non toccato', prima.M02, await lotti(MC, A.M02));
      nota('MC', 'secondo giro: contati 2, azzerati 0', [2, 0], [e2.contati, e2.azzerati]);
      // rettifica: annullato subito (nessun movimento dopo) → tutto come prima
      nota('MC', 'annullo subito dopo la conferma permesso', null, await errore(rpc(u, 'annulla_movimento', [id2], ['bigint'])));
      nota('MC', 'dopo l\'annullo M01 come prima', prima.M01, await lotti(MC, A.M01));
      nota('MC', 'dopo l\'annullo M03 come prima', prima.M03, await lotti(MC, A.M03));
      const id3 = await salvaInv(resp, MC, 'Solo una parte', [riga(A.M01, 2025, 9), riga(A.M01, ANNO, 6), riga(A.M03, 2024, 2), riga(A.S07, ANNO, 4)]);
      await conferma(resp, id3);
      nota('MC', 'terzo giro: M01', { 2025: 9, [ANNO]: 6 }, await lotti(MC, A.M01));
      expect(R.verifiche.filter((x) => x.sezione === 'MC' && !x.ok)).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------
  describe('5) Controllo finale delle giacenze (atteso = database)', () => {
    test('anno per anno, nelle due sedi', async () => {
      const m02 = 8 + 1 + 1 + (venditaMcRiuscita ? -1 : 0);   // 8 + carico durante l'inventario SMM + carico dopo l'annullo − vendita MC (se il database l'ha presa)
      const atteso = {
        [SMM]: { S01: { 2024: 5, [ANNO]: 3 },  // 5+4 contati, poi una vendita (dal lotto più vecchio? no: vedi sotto)
          S02: { 2025: 7 }, S03: {}, S04: {}, S05: { 2025: 2 }, S06: {}, S07: { [ANNO]: 1 }, S08: {}, S09: { [ANNO]: 3 },
          S10a: { [ANNO]: 2 }, S10b: { [ANNO]: 1 }, S11: {}, S12: { [ANNO]: 1 }, S13: { 2024: 2 } },
        [MC]: { M01: { 2025: 9, [ANNO]: 6 }, M02: { [ANNO]: m02 }, M03: { 2024: 2 }, S07: { [ANNO]: 4 } }
      };
      // S01: contati 2024:5 e ANNO:4, poi la vendita di 1 pezzo esce dal lotto più vecchio (2024) → 2024:4, ANNO:4
      atteso[SMM].S01 = { 2024: 4, [ANNO]: 4 };
      const diversi = [];
      for (const [sede, arts] of Object.entries(atteso)) for (const [n, l] of Object.entries(arts)) {
        const db = await lotti(sede, A[n]);
        const vista = await giacenza(s, sede, A[n].id);
        const mano = await giacenzaAttesa(s, sede, A[n].id);
        const tot = Object.values(l).reduce((t, q) => t + q, 0);
        const r = { sede, articolo: n, atteso: l, lotti: db, vista, somma_movimenti: mano };
        if (JSON.stringify(db) !== JSON.stringify(l) || vista !== tot || mano !== tot) diversi.push(r);
        (R.finale ??= []).push(r);
      }
      nota('finale', 'articoli con giacenza diversa dall\'attesa', [], diversi);
      const attivi = Object.fromEntries((await s.query('select id, attivo from articoli where id = any($1::uuid[])', [[A.S06.id, A.S07.id, A.S11.id]])).rows.map((x) => [x.id, x.attivo]));
      nota('finale', 'S06 disattivato, S07 attivo, S11 resta disattivato', [false, true, false], [attivi[A.S06.id], attivi[A.S07.id], attivi[A.S11.id]]);
      const inCorso = (await s.query(`select count(*)::int n from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id in ($1, $2)`, [SMM, MC])).rows[0].n;
      nota('finale', 'nessun inventario rimasto in corso', 0, inCorso);
      const negativi = (await s.query('select count(*)::int n from giacenze where sede_id in ($1, $2) and quantita < 0 and articolo_id = any($3::uuid[])', [SMM, MC, Object.values(A).map((a) => a.id)])).rows[0].n;
      nota('finale', 'nessuna giacenza negativa', 0, negativi);
      expect(R.verifiche.filter((x) => !x.ok)).toEqual([]);
    });
  });
});
