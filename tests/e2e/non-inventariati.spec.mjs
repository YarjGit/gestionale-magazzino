// Pagina "Articoli non inventariati finora" del prototipo (database/67). Solo Supabase locale.
import { test, expect } from '@playwright/test';
import { entra } from './aiuto.mjs';

test('il tasto in Inventario apre la lista degli articoli non inventariati', async ({ page }) => {
  await entra(page, 'admin@prova.test', 'Magazzino Centrale');
  await page.goto('/riallineamenti-giacenza.html');
  await page.getByRole('button', { name: /Articoli non inventariati finora/ }).click();
  await expect(page).toHaveURL(/non-inventariati\.html/);
  await expect(page.locator('#totale')).not.toHaveText('…', { timeout: 15000 });
  await expect(page.locator('.toast.show.errore')).toHaveCount(0);
});

test('ogni riga ha Scheda e Togli dalla sede (con conferma); il tasto risponde con un avviso', async ({ page }) => {
  await entra(page, 'admin@prova.test', 'Magazzino Centrale');
  await page.goto('/non-inventariati.html');
  await expect(page.locator('#totale')).not.toHaveText('…', { timeout: 15000 });
  const prima = page.locator('#righe tr').first();
  if (await prima.locator('[data-togli]').count() === 0) test.skip(true, 'nessun articolo da inventariare nei dati di prova');
  await expect(prima.getByRole('link', { name: 'Scheda' })).toHaveAttribute('href', /articolo\.html\?cod=/);
  let testo = '';
  page.once('dialog', d => { testo = d.message(); });
  await prima.locator('[data-togli]').click();
  await expect(page.locator('.toast.show')).toBeVisible();
  expect(testo).toMatch(/Eliminare .* dall'elenco di Magazzino Centrale/);
});
