// Permessi per sede nella versione Angular (database/72, 12/12/2026). Solo Supabase locale con i dati finti.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, ripristina } from '../e2e/aiuto.mjs';

test.beforeAll(async () => {
  await ripristina();
  const db = await dbLocale();
  await db.query(`update utenti_autorizzati set sedi = '{magazzino-centrale}', sedi_lettura = '{cal-smm-roma}' where email = 'resp.mc@prova.test'`);
  await db.end();
});
test.afterAll(ripristina);

test('Angular: utente del Centrale, tasto sede con Centrale e 👁 CAL SMM, niente Utenti Sito', async ({ page }) => {
  await entra(page, 'resp.mc@prova.test', 'magazzino-centrale');
  await page.goto('/dashboard');
  await expect(page.locator('.topbar .sede')).toContainText('Magazzino Centrale', { timeout: 20000 });
  await page.locator('.side, aside').getByText('Setup').first().click().catch(() => {});
  await expect(page.getByRole('link', { name: 'Utenti Sito' })).toHaveCount(0);
  await page.locator('.topbar .sede').click();
  await expect(page.locator('.sedi-menu button')).toHaveCount(2);
  await expect(page.locator('.sedi-menu button', { hasText: 'CAL SMM Roma' })).toContainText('👁');
  await expect(page.locator('#avvisoSoloLettura')).toHaveCount(0);
});

test('Angular: a CAL SMM avviso "solo lettura"; Utenti Sito rimanda alla Dashboard', async ({ page }) => {
  await entra(page, 'resp.mc@prova.test', 'cal-smm-roma');
  await page.goto('/dashboard');
  await expect(page.locator('#avvisoSoloLettura')).toContainText('solo lettura', { timeout: 20000 });
  await page.goto('/setup/utenti');
  await page.waitForURL(/\/dashboard/, { timeout: 20000 });
});

test('Angular: sede non permessa → "Da quale sede lavori oggi?" senza quella sede', async ({ page }) => {
  await entra(page, 'resp.mc@prova.test', 'cal-firenze');
  await page.goto('/dashboard');
  await page.waitForURL(/scegli-sede/, { timeout: 20000 });
  await expect(page.locator('.sedi-grid button')).toHaveCount(2);
  await expect(page.locator('.sedi-grid button', { hasText: 'CAL Firenze' })).toHaveCount(0);
});

test('Angular: l\'amministratore assegna CAL Firenze "Lavora" e CAL SMM "Nessuno"', async ({ page }) => {
  const db = await dbLocale();
  await entra(page, 'admin@prova.test', 'magazzino-centrale');
  await page.goto('/setup/utenti');
  await page.locator('tr', { hasText: 'resp.mc@prova.test' }).click({ timeout: 20000 });
  const riga = (id) => page.locator(`.perm-riga[data-sede="${id}"]`);
  await expect(riga('magazzino-centrale').locator('button.su')).toHaveText('✏️ Lavora');
  await expect(riga('cal-smm-roma').locator('button.su')).toHaveText('👁 Solo lettura');
  await riga('cal-firenze').getByRole('button', { name: '✏️ Lavora' }).click();
  await riga('cal-smm-roma').getByRole('button', { name: 'Nessuno' }).click();
  await page.getByRole('button', { name: '💾 Salva' }).click();
  await expect.poll(async () => { const r = (await db.query(`select sedi, sedi_lettura from utenti_autorizzati where email = 'resp.mc@prova.test'`)).rows[0];
    return { sedi: [...r.sedi].sort(), lettura: r.sedi_lettura.filter((x) => x !== 'magazzino-centrale' && x !== 'cal-firenze') }; }, { timeout: 10000 })
    .toEqual({ sedi: ['cal-firenze', 'magazzino-centrale'], lettura: [] });
  await db.end();
});
