// Permessi per sede nel prototipo (database/72, 12/12/2026): tasto sede con solo le sedi dell'utente, avviso "solo lettura",
// salvataggio bloccato dal database, Utenti Sito solo per gli amministratori. Solo Supabase locale con i dati finti.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, ripristina, ART, giacenza } from './aiuto.mjs';

test.beforeAll(async () => {
  await ripristina();
  const db = await dbLocale();
  // utente del Magazzino Centrale: lavora al Centrale, CAL SMM solo lettura, le altre sedi niente
  await db.query(`update utenti_autorizzati set sedi = '{magazzino-centrale}', sedi_lettura = '{cal-smm-roma}' where email = 'resp.mc@prova.test'`);
  await db.end();
});
test.afterAll(ripristina);

test('utente del Centrale: tasto sede con Centrale e 👁 CAL SMM, niente Utenti Sito nel menu', async ({ page }) => {
  await entra(page, 'resp.mc@prova.test', 'Magazzino Centrale');
  await page.goto('/dashboard.html');
  await expect(page.locator('a[href="utenti-sito.html"]')).toBeHidden({ timeout: 20000 });
  await page.waitForFunction(() => window.SONO_AMMINISTRATORE === false, null, { timeout: 20000 });
  await page.locator('.topbar .sede').click();
  const bottoni = page.locator('.sedi-menu button[data-nome]');
  await expect(bottoni).toHaveCount(2);
  await expect(page.locator('.sedi-menu button[data-nome="CAL SMM Roma"]')).toContainText('👁');
  await expect(page.locator('.sedi-menu button[data-nome="CAL Firenze"]')).toHaveCount(0);
  await expect(page.locator('#avvisoSoloLettura')).toHaveCount(0);
});

test('utente del Centrale a CAL SMM: avviso "solo lettura" e il carico non si salva', async ({ page }) => {
  const db = await dbLocale();
  const prima = await giacenza(db, 'cal-smm-roma', ART(1));
  const contaPrima = (await db.query(`select count(*)::int n from movimenti where sede_id = 'cal-smm-roma'`)).rows[0].n;
  await entra(page, 'resp.mc@prova.test', 'CAL SMM Roma');
  await page.goto('/dashboard.html');
  await expect(page.locator('#avvisoSoloLettura')).toContainText('solo lettura', { timeout: 20000 });
  // salvataggio provato dalla pagina con le stesse funzioni delle schede: il database rifiuta con il messaggio in italiano
  const msg = await page.evaluate(async (art) => {
    const db = await dbPronto;
    const { error } = await db.rpc('salva_movimento', { p_id: null, p_mov: { tipo: 'carico_fornitore', stato: 'Definitivo', sede_id: 'cal-smm-roma', data_movimento: new Date().toLocaleDateString('sv-SE') },
      p_righe: [{ articolo_id: art, quantita: 3, prezzo: 1 }] });
    return error ? error.message : 'salvato';
  }, ART(1));
  expect(msg).toMatch(/SEDE_NON_TUA\|Puoi guardare/);
  expect(await giacenza(db, 'cal-smm-roma', ART(1))).toBe(prima);
  expect((await db.query(`select count(*)::int n from movimenti where sede_id = 'cal-smm-roma'`)).rows[0].n).toBe(contaPrima);
  await db.end();
});

test('sede non permessa (es. CAL Firenze scelta prima): si deve scegliere un\'altra sede', async ({ page }) => {
  await entra(page, 'resp.mc@prova.test', 'CAL Firenze');
  await page.goto('/dashboard.html');
  await expect(page.locator('.modal-bg.show').first()).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.show button[data-nome="CAL Firenze"]')).toHaveCount(0);
  await expect(page.locator('.show button[data-nome="Magazzino Centrale"]')).toBeVisible();
});

test('Utenti Sito: chi non è amministratore torna alla Dashboard', async ({ page }) => {
  await entra(page, 'resp.mc@prova.test', 'Magazzino Centrale');
  await page.goto('/utenti-sito.html');
  await page.waitForURL(/dashboard\.html/, { timeout: 20000 });
});

test('Utenti Sito: l\'amministratore mette CAL Firenze "Lavora" e CAL SMM "Nessuno" e salva', async ({ page }) => {
  const db = await dbLocale();
  await entra(page, 'admin@prova.test', 'Magazzino Centrale');
  await page.goto('/utenti-sito.html');
  await expect(page.locator('a[href="utenti-sito.html"]')).toBeVisible({ timeout: 20000 });
  await page.getByText('resp.mc@prova.test').first().waitFor({ timeout: 20000 });
  await page.locator('tr', { hasText: 'resp.mc@prova.test' }).locator('a.ana-link').click();
  await expect(page.locator('#finUtente')).toHaveClass(/show/);
  const riga = (id) => page.locator(`.perm-riga[data-sede="${id}"]`);
  await expect(riga('magazzino-centrale').locator('input[value=lavora]')).toBeChecked();
  await expect(riga('cal-smm-roma').locator('input[value=lettura]')).toBeChecked();
  await riga('cal-firenze').getByText('✏️ Lavora').click();
  await riga('cal-smm-roma').getByText('Nessuno').click();
  await page.locator('#uSalva').click();
  await expect.poll(async () => { const r = (await db.query(`select sedi, sedi_lettura from utenti_autorizzati where email = 'resp.mc@prova.test'`)).rows[0];
    return { sedi: [...r.sedi].sort(), sedi_lettura: r.sedi_lettura }; }, { timeout: 10000 }).toEqual({ sedi: ['cal-firenze', 'magazzino-centrale'], sedi_lettura: [] });
  // nell'elenco: ✏️ con le due sedi
  await expect(page.locator('tr', { hasText: 'resp.mc@prova.test' })).toContainText('✏️');
  await db.end();
});
