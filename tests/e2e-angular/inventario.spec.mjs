// Inventario nella versione Angular (Supabase LOCALE, dati finti; mai il database vero). 10/12/2026, database/64:
// barcode doppio con la pistola (si sceglie), barcode sconosciuto e disattivato, disattivati nei "Non sparati", etichette da ristampare
// (spunta 🏷️, Crea barcode, Ristampa durante e dopo la conferma), un solo inventario in corso per sede.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, ripristina, ART, giacenza } from '../e2e/aiuto.mjs';

const SMM = 'cal-smm-roma', MC = 'magazzino-centrale';
test.beforeAll(ripristina);
test.afterAll(ripristina);

const spara = async (page, codice, quanti = 1) => {
  await page.locator('input[type="number"][min="1"]').first().fill(String(quanti));
  await page.locator('#spara').fill(codice);
  await page.locator('#spara').press('Enter');
};
const riga = (page, cod) => page.locator('table tbody tr', { hasText: cod }).filter({ has: page.locator('.col-et') });
const toast = (page) => page.locator('.toast').last();
// (11/12/2026) finestra "Etichetta da rifare": articolo con barcode da rifare o cercato a mano → si confermano anno (0 = anno in corso) e pezzi
const modale = (page) => page.locator('.modal-et');
async function confermaFinestra(page, { indietro = 0, pezzi = 1 } = {}) {
  await expect(modale(page)).toBeVisible();
  const chip = modale(page).locator('.mdl-anni button').nth(indietro);
  await chip.click();
  await modale(page).locator('#mdlQta').fill(String(pezzi));
  await expect(modale(page).locator('#mdlOk')).toContainText(`Aggiungi ${pezzi} ${pezzi === 1 ? 'pezzo' : 'pezzi'} al ${await chip.textContent()}`);
  await modale(page).locator('#mdlOk').click();
  await expect(modale(page)).toHaveCount(0);
}

test('Angular, SMM tutto il magazzino: barcode doppio, disattivato, etichette da ristampare, conferma', async ({ page }) => {
  const db = await dbLocale();
  await db.query(`update articoli set barcode = '2009900000095' where id = $1`, [ART(17)]);
  const { rows: [m] } = await db.query(`insert into movimenti (tipo, stato, sede_id, data_movimento, causale) values ('esistenza', 'Definitivo', $1, current_date - 5, 'TEST disattivato') returning id`, [SMM]);
  await db.query('insert into movimenti_righe (movimento_id, articolo_id, quantita, prezzo, anno_acquisto) values ($1, $2, 3, 1, 2026)', [m.id, ART(20)]);
  const msgs = [];
  page.on('dialog', (d) => msgs.push(d.message()));
  await entra(page, 'admin@prova.test', SMM);
  await page.goto('/inventario/nuovo');
  await page.locator('.ambito', { hasText: 'Tutto il magazzino' }).click();

  await spara(page, '2999999999999');
  await expect(toast(page)).toContainText('Nessun articolo con barcode o codice');
  await spara(page, '2009900000200');
  await expect(toast(page)).toContainText('ZZZ/OFF è DISATTIVATO');

  // barcode doppio: niente conteggio al primo Invio, si sceglie
  await spara(page, '2009900000095');
  await expect(toast(page)).toContainText('è su 2 articoli');
  await expect(page.locator('table tbody tr .codice')).toHaveCount(0);
  await page.locator('.suggerimenti .sugg', { hasText: 'A.B-C_1' }).click();
  await expect(modale(page)).toContainText('barcode doppio');                     // niente pezzo aggiunto in silenzio: finestra con anno e quantità
  await expect(riga(page, 'A.B-C_1')).toHaveCount(0);
  await confermaFinestra(page, { pezzi: 1 });
  await expect(riga(page, 'A.B-C_1')).toHaveCount(1);
  await expect(riga(page, 'A.B-C_1').locator('.col-et input')).toBeChecked();
  await expect(riga(page, 'A.B-C_1')).toContainText('barcode doppio');

  // cercato scrivendo: proposto, l'operatore lo toglie; con la pistola nessuna proposta
  await page.locator('#spara').fill('MED/011');
  await expect(page.locator('.suggerimenti .sugg', { hasText: 'MED/011' })).toHaveCount(1);
  await page.locator('#spara').press('Enter');
  await expect(modale(page)).toContainText('cercato a mano');
  await confermaFinestra(page, { pezzi: 1 });
  await expect(riga(page, 'MED/011').locator('.col-et input')).toBeChecked();
  await expect(riga(page, 'MED/011')).toContainText('cercato a mano');
  await riga(page, 'MED/011').locator('.col-et input').uncheck();
  await spara(page, '2009900000101', 20);
  await expect(riga(page, 'LIB%50').locator('.col-et input')).not.toBeChecked();

  // 🔧 barcode nuovo per A.B-C_1
  await riga(page, 'A.B-C_1').locator('.bc-problema button').click();
  await expect(riga(page, 'A.B-C_1')).toContainText('barcode nuovo');
  await expect(riga(page, 'A.B-C_1').locator('.bc-problema')).toHaveCount(0);

  // ristampa durante il conteggio (nuova scheda)
  const [et] = await Promise.all([page.waitForEvent('popup'), page.locator('#btnRistampa').click()]);
  await expect(et.locator('body')).toContainText('A.B-C_1');
  await expect(et.locator('body')).not.toContainText('LIB%50');
  await et.close();

  // Non sparati: il disattivato c'è, segnato
  await page.locator('.scheda-tab', { hasText: 'Non sparati' }).click();
  await expect(page.locator('tr', { hasText: 'ZZZ/OFF' })).toContainText('disattivato');
  await expect(page.locator('.nota-dis')).toContainText('articolo disattivato ha ancora giacenza');

  await page.locator('button', { hasText: 'Conferma inventario' }).click();
  await expect(page.locator('body')).toContainText('Inventario confermato');
  const finestra = msgs.find((x) => x.startsWith('Confermare'));
  expect(finestra).toContain('1 sono DISATTIVATI');
  expect(finestra).toContain('1 articoli con le etichette da ristampare');
  const aZeroFinestra = +finestra.match(/(\d+) articoli non sparati vanno A ZERO/)[1];
  await expect(page.locator('.toast', { hasText: 'Inventario confermato' })).toContainText('di cui 1 disattivati: ZZZ/OFF');
  const aZeroEsito = +(await page.locator('.toast', { hasText: 'Inventario confermato' }).textContent()).match(/(\d+) non sparati a zero/)[1];
  expect(aZeroEsito).toBe(aZeroFinestra);
  expect(await giacenza(db, SMM, ART(20))).toBe(0);
  expect(await giacenza(db, SMM, ART(9))).toBe(1);

  // dopo la conferma: spunta salvata, ristampa ancora possibile
  await expect(page).toHaveURL(/\/inventario\/\d+/);
  await page.reload();
  await expect(riga(page, 'A.B-C_1').locator('.col-et input')).toBeChecked();
  const [et2] = await Promise.all([page.waitForEvent('popup'), page.locator('#btnRistampa').click()]);
  await expect(et2.locator('body')).toContainText('A.B-C_1');
  await et2.close();
  await db.end();
});

test('Angular, Magazzino Centrale: un solo inventario in corso per sede', async ({ page }) => {
  const db = await dbLocale();
  await entra(page, 'resp.mc@prova.test', MC);
  await page.goto('/inventario/nuovo');
  await page.locator('.ambito', { hasText: 'Solo una parte' }).click();
  await spara(page, '2009900000019', 7);
  await expect(page.locator('table tbody tr', { hasText: 'CER/001' })).toHaveCount(1);
  await page.locator('button', { hasText: 'Salva e continua dopo' }).click();
  await expect(page).toHaveURL(/\/inventario\/\d+/);
  const inv = Number(page.url().match(/\/inventario\/(\d+)/)[1]);
  await page.goto('/inventario/nuovo');
  await expect(page.locator('body')).toContainText(`c'è già un inventario in corso: #${inv}`);
  await page.locator('button', { hasText: `Apri l'inventario #${inv}` }).click();
  await expect(page).toHaveURL(new RegExp(`/inventario/${inv}$`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.locator('button', { hasText: 'Annulla inventario' }).click();
  await expect.poll(async () => (await db.query('select stato from movimenti where id = $1', [inv])).rows[0].stato).toBe('Annullato');
  expect(await giacenza(db, MC, ART(1))).toBe(15);
  await page.goto('/inventario/nuovo');
  await expect(page.locator('.ambito', { hasText: 'Solo una parte' })).toBeVisible();
  await db.end();
});
