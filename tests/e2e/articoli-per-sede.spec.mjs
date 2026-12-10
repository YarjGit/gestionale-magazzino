// Articoli per sede (database/56, 10/12/2026): la pagina Articoli mostra solo l'elenco della sede di lavoro (anche i conteggi
// Tutti / Disponibili / Esauriti / Negativi); "Anche articoli di altre sedi" li mostra tutti; ordinando al Magazzino Centrale
// si trova ogni articolo del suo elenco anche se ha un fornitore esterno. Solo Supabase locale.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, comeUtente, rpc, ripristina } from './aiuto.mjs';

test.beforeAll(ripristina);

test('pagina Articoli: ogni sede vede solo il suo elenco; ordine al Centrale con articolo del Centrale di fornitore esterno', async ({ page }) => {
  const db = await dbLocale(), admin = await comeUtente('admin@prova.test');
  // articolo solo nell'elenco del Magazzino Centrale, con un fornitore esterno (Ceramiche Prova)
  const id = (await db.query(`insert into articoli (codice, descrizione, costo_netto, prezzo_vendita_ivato, fornitore_id)
    values ('SOLO-MC', 'Articolo solo del centrale', 5, 12, 'f0000000-0000-4000-a000-000000000001')
    on conflict (codice) do update set descrizione = excluded.descrizione returning id`)).rows[0].id;
  await db.query('delete from articoli_sedi where articolo_id = $1', [id]);
  await rpc(admin, 'articolo_in_sede', [id, 'magazzino-centrale'], ['uuid', 'text']);
  const quanti = async (sede) => (await db.query(`select count(*)::int n from articoli_sedi s join articoli a on a.id = s.articolo_id
    where s.sede_id = $1 and a.attivo is not false`, [sede])).rows[0].n;
  const tutti = (await db.query('select count(*)::int n from articoli where attivo is not false')).rows[0].n;
  const nTab = (k) => page.locator(`#tabs .tab[data-k="${k}"] .n`);

  // CAL SMM: SOLO-MC non c'è, Tutti = elenco di SMM
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto('/articoli.html');
  await expect(nTab('')).toHaveText(String(await quanti('cal-smm-roma')), { timeout: 20000 });
  await page.locator('#cerca').fill('SOLO-MC');
  await expect(page.locator('#righe')).not.toContainText('SOLO-MC');
  // con l'interruttore si vedono anche quelli delle altre sedi
  await page.locator('label:has(#fAltre)').click();
  await expect(page.locator('#righe')).toContainText('SOLO-MC');
  await page.locator('#cerca').fill('');
  await expect(nTab('')).toHaveText(String(tutti));

  // Magazzino Centrale: SOLO-MC c'è
  await entra(page, 'admin@prova.test', 'Magazzino Centrale');
  await page.goto('/articoli.html');
  await expect(nTab('')).toHaveText(String(await quanti('magazzino-centrale')), { timeout: 20000 });
  await page.locator('#cerca').fill('SOLO-MC');
  await expect(page.locator('#righe')).toContainText('SOLO-MC');

  // CAL SMM ordina al Magazzino Centrale: SOLO-MC si trova subito, senza "anche articoli di altri fornitori"
  await entra(page, 'admin@prova.test', 'CAL SMM Roma');
  await page.goto('/ordine.html?nuovo=1');
  await expect.poll(() => page.evaluate(() => typeof ARTICOLI !== 'undefined' && ARTICOLI.some((a) => a.codice === 'SOLO-MC')), { timeout: 20000 }).toBe(true);
  await expect(async () => {
    await page.locator('#fornDettagli').fill('MAGAZZINO CENTRALE');
    await page.locator('#suggFornDett .sugg', { hasText: 'MAGAZZINO CENTRALE' }).first().click({ timeout: 2000 });
    await expect(page.locator('#fornDettagli')).toHaveValue(/MAGAZZINO CENTRALE/, { timeout: 1000 });
  }).toPass({ timeout: 20000 });
  await page.locator('.scheda-tab[data-t="articoli"]').click();
  await page.locator('#nuovaRiga').click();
  const campo = page.locator('[data-cercariga]').last();
  await campo.fill('SOLO-MC'); await campo.press('Enter');
  await expect(page.locator('#righeArt')).toContainText('SOLO-MC');
  await db.end(); await admin.end();
});
