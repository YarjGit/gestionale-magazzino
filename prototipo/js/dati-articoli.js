// Ricerca articoli comune a tutte le pagine: il testo scritto si divide in parole e
// ogni parola deve comparire (anche a metà, in qualsiasi ordine) nel codice, nel nome o nel barcode.
// Es. "calice avorio" trova "CALICE CERAMICA AVORIO"; "a0110" trova tutti i codici che lo contengono.
// Barcode letto dalla pistola: quello principale o uno degli altri dell'articolo (se un articolo ne ha più d'uno)
// o un barcode con l'anno (dal 2027) che porta il suo numero interno
const haBarcode = (a, t) => !!t && (a.barcode === t || (a.altriBarcode || []).includes(t) ||
  (a.numero != null && (leggiBarcodeAnno(t) || {}).numero === a.numero));

// Barcode con l'anno di acquisto (etichette stampate dal 1° gennaio 2027, database/50-barcode-con-anno.sql):
// EAN-13 = 2 + AA (anno a due cifre) + numero interno dell'articolo (9 cifre) + cifra di controllo.
// Le etichette di prima (senza anno) restano valide. In vendita la giacenza esce sempre dal lotto più vecchio:
// l'anno letto serve solo a trovare l'articolo e, nell'inventario, a contare il pezzo sul suo anno.
const INIZIO_BARCODE_ANNO = "2027-01-01";
const controlloEan13 = d => String((10 - [...d].reduce((t, c, i) => t + (+c) * (i % 2 ? 3 : 1), 0) % 10) % 10);
// { numero, anno } se il testo è un barcode con l'anno, altrimenti null (anche i vecchi 250…269 e la serie 200 = senza anno)
function leggiBarcodeAnno(testo) {
  const s = String(testo || "").trim();
  if (!/^2\d{12}$/.test(s) || controlloEan13(s.slice(0, 12)) !== s[12]) return null;
  const aa = +s.slice(1, 3);
  return aa >= 1 && aa <= 49 ? { numero: +s.slice(3, 12), anno: 2000 + aa } : null;
}
function barcodeConAnno(numero, anno) {
  if (!(numero > 0 && numero <= 999999999) || !(anno >= 2001 && anno <= 2049)) return null;
  const d = "2" + String(anno % 100).padStart(2, "0") + String(numero).padStart(9, "0");
  return d + controlloEan13(d);
}

const normalizza = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
function corrispondeArticolo(a, testo) {
  const conAnno = leggiBarcodeAnno(testo);
  if (conAnno) return a.numero === conAnno.numero;
  const parole = normalizza(testo).split(/\s+/).filter(Boolean);
  if (!parole.length) return true;
  // il testo in cui cercare si prepara una volta sola per articolo
  if (a._ricerca === undefined) a._ricerca = normalizza(`${a.codice} ${a.descr} ${a.barcode} ${(a.altriBarcode || []).join(" ")}`);
  return parole.every(p => a._ricerca.includes(p));
}

// Ricerca per i campi "aggiungi articolo": tutti gli articoli che contengono il testo (es. "a01" trova anche A0110/11).
// In cima il codice o barcode esatto, così la pistola (barcode + Invio) prende sempre l'articolo giusto;
// poi i codici che iniziano col testo, quelli che lo contengono, infine descrizione. prima(a): numero più basso = più in alto.
// Bisogna scrivere almeno MIN_CARATTERI caratteri: con meno il menu chiede di continuare a scrivere.
const MAX_SUGGERIMENTI = 50, MIN_CARATTERI = 2;
let ricercaCorta = false;
const testoNessunArticolo = () => ricercaCorta ? `Scrivi almeno ${MIN_CARATTERI} caratteri` : "Nessun articolo trovato";
// filtro(a): false esclude l'articolo (es. solo gli articoli del fornitore scelto)
function cercaArticoli(testo, prima = () => 0, filtro = () => true) {
  const t = testo.trim().toLowerCase();
  ricercaCorta = t.length > 0 && t.length < MIN_CARATTERI;
  if (!t || ricercaCorta) return [];
  const conAnno = leggiBarcodeAnno(t);
  if (conAnno) return ARTICOLI.filter(a => filtro(a) && a.numero === conAnno.numero);
  const n = normalizza(t);
  const posto = a => {
    const cod = normalizza(a.codice);
    return haBarcode(a, t) || a.codice.toLowerCase() === t ? 0 : cod.startsWith(n) ? 1 : cod.includes(n) ? 2 : 3;
  };
  return ARTICOLI.filter(a => filtro(a) && corrispondeArticolo(a, t))
    .map(a => ({ a, p: posto(a) }))
    .sort((x, y) => (x.p > 0) - (y.p > 0) || prima(x.a) - prima(y.a) || x.p - y.p || x.a.codice.localeCompare(y.a.codice))
    .slice(0, MAX_SUGGERIMENTI).map(x => x.a);
}
// Con le frecce su/giù il menu dei suggerimenti scorre fino alla voce evidenziata
document.addEventListener("keydown", e => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp")
    requestAnimationFrame(() => document.querySelectorAll(".suggerimenti.show .sugg.attivo").forEach(v => v.scrollIntoView({ block: "nearest" })));
});

// Giacenze di una sede: Map articolo_id → pezzi. A pagine da 1000 (il database non ne dà di più per volta:
// leggendo tutto insieme per molti articoli la giacenza non arrivava e compariva "—")
async function giacenzeSedeDb(db, sedeId) {
  const giacenza = new Map();
  for (let da = 0; ; da += 1000) {
    const { data, error } = await db.from("giacenze").select("articolo_id, quantita")
      .eq("sede_id", sedeId).order("articolo_id").range(da, da + 999);
    if (error) throw error;
    data.forEach(g => giacenza.set(g.articolo_id, +g.quantita));
    if (data.length < 1000) break;
  }
  return giacenza;
}
// Elenco degli articoli di una sede (database/56, tabella articoli_sedi): Set di id articolo.
// null se la tabella non c'è ancora (prima del 56): allora le pagine fanno come prima (tutti gli articoli).
async function articoliSedeDb(db, sedeId) {
  if (!sedeId) return null;
  const ids = new Set();
  for (let da = 0; ; da += 1000) {
    const { data, error } = await db.from("articoli_sedi").select("articolo_id").eq("sede_id", sedeId).order("articolo_id").range(da, da + 999);
    if (error) return null;
    data.forEach(r => ids.add(r.articolo_id));
    if (data.length < 1000) break;
  }
  return ids;
}
// Nome breve di una sede per le etichette di giacenza: "CAL SMM Roma" → "SMM", "Magazzino Centrale" → "MAG. CENTRALE"
const siglaSede = nome => /magazzino centrale/i.test(nome) ? "MAG. CENTRALE" : String(nome).replace(/^CAL\s+/i, "").split(" ")[0].toUpperCase();

// Legge tutti gli articoli dal database e li mette in ARTICOLI al posto di quelli di esempio.
// sedeId: sede di cui mostrare la giacenza (es. "cal-smm-roma"). Restituisce quanti articoli ha letto.
// ---------- Elenco articoli non caricato (12/12/2026) ----------
// Nel prototipo la pistola cerca nell'elenco scaricato all'apertura della scheda. Se in quel momento la rete è giù
// l'elenco resta vuoto e ogni sparo andrebbe "a vuoto": si avvisa subito con una striscia rossa fissa in alto e,
// a ogni sparo, con un avviso rosso e il suono d'errore (prima diceva solo "Nessun articolo con codice…").
let ARTICOLI_NON_CARICATI = false;
const TEMPO_ELENCO_ARTICOLI = 45000;   // oltre questo tempo l'elenco si considera non caricato (rete appesa)
async function caricaArticoliDalDb(db, sedeId) {
  let timer;
  try {
    const n = await Promise.race([
      caricaArticoliDalDbBase(db, sedeId),
      new Promise((_, no) => { timer = setTimeout(() => no(new Error("il server non risponde")), TEMPO_ELENCO_ARTICOLI); })
    ]);
    ARTICOLI_NON_CARICATI = false;
    document.getElementById("articoliNonCaricati")?.remove();
    return n;
  } catch (err) {
    ARTICOLI_NON_CARICATI = true;
    mostraArticoliNonCaricati();
    throw new Error("elenco articoli NON caricato: manca il collegamento a internet (" + (err && err.message || err) + "). Ricarica la pagina (F5) quando torna la rete");
  } finally { clearTimeout(timer); }
}
function mostraArticoliNonCaricati() {
  if (document.getElementById("articoliNonCaricati")) return;
  const d = document.createElement("div");
  d.id = "articoliNonCaricati";
  d.setAttribute("role", "alert");
  d.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:9999;background:#c62828;color:#fff;font-weight:700;padding:10px 14px;text-align:center;box-shadow:0 2px 6px rgba(0,0,0,.3)";
  d.innerHTML = '⚠ Elenco articoli NON caricato: manca il collegamento a internet. La pistola non trova gli articoli: quando torna la rete '
    + '<button type="button" style="margin-left:8px;font-weight:700;cursor:pointer" onclick="location.reload()">Ricarica la pagina</button>';
  document.body.appendChild(d);
  suonoErroreArticoli();
}
// Sparo con l'elenco non caricato: avviso rosso + suono, casella vuota (lo sparo dopo non si attacca a questo codice).
// Restituisce true se ha avvisato (il chiamante non dice più "Nessun articolo…").
function sparoSenzaArticoli(letto, campo) {
  if (!ARTICOLI_NON_CARICATI) return false;
  if (campo) campo.value = "";
  avviso(`Senza collegamento: l'elenco articoli non è stato caricato, il codice "${String(letto || "").trim()}" non è stato aggiunto. Ricarica la pagina (F5) quando torna la rete`, true);
  suonoErroreArticoli();
  return true;
}
// Suono d'errore come quello dell'inventario: tre "bzz" bassi (il browser lo fa sentire solo dopo un tasto premuto, come lo sparo)
let audioErrore = null;
function suonoErroreArticoli() {
  window.__suoniErrore = (window.__suoniErrore || 0) + 1;
  try {
    if (!audioErrore) audioErrore = new (window.AudioContext || window.webkitAudioContext)();
    if (audioErrore.state === "suspended") audioErrore.resume();
    for (const [freq, inizio, durata] of [[300, 0, 0.28], [300, 0.36, 0.28], [220, 0.72, 0.5]]) {
      const osc = audioErrore.createOscillator(), vol = audioErrore.createGain(), t = audioErrore.currentTime + inizio;
      osc.type = "sawtooth"; osc.frequency.value = freq;
      vol.gain.setValueAtTime(0.9, t); vol.gain.exponentialRampToValueAtTime(0.01, t + durata);
      osc.connect(vol).connect(audioErrore.destination); osc.start(t); osc.stop(t + durata);
    }
  } catch (e) { /* niente audio: resta l'avviso rosso */ }
}
async function caricaArticoliDalDbBase(db, sedeId) {
  const letti = [];
  for (let da = 0; ; da += 1000) {   // il database ne restituisce al massimo 1000 per volta
    const { data, error } = await db.from("articoli")
      .select(CAMPI_ARTICOLO)
      .order("codice").range(da, da + 999);
    if (error) throw error;
    letti.push(...data);
    if (data.length < 1000) break;
  }
  const [giacenza] = await Promise.all([giacenzeSedeDb(db, sedeId), caricaBarcodeSede(db, sedeId)]);
  ARTICOLI.length = 0;
  // un articolo che in questa sede non ha mai avuto movimenti ha giacenza 0
  // gli articoli disattivati (es. eliminati con l'inventario) non si cercano e non si sparano più
  letti.filter(a => a.attivo !== false).forEach(a => ARTICOLI.push(articoloDalDb(a, giacenza.get(a.id) ?? 0)));
  return ARTICOLI.length;
}
// Campi da leggere per un articolo, e come diventa un articolo del prototipo (stessa forma di ARTICOLI)
const CAMPI_ARTICOLO = "id, attivo, codice, descrizione, barcode, numero_interno, fornitore_id, fornitore_dedotto, sconto, costo_netto, prezzo_vendita_ivato, anno_listino, scorta_minima, aliquote_iva(aliquota)";
// ---------- Barcode per sede (database/65-barcode-per-sede.sql, 11/12/2026) ----------
// Ogni sede ha i SUOI barcode: tabella barcode_per_sede (uno principale = quello che si stampa, gli altri "extra" letti dalla pistola).
// In una sede valgono solo i barcode di quella sede più quello della serie 200 dell'articolo (creato dal gestionale, valido ovunque).
// BARCODE_SEDE = Map articolo → { principale, altri[] } della sede di lavoro; null = file 65 non ancora eseguito (barcode come prima).
let BARCODE_SEDE = null;
async function caricaBarcodeSede(db, sedeId) {
  const m = new Map();
  for (let da = 0; ; da += 1000) {
    const { data, error } = await db.from("barcode_per_sede").select("id, articolo_id, barcode, principale").eq("sede_id", sedeId).order("id").range(da, da + 999);
    if (error) { BARCODE_SEDE = null; return null; }
    for (const r of data) {
      const o = m.get(r.articolo_id) || { principale: "", altri: [] };
      if (r.principale) o.principale = r.barcode; else o.altri.push(r.barcode);
      m.set(r.articolo_id, o);
    }
    if (data.length < 1000) break;
  }
  BARCODE_SEDE = m;
  return m;
}
// barcode di un articolo nella sede di lavoro: { barcode (principale), altri[] }
function barcodeDellaSede(id, barcodeAnagrafica) {
  if (!BARCODE_SEDE) return { barcode: barcodeAnagrafica || "", altri: [] };
  const o = BARCODE_SEDE.get(id) || { principale: "", altri: [] };
  // il barcode 200 dell'articolo vale solo se la sede non ha barcode suoi per quell'articolo
  const proprio = !!o.principale || o.altri.length > 0;
  const tutti = [o.principale, ...o.altri, !proprio && /^200\d{10}$/.test(barcodeAnagrafica || "") ? barcodeAnagrafica : ""].filter((b, i, l) => b && l.indexOf(b) === i);
  return { barcode: tutti[0] || "", altri: tutti.slice(1) };
}
// stesso calcolo per una sola scheda (pagine che non caricano tutto il catalogo, es. la scheda articolo)
async function barcodeSedeDb(db, sedeId, id, barcodeAnagrafica) {
  const { data, error } = await db.from("barcode_per_sede").select("id, barcode, principale").eq("articolo_id", id).eq("sede_id", sedeId).order("id");
  if (error) return { barcode: barcodeAnagrafica || "", altri: [] };
  const principale = (data.find(r => r.principale) || {}).barcode || "";
  const tutti = [principale, ...data.filter(r => !r.principale).map(r => r.barcode), !data.length && /^200\d{10}$/.test(barcodeAnagrafica || "") ? barcodeAnagrafica : ""]
    .filter((b, i, l) => b && l.indexOf(b) === i);
  return { barcode: tutti[0] || "", altri: tutti.slice(1) };
}
const articoloDalDb = (a, giac) => ({
  id: a.id, codice: a.codice, descr: a.descrizione, ...(({ barcode, altri }) => ({ barcode, altriBarcode: altri }))(barcodeDellaSede(a.id, a.barcode)), numero: a.numero_interno ?? null,
  costo: +a.costo_netto, prezzo: +a.prezzo_vendita_ivato, giac, sconto: +a.sconto || 0,
  forn: a.fornitore_id, fornDedotto: a.fornitore_dedotto, prov: "", iva: a.aliquote_iva ? +a.aliquote_iva.aliquota : 22,
  importato: false, anno: a.anno_listino || "", scorta: a.scorta_minima
});

// Id della sede di lavoro scelta in alto, come scritto nel database
// Codice di ogni sede nel database (tabella "sedi" di Supabase)
const ID_SEDI_DB = {
  "CAL Bari": "cal-bari", "CAL Cagliari": "cal-cagliari", "CAL Centrale di Zugliano": "cal-zugliano",
  "CAL Cinisello Balsamo": "cal-cinisello", "CAL Firenze": "cal-firenze", "CAL Milano": "cal-milano", "CAL Palermo": "cal-palermo",
  "CAL Roma per Estero": "cal-roma-estero", "CAL Sede di Roma": "cal-sede-roma", "CAL SMM Roma": "cal-smm-roma",
  "Magazzino Centrale": "magazzino-centrale", "Laboratorio Ceramiche": "lab-ceramiche", "Laboratori Sede Centrale": "lab-sede-centrale",
  "Laboratorio Cinisello Balsamo": "lab-cinisello", "Laboratorio Confezione Sede Centrale": "lab-confezione",
  "Libreria Caliendo": "libreria-caliendo", "Negozio Basilica Papale di San Paolo fuori le Mura - FLM": "negozio-flm"
};

// Articoli: usati da Articoli, scheda carico e stampa etichette.
// Se c'è js/dati-articoli-reali.js (creato da strumenti/importa-articoli.ps1, solo su questo PC)
// si usano gli articoli veri; altrimenti, come online, questi di esempio:
// [codice, descrizione, giacenza, costo, prezzo, barcode, indice fornitore]
const ARTICOLI = typeof ARTICOLI_REALI !== "undefined" ? ARTICOLI_REALI : [
  ["A01", "Calici", 0, 130, 163, "8030969000011", 0],
  ["A01/P", "Calice ceramica avorio", 1, 16.65, 54, "9770042735161", 0],
  ["A01/P CHIRO'", "Calice Chiro' avorio", 0, 16.39, 40, "9770042738001", 0],
  ["A0101", "Calice H17 pietra oll/met", 0, 118, 288.01, "8030969000027", 2],
  ["A0103A", "Calice \"Ultima Cena\" angelica", null, 420, 1526.8, "8030969000034", 2],
  ["A0105A", "Calice H15 argentato antica e nuova alleanza", 1, 310, 850, "8030969000058", 2],
  ["A0110/11", "Calice ceram. Tutto a tutti", 3, 25, 61, "8030969000126", 4],
  ["A0110/12", "Calice ceram. Riuniti dal risorto", 1, 27.45, 82, "8030969134181", 4],
  ["A0110/14", "Calice ceram. H16/DM9,5 cm gioia", 3, 30.6, 90, "8030969172953", 4],
  ["A0110/15", "Calice ceram. pane e vino", 2, 27.45, 82, "8030969741173", 4],
  ["B0201", "Pisside dorata con coperchio", 5, 95, 210, "8030969200015", 2],
  ["B0202", "Patena argentata D16", -1, 38, 89, "8030969200022", 2],
  ["C1001", "Stola ricamata bianca", 12, 22.5, 59, "8030969300012", 1],
  ["C1002", "Stola ricamata viola", 8, 22.5, 59, "8030969300029", 1],
  ["C2001", "Casula in seta avorio", 2, 180, 420, "8030969310011", 6],
  ["D0501", "Rosario in legno d'ulivo", 46, 1.9, 6.5, "8030969400019", 5],
  ["D0502", "Rosario argento 925", 4, 38, 95, "8030969400026", 2],
  ["E0101", "Candela pasquale decorata 2026", 0, 24, 58, "8030969500013", 5],
  ["E0102", "Ceri votivi conf. 50 pz", 30, 9.8, 22, "8030969500020", 8],
  ["F0001", "Libro preghiere edizione tascabile", 25, 4.2, 9.9, "9788830700019", 3]
].map(([codice, descr, giac, costo, prezzo, barcode, forn], i) => ({
  codice, descr: descr.toUpperCase(), giac, costo, prezzo, barcode, forn,
  prov: "Magazzino Centrale", iva: codice.startsWith("F") ? 4 : 22,
  importato: i % 3 === 0, anno: i % 4 === 0 ? 2025 : 2026
}));
