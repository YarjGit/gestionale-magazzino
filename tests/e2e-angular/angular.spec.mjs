// Versione Angular sulle pagine vere (Supabase locale): sicurezza, ricerche, "Esamina una consegna", modifiche contemporanee.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, preparaConsegne, ripristina } from '../e2e/aiuto.mjs';

test.beforeAll(async () => { await ripristina(); await preparaConsegne(); });

test('Angular in sviluppo usa SOLO il Supabase locale', async ({ page }) => {
  const indirizzi = [];
  page.on('request', (r) => indirizzi.push(r.url()));
  await entra(page, 'oper.smm@prova.test', 'cal-smm-roma');
  await page.goto('/dashboard');
  await expect(page.locator('body')).toContainText('Ordini in arrivo');
  await page.waitForLoadState('networkidle');
  const db = indirizzi.filter((u) => /\/rest\/v1\/|\/auth\/v1\//.test(u));
  expect(db.length).toBeGreaterThan(0);
  for (const u of db) expect(u.startsWith('http://127.0.0.1:54321/')).toBe(true);
});

test('utente bloccato: va alla pagina "non autorizzato"', async ({ page }) => {
  await entra(page, 'bloccato@prova.test', 'cal-smm-roma');
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/non-autorizzato/);
});

test.describe('Esamina una consegna arrivata (Angular)', () => {
  test.beforeEach(async ({ page }) => {
    await entra(page, 'resp.mc@prova.test', 'magazzino-centrale');
    await page.goto('/dashboard');
    await expect(page.locator('h2', { hasText: 'Esamina una consegna arrivata' }).locator('.count')).toHaveText('1');
  });
  const campo = (page) => page.locator('input[placeholder*="Scrivi il fornitore"]');
  for (const [scritto, atteso] of [['  bol-777 ', 'Editrice'], ['EDITRICE q11/03', 'Editrice'], ['x/42', 'Ceramiche']]) {
    test(`"${scritto}" → ${atteso}`, async ({ page }) => {
      await campo(page).fill(scritto);
      await expect(page.locator('.riga-consegna')).toHaveCount(1);
      await expect(page.locator('.riga-consegna')).toContainText(atteso);
    });
  }
  test('"%" e "_" non sono jolly', async ({ page }) => {
    for (const s of ['%', '_']) { await campo(page).fill(s); await expect(page.locator('body')).toContainText('Nessuna consegna trovata'); }
  });
  test('dettaglio: Firenze aspetta 2, SMM 3; niente icona annullata né Q1103', async ({ page }) => {
    await campo(page).fill('bol-777');
    await page.locator('.riga-consegna').click();
    const corpo = page.locator('body');
    await expect(corpo).toContainText('CAL Firenze');
    await expect(corpo).toContainText('CAL SMM Roma');
    const righe = page.locator('.blocco-filiale tbody tr', { hasText: 'Q11/03' });
    await expect(righe).toHaveCount(2);
    await expect(righe.nth(0).locator('td').last()).toHaveText('2');
    await expect(righe.nth(1).locator('td').last()).toHaveText('3');
    for (const b of await page.locator('.blocco-filiale').all()) { await expect(b).not.toContainText('ICO/001'); await expect(b).not.toContainText('Q1103'); }
  });
});

test.describe('Ricerca articoli (Angular, nel database)', () => {
  for (const [scritto, si, no] of [['q11/03', 'Q11/03', 'Q1103'], ['  ALABASTRO ', 'CER/001', 'CER/002'], ['%', 'LIB%50', 'CER/001'], ['_', 'A.B-C_1', 'CER/001'], ['2009900000019', 'CER/001', 'CER/002']]) {
    test(`"${scritto}" → ${si}`, async ({ page }) => {
      await entra(page, 'oper.smm@prova.test', 'cal-smm-roma');
      await page.goto('/articoli');
      await expect(page.locator('tbody')).toContainText('CER/001');
      await page.locator('input[placeholder="Anche solo una parte…"]').fill(scritto);
      await expect(page.locator('tbody')).toContainText(si);
      await expect(page.locator('tbody tr', { hasText: new RegExp(`(^|\s)${no.replace(/[.*+?^${}()|[\]\/%]/g, '\$&')}(\s|$)`) })).toHaveCount(0);
    });
  }
});

test('stesso articolo modificato da due persone insieme (Angular): la seconda riceve l\'avviso', async ({ browser }) => {
  const db = await dbLocale();
  const pc = [];
  for (const [email, sede] of [['oper.smm@prova.test', 'cal-smm-roma'], ['oper.fi@prova.test', 'cal-firenze']]) {
    const ctx = await browser.newContext(); const page = await entra(await ctx.newPage(), email, sede);
    await page.goto('/articoli/' + encodeURIComponent('CRO/001'));
    await page.locator('button', { hasText: 'Modifica' }).click();
    pc.push({ ctx, page });
  }
  const descr = (p) => p.locator('.det-descr input');
  await descr(pc[0].page).fill('Croce pettorale – da SMM');
  await descr(pc[1].page).fill('Croce pettorale – da Firenze');
  await pc[0].page.locator('button', { hasText: '💾' }).click();
  await expect.poll(async () => (await db.query(`select descrizione from articoli where codice = 'CRO/001'`)).rows[0].descrizione).toBe('Croce pettorale – da SMM');
  await pc[1].page.locator('button', { hasText: '💾' }).click();
  await expect(pc[1].page.locator('body')).toContainText(/cambiat|un altro computer|CONFLITTO/i);
  expect((await db.query(`select descrizione from articoli where codice = 'CRO/001'`)).rows[0].descrizione).toBe('Croce pettorale – da SMM');
  await Promise.all(pc.map((x) => x.ctx.close())); await db.end();
});

test('scheda articolo senza barcode (Angular): avviso, "Crea barcode", barcode della serie 200 senza doppioni', async ({ page }) => {
  const db = await dbLocale();
  const id = (await db.query(`insert into articoli (codice, descrizione, costo_netto, prezzo_vendita_ivato, barcode) values ('SENZA-BC-NG', 'Senza barcode (Angular)', 4, 10, null)
    on conflict (codice) do update set barcode = null returning id`)).rows[0].id;
  await entra(page, 'admin@prova.test', 'cal-smm-roma');
  await page.goto('/articoli/SENZA-BC-NG');
  await expect(page.locator('.barcode-problema')).toContainText('Barcode da sistemare: manca');
  await page.getByRole('button', { name: /Crea barcode/ }).click();
  await expect.poll(async () => (await db.query('select barcode from articoli where id = $1', [id])).rows[0].barcode).toMatch(/^200\d{10}$/);
  const b = (await db.query('select barcode from articoli where id = $1', [id])).rows[0].barcode;
  await expect(page.locator('.barcode-box input')).toHaveValue(b);
  await expect(page.locator('.barcode-problema')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Cambia barcode/ })).toBeVisible();
  expect((await db.query('select count(*)::int n from articoli where barcode = $1', [b])).rows[0].n).toBe(1);
  await db.end();
});

test('scheda articolo (Angular): "❌ Elimina da <sede>" toglie solo dalla sede; dall\'ultima sede lo cancella', async ({ page, browser }) => {
  const db = await dbLocale();
  const id = (await db.query(`insert into articoli (codice, descrizione, costo_netto, prezzo_vendita_ivato) values ('ELIMINA-NG', 'Da eliminare (Angular)', 4, 10)
    on conflict (codice) do update set descrizione = excluded.descrizione returning id`)).rows[0].id;
  await db.query(`insert into articoli_sedi (articolo_id, sede_id) values ($1, 'cal-smm-roma'), ($1, 'magazzino-centrale') on conflict do nothing`, [id]);
  const sedi = async () => (await db.query('select sede_id from articoli_sedi where articolo_id = $1 order by 1', [id])).rows.map((r) => r.sede_id);
  await entra(page, 'admin@prova.test', 'cal-smm-roma');
  await page.goto('/articoli/ELIMINA-NG');
  await page.getByRole('button', { name: /Elimina da CAL SMM Roma/ }).click();
  await expect.poll(sedi).toEqual(['magazzino-centrale']);
  const p2 = await browser.newPage();
  await entra(p2, 'admin@prova.test', 'magazzino-centrale');
  await p2.goto('/articoli/ELIMINA-NG');
  await p2.getByRole('button', { name: /Elimina da Magazzino Centrale/ }).click();
  await expect.poll(async () => (await db.query('select count(*)::int n from articoli where id = $1', [id])).rows[0].n).toBe(0);
  await p2.close();
  await db.end();
});

test('pagina Articoli (Angular): ogni sede vede solo il suo elenco; "Anche articoli di altre sedi" li mostra tutti', async ({ page, browser }) => {
  const db = await dbLocale();
  const id = (await db.query(`insert into articoli (codice, descrizione, costo_netto, prezzo_vendita_ivato) values ('SOLO-MC-NG', 'Solo del centrale (Angular)', 4, 10)
    on conflict (codice) do update set attivo = true returning id`)).rows[0].id;
  await db.query('delete from articoli_sedi where articolo_id = $1', [id]);
  await db.query(`insert into articoli_sedi (articolo_id, sede_id) values ($1, 'magazzino-centrale')`, [id]);
  const quanti = async (sede) => (await db.query(`select count(*)::int n from articoli_sedi s join articoli a on a.id = s.articolo_id where s.sede_id = $1 and a.attivo`, [sede])).rows[0].n;
  const tutti = (await db.query('select count(*)::int n from articoli where attivo')).rows[0].n;
  const nTutti = (p) => p.locator('.tabs .tab').first().locator('.n');

  await entra(page, 'admin@prova.test', 'cal-smm-roma');
  await page.goto('/articoli');
  await expect(nTutti(page)).toHaveText(String(await quanti('cal-smm-roma')), { timeout: 20000 });
  await page.getByPlaceholder('Anche solo una parte…').fill('SOLO-MC-NG');
  await expect(page.locator('tbody')).not.toContainText('SOLO-MC-NG');
  await page.locator('label:has(#fAltre)').click();
  await expect(page.locator('tbody')).toContainText('SOLO-MC-NG');
  await expect(nTutti(page)).toHaveText(String(tutti));

  const p2 = await browser.newPage();
  await entra(p2, 'admin@prova.test', 'magazzino-centrale');
  await p2.goto('/articoli');
  await expect(nTutti(p2)).toHaveText(String(await quanti('magazzino-centrale')), { timeout: 20000 });
  await p2.getByPlaceholder('Anche solo una parte…').fill('SOLO-MC-NG');
  await expect(p2.locator('tbody')).toContainText('SOLO-MC-NG');
  await p2.close();
  await db.end();
});
