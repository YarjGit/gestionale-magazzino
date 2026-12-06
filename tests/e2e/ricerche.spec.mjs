// Punto 2 – Barre di ricerca e "Esamina una consegna arrivata" (Dashboard del Magazzino Centrale), sulle pagine vere.
import { test, expect } from '@playwright/test';
import { entra, dbLocale, oggi, giacenza, ART, preparaConsegne, ripristina } from './aiuto.mjs';

const MC = 'magazzino-centrale', SMM = 'cal-smm-roma', FI = 'cal-firenze';

test.beforeAll(async () => { await ripristina(); await preparaConsegne(); });

test.describe('Esamina una consegna arrivata', () => {
  test.beforeEach(async ({ page }) => {
    await entra(page, 'resp.mc@prova.test', 'Magazzino Centrale');
    await page.goto('/dashboard.html');
    await expect(page.locator('#sezConsegna')).toBeVisible();
    await expect(page.locator('#countConsegne')).not.toHaveText('…');   // consegne lette dal database
  });

  test('il contatore mostra solo le consegne con articoli attesi; a campo vuoto quelle con attesi stanno in cima', async ({ page }) => {
    await expect(page.locator('#countConsegne')).toHaveText('1');
    await page.locator('#consegnaCerca').focus();
    const righe = page.locator('.riga-consegna');
    await expect(righe).toHaveCount(2);
    await expect(righe.nth(0)).toContainText('Editrice Prova');
    await expect(righe.nth(0)).toContainText('1 attesi dalle filiali');     // Q11/03 sì; Q1103 (codice quasi uguale) no
    await expect(righe.nth(1)).toContainText('nessuno atteso');
  });

  for (const [scritto, atteso] of [['BOL-777', 'Editrice'], ['  bol-777  ', 'Editrice'], ['editrice q11/03', 'Editrice'], ['EDITRICE', 'Editrice'],
    ['x/42', 'Ceramiche'], ['alabastro', 'Ceramiche'], ['cer/001', 'Ceramiche'], [oggi().split('-').reverse().slice(0, 2).join('/') + ' ceramiche', 'Ceramiche']]) {
    test(`ricerca "${scritto}" → trova solo la consegna di ${atteso}`, async ({ page }) => {
      await page.locator('#consegnaCerca').fill(scritto);
      await expect(page.locator('.riga-consegna')).toHaveCount(1);
      await expect(page.locator('.riga-consegna')).toContainText(atteso);
    });
  }

  for (const scritto of ['zzz-niente', '%', '_', "d'ulivo", 'q1103 x/42']) {
    test(`ricerca "${scritto}" → nessuna consegna (nessun errore, % e _ non sono jolly)`, async ({ page }) => {
      const errori = []; page.on('pageerror', (e) => errori.push(e.message));
      await page.locator('#consegnaCerca').fill(scritto);
      await expect(page.locator('#consegneTrovate')).toContainText('Nessuna consegna trovata');
      expect(errori).toEqual([]);
    });
  }

  test('scelta la consegna: articoli attesi divisi per filiale, arrivati / giacenza / aspetta giusti; niente righe annullate o di altri codici', async ({ page }) => {
    await page.locator('#consegnaCerca').fill('bol-777');
    await page.locator('.riga-consegna').click();
    const det = page.locator('#consegnaDettaglio');
    await expect(det.locator('.testa-consegna')).toContainText('Editrice Prova');
    await expect(det.locator('.testa-consegna')).toContainText('2 articoli arrivati');
    const blocchi = det.locator('.blocco-filiale');
    await expect(blocchi).toHaveCount(2);
    await expect(blocchi.nth(0)).toContainText('CAL Firenze');
    await expect(blocchi.nth(1)).toContainText('CAL SMM Roma');
    // colonne: [spunta, Articolo, Ordine, Arrivati ora, Giacenza, Aspetta]
    const riga = (b) => b.locator('tbody tr').first().locator('td');
    await expect(blocchi.nth(0).locator('tbody tr')).toHaveCount(1);
    await expect(riga(blocchi.nth(0)).nth(1)).toContainText('Q11/03');
    await expect(riga(blocchi.nth(0)).nth(3)).toHaveText('10');
    await expect(riga(blocchi.nth(0)).nth(4)).toHaveText('28');              // 20 + 10 arrivati − 2 mandati
    await expect(riga(blocchi.nth(0)).nth(5)).toHaveText('2');
    await expect(blocchi.nth(1).locator('tbody tr')).toHaveCount(1);         // ICO/001 cancellato dagli inevasi: non c'è
    await expect(riga(blocchi.nth(1)).nth(5)).toHaveText('3');
    await expect(det).not.toContainText('Q1103');
    await expect(det).not.toContainText('ICO/001');
    const db = await dbLocale();
    expect(await giacenza(db, MC, ART(4))).toBe(28);
    await db.end();
  });

  test('"Prepara trasferimento" senza spunte avvisa; con le spunte apre il trasferimento con le righe giuste', async ({ page }) => {
    await page.locator('#consegnaCerca').fill('bol-777');
    await page.locator('.riga-consegna').click();
    const smm = page.locator('.blocco-filiale', { hasText: 'CAL SMM Roma' });
    await smm.locator('[data-prepara]').click();
    await expect(page.locator('body')).toContainText('Spunta gli articoli');
    await smm.locator('[data-tutti]').check();
    await smm.locator('[data-prepara]').click();
    await expect(page).toHaveURL(/trasferimento\.html\?nuovo=1&righe=1101$/);
  });

  test('l\'elenco si chiude con Esc e cliccando fuori', async ({ page }) => {
    await page.locator('#consegnaCerca').focus();
    await expect(page.locator('.riga-consegna')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(page.locator('.riga-consegna')).toHaveCount(0);
    await page.locator('#consegnaCerca').focus();
    await expect(page.locator('.riga-consegna')).toHaveCount(2);
    await page.locator('h1, .page-title, #stats').first().click();
    await expect(page.locator('.riga-consegna')).toHaveCount(0);
  });

  test('nelle altre sedi la sezione non c\'è', async ({ page, context }) => {
    const p2 = await context.newPage();
    await entra(p2, 'oper.smm@prova.test', 'CAL SMM Roma');
    await p2.goto('/dashboard.html');
    await expect(p2.locator('#stats')).toContainText('Ordini in arrivo');
    await expect(p2.locator('#sezConsegna')).toBeHidden();
  });
});

test.describe('Barra di ricerca degli articoli', () => {
  test.beforeEach(async ({ page }) => {
    await entra(page, 'oper.smm@prova.test', 'CAL SMM Roma');
    await page.goto('/articoli.html');
    await expect(page.locator('#righe')).toContainText('CER/001');
  });
  const casi = [
    ['cer/001', ['CER/001'], ['CER/002']], ['  Nodo  ', ['CER/001'], ['CER/002']], ['ALABASTRO', ['CER/001'], []], ['2009900000019', ['CER/001'], ['CER/002']],
    ['q11/03', ['Q11/03'], ['Q1103']], ['q1103', ['Q1103'], ['Q11/03']], ['F06P1 AV', ['F06P1 AV'], ['F06 P1 AV']], ['%', ['LIB%50'], ['CER/001']],
    ['_', ['A.B-C_1'], ['CER/001']], ["d'ulivo", ['A.B-C_1'], []], ['miracolosa ARGENTO', ['MED/011'], ['MED/010']], ['medaglia', ['MED/010', 'MED/011'], ['CRO/001']],
    ['ZZZ/OFF', [], ['ZZZ/OFF']]                                                     // disattivato: non si trova
  ];
  for (const [scritto, si, no] of casi) {
    test(`"${scritto}" → ${si.length ? si.join(', ') : 'niente'}`, async ({ page }) => {
      await page.locator('#cerca').fill(scritto);
      const righe = page.locator('#righe');
      for (const c of si) await expect(righe).toContainText(c);
      await expect(async () => { const t = await righe.innerText(); for (const c of no) expect(t.split(/\s+/)).not.toContain(c.split(' ')[0] === c ? c : '§'); }).toPass();
      for (const c of no) if (!si.some((x) => x.includes(c))) await expect(righe.locator('tr', { hasText: new RegExp(`(^|\\s)${c.replace(/[.*+?^${}()|[\]\\/%]/g, '\\$&')}(\\s|$)`) })).toHaveCount(0);
    });
  }
});

test.describe('Barre di ricerca di movimenti e anagrafiche', () => {
  test('Carichi da fornitori: per numero di bolla (maiuscole/minuscole e spazi), per fornitore e per numero di movimento', async ({ page }) => {
    await entra(page, 'resp.mc@prova.test', 'Magazzino Centrale');
    await page.goto('/carichi-fornitori.html');
    const righe = page.locator('#righe tr');
    await expect(righe.first()).toBeVisible();
    for (const [scritto, n, testo] of [['bol-777', 1, 'Editrice'], ['  BOL-777 ', 1, 'Editrice'], ['ceramiche', 1, 'X/42'], ['zzz-niente', 0, '']]) {
      await page.locator('#cerca').fill(scritto);
      if (n) { await expect(righe.filter({ hasText: testo })).toHaveCount(n); await expect(righe).toHaveCount(n); }
      else await expect(page.locator('#righe')).not.toContainText('Editrice');
    }
  });

  test('Fornitori: parole a metà, in qualsiasi ordine, con & nel nome', async ({ page }) => {
    await entra(page, 'oper.smm@prova.test', 'CAL SMM Roma');
    await page.goto('/fornitori.html');
    await expect(page.locator('#righe')).toContainText('Editrice Prova');
    await page.locator('#cerca').fill('figli arredi');
    await expect(page.locator('#righe')).toContainText('Arredi Sacri Prova & Figli');
    await expect(page.locator('#righe')).not.toContainText('Editrice Prova');
    await page.locator('#cerca').fill('&');
    await expect(page.locator('#righe')).toContainText('Arredi Sacri');
    await page.locator('#cerca').fill('P00002');
    await expect(page.locator('#righe')).toContainText('Editrice Prova');
  });
});
