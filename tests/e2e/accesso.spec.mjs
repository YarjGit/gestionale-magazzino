// Accesso, permessi e sicurezza delle pagine vere (Supabase locale).
import { test, expect } from '@playwright/test';
import { entra } from './aiuto.mjs';

test('la pagina di prova usa SOLO il Supabase locale (nessuna richiesta al database vero)', async ({ page }) => {
  const indirizzi = [];
  page.on('request', (r) => indirizzi.push(r.url()));
  await entra(page, 'oper.smm@prova.test', 'CAL SMM Roma');
  await page.goto('/dashboard.html');
  await expect(page.locator('#stats')).toContainText('Ordini in arrivo');
  await page.waitForLoadState('networkidle');
  const db = indirizzi.filter((u) => /\/rest\/v1\/|\/auth\/v1\//.test(u));
  expect(db.length).toBeGreaterThan(0);
  for (const u of db) expect(u.startsWith('http://127.0.0.1:54321/')).toBe(true);
  expect(indirizzi.some((u) => u.includes('azjrpkxejrhmrhlpfmhx'))).toBe(false);
});

test('senza accesso si torna alla pagina di login', async ({ page }) => {
  await entra(page, null, 'CAL SMM Roma');
  await page.goto('/articoli.html');
  await expect(page).toHaveURL(/login\.html/);
});

for (const email of ['bloccato@prova.test', 'estraneo@prova.test']) {
  test(`${email}: entra ma vede l'avviso e nessun dato`, async ({ page }) => {
    await entra(page, email, 'CAL SMM Roma');
    await page.goto('/articoli.html');
    await expect(page.locator('.avviso-accesso')).toContainText('non è tra gli utenti autorizzati');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('body')).not.toContainText('Nodo in alabastro');
  });
}
