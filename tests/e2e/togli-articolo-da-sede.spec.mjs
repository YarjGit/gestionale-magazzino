// "🗑️ Togli da <sede>" nella scheda articolo (database/61, 10/12/2026): l'articolo esce solo dall'elenco della sede di lavoro;
// se non è di nessun'altra sede e non ha movimenti sparisce del tutto. Solo Supabase locale.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, ripristina } from './aiuto.mjs';

test.beforeAll(ripristina);

test('scheda articolo: togli da CAL SMM (resta al Centrale), poi dal Centrale (sparisce)', async ({ page }) => {
  const db = await dbLocale();
  const id = (await db.query(`insert into articoli (codice, descrizione, costo_netto, prezzo_vendita_ivato)
    values ('DA-TOGLIERE', 'Articolo da togliere', 5, 12)
    on conflict (codice) do update set descrizione = excluded.descrizione returning id`)).rows[0].id;
  await db.query(`insert into articoli_sedi (articolo_id, sede_id) values ($1, 'cal-smm-roma'), ($1, 'magazzino-centrale') on conflict do nothing`, [id]);
  const sedi = async () => (await db.query('select sede_id from articoli_sedi where articolo_id = $1 order by 1', [id])).rows.map((r) => r.sede_id);

  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto('/articolo.html?cod=DA-TOGLIERE');
  await expect(page.locator('#btnTogliSede')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('#btnTogliSede')).toContainText('CAL SMM Roma');
  await page.locator('#btnTogliSede').click();
  await expect.poll(sedi, { timeout: 10000 }).toEqual(['magazzino-centrale']);
  await page.waitForURL(/articoli\.html/, { timeout: 10000 });

  const p2 = await page.context().newPage();   // pagina nuova: entra() aggiunge un gestore delle finestre per pagina
  await entra(p2, 'admin@prova.test', 'Magazzino Centrale');
  await p2.goto('/articolo.html?cod=DA-TOGLIERE');
  await expect(p2.locator('#btnTogliSede')).toBeVisible({ timeout: 20000 });
  await expect(p2.locator('#btnTogliSede')).toContainText('Magazzino Centrale');
  await p2.locator('#btnTogliSede').click();
  await expect.poll(async () => (await db.query('select count(*)::int n from articoli where id = $1', [id])).rows[0].n, { timeout: 10000 }).toBe(0);
});
