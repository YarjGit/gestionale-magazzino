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
