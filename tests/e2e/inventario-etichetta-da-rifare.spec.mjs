// Inventario, finestra "🏷️ Etichetta da rifare" (11/12/2026): articoli con barcode mancante / doppio / cifra di controllo sbagliata / rigenerato
// che ricapitano più volte, con anni e quantità diversi. Sulla pagina vera (riallineamento.html), Supabase LOCALE con articoli inventati TINV-…
// (mai il database vero). Dopo ogni passo si confrontano le righe della pagina, le righe salvate e, alla conferma, le giacenze per anno.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, ripristina, oggi, bcSede, daiBarcodeAllaSede } from './aiuto.mjs';

const SMM = 'cal-smm-roma', MC = 'magazzino-centrale';
const Y0 = +oggi().slice(0, 4);          // anno in corso
const Y = (n) => Y0 - n;                 // anni indietro
test.describe.configure({ mode: 'serial' });
test.beforeAll(ripristina);
test.afterAll(ripristina);

const ean = (d12) => d12 + String((10 - ([...d12].reduce((t, c, i) => t + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
const eanValido = (c) => /^\d{13}$/.test(c) && ean(c.slice(0, 12)) === c;
const BC_DOPPIO = ean('200770000001');
const BC_CIFRA = (() => { const b = ean('200770000002'); return b.slice(0, 12) + String((+b[12] + 1) % 10); })();   // cifra di controllo sbagliata
const BC_OK = ean('200770000003');
const ID = {};

/** Articoli inventati e giacenze di partenza (movimento "esistenza" per sede e anno). */
async function preparaDati(db) {
  const forn = 'f0000000-0000-4000-a000-000000000001';
  const nuovi = [['TINV-MANCA', null], ['TINV-DOPPIO-A', BC_DOPPIO], ['TINV-DOPPIO-B', BC_DOPPIO], ['TINV-CIFRA', BC_CIFRA], ['TINV-OK', BC_OK], ['TINV-NON', ean('200770000004')]];
  for (const [cod, bc] of nuovi) {
    const r = await db.query(`insert into articoli (codice, descrizione, costo_netto, prezzo_vendita_ivato, barcode, fornitore_id) values ($1, $2, 10, 25, $3, $4) returning id`,
      [cod, 'Prova ' + cod, bc, forn]);
    ID[cod] = r.rows[0].id;
  }
  await daiBarcodeAllaSede(db, 'TINV-', SMM);   // barcode per sede (database/65): quelli di prima valgono a SMM
  const esiste = async (sede, righe) => {
    const m = (await db.query(`insert into movimenti (tipo, stato, sede_id, data_movimento, causale) values ('esistenza', 'Definitivo', $1, current_date - 30, 'TINV giacenza di partenza') returning id`, [sede])).rows[0].id;
    for (const [cod, anno, q] of righe)
      await db.query('insert into movimenti_righe (movimento_id, articolo_id, quantita, prezzo, anno_acquisto) values ($1, $2, $3, 10, $4)', [m, ID[cod], q, anno]);
  };
  await esiste(SMM, [['TINV-MANCA', Y(2), 4], ['TINV-MANCA', Y0, 2], ['TINV-DOPPIO-A', Y(1), 3], ['TINV-DOPPIO-B', Y(3), 5], ['TINV-CIFRA', Y(4), 1],
    ['TINV-OK', Y0, 7], ['TINV-NON', Y(1), 9]]);
  await esiste(MC, [['TINV-MANCA', Y(1), 6], ['TINV-DOPPIO-A', Y0, 8], ['TINV-OK', Y(2), 2]]);   // altra sede: non deve cambiare mai
}
/** Giacenza per anno di una sede: { 'TINV-X|anno': pezzi } (solo gli articoli TINV). */
async function lotti(db, sede) {
  const r = await db.query(`select codice, anno, quantita from giacenza_per_anno($1) where codice like 'TINV-%' order by 1, 2`, [sede]);
  return Object.fromEntries(r.rows.map((x) => [`${x.codice}|${x.anno}`, Number(x.quantita)]));
}
const totale = (m, cod) => Object.entries(m).filter(([k]) => k.startsWith(cod + '|')).reduce((t, [, v]) => t + v, 0);

// ---------- la pagina ----------
const toast = (page) => page.locator('.toast');
const modale = (page) => page.locator('.modal-et');
const spara = async (page, codice, quanti = 1) => {
  await page.locator('#quanti').fill(String(quanti));
  await page.locator('#spara').fill(codice);
  await page.locator('#spara').press('Enter');
};
async function apriNuovo(page, ambito) {
  await page.goto('/riallineamento.html?nuovo=1');
  await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.codice === 'TINV-OK'))).toBe(true);
  await page.locator(`[data-ambito="${ambito}"]`).click();
}
/** Righe dei contati sulla pagina: { 'TINV-X|anno': pezzi }. */
const righe = (page) => page.evaluate(() => {
  const m = {};
  document.querySelectorAll('#righeContati tr').forEach((tr) => {
    const c = tr.querySelector('.codice'), a = tr.querySelector('.anno-cella'), q = tr.querySelector('.num-mod');
    if (c && a && q) m[`${c.textContent.trim()}|${a.value}`] = Number(String(q.value).replace(',', '.'));
  });
  return m;
});
const attesi = async (page, modello) => expect(await righe(page)).toEqual(modello);
/** Sceglie anno (chip se è tra gli ultimi 6, altrimenti la casella) e pezzi nella finestra, poi conferma col pulsante. */
async function scegli(page, { anno, pezzi, esito = 'ok' }) {
  await expect(modale(page)).toBeVisible();
  const chip = modale(page).locator('.mdl-anni button', { hasText: String(anno) });
  if (await chip.count()) await chip.click(); else await modale(page).locator('#mdlAnno').fill(String(anno));
  await modale(page).locator('#mdlQta').fill(String(pezzi));
  if (esito === 'ok') {
    await expect(modale(page).locator('#mdlOk')).toContainText(`al ${anno}`);
    await modale(page).locator('#mdlOk').click();
    await expect(modale(page)).toHaveCount(0);
  }
}
const riga = (page, cod, anno) => page.locator('#righeContati tr', { hasText: cod }).filter({ has: page.locator(`.anno-cella[value="${anno}"]`) });
const righeArt = (page, cod) => page.locator('#righeContati tr', { hasText: cod });
const barcodeDi = async (db, cod) => bcSede(db, cod, SMM);
const salvaERicarica = async (page) => {
  await page.locator('#btnSalva').click();
  await expect(page).toHaveURL(/riallineamento\.html\?db=\d+/);
  await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.codice === 'TINV-OK'))).toBe(true);
  return +page.url().match(/db=(\d+)/)[1];
};
const conferma = async (page) => { await page.locator('#btnConferma').click(); await expect(page.locator('body')).toContainText('Inventario confermato'); };
const righeSalvate = async (db, id) => {
  const r = await db.query(`select a.codice, r.anno_acquisto anno, r.quantita_contata q, r.etichette from movimenti_righe r join articoli a on a.id = r.articolo_id where r.movimento_id = $1 and r.quantita_contata is not null order by 1, 2`, [id]);
  return r.rows.map((x) => ({ k: `${x.codice}|${x.anno}`, q: Number(x.q), et: Number(x.etichette) }));
};
const creaBarcode = async (page, cod, anno) => {
  await riga(page, cod, anno).locator('[data-crea-bc]').click();
  await expect(righeArt(page, cod).first().locator('.motivo-et')).toContainText('barcode nuovo');
};

test('1. barcode MANCANTE → barcode nuovo → ricapita con più anni, quantità, correzioni, salvataggio e conferma', async ({ page }) => {
  const db = await dbLocale();
  await preparaDati(db);
  const prima = await lotti(db, SMM), primaMc = await lotti(db, MC);
  expect(prima).toMatchObject({ [`TINV-MANCA|${Y(2)}`]: 4, [`TINV-MANCA|${Y0}`]: 2 });
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await apriNuovo(page, 'parte');
  const M = {};   // modello atteso dei contati

  // senza barcode: l'articolo si trova scrivendo il codice → finestra (motivo: barcode mancante), 3 pezzi del Y2
  await spara(page, 'TINV-MANCA');
  await expect(modale(page)).toContainText('barcode mancante');
  await expect(modale(page)).toContainText('Ancora nessun pezzo');
  await scegli(page, { anno: Y(2), pezzi: 3 }); M[`TINV-MANCA|${Y(2)}`] = 3;
  await attesi(page, M);
  // 🔧 barcode nuovo (EAN valido, mai doppio)
  await creaBarcode(page, 'TINV-MANCA', Y(2));
  const nuovo = await barcodeDi(db, 'TINV-MANCA');
  expect(eanValido(nuovo)).toBe(true);
  // sparo con la PISTOLA il barcode nuovo: finestra con quello che c'è già e il barcode attuale
  await spara(page, nuovo);
  await expect(modale(page)).toContainText('già tra le etichette da ristampare');
  await expect(modale(page).locator('.mdl-gia')).toContainText(`3 sul ${Y(2)}`);
  await expect(modale(page)).toContainText(nuovo);
  await scegli(page, { anno: Y0, pezzi: 1 }); M[`TINV-MANCA|${Y0}`] = 1;
  await attesi(page, M);
  // stesso anno di prima: le quantità SI SOMMANO nella stessa riga (nessun doppione)
  await spara(page, 'TINV-MANCA');
  await expect(modale(page).locator('.mdl-gia')).toContainText(`1 sul ${Y0}`);
  await scegli(page, { anno: Y(2), pezzi: 2 }); M[`TINV-MANCA|${Y(2)}`] = 5;
  await attesi(page, M);
  await expect(righeArt(page, 'TINV-MANCA')).toHaveCount(2);
  // anno più vecchio (chip) e anno molto vecchio (casella "altro anno")
  await spara(page, nuovo);  await scegli(page, { anno: Y(3), pezzi: 5 }); M[`TINV-MANCA|${Y(3)}`] = 5;
  await spara(page, nuovo);  await scegli(page, { anno: Y(10), pezzi: 1 }); M[`TINV-MANCA|${Y(10)}`] = 1;
  await attesi(page, M);

  // casi non validi: anno futuro, anno < 2000, 0 pezzi, pezzi negativi → la finestra resta aperta e non aggiunge niente
  await spara(page, nuovo);
  await scegli(page, { anno: Y0 + 1, pezzi: 2, esito: 'prova' });
  await modale(page).locator('#mdlOk').click();
  await expect(toast(page)).toContainText('Anno non valido');
  await expect(modale(page)).toBeVisible();
  await scegli(page, { anno: 1999, pezzi: 2, esito: 'prova' });
  await modale(page).locator('#mdlOk').click();
  await expect(toast(page)).toContainText('Anno non valido');
  await scegli(page, { anno: Y0, pezzi: 0, esito: 'prova' });
  await modale(page).locator('#mdlOk').click();
  await expect(toast(page)).toContainText('almeno 1');
  await scegli(page, { anno: Y0, pezzi: -3, esito: 'prova' });
  await modale(page).locator('#mdlOk').click();
  await expect(toast(page)).toContainText('almeno 1');
  await expect(modale(page)).toBeVisible();
  await attesi(page, M);                                   // niente è cambiato
  // 2,5 pezzi: quantità sempre intere → 3
  await scegli(page, { anno: Y0, pezzi: '2.5', esito: 'prova' });
  await expect(modale(page).locator('#mdlOk')).toContainText('Aggiungi 3 pezzi');
  await modale(page).locator('#mdlOk').click();
  await expect(modale(page)).toHaveCount(0);
  M[`TINV-MANCA|${Y0}`] = 4;
  await attesi(page, M);
  // annulla non aggiunge niente
  await spara(page, nuovo); await modale(page).locator('#mdlNo').click();
  await attesi(page, M);

  // correzioni a mano sulle righe: cambio l'anno di una riga su un anno che esiste già (si uniscono), tolgo una riga, − / +
  const cellaAnno = riga(page, 'TINV-MANCA', Y(10)).locator('.anno-cella');
  await cellaAnno.fill(String(Y(2)));
  await cellaAnno.press('Tab');
  delete M[`TINV-MANCA|${Y(10)}`]; M[`TINV-MANCA|${Y(2)}`] = 6;
  await attesi(page, M);
  await page.locator('#righeContati tr', { hasText: 'TINV-MANCA' }).filter({ has: page.locator(`.anno-cella[value="${Y(3)}"]`) }).locator('[data-togli]').click();
  delete M[`TINV-MANCA|${Y(3)}`];
  await attesi(page, M);
  await riga(page, 'TINV-MANCA', Y0).locator('[data-passo="1"]').click(); M[`TINV-MANCA|${Y0}`] = 5;
  await attesi(page, M);                                   // {Y2: 6, Y0: 5}

  // salvo e riapro: le righe, le etichette da ristampare (pezzi per riga) e la finestra devono essere ancora lì
  const idMov = await salvaERicarica(page);
  await attesi(page, M);
  expect(await righeSalvate(db, idMov)).toEqual([{ k: `TINV-MANCA|${Y(2)}`, q: 6, et: 6 }, { k: `TINV-MANCA|${Y0}`, q: 5, et: 5 }].sort((a, b) => a.k.localeCompare(b.k)));
  expect(await lotti(db, SMM)).toEqual(prima);             // finché è in corso la giacenza NON cambia
  await spara(page, nuovo);
  await expect(modale(page)).toContainText('già tra le etichette da ristampare');   // dopo il ricaricamento la segnalazione c'è ancora
  await page.keyboard.press('Escape');
  await attesi(page, M);
  await spara(page, nuovo); await scegli(page, { anno: Y0, pezzi: 2 }); M[`TINV-MANCA|${Y0}`] = 7;
  await attesi(page, M);

  // conferma: giacenza = contati, anno per anno (sostituisce le 4+2 di partenza); l'altra sede non cambia
  await conferma(page);
  const dopo = await lotti(db, SMM);
  expect(dopo[`TINV-MANCA|${Y(2)}`]).toBe(6);
  expect(dopo[`TINV-MANCA|${Y0}`]).toBe(7);
  expect(totale(dopo, 'TINV-MANCA')).toBe(13);
  expect(Object.keys(dopo).filter((k) => k.startsWith('TINV-MANCA|'))).toHaveLength(2);
  for (const cod of ['TINV-DOPPIO-A', 'TINV-DOPPIO-B', 'TINV-CIFRA', 'TINV-OK', 'TINV-NON'])   // "parte": gli altri restano come sono
    expect(totale(dopo, cod)).toBe(totale(prima, cod));
  expect(await lotti(db, MC)).toEqual(primaMc);
  // ristampa dopo la conferma: una etichetta per pezzo contato (13), col barcode nuovo
  const [et] = await Promise.all([page.waitForEvent('popup'), page.locator('#btnRistampa').click()]);
  await et.waitForLoadState();
  await expect(et.locator('body')).toContainText('TINV-MANCA');
  await expect(et.locator('body')).toContainText(nuovo);
  expect(await et.locator('.cella', { hasText: 'TINV-MANCA' }).count()).toBe(13);
  await et.close();
  await db.end();
});

test('2. barcode DOPPIO → scelta → correzione → ricapita su più anni e quantità senza mescolare gli articoli', async ({ page }) => {
  const db = await dbLocale();
  const prima = await lotti(db, SMM), primaMc = await lotti(db, MC);
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await apriNuovo(page, 'parte');
  const M = {};
  // la pistola legge il doppio: NIENTE finestra, prima si sceglie quale articolo è
  await spara(page, BC_DOPPIO);
  await expect(toast(page)).toContainText('è su 2 articoli');
  await expect(modale(page)).toHaveCount(0);
  await attesi(page, M);
  await page.locator('#suggSpara .sugg[data-cod="TINV-DOPPIO-A"]').click();
  await expect(modale(page)).toContainText('barcode doppio');
  await scegli(page, { anno: Y(1), pezzi: 3 }); M[`TINV-DOPPIO-A|${Y(1)}`] = 3;
  // di nuovo il doppio: questa volta è il B, con un altro anno e un'altra quantità
  await spara(page, BC_DOPPIO);
  await page.locator('#suggSpara .sugg[data-cod="TINV-DOPPIO-B"]').click();
  await expect(modale(page).locator('.mdl-gia')).toContainText('Ancora nessun pezzo');      // il B non eredita i pezzi dell'A
  await scegli(page, { anno: Y(3), pezzi: 5 }); M[`TINV-DOPPIO-B|${Y(3)}`] = 5;
  await attesi(page, M);
  // e ancora A su un altro anno
  await spara(page, BC_DOPPIO); await page.locator('#suggSpara .sugg[data-cod="TINV-DOPPIO-A"]').click();
  await expect(modale(page).locator('.mdl-gia')).toContainText(`3 sul ${Y(1)}`);
  await scegli(page, { anno: Y0, pezzi: 2 }); M[`TINV-DOPPIO-A|${Y0}`] = 2;
  await attesi(page, M);
  // correzione: il doppio dell'A si cambia con un barcode nuovo → il B resta col suo, che ora è unico
  await creaBarcode(page, 'TINV-DOPPIO-A', Y(1));
  const bcA = await barcodeDi(db, 'TINV-DOPPIO-A');
  expect(eanValido(bcA)).toBe(true);
  expect(bcA).not.toBe(BC_DOPPIO);
  expect(await barcodeDi(db, 'TINV-DOPPIO-B')).toBe(BC_DOPPIO);
  // il vecchio barcode ora trova solo il B (già in ristampa): niente scelta, finestra col B
  await spara(page, BC_DOPPIO);
  await expect(toast(page)).not.toContainText('è su 2 articoli');
  await expect(modale(page)).toContainText('TINV-DOPPIO-B');
  await expect(modale(page).locator('.mdl-gia')).toContainText(`5 sul ${Y(3)}`);
  await scegli(page, { anno: Y(3), pezzi: 2 }); M[`TINV-DOPPIO-B|${Y(3)}`] = 7;
  // il barcode nuovo dell'A trova solo l'A
  await spara(page, bcA);
  await expect(modale(page)).toContainText('TINV-DOPPIO-A');
  await expect(modale(page).locator('.mdl-gia')).toContainText(`2 sul ${Y0}`);
  await scegli(page, { anno: Y(5), pezzi: 4 }); M[`TINV-DOPPIO-A|${Y(5)}`] = 4;
  await attesi(page, M);
  // anche il B si rifà (il barcode è unico ma lo cambiamo comunque con un motivo? no: resta valido) → la sua spunta 🏷️ resta
  await expect(righeArt(page, 'TINV-DOPPIO-B').first().locator('[data-ristampa]')).toBeChecked();
  await conferma(page);
  const dopo = await lotti(db, SMM);
  expect(dopo[`TINV-DOPPIO-A|${Y(1)}`]).toBe(3);
  expect(dopo[`TINV-DOPPIO-A|${Y0}`]).toBe(2);
  expect(dopo[`TINV-DOPPIO-A|${Y(5)}`]).toBe(4);
  expect(totale(dopo, 'TINV-DOPPIO-A')).toBe(9);
  expect(dopo[`TINV-DOPPIO-B|${Y(3)}`]).toBe(7);
  expect(totale(dopo, 'TINV-DOPPIO-B')).toBe(7);
  expect(totale(dopo, 'TINV-NON')).toBe(totale(prima, 'TINV-NON'));          // non sparati, "parte": restano
  expect(await lotti(db, MC)).toEqual(primaMc);                                // l'A del Centrale (8 pezzi) non si è mischiato con quello di SMM
  await db.end();
});

test('3. cifra di controllo SBAGLIATA → barcode corretto → ricapita su più anni e quantità', async ({ page }) => {
  const db = await dbLocale();
  const prima = await lotti(db, SMM);
  expect(eanValido(BC_CIFRA)).toBe(false);
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await apriNuovo(page, 'parte');
  const M = {};
  await spara(page, BC_CIFRA, 2);                                              // la pistola lo legge lo stesso (stesso testo), ma la cifra non torna
  await expect(modale(page)).toContainText('cifra di controllo');
  await expect(modale(page).locator('#mdlQta')).toHaveValue('2');
  await scegli(page, { anno: Y(4), pezzi: 2 }); M[`TINV-CIFRA|${Y(4)}`] = 2;
  await spara(page, BC_CIFRA);                                                 // di nuovo, altro anno
  await expect(modale(page).locator('.mdl-gia')).toContainText(`2 sul ${Y(4)}`);
  await scegli(page, { anno: Y(1), pezzi: 6 }); M[`TINV-CIFRA|${Y(1)}`] = 6;
  await attesi(page, M);
  // il barcode si corregge: "Cambia barcode" (la cifra errata si può ancora stampare, ma va rifatta)
  await riga(page, 'TINV-CIFRA', Y(4)).locator('[data-crea-bc]').click();
  await expect(righeArt(page, 'TINV-CIFRA').first().locator('.motivo-et')).toContainText('barcode nuovo');
  const bcNuovo = await barcodeDi(db, 'TINV-CIFRA');
  expect(eanValido(bcNuovo)).toBe(true);
  expect(bcNuovo).not.toBe(BC_CIFRA);
  // la vecchia etichetta (cifra sbagliata) non è più di nessuno: la pistola dice che non c'è
  await spara(page, BC_CIFRA);
  await expect(toast(page)).toContainText('Nessun articolo con barcode o codice');
  await expect(modale(page)).toHaveCount(0);
  await attesi(page, M);
  // il barcode corretto: finestra, ancora un anno e una quantità grande
  await spara(page, bcNuovo);
  await expect(modale(page)).toContainText('già tra le etichette da ristampare');
  await scegli(page, { anno: Y0, pezzi: 25 }); M[`TINV-CIFRA|${Y0}`] = 25;
  await spara(page, bcNuovo, 3);
  await scegli(page, { anno: Y0, pezzi: 3 }); M[`TINV-CIFRA|${Y0}`] = 28;      // stesso anno: somma
  await attesi(page, M);
  await conferma(page);
  const dopo = await lotti(db, SMM);
  expect(dopo[`TINV-CIFRA|${Y(4)}`]).toBe(2);       // erano 1: sostituito dal contato
  expect(dopo[`TINV-CIFRA|${Y(1)}`]).toBe(6);
  expect(dopo[`TINV-CIFRA|${Y0}`]).toBe(28);
  expect(totale(dopo, 'TINV-CIFRA')).toBe(36);
  expect(totale(dopo, 'TINV-MANCA')).toBe(totale(prima, 'TINV-MANCA'));
  await db.end();
});

test('4. casi estremi: articolo normale accanto a quelli da rifare, riga a 0, annullo, "tutto il magazzino" con quadratura', async ({ page }) => {
  const db = await dbLocale();
  const prima = await lotti(db, SMM), primaMc = await lotti(db, MC);
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');

  // ---- inventario annullato: la giacenza non si tocca ----
  await apriNuovo(page, 'tutto');
  await spara(page, BC_OK, 3);                                                 // barcode buono, mai segnalato: NIENTE finestra
  await expect(modale(page)).toHaveCount(0);
  await expect(riga(page, 'TINV-OK', Y0).locator('[data-ristampa]')).not.toBeChecked();
  await spara(page, 'ANNO' + Y(2));                                            // cartellino dell'anno: i 3 pezzi passano al Y2
  await attesi(page, { [`TINV-OK|${Y(2)}`]: 3 });
  await spara(page, 'TINV-MANCA');                                             // da rifare: finestra
  await scegli(page, { anno: Y(1), pezzi: 4 });
  await riga(page, 'TINV-OK', Y(2)).locator('[data-passo="-1"]').click();
  for (let i = 0; i < 2; i++) await riga(page, 'TINV-OK', Y(2)).locator('[data-passo="-1"]').click();   // a 0: la riga resta
  await attesi(page, { [`TINV-OK|${Y(2)}`]: 0, [`TINV-MANCA|${Y(1)}`]: 4 });
  await salvaERicarica(page);
  await attesi(page, { [`TINV-OK|${Y(2)}`]: 0, [`TINV-MANCA|${Y(1)}`]: 4 });
  await page.locator('#btnAnnullaInv').click();
  await expect(page.locator('body')).toContainText('Inventario annullato');
  expect(await lotti(db, SMM)).toEqual(prima);                                 // identica a prima, riga per riga
  expect(await lotti(db, MC)).toEqual(primaMc);

  // ---- "tutto il magazzino" confermato ----
  await apriNuovo(page, 'tutto');
  await spara(page, BC_OK, 2);
  await expect(modale(page)).toHaveCount(0);
  await spara(page, 'TINV-MANCA');
  await scegli(page, { anno: Y(1), pezzi: 1 });
  await spara(page, 'TINV-MANCA'); await scegli(page, { anno: Y(1), pezzi: 1 });   // due passaggi nello stesso anno = 2
  await spara(page, 'TINV-MANCA'); await scegli(page, { anno: Y0, pezzi: 5 });
  await spara(page, 'TINV-DOPPIO-A', 1);                                       // il codice scritto trova l'A (barcode doppio): finestra
  await scegli(page, { anno: Y(1), pezzi: 3 });
  // barcode già rifatto in un inventario PRECEDENTE (test 3): per questo inventario è un barcode normale, valido e mai segnalato → niente finestra,
  // l'anno si mette col cartellino come per ogni articolo buono (limite noto: la finestra compare solo per gli articoli da rifare in questo inventario)
  await spara(page, await barcodeDi(db, 'TINV-CIFRA'));
  await expect(modale(page)).toHaveCount(0);
  await spara(page, 'ANNO' + Y(4));
  await attesi(page, { [`TINV-OK|${Y0}`]: 2, [`TINV-MANCA|${Y(1)}`]: 2, [`TINV-MANCA|${Y0}`]: 5, [`TINV-DOPPIO-A|${Y(1)}`]: 3, [`TINV-CIFRA|${Y(4)}`]: 1 });
  await conferma(page);
  const dopo = await lotti(db, SMM);
  expect(dopo).toEqual({ [`TINV-CIFRA|${Y(4)}`]: 1, [`TINV-DOPPIO-A|${Y(1)}`]: 3, [`TINV-MANCA|${Y(1)}`]: 2, [`TINV-MANCA|${Y0}`]: 5, [`TINV-OK|${Y0}`]: 2 });
  expect(totale(dopo, 'TINV-NON')).toBe(0);                                    // non sparato: a zero
  expect(totale(dopo, 'TINV-DOPPIO-B')).toBe(0);
  expect(await lotti(db, MC)).toEqual(primaMc);                                // il Centrale non è stato toccato
  // nessun articolo perso: sono ancora tutti attivi e con lo stesso barcode
  const art = (await db.query(`select codice, attivo from articoli where codice like 'TINV-%' order by 1`)).rows;
  expect(art).toHaveLength(6);
  expect(art.every((a) => a.attivo !== false)).toBe(true);
  expect(await barcodeDi(db, 'TINV-NON')).toBe(ean('200770000004'));
  await db.end();
});
