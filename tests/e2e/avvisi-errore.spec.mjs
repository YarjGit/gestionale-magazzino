// Avvisi di errore (11/12/2026): sempre rossi, restano almeno 10 secondi, un clic li chiude; anche se la pagina non li segna come errore.
import { test, expect } from '@playwright/test';
import { entra } from './aiuto.mjs';

test('un messaggio "Errore…" è rosso e resta visibile a lungo; un messaggio normale sparisce presto; il clic chiude', async ({ page }) => {
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto('/dashboard.html');
  await page.evaluate(() => avviso('Errore nel salvare il carico: Inventario in corso in CAL SMM Roma: carichi bloccati'));   // senza il secondo argomento
  const t = page.locator('.toast');
  await expect(t).toHaveClass(/errore/);
  await expect(t).toHaveCSS('background-color', 'rgb(198, 40, 40)');
  await page.waitForTimeout(8000);
  await expect(t).toHaveClass(/show/);                       // dopo 8 secondi è ancora lì
  await t.click();
  await expect(t).not.toHaveClass(/show/);                   // il clic lo chiude
  await page.evaluate(() => avviso('Salvato'));
  await expect(t).not.toHaveClass(/errore/);
  await page.waitForTimeout(3000);
  await expect(t).not.toHaveClass(/show/);                   // i messaggi normali restano brevi
});
