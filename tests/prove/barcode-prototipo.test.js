// Barcode del prototipo (prototipo/js/barcode.js) confrontato con quelli creati dal database.
import { describe, test, expect, beforeAll, afterAll, inject } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { utente, servizio, rpc, unico } from '../support/helpers.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const codiceBarcode = fs.readFileSync(path.resolve(qui, '../../prototipo/js/barcode.js'), 'utf8');
const contesto = vm.createContext({});
vm.runInContext(codiceBarcode + '\nthis.eanValido = eanValido; this.tipoBarcode = tipoBarcode; this.barcodeSvg = barcodeSvg; this.cifraControlloEan = cifraControlloEan;', contesto);
const { eanValido, tipoBarcode, barcodeSvg, cifraControlloEan } = contesto;

let u, s;
beforeAll(async () => { u = await utente(inject('dbUrl')); s = await servizio(inject('dbUrl')); });
afterAll(async () => { await u.end(); await s.end(); });

describe('EAN-13 e Code 128', () => {
  test.each([['4006381333931', true], ['4006381333932', false], ['5901234123457', true], ['2000000000008', true], ['200000000000', false], ['20000000000081', false], ['ABC1234567890', false], ['', false]])(
    'eanValido(%s) = %s', (codice, atteso) => expect(eanValido(codice)).toBe(atteso));

  test('EAN-13 valido → etichetta EAN-13; qualsiasi altro codice → Code 128', () => {
    expect(tipoBarcode('4006381333931')).toBe('EAN-13');
    expect(tipoBarcode('F06P1 AV')).toBe('Code 128');
    expect(tipoBarcode('4006381333932')).toBe('Code 128');
  });

  test('l\'immagine delle barre si crea per codici EAN, codici con lettere, spazi, slash e punti', () => {
    for (const codice of ['4006381333931', 'F06P1 AV', 'Q11/03', 'A.B-C_1', '0123456789', 'cod con spazi 12'])
      expect(barcodeSvg(codice)).toMatch(/^<svg/);
  });

  test('un EAN con la cifra di controllo sbagliata non diventa un EAN stampato: finisce in Code 128', () => {
    expect(barcodeSvg('4006381333932')).not.toMatch(/barcode non valido/);
  });
});

describe('Barcode creati dal database', () => {
  test('ogni barcode nuovo è un EAN-13 valido anche secondo il controllo del prototipo', async () => {
    for (let i = 0; i < 25; i++) {
      const id = await rpc(u, 'salva_articolo', [null, { codice: unico('BC'), descrizione: 'Barcode' }, null], ['uuid', 'jsonb', 'timestamptz']);
      const { barcode } = (await s.query('select barcode from articoli where id = $1', [id])).rows[0];
      expect(eanValido(barcode), barcode).toBe(true);
      expect(tipoBarcode(barcode)).toBe('EAN-13');
      expect(cifraControlloEan(barcode.slice(0, 12))).toBe(barcode[12]);
    }
  });
});
