// Copia di sicurezza sul computer della scheda aperta (11/12/2026).
// Mentre si lavora (articoli sparati con la pistola, quantità, campi) la scheda viene copiata nel browser (localStorage)
// ogni secondo e mezzo. Se la pagina si chiude, si ricarica o il server non risponde, riaprendo la stessa scheda si può
// recuperare il lavoro. La copia si cancella quando il salvataggio è confermato dal server (invioConfermato in movimenti-db.js).
// Ogni pagina chiama avviaBozzaLocale({...}) quando la scheda è pronta.
// Serve js/movimenti-db.js (chiaveScheda, controllaInviiInSospeso) caricato prima.
const PREFISSO_BOZZA = "gestionale.bozza:";
let BOZZA_ATTIVA = null;

// Gli articoli nella copia sono copie: si ricollegano a quelli caricati nella pagina (stesso id), così la pistola li riconosce
function riallacciaArticolo(a) {
  if (!a || typeof ARTICOLI === "undefined") return a;
  return ARTICOLI.find(x => x.id === a.id) || a;
}
const riallacciaRighe = righe => (righe || []).map(r => ({ ...r, articolo: riallacciaArticolo(r.articolo) }));
function valoriCampi(campi) { return [...campi].map(el => el.type === "checkbox" ? el.checked : el.value); }
function rimettiCampi(campi, valori) { [...campi].forEach((el, i) => { if (i < valori.length) el.type === "checkbox" ? el.checked = valori[i] : el.value = valori[i]; }); }

// La copia non serve più: il salvataggio è arrivato sul server
function bozzaSalvata() {
  if (!BOZZA_ATTIVA) return;
  try { localStorage.removeItem(BOZZA_ATTIVA.chiave); } catch { /* niente */ }
  BOZZA_ATTIVA.base = undefined;   // al prossimo giro lo stato attuale diventa quello "pulito"
}
function togliBozza() { if (BOZZA_ATTIVA) bozzaSalvata(); }

/**
 * cfg.fotografia(): dati della scheda da copiare (null = niente da copiare, es. scheda in sola lettura)
 * cfg.ripristina(dati): rimette i dati nella scheda (può essere async)
 * cfg.descrivi(dati): testo breve per la domanda ("5 articoli")
 * cfg.entraInModifica(): per una scheda già salvata, prima di ripristinare (es. () => $("btnModifica").click())
 * cfg.versione(): versione della scheda letta dal server (modificato_il) per avvisare se nel frattempo è cambiata
 */
async function avviaBozzaLocale(cfg) {
  if (BOZZA_ATTIVA) return;
  const chiave = PREFISSO_BOZZA + chiaveScheda();
  const stato = BOZZA_ATTIVA = { chiave, base: undefined, fermo: false };
  let copia = null;
  try { copia = JSON.parse(localStorage.getItem(chiave) || "null"); } catch { copia = null; }

  // salvataggi rimasti senza risposta: se sono arrivati, la copia è già sul server
  try {
    const db = await dbPronto;
    const arrivati = await controllaInviiInSospeso(db);
    if (arrivati.length) {
      try { localStorage.removeItem(chiave); } catch { /* niente */ }
      copia = null;
      avviso(`Il salvataggio interrotto prima era arrivato al server (movimento #${arrivati.join(", #")}): non serve rifarlo. Controllalo dall'elenco.`);
    }
  } catch { /* server ancora irraggiungibile: si offre comunque la copia */ }

  if (copia && copia.dati) {
    const quando = new Date(copia.quando);
    const cambiata = cfg.versione && copia.versione && cfg.versione() && copia.versione !== cfg.versione();
    const ok = confirm(`Su questo computer c'è del lavoro NON ancora salvato di questa scheda (${quando.toLocaleDateString("it-IT")} alle ${quando.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}`
      + `${cfg.descrivi ? ", " + cfg.descrivi(copia.dati) : ""}).\n\nVuoi recuperarlo?`
      + (cambiata ? "\n\nAttenzione: nel frattempo la scheda è stata salvata da qualcuno (o da un altro computer): controlla bene prima di salvare." : "")
      + "\n\nAnnulla = la copia viene cancellata.");
    if (ok) {
      try {
        if (cfg.entraInModifica && !document.body.classList.contains("in-modifica")) cfg.entraInModifica();
        await cfg.ripristina(copia.dati);
        stato.base = null;   // diverso da qualsiasi stato: la copia resta finché non si salva
        avviso("Lavoro recuperato: ricordati di salvare.");
      } catch (e) { avviso("Non sono riuscito a recuperare il lavoro: " + e.message, true); }
    } else {
      try { localStorage.removeItem(chiave); } catch { /* niente */ }
      // anche gli invii rimasti in dubbio di questa scheda: si riparte da zero
      try { Object.keys(localStorage).filter(k => k.startsWith(PREFISSO_INVIO + chiaveScheda() + "|")).forEach(k => localStorage.removeItem(k)); } catch { /* niente */ }
    }
  }

  const giro = () => {
    if (stato.fermo) return;
    let dati;
    try { dati = cfg.fotografia(); } catch { return; }
    const testo = dati == null ? null : JSON.stringify(dati);
    if (stato.base === undefined) { stato.base = testo; return; }
    try {
      if (testo == null || testo === stato.base) localStorage.removeItem(chiave);
      else localStorage.setItem(chiave, JSON.stringify({ quando: Date.now(), versione: cfg.versione ? cfg.versione() : null, dati }));
    } catch (e) {
      if (!stato.avvisato) { stato.avvisato = true; avviso("Attenzione: non riesco a fare la copia di sicurezza sul computer (memoria del browser piena)", true); }
    }
  };
  setInterval(giro, 1500);
  giro();
}
