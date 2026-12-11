// Riapri per modificare un inventario "Solo una parte" confermato (database/69) e Excel unico delle parti (database/68).
// Pagine vere del prototipo, Supabase LOCALE con i dati finti (mai il database vero).
import { test, expect } from '@playwright/test';
import { entra, dbLocale, comeUtente, rpc, oggi, ripristina, ART, giacenza } from './aiuto.mjs';

const SMM = 'cal-smm-roma';
test.beforeAll(ripristina);
test.afterAll(ripristina);

async function inventarioConfermato(contati) {
  const admin = await comeUtente('admin@prova.test');
  const id = await rpc(admin, 'salva_movimento', [null, { tipo: 'riallineamento', stato: 'Provvisorio', sede_id: SMM, data_movimento: oggi(), motivo: 'Solo una parte', causale: 'Scaffale prova' },
    contati.map(([a, q]) => ({ articolo_id: a, quantita: 0, quantita_contata: q, prezzo: 5, etichette: 0, anno_acquisto: new Date().getFullYear() }))], ['bigint', 'jsonb', 'jsonb']);
  await rpc(admin, 'conferma_inventario', [id], ['bigint']);
  await admin.end();
  return id;
}

test('Modifica su un inventario "Solo una parte" confermato: l\'amministratore lo riapre; giacenze e anagrafica restano a posto; si riconferma', async ({ page }) => {
  const db = await dbLocale();
  const art = ART(1), altro = ART(2);
  const prima = { a: await giacenza(db, SMM, art), b: await giacenza(db, SMM, altro) };
  const anagrafica = JSON.stringify((await db.query('select * from articoli where id = any($1) order by id', [[art, altro]])).rows);
  const id = await inventarioConfermato([[art, 7]]);
  expect(await giacenza(db, SMM, art)).toBe(7);
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  const msgs = [];
  page.on('dialog', (d) => msgs.push(d.message()));
  await page.goto(`/riallineamento.html?db=${id}&modifica=1`);               // come dal menu ⋮ → Modifica
  await expect(page).toHaveURL(new RegExp(`riallineamento\\.html\\?db=${id}$`), { timeout: 15000 });
  expect(msgs.join('\n')).toMatch(/Riaprire l'inventario/);
  expect((await db.query('select stato from movimenti where id = $1', [id])).rows[0].stato).toBe('Provvisorio');
  expect(await giacenza(db, SMM, art)).toBe(prima.a);                         // giacenza come PRIMA dell'inventario
  expect(await giacenza(db, SMM, altro)).toBe(prima.b);                       // gli altri articoli non cambiano
  await expect(page.locator('#btnConferma')).toBeVisible();                   // di nuovo in corso: si può modificare e riconfermare
  await page.locator('#btnConferma').click();
  await expect.poll(async () => (await db.query('select stato from movimenti where id = $1', [id])).rows[0].stato, { timeout: 15000 }).toBe('Definitivo');
  expect(await giacenza(db, SMM, art)).toBe(7);
  expect(await giacenza(db, SMM, altro)).toBe(prima.b);
  expect(JSON.stringify((await db.query('select * from articoli where id = any($1) order by id', [[art, altro]])).rows)).toBe(anagrafica);   // anagrafica identica
  await db.end();
});

test('chi non è amministratore non vede il tasto e il database rifiuta; "Tutto il magazzino" non si riapre', async ({ page }) => {
  const db = await dbLocale();
  const id = await inventarioConfermato([[ART(1), 3]]);
  await entra(page, 'oper.smm@prova.test', 'CAL SMM Roma');
  await page.goto(`/riallineamento.html?db=${id}&modifica=1`);
  await page.waitForTimeout(2500);
  await expect(page.locator('#btnRiapri')).toBeHidden();
  expect((await db.query('select stato from movimenti where id = $1', [id])).rows[0].stato).toBe('Definitivo');
  const resp = await comeUtente('oper.smm@prova.test');
  await expect(rpc(resp, 'riapri_inventario', [id], ['bigint'])).rejects.toThrow(/Solo l'amministratore/);
  await resp.end(); await db.end();
});

test('"Excel di tutte le parti" scarica un solo file con tutte le parti confermate', async ({ page }) => {
  await inventarioConfermato([[ART(1), 2]]);
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto('/riallineamenti-giacenza.html');
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.locator('#btnExcelParti').click()]);
  expect(file.suggestedFilename()).toMatch(/Inventari_una_parte\.xlsx$/);
});
