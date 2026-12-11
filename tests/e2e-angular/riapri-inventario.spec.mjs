// Riapri per modificare un inventario "Solo una parte" confermato (database/69), versione Angular. Supabase LOCALE con i dati finti.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, comeUtente, rpc, oggi, ripristina, ART, giacenza } from '../e2e/aiuto.mjs';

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

test('Angular: Modifica su un inventario "Solo una parte" confermato → l\'amministratore lo riapre; giacenze e anagrafica identiche; riconferma', async ({ page }) => {
  const db = await dbLocale();
  const art = ART(1), altro = ART(2);
  const prima = { a: await giacenza(db, SMM, art), b: await giacenza(db, SMM, altro) };
  const anagrafica = JSON.stringify((await db.query('select * from articoli where id = any($1) order by id', [[art, altro]])).rows);
  const id = await inventarioConfermato([[art, 7]]);
  await entra(page, 'admin@prova.test', SMM);
  const msgs = [];
  page.on('dialog', (d) => msgs.push(d.message()));
  await page.goto(`/inventario/${id}?modifica=1`);
  await expect.poll(async () => (await db.query('select stato from movimenti where id = $1', [id])).rows[0].stato, { timeout: 20000 }).toBe('Provvisorio');
  expect(msgs.join('\n')).toMatch(/Riaprire l'inventario/);
  expect(await giacenza(db, SMM, art)).toBe(prima.a);
  expect(await giacenza(db, SMM, altro)).toBe(prima.b);
  await page.getByRole('button', { name: /Conferma inventario/ }).click();
  await expect.poll(async () => (await db.query('select stato from movimenti where id = $1', [id])).rows[0].stato, { timeout: 20000 }).toBe('Definitivo');
  expect(await giacenza(db, SMM, art)).toBe(7);
  expect(await giacenza(db, SMM, altro)).toBe(prima.b);
  expect(JSON.stringify((await db.query('select * from articoli where id = any($1) order by id', [[art, altro]])).rows)).toBe(anagrafica);
  await db.end();
});

test('Angular: un operatore non vede il tasto Riapri e non succede niente', async ({ page }) => {
  const db = await dbLocale();
  const id = await inventarioConfermato([[ART(1), 3]]);
  await entra(page, 'oper.smm@prova.test', SMM);
  await page.goto(`/inventario/${id}?modifica=1`);
  await page.waitForTimeout(2500);
  await expect(page.getByRole('button', { name: /Riapri per modificare/ })).toHaveCount(0);
  expect((await db.query('select stato from movimenti where id = $1', [id])).rows[0].stato).toBe('Definitivo');
  await db.end();
});

test('Angular: "Excel di tutte le parti" scarica un solo file', async ({ page }) => {
  await inventarioConfermato([[ART(1), 2]]);
  await entra(page, 'admin@prova.test', SMM);
  await page.goto('/inventario');
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.getByRole('button', { name: /Excel di tutte le parti/ }).click()]);
  expect(file.suggestedFilename()).toMatch(/Inventari_una_parte\.xlsx$/);
});
