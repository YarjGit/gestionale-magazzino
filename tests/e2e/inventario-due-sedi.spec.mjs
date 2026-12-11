// Inventario sulla pagina vera (riallineamento.html) di CAL SMM Roma e del Magazzino Centrale, Supabase LOCALE con i dati finti (mai il database vero).
// (10/12/2026, database/64) barcode doppio con la pistola: si sceglie; barcode sconosciuto e articolo disattivato: messaggi chiari;
// disattivati con giacenza nei "Non sparati" e nella finestra di conferma; etichette da ristampare (spunta 🏷️, "Crea barcode",
// "Ristampa etichette" durante e dopo la conferma); un solo inventario in corso per sede.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, ripristina, ART, giacenza } from './aiuto.mjs';

const SMM = 'cal-smm-roma', MC = 'magazzino-centrale';
test.beforeAll(ripristina);
test.afterAll(ripristina);

async function apriNuovo(page, msgs) {
  page.on('dialog', (d) => msgs.push(d.message()));
  await page.goto('/riallineamento.html?nuovo=1');
  await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.length > 5)).toBe(true);
}
const spara = async (page, codice, quanti = 1) => {
  await page.locator('#quanti').fill(String(quanti));
  await page.locator('#spara').fill(codice);        // la pistola: scrive tutto e preme Invio subito
  await page.locator('#spara').press('Enter');
};
const toast = (page) => page.locator('.toast');
const riga = (page, cod) => page.locator('#righeContati tr', { hasText: cod });
// (11/12/2026) finestra "Etichetta da rifare": articolo con barcode da rifare o cercato a mano → si sceglie anno (0 = anno in corso, 1 = l'anno prima…) e pezzi
const modaleEtichetta = (page) => page.locator('.modal-et');
async function confermaFinestra(page, { indietro = 0, pezzi = 1 } = {}) {
  await expect(modaleEtichetta(page)).toBeVisible();
  await modaleEtichetta(page).locator('.mdl-anni button').nth(indietro).click();
  await modaleEtichetta(page).locator('#mdlQta').fill(String(pezzi));
  await expect(modaleEtichetta(page).locator('#mdlOk')).toContainText(`Aggiungi ${pezzi} ${pezzi === 1 ? 'pezzo' : 'pezzi'} al ${await modaleEtichetta(page).locator('.mdl-anni button').nth(indietro).textContent()}`);
  await modaleEtichetta(page).locator('#mdlOk').click();
  await expect(modaleEtichetta(page)).toHaveCount(0);
}

test('SMM, tutto il magazzino: barcode doppio, sconosciuto, disattivato, etichette da ristampare, conferma', async ({ page }) => {
  const db = await dbLocale();
  // ICO/002 (senza giacenza a SMM) ha per sbaglio lo stesso barcode di A.B-C_1 (2 pezzi a SMM); ZZZ/OFF (disattivato) ha 3 pezzi a SMM
  await db.query(`update articoli set barcode = '2009900000095' where id = $1`, [ART(17)]);
  const { rows: [m] } = await db.query(`insert into movimenti (tipo, stato, sede_id, data_movimento, causale) values ('esistenza', 'Definitivo', $1, current_date - 5, 'TEST disattivato') returning id`, [SMM]);
  await db.query('insert into movimenti_righe (movimento_id, articolo_id, quantita, prezzo, anno_acquisto) values ($1, $2, 3, 1, 2026)', [m.id, ART(20)]);
  const msgs = [];
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await apriNuovo(page, msgs);
  await page.locator('[data-ambito="tutto"]').click();

  // barcode sconosciuto: spiega come cercarlo a mano
  await spara(page, '2999999999999');
  await expect(toast(page)).toContainText('Nessun articolo con barcode o codice "2999999999999": cercalo scrivendo codice o descrizione');
  // articolo disattivato: dice dove trovarlo
  await spara(page, '2009900000200');
  await expect(toast(page)).toContainText('ZZZ/OFF è DISATTIVATO');

  // barcode doppio: al primo Invio della pistola NON si conta niente, si sceglie dalla lista
  await spara(page, '2009900000095');
  await expect(toast(page)).toContainText('è su 2 articoli');
  await expect(page.locator('#righeContati tr .codice')).toHaveCount(0);
  await expect(page.locator('#suggSpara .sugg[data-cod]')).toHaveCount(2);
  await page.locator('#suggSpara .sugg[data-cod="A.B-C_1"]').click();
  // (11/12/2026) barcode doppio: non si aggiunge 1 pezzo in silenzio, si apre la finestra con anno e quantità
  await expect(modaleEtichetta(page)).toContainText('barcode doppio');
  await expect(modaleEtichetta(page)).toContainText('Ancora nessun pezzo di questo articolo contato');
  await expect(riga(page, 'A.B-C_1')).toHaveCount(0);
  await confermaFinestra(page, { pezzi: 2 });                                   // 2 pezzi sull'anno in corso
  await expect(riga(page, 'A.B-C_1')).toHaveCount(1);
  await expect(riga(page, 'A.B-C_1').locator('.num-mod')).toHaveValue('2');
  await expect(riga(page, 'A.B-C_1').locator('[data-ristampa]')).toBeChecked();  // proposta di ristampa: barcode doppio
  await expect(riga(page, 'A.B-C_1')).toContainText('barcode doppio');

  // articolo trovato scrivendo il codice (etichetta illeggibile): proposta di ristampa, l'operatore la toglie
  await spara(page, 'MED/011', 6);
  await expect(modaleEtichetta(page)).toContainText('cercato a mano');
  await expect(modaleEtichetta(page).locator('#mdlQta')).toHaveValue('6');             // propone i pezzi scritti nel campo Pezzi
  await confermaFinestra(page, { indietro: 1, pezzi: 6 });                      // sull'anno prima
  await expect(riga(page, 'MED/011').locator('[data-ristampa]')).toBeChecked();
  await expect(riga(page, 'MED/011')).toContainText('cercato a mano');
  await riga(page, 'MED/011').locator('[data-ristampa]').uncheck();
  // con la pistola e barcode buono: nessuna proposta
  await spara(page, '2009900000101', 20);                                       // LIB%50
  await expect(riga(page, 'LIB%50').locator('[data-ristampa]')).not.toBeChecked();

  // 🔧 barcode nuovo per A.B-C_1 (quello doppio)
  await riga(page, 'A.B-C_1').locator('[data-crea-bc]').click();
  await expect(riga(page, 'A.B-C_1')).toContainText('barcode nuovo');
  await expect(riga(page, 'A.B-C_1').locator('[data-crea-bc]')).toHaveCount(0);
  const nuovoBc = (await db.query('select barcode from articoli where id = $1', [ART(9)])).rows[0].barcode;
  expect(nuovoBc).not.toBe('2009900000095');

  // l'articolo del barcode rifatto ricompare (altri pezzi con l'etichetta vecchia): la finestra dice cosa c'è già e chiede anno e pezzi
  await spara(page, 'A.B-C_1');
  await expect(modaleEtichetta(page)).toContainText('già tra le etichette da ristampare');
  await expect(modaleEtichetta(page)).toContainText('Già contati in questo inventario');
  await expect(modaleEtichetta(page).locator('.mdl-gia')).toContainText('2');
  await expect(modaleEtichetta(page)).toContainText(nuovoBc);                          // mostra il barcode attuale
  await confermaFinestra(page, { indietro: 2, pezzi: 3 });
  await expect(riga(page, 'A.B-C_1')).toHaveCount(2);                           // due righe: anno in corso (2) e due anni fa (3)
  // (11/12/2026) lo stesso, sparando con la PISTOLA il barcode rigenerato (non scrivendo il codice) e premendo Invio: si apre la finestra
  await spara(page, nuovoBc);
  await expect(modaleEtichetta(page)).toBeVisible();
  await expect(modaleEtichetta(page)).toContainText('già tra le etichette da ristampare');
  await confermaFinestra(page, { indietro: 0, pezzi: 1 });
  await expect(riga(page, 'A.B-C_1')).toHaveCount(2);                           // il pezzo si somma alla riga dell'anno in corso
  await expect(riga(page, 'A.B-C_1').first().locator('.num-mod, b').first()).toBeVisible();
  // Annulla (o Esc) non aggiunge niente
  await spara(page, 'A.B-C_1');
  await modaleEtichetta(page).locator('#mdlNo').click();
  await expect(riga(page, 'A.B-C_1')).toHaveCount(2);
  await spara(page, 'A.B-C_1');
  await page.keyboard.press('Escape');
  await expect(modaleEtichetta(page)).toHaveCount(0);
  await expect(riga(page, 'A.B-C_1')).toHaveCount(2);

  // 🏷️ Ristampa durante il conteggio: in un'altra scheda, solo gli articoli spuntati
  const [et] = await Promise.all([page.waitForEvent('popup'), page.locator('#btnRistampa').click()]);
  await et.waitForLoadState();
  await expect(et.locator('body')).toContainText('A.B-C_1');
  await expect(et.locator('body')).not.toContainText('LIB%50');
  await expect(et.locator('body')).not.toContainText('MED/011');
  await et.close();

  // Non sparati: c'è anche il disattivato, segnato
  await page.locator('#tabNs').click();
  await expect(page.locator('#tab-nonsparati tr', { hasText: 'ZZZ/OFF' })).toContainText('disattivato');
  await expect(page.locator('#tab-nonsparati')).toContainText('articolo disattivato ha ancora giacenza');
  await page.locator('#tab-nonsparati tr', { hasText: 'CRO/002' }).locator('[data-az="lascia"]').click();

  // conferma: la finestra e il risultato dicono lo stesso numero di articoli a zero, con il disattivato
  await page.locator('#btnConferma').click();
  await expect(page.locator('body')).toContainText('Inventario confermato');
  const finestra = msgs.find((x) => x.startsWith('Confermare'));
  expect(finestra).toContain('DISATTIVATI: ZZZ/OFF');
  expect(finestra).toContain('1 articoli con le etichette da ristampare');
  const aZeroFinestra = +finestra.match(/(\d+) articoli non sparati vanno A ZERO/)[1];
  const aZeroEsito = +(await toast(page).textContent()).match(/(\d+) non sparati a zero/)[1];
  expect(aZeroEsito).toBe(aZeroFinestra);
  expect(await giacenza(db, SMM, ART(20))).toBe(0);                             // ZZZ/OFF a zero (era nella lista)
  expect(await giacenza(db, SMM, ART(9))).toBe(6);                              // 2 + 1 (anno in corso) + 3 (due anni fa)
  expect(await giacenza(db, SMM, ART(19))).toBe(1);                             // CRO/002 lasciato

  // a fine inventario: la spunta è rimasta (salvata nel database) e la ristampa funziona ancora; si può spuntare altro
  await expect(page).toHaveURL(/riallineamento\.html\?db=\d+/);
  await expect(riga(page, 'A.B-C_1').locator('[data-ristampa]').first()).toBeChecked();   // l'articolo ha due righe (due anni)
  await riga(page, 'LIB%50').locator('[data-ristampa]').check();
  const [et2] = await Promise.all([page.waitForEvent('popup'), page.locator('#btnRistampa').click()]);
  await et2.waitForLoadState();
  await expect(et2.locator('body')).toContainText('A.B-C_1');
  await expect(et2.locator('body')).toContainText('LIB%50');
  await et2.close();
  await db.end();
});

test('Magazzino Centrale: un solo inventario in corso; "Annulla inventario" sblocca la sede', async ({ page }) => {
  const db = await dbLocale();
  const msgs = [];
  await entra(page, 'resp.mc@prova.test', 'Magazzino Centrale');
  await apriNuovo(page, msgs);
  await page.locator('[data-ambito="parte"]').click();
  await spara(page, '2009900000019', 7);              // CER/001: 15 in giacenza, ne contiamo 7
  await page.locator('#btnSalva').click();
  await expect(page).toHaveURL(/riallineamento\.html\?db=\d+/);
  const inv = Number(new URL(page.url()).searchParams.get('db'));

  // secondo inventario nella stessa sede: la pagina manda a quello in corso
  await page.goto('/riallineamento.html?nuovo=1');
  await expect(page.locator('body')).toContainText(`c'è già un inventario in corso: #${inv}`);
  await page.locator('#apriInCorso').click();
  await expect(page).toHaveURL(new RegExp(`riallineamento\\.html\\?db=${inv}`));

  await page.locator('#btnAnnullaInv').click();
  await expect.poll(async () => (await db.query('select stato from movimenti where id = $1', [inv])).rows[0].stato).toBe('Annullato');
  expect(await giacenza(db, MC, ART(1))).toBe(15);
  // annullato quello, se ne apre uno nuovo
  await page.goto('/riallineamento.html?nuovo=1');
  await expect(page.locator('[data-ambito="parte"]')).toBeVisible();
  await db.end();
});
