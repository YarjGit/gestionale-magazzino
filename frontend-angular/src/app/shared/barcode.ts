// Barcode veri, leggibili dalla pistola laser (stesso codice di prototipo/js/barcode.js):
// EAN-13 se il codice è un EAN-13 valido, altrimenti Code 128 (legge qualsiasi testo).

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const EAN_R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const EAN_PARITA = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export function cifraControlloEan(dodici: string): string {
  const s = [...dodici].reduce((t, c, i) => t + Number(c) * (i % 2 ? 3 : 1), 0);
  return String((10 - (s % 10)) % 10);
}

export const eanValido = (codice: string): boolean => /^\d{13}$/.test(codice) && cifraControlloEan(codice.slice(0, 12)) === codice[12];
export const tipoBarcode = (codice: string): string => (eanValido(codice) ? 'EAN-13' : 'Code 128');

// Barcode con l'anno di acquisto (etichette stampate dal 1° gennaio 2027, database/50-barcode-con-anno.sql), come prototipo/js/dati-articoli.js:
// EAN-13 = 2 + AA (anno a due cifre, 01…49) + numero interno dell'articolo (9 cifre) + cifra di controllo.
// Le etichette di prima (senza anno) restano valide. In vendita la giacenza esce sempre dal lotto più vecchio:
// l'anno letto serve solo a trovare l'articolo (lo fa cerca_articoli, database/52) e, nell'inventario, a contare il pezzo sul suo anno.
export const INIZIO_BARCODE_ANNO = '2027-01-01';
/** { numero, anno } se il testo è un barcode con l'anno, altrimenti null (serie 200 = senza anno, 250…269 = vecchio gestionale). */
export function leggiBarcodeAnno(testo: string): { numero: number; anno: number } | null {
  const s = testo.trim();
  if (!/^2\d{12}$/.test(s) || !eanValido(s)) return null;
  const aa = Number(s.slice(1, 3));
  return aa >= 1 && aa <= 49 ? { numero: Number(s.slice(3, 12)), anno: 2000 + aa } : null;
}
export function barcodeConAnno(numero: number | null | undefined, anno: number): string | null {
  if (numero == null || !(numero > 0 && numero <= 999999999) || !(anno >= 2001 && anno <= 2049)) return null;
  const d = '2' + String(anno % 100).padStart(2, '0') + String(numero).padStart(9, '0');
  return d + cifraControlloEan(d);
}

function ean13Svg(codice: string, altezza: number): string {
  const parita = EAN_PARITA[Number(codice[0])];
  let bit = '101';
  for (let i = 1; i <= 6; i++) bit += (parita[i - 1] === 'L' ? EAN_L : EAN_G)[Number(codice[i])];
  bit += '01010';
  for (let i = 7; i <= 12; i++) bit += EAN_R[Number(codice[i])];
  bit += '101';
  let barre = '';
  for (let i = 0; i < bit.length; i++) if (bit[i] === '1') barre += `M${i} 0h1v${altezza}h-1z`;
  return `<svg style="--m:113;--b:95" viewBox="-9 0 113 ${altezza}" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="${barre}" fill="#000"/></svg>`;
}

const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
  '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 ' +
  '111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
  '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 ' +
  '141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 ' +
  '124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 ' +
  '311141 411131 211412 211214 211232').split(' ');
const C128_STOP = '2331112';

function code128Svg(testo: string, altezza: number): string {
  const numericoPari = /^\d+$/.test(testo) && testo.length % 2 === 0;
  const valori = numericoPari
    ? [105].concat((testo.match(/\d\d/g) ?? []).map(Number))
    : [104].concat([...testo].map(c => c.charCodeAt(0) - 32));
  const controllo = valori.reduce((s, v, i) => s + v * (i || 1), 0) % 103;
  const larghezze = valori.concat(controllo).map(v => C128[v]).join('') + C128_STOP;
  let x = 0, barre = '';
  [...larghezze].forEach((w, i) => {
    if (i % 2 === 0) barre += `M${x} 0h${w}v${altezza}h-${w}z`;
    x += Number(w);
  });
  return `<svg style="--m:${x + 20};--b:${x}" viewBox="-10 0 ${x + 20} ${altezza}" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="${barre}" fill="#000"/></svg>`;
}

/** SVG delle barre (stringa sicura: solo numeri e lettere fisse). */
export function barcodeSvg(codice: string, altezza = 40): string {
  return eanValido(codice) ? ean13Svg(codice, altezza) : code128Svg(codice, altezza);
}
