// Menu laterale, barra in alto e scelta sede comuni a tutte le pagine interne.
// Ogni pagina ha <body data-page="..."> e il contenuto in <main class="content">.
// Le azioni della barra in alto specifiche della pagina vanno in <template id="top-actions">.

const ICONE = {
  dashboard: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  movimenti: '<path d="M1 4h14v12H1z"/><path d="M15 9h4l3 3v4h-7"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
  magazzino: '<path d="M3 9l9-5 9 5v11H3z"/><path d="M7 20v-7h10v7"/><path d="M7 16h10"/>',
  laboratori: '<path d="M8 3l-5 3 2 4 3-1v12h8V9l3 1 2-4-5-3a4 4 0 0 1-8 0z"/>',
  configurazione: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 10h.1a2 2 0 1 1 0 4z"/>',
  setup: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>'
};

// Voci del menu. "page" = pagina già fatta; senza page la voce è ancora da costruire.
// "futuro" = voce rimandata: resta nel menu con l'etichetta "in futuro" e il testo dell'avviso.
const MENU = [
  { id: "dashboard", label: "Dashboard", page: "dashboard" },
  { id: "movimenti", label: "Movimenti", gruppi: [
    { titolo: "Entrate", voci: [
      { label: "Carichi da Fornitori", page: "carichi-fornitori" },
      { label: "Ordini a Fornitori", page: "ordini-fornitori" },
      { label: "Trasferimenti da Filiali", page: "trasferimenti-da-filiali" },
      { label: "Resi Ricevuti da Clienti", page: "resi-da-clienti" },
      { label: "Aumento Giacenza", page: "aumento-giacenza" },
      { label: "Altri Carichi", page: "altri-carichi" }
    ] },
    { titolo: "Uscite", voci: [
      { label: "Vendite Giornaliere", page: "vendite-giornaliere" },
      { label: "Scarichi a Clienti", page: "scarichi-clienti" },
      { label: "Ordini da Clienti", page: "ordini-clienti" },
      { label: "Resi Inviati a Fornitori", page: "resi-a-fornitori" },
      { label: "Trasferimenti a Filiali", page: "trasferimenti-a-filiali" },
      { label: "Preventivi", page: "preventivi" },
      { label: "Diminuzione Giacenza", page: "diminuzione-giacenza" },
      { label: "Altri Scarichi", page: "altri-scarichi" }
    ] },
    { titolo: "Rettifiche", voci: [{ label: "Inventario", page: "riallineamenti-giacenza" }] },
    { titolo: "Riepilogo", voci: [{ label: "Tutti i Movimenti", page: "tutti-movimenti" }, { label: "Inevasi", page: "inevasi" }] }
  ] },
  { id: "magazzino", label: "Magazzino", gruppi: [
    { titolo: "Anagrafica", voci: [{ label: "Articoli", page: "articoli" }, { label: "Categorie", page: "categorie" }, { label: "Sottocategorie", page: "sottocategorie" }] },
    { titolo: "Situazione", voci: [{ label: "Giacenze", page: "giacenze" }] }
  ] },
  { id: "laboratori", label: "Laboratori", gruppi: [
    { voci: [{ label: "Laboratori", futuro: "Laboratori: per ora non serve, lo vedremo in futuro" }] }
  ] },
  { id: "configurazione", label: "Configurazione", gruppi: [
    { titolo: "Anagrafiche", voci: [
      { label: "Fornitori", page: "fornitori" },
      { label: "Clienti", page: "clienti" },
      { label: "Gruppi", page: "gruppi" }
    ] },
    { titolo: "Fiscale e pagamenti", voci: [
      { label: "Aliquote IVA", page: "aliquote-iva" },
      { label: "Coordinate Bancarie", page: "coordinate-bancarie" },
      { label: "Condizioni Pagamento", page: "condizioni-pagamento" },
      { label: "Sconti Clienti", page: "sconti-clienti" }
    ] },
    { titolo: "Documenti", voci: [
      { label: "Email Templates", page: "email-templates" },
      { label: "Contatori", page: "contatori" },
      { label: "Tipi Movimento", page: "tipi-movimento" },
      { label: "Totali Movimenti", page: "totali-movimenti" }
    ] },
    { titolo: "Logistica", voci: [
      { label: "Spedizionieri", page: "spedizionieri" },
      { label: "Casse", page: "casse" },
      { label: "Luoghi Consegna Merci", page: "luoghi-consegna" }
    ] },
    { titolo: "Stampe e codici", voci: [
      { label: "Modelli Stampa", page: "modelli-stampa" },
      { label: "Macro Gruppi di Codici", page: "macro-gruppi-codici" },
      { label: "Gruppi di Codici", page: "gruppi-codici" }
    ] }
  ] },
  { id: "setup", label: "Setup", gruppi: [
    { titolo: "Utenti", voci: [
      { label: "Utenti Sito", page: "utenti-sito", soloAmministratori: true },
      { label: "Attività Utenti", page: "attivita-utenti" }
    ] },
    { titolo: "Azienda", voci: [{ label: "Sedi", page: "sedi" }, { label: "App Settings", page: "app-settings" }] },
    { titolo: "Sistema", voci: [
      { label: "Background Task", page: "background-task" },
      { label: "Azioni Applicazione", page: "azioni-applicazione" },
      { label: "Firewall Rules", page: "firewall-rules" }
    ] },
    // "Controlla Traduzioni" nel gestionale attuale rimanda alla dashboard (strumento per i programmatori): non la rifacciamo
    { titolo: "Lingue", voci: [{ label: "Traduzioni", page: "traduzioni" }] }
  ] }
];

// Azioni della barra in alto comuni a tutte le pagine elenco dei movimenti
const AZIONI_ELENCO = `
  <label class="top-toggle" title="Mostra solo i movimenti da validare">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 12l2 2 4-4"/><path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/></svg>
    <input type="checkbox" id="soloValidare"> Validazione
  </label>
  <label class="top-toggle" title="Funzione da definire">
    <input type="checkbox" id="recordAttuali" checked> Record attuali
  </label>
  <span class="spacer"></span>
  <button class="btn btn-light" id="btnEtichette">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/></svg>
    Etichette
  </button>
  <button class="btn btn-primary" id="btnCrea">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
    Nuovo</button>`;

// Azioni della barra in alto per le pagine anagrafica (Configurazione).
// Tolte "Validazione" e "Record attuali" (copiate dal gestionale vecchio, qui non facevano niente: chiesto dall'utente)
const AZIONI_ANAGRAFICA = `
  <span class="spacer"></span>
  <button class="btn btn-primary" id="btnCrea">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
    Nuovo</button>`;

const svg = (path, cls = "ico") =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;

// errore = true: avviso rosso che resta di più (es. vendita bloccata per giacenza)
// Gli errori sono SEMPRE rossi e restano a lungo (almeno 10 secondi, di più se il testo è lungo); un clic li chiude.
// Un messaggio che comincia con "Errore", "Non sono riuscito", "Impossibile"… è un errore anche se la pagina non l'ha segnato.
const ERRORE_NEL_TESTO = /^\s*(errore|non sono riuscit|impossibile|non salvat|non riuscit|attenzione:|il server non risponde)/i;
// ---------- Tempo massimo di attesa dei salvataggi (11/12/2026, prove in tests/prove/fermo-database.test.js) ----------
// Se il database si blocca la pagina aspettava senza fine, e se si fermava mostrava errori in inglese ("terminating connection…").
// rpcConTempo chiama una funzione del database con un tempo massimo: se non risponde (o non è raggiungibile) l'errore ha
// code "SERVER_NON_RISPONDE" e un messaggio in italiano. ATTENZIONE: in quel caso il salvataggio PUÒ essere arrivato lo stesso.
const TEMPO_MASSIMO_SALVATAGGIO = 30000;
const CODICI_SERVER_GIU = ["PGRST000", "PGRST001", "PGRST002", "PGRST003", "57P01", "57P02", "57P03", "08000", "08001", "08003", "08004", "08006", "53300"];
function serverNonRaggiungibile(error, status) {
  if (!error) return false;
  if (CODICI_SERVER_GIU.includes(error.code)) return true;
  if ([0, 502, 503, 504].includes(status) && !error.code) return true;
  return /Failed to fetch|NetworkError|Load failed|fetch failed|AbortError|aborted|ERR_CONNECTION|terminating connection/i.test(String(error.message || error));
}
function messaggioServerNonRisponde(cosa = "il movimento") {
  return `Il server non risponde: prima di riprovare controlla l'elenco per verificare se ${cosa} è già stato registrato.`;
}
// Codice unico di un invio (uuid): lo stesso salvataggio ripetuto non viene registrato due volte (database/70)
function nuovoCodiceInvio() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
async function rpcConTempo(db, nome, args, { ms = TEMPO_MASSIMO_SALVATAGGIO, cosa } = {}) {
  const ctl = new AbortController();
  let scaduto = false;
  const timer = setTimeout(() => { scaduto = true; ctl.abort(); }, ms);
  let res;
  try { res = await db.rpc(nome, args).abortSignal(ctl.signal); }
  catch (e) { res = { data: null, error: e, status: 0 }; }
  finally { clearTimeout(timer); }
  if (res.error && (scaduto || serverNonRaggiungibile(res.error, res.status)))
    res = { data: null, status: res.status, error: Object.assign(new Error(messaggioServerNonRisponde(cosa)), { code: "SERVER_NON_RISPONDE", originale: res.error }) };
  return res;
}

function avviso(testo, errore) {
  errore = !!errore || ERRORE_NEL_TESTO.test(String(testo));
  let t = document.querySelector(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; t.addEventListener("click", () => t.classList.remove("show")); document.body.appendChild(t); }
  t.textContent = testo;
  t.classList.toggle("errore", errore);
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("show"), errore ? Math.max(10000, String(testo).length * 90) : 2200);
}

(function costruisciLayout() {
  const pagina = document.body.dataset.page;
  const contenuto = document.querySelector("main.content");

  // Sede senza vendite (es. Magazzino Centrale): niente voce nel menu, e aprendo le pagine delle vendite si torna alla Dashboard
  const senzaVendite = typeof SEDI_SENZA_VENDITE !== "undefined" && leggiSede() && SEDI_SENZA_VENDITE.includes(trovaSede(leggiSede()).nome);
  if (senzaVendite && pagina === "vendite-giornaliere") {
    try { sessionStorage.setItem("avvisoDopo", `${trovaSede(leggiSede()).nome} non fa vendite giornaliere (né negozio né e-commerce): si fanno dalle altre sedi`); } catch (e) {}
    location.replace("dashboard.html");
    return;
  }
  try { const dopo = sessionStorage.getItem("avvisoDopo"); if (dopo) { sessionStorage.removeItem("avvisoDopo"); setTimeout(() => avviso(dopo), 700); } } catch (e) {}
  // ---------- Menu laterale ----------
  const voceHtml = v => senzaVendite && v.page === "vendite-giornaliere" ? "" : v.page
    ? `<a href="${v.page}.html"${v.page === pagina ? ' class="active"' : ""}${v.soloAmministratori ? " data-solo-amministratori hidden" : ""}>${v.label}</a>`
    : v.futuro
      ? `<a href="#" class="futuro" data-motivo="${v.futuro}" title="${v.futuro}">${v.label}<span class="tag-futuro">in futuro</span></a>`
      : `<a href="#" class="todo">${v.label}</a>`;

  const navHtml = MENU.map(m => {
    const aperta = m.gruppi && m.gruppi.some(g => g.voci.some(v => v.page === pagina));
    if (!m.gruppi) {
      return `<div class="nav-item"><a class="nav-link${m.page === pagina ? " active" : ""}" href="${m.page}.html" title="${m.label}">
        ${svg(ICONE[m.id])}<span class="label">${m.label}</span></a></div>`;
    }
    return `<div class="nav-item${aperta ? " open" : ""}">
      <button class="nav-link" title="${m.label}">
        ${svg(ICONE[m.id])}<span class="label">${m.label}</span>${svg('<path d="M6 9l6 6 6-6"/>', "chev")}
      </button>
      <div class="submenu">${m.gruppi.map(g =>
        (g.titolo ? `<div class="sub-group">${g.titolo}</div>` : "") + g.voci.map(voceHtml).join("")).join("")}
      </div>
    </div>`;
  }).join("");

  const sidebar = document.createElement("aside");
  sidebar.className = "sidebar";
  sidebar.innerHTML = `
    <div class="brand">
      <div class="brand-logo">${svg('<path d="M3 9l9-5 9 5v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M7 20v-7h10v7"/><path d="M7 16h10"/>').replace('class="ico"', 'width="20" height="20"')}</div>
      <span class="brand-name">Gestione Magazzino</span>
      <button class="collapse-btn" title="Riduci menu">«</button>
    </div>
    <nav class="nav">${navHtml}</nav>
    <div class="side-foot">Prototipo v0.3</div>`;

  const overlay = document.createElement("div");
  overlay.className = "overlay";

  // ---------- Barra in alto ----------
  const pronte = { elenco: AZIONI_ELENCO, anagrafica: AZIONI_ANAGRAFICA }[document.body.dataset.top];
  const extra = pronte ? { innerHTML: pronte } : document.getElementById("top-actions");
  const topbar = document.createElement("header");
  topbar.className = "topbar";
  topbar.innerHTML = `
    <button class="menu-btn" aria-label="Apri menu">${svg('<path d="M4 6h16M4 12h16M4 18h16"/>').replace('class="ico"', 'width="20" height="20"')}</button>
    <div class="sede-wrap">
      <button class="sede" title="Cambia sede">
        ${svg('<path d="M3 9l1-5h16l1 5"/><path d="M4 9v11h16V9"/><path d="M9 20v-6h6v6"/>').replace('class="ico"', 'width="16" height="16" style="flex:none"')}
        <span id="sedeName"></span>
        ${svg('<path d="M6 9l6 6 6-6"/>', "chev").replace('class="chev"', 'class="chev" width="14" height="14"')}
      </button>
      <div class="sedi-menu">
        <input class="sedi-search" type="search" placeholder="Cerca sede…">
        <div class="sedi-grid"></div>
      </div>
    </div>
    <div class="top-actions">${extra ? extra.innerHTML : ""}</div>
    <span class="spacer"></span>
    <div class="user">
      <button class="user-btn"><span class="avatar" id="utenteIniziali">··</span><span class="user-name" id="utenteNome"></span></button>
      <div class="user-menu">
        <a href="#" class="todo">Profilo</a>
        <a href="#" data-azione="cambia-sede">Cambia sede</a>
        <a href="#" data-azione="password">Imposta password</a>
        <a href="login.html" data-azione="esci">Esci</a>
      </div>
    </div>`;

  const main = document.createElement("div");
  main.className = "main";
  contenuto.parentNode.insertBefore(main, contenuto);
  main.appendChild(topbar);
  main.appendChild(contenuto);
  document.body.prepend(overlay);
  document.body.prepend(sidebar);

  // ---------- Finestra di scelta sede all'ingresso ----------
  const scelta = document.createElement("div");
  scelta.className = "modal-bg";
  scelta.innerHTML = `
    <div class="modal" role="dialog" aria-label="Scelta sede">
      <h2>Da quale sede lavori oggi?</h2>
      <p>Potrai cambiarla in qualsiasi momento dal tasto colorato in alto.</p>
      <input class="sedi-search" type="search" placeholder="Cerca sede…">
      <div class="sedi-grid"></div>
    </div>`;
  document.body.appendChild(scelta);

  // ---------- Voci del menu: si aprono nella stessa scheda del browser ----------
  // Se però si sta creando o modificando qualcosa (pagina "in modifica", es. un ordine non ancora salvato) si chiede:
  // aprire la voce in una scheda nuova (il lavoro resta com'è), andarci lasciando perdere le modifiche, oppure restare.
  const chiedi = document.createElement("div");
  chiedi.className = "modal-bg";
  chiedi.innerHTML = `
    <div class="modal" role="dialog" aria-label="Lavoro non salvato" style="width:min(520px,100%)">
      <h2>Stai lavorando su questa scheda</h2>
      <p>Ci sono modifiche non ancora salvate. Come vuoi aprire <b id="chiediDove"></b>?</p>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button class="btn btn-primary" data-scelta="nuova">↗ Aprila in una scheda nuova (questo lavoro resta qui com'è)</button>
        <button class="btn btn-light" data-scelta="vai">Vai lì e lascia perdere le modifiche non salvate</button>
        <button class="btn btn-light" data-scelta="resta">Resta qui</button>
      </div>
    </div>`;
  document.body.appendChild(chiedi);
  let dove = null;
  sidebar.addEventListener("click", e => {
    const a = e.target.closest("a[href]");
    const href = a && a.getAttribute("href");
    if (!href || href === "#" || a.classList.contains("todo") || a.classList.contains("futuro")) return;
    if (!document.body.classList.contains("in-modifica") || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    dove = href;
    chiedi.querySelector("#chiediDove").textContent = a.textContent.trim();
    chiedi.classList.add("show");
    chiedi.querySelector('[data-scelta="nuova"]').focus();
  });
  chiedi.addEventListener("click", e => {
    const b = e.target.closest("[data-scelta]");
    if (!b && e.target !== chiedi) return;
    chiedi.classList.remove("show");
    const scelta = b ? b.dataset.scelta : "resta";
    if (scelta === "nuova") window.open(dove, "_blank");
    if (scelta === "vai") { ultimoSalva = Date.now(); location.href = dove; }   // niente seconda domanda del browser
  });

  // Uscendo (chiudendo la scheda, tornando indietro) da una scheda in modifica il browser chiede conferma.
  // Non dopo Salva / Annulla: lì la pagina si sposta da sola.
  let ultimoSalva = 0;
  document.addEventListener("click", e => { if (e.target.closest("#btnSalva, #btnSalvaChiudi, #btnAnnulla")) ultimoSalva = Date.now(); }, true);
  window.addEventListener("beforeunload", e => {
    if (!document.body.classList.contains("in-modifica") || Date.now() - ultimoSalva < 20000) return;
    e.preventDefault();
    e.returnValue = "";
  });

  // ---------- Comportamento menu ----------
  sidebar.querySelectorAll(".nav-item").forEach(item => {
    const btn = item.querySelector("button.nav-link");
    if (btn) btn.addEventListener("click", () => {
      document.body.classList.remove("mini");
      item.classList.toggle("open");
    });
  });
  sidebar.querySelector(".collapse-btn").onclick = () => document.body.classList.toggle("mini");
  topbar.querySelector(".menu-btn").onclick = () => document.body.classList.add("side-open");
  overlay.onclick = () => document.body.classList.remove("side-open");
  document.addEventListener("click", e => {
    const todo = e.target.closest("a.todo");
    if (todo) { e.preventDefault(); avviso(`"${todo.textContent.trim()}" è ancora da costruire`); }
    const futuro = e.target.closest("a.futuro");
    if (futuro) { e.preventDefault(); avviso(futuro.dataset.motivo); }
  });

  const user = topbar.querySelector(".user");
  user.querySelector(".user-btn").onclick = e => { e.stopPropagation(); user.classList.toggle("open"); };

  // ---------- Sede attiva ----------
  const sedeWrap = topbar.querySelector(".sede-wrap");
  const sedeBtn = topbar.querySelector(".sede");
  const sediMenu = topbar.querySelector(".sedi-menu");

  const mostraSede = nome => {
    const s = trovaSede(nome);
    document.getElementById("sedeName").textContent = s.nome;
    sedeBtn.style.background = s.colore || "#f1f3f7";
    sedeBtn.style.color = coloreTesto(s.colore);
    return s;
  };
  let sedeAttiva = leggiSede() ? mostraSede(leggiSede()) : null;

  // Menu delle sedi (30/11/2026, chiesto dall'utente): in cima solo la sede in cui si lavora; tutte le altre sotto la freccetta
  // "Altre sedi", divise per gruppo (Negozi CAL, Laboratori e magazzino, Altri punti vendita). Cercando, si aprono da sole.
  // Le sedi non attive (se un giorno ce ne fossero) restano spente e non cliccabili.
  // Permessi per sede (12/12/2026, database/72, Utenti Sito): null = ancora non letti o amministratore (tutte le sedi);
  // altrimenti { lavora: Set di nomi, lettura: Set di nomi }. Le sedi in nessuno dei due non compaiono nel tasto sede.
  let permessiSedi = null;
  const sedeVisibile = s => !permessiSedi || permessiSedi.lavora.has(s.nome) || permessiSedi.lettura.has(s.nome);
  const soloLettura = s => !!permessiSedi && !permessiSedi.lavora.has(s.nome);
  const bottoneSede = s => s.attiva
    ? `<button class="${s.colore ? "" : "plain"}${s === sedeAttiva ? " current" : ""}"
        style="${s.colore ? `background:${s.colore};color:${coloreTesto(s.colore)}` : ""}"
        data-nome="${s.nome}"${soloLettura(s) ? ' title="Solo lettura: puoi guardare, non salvare"' : ""}>${soloLettura(s) ? "👁 " : ""}${s.nome}</button>`
    : `<span class="sede-spenta" title="Non ancora attiva: si accende quando la sede inizia a usare il gestionale">
        <i style="background:${s.colore || "#dfe4ec"}"></i>${s.nome}</span>`;
  const disegnaSedi = (grid, filtro) => {
    const f = (filtro || "").toLowerCase();
    const trova = s => s.nome.toLowerCase().includes(f);
    const corrente = sedeAttiva && trova(sedeAttiva) && sedeVisibile(sedeAttiva) ? sedeAttiva : null;
    const altre = SEDI.filter(s => s !== sedeAttiva && trova(s) && sedeVisibile(s));
    const perGruppo = GRUPPI_SEDI.map(g => {
      const lista = altre.filter(s => s.gruppo === g);
      return lista.length ? `<div class="sedi-sottogruppo">${g}</div>` + lista.map(bottoneSede).join("") : "";
    }).join("");
    // senza una sede di lavoro (prima scelta all'ingresso) si vedono subito tutte
    const html = (corrente ? `<div class="sedi-gruppo">Sede di lavoro</div>` + bottoneSede(corrente) : "") +
      (perGruppo ? (sedeAttiva ? `<details class="sedi-spente"${f ? " open" : ""}><summary>Altre sedi (${altre.length})</summary><div class="sedi-grid">${perGruppo}</div></details>`
        : `<div class="sedi-grid" style="grid-column:1/-1">${perGruppo}</div>`) : "");
    grid.innerHTML = html || '<p class="empty">Nessuna sede trovata.</p>';
  };

  // Le pagine leggono la sede di lavoro quando si aprono (movimenti, giacenze, fornitori…): se la si cambia,
  // si va alla Dashboard della sede nuova. Prima un movimento aperto restava sulla sede vecchia e scaricava da lì.
  const sedeDellaPagina = trovaSede(leggiSede()).nome;
  const scegli = e => {
    const b = e.target.closest("button[data-nome]");
    if (!b) return;
    const cambia = trovaSede(b.dataset.nome).nome !== sedeDellaPagina;
    if (cambia && document.body.classList.contains("in-modifica")
        && !confirm(`Stai modificando una scheda di ${sedeDellaPagina}.\nCambiando sede la pagina si ricarica e le modifiche non salvate si perdono.\n\nCambiare sede lo stesso?`)) {
      sedeWrap.classList.remove("open");
      return;
    }
    salvaSede(b.dataset.nome);
    sedeAttiva = mostraSede(b.dataset.nome);
    sedeWrap.classList.remove("open");
    scelta.classList.remove("show");
    document.dispatchEvent(new CustomEvent("sede-cambiata", { detail: sedeAttiva }));
    const fatto = registra("Scelta sede", sedeAttiva.nome);
    if (cambia) {
      ultimoSalva = Date.now();   // niente seconda domanda del browser: l'utente ha già confermato
      document.documentElement.style.opacity = "0.5";
      // Cambiare sede è come entrare in quella sede da capo: si parte sempre dalla sua Dashboard,
      // senza riaprire la scheda della sede di prima (es. un ordine di CAL SMM Roma). Ogni scheda del browser tiene la sua sede.
      Promise.race([fatto, new Promise(r => setTimeout(r, 1200))]).then(() => location.replace("dashboard.html"));
    }
  };

  [sediMenu, scelta].forEach(box => {
    const grid = box.querySelector(".sedi-grid");
    const cerca = box.querySelector(".sedi-search");
    grid.onclick = scegli;
    cerca.oninput = () => disegnaSedi(grid, cerca.value);
  });

  const apriTendina = () => {
    sedeWrap.classList.add("open");
    const cerca = sediMenu.querySelector(".sedi-search");
    cerca.value = "";
    disegnaSedi(sediMenu.querySelector(".sedi-grid"));
    cerca.focus();
  };
  sedeBtn.onclick = e => {
    e.stopPropagation();
    if (sedeWrap.classList.contains("open")) sedeWrap.classList.remove("open"); else apriTendina();
  };
  sediMenu.onclick = e => e.stopPropagation();
  user.querySelector('[data-azione="cambia-sede"]').onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    user.classList.remove("open");
    apriTendina();
  };

  document.addEventListener("click", () => { sedeWrap.classList.remove("open"); user.classList.remove("open"); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") sedeWrap.classList.remove("open"); });

  // Il login è uguale per tutti: se la sede non è ancora scelta la si chiede subito
  if (!sedeAttiva) {
    disegnaSedi(scelta.querySelector(".sedi-grid"));
    scelta.classList.add("show");
  }

  // Legge da Utenti Sito le sedi dell'utente: tasto sede solo con le sue sedi, avviso "Solo lettura" nella sede in cui non lavora.
  // Il blocco vero è nel database (database/72): qui è solo per non far perdere tempo a chi non può salvare.
  async function applicaPermessiSedi(db, email) {
    try {
      const [{ data: io, error }, { data: sediDb }] = await Promise.all([
        db.from("utenti_autorizzati").select("ruoli, sedi, sedi_lettura").ilike("email", email.replace(/([%_\\])/g, "\\$1")).maybeSingle(),
        db.from("sedi").select("id, nome")]);
      if (error || !io || (io.ruoli || []).includes("amministratore")) return;   // senza il 72 (colonna mancante) resta tutto come prima
      const nome = new Map((sediDb || []).map(s => [s.id, s.nome]));
      const lavora = new Set((io.sedi || []).map(id => nome.get(id)).filter(Boolean));
      const lettura = new Set((io.sedi_lettura || []).map(id => nome.get(id)).filter(Boolean));
      if (!lavora.size && !lettura.size) SEDI.forEach(s => lettura.add(s.nome));   // nessuna sede assegnata: guarda tutto, non salva niente
      permessiSedi = { lavora, lettura };
      window.SEDE_SOLO_LETTURA = !!sedeAttiva && soloLettura(sedeAttiva);
      if (sedeAttiva && !sedeVisibile(sedeAttiva)) {
        // sede non sua (scelta prima che l'amministratore cambiasse i permessi): si sceglie un'altra sede
        sedeAttiva = null;
        disegnaSedi(scelta.querySelector(".sedi-grid"));
        scelta.classList.add("show");
        return;
      }
      if (!sedeAttiva) disegnaSedi(scelta.querySelector(".sedi-grid"));
      if (window.SEDE_SOLO_LETTURA) {
        document.body.classList.add("sede-solo-lettura");
        contenuto.insertAdjacentHTML("afterbegin", `<div class="avviso-accesso avviso-solo-lettura" id="avvisoSoloLettura">👁 <b>${sedeAttiva.nome}: solo lettura.</b>
          Puoi guardare i dati di questa sede ma non salvare movimenti o modifiche. Per lavorare scegli una tua sede dal tasto in alto
          oppure chiedi all'amministratore (Utenti Sito).</div>`);
      }
    } catch (e) { /* senza permessi letti resta tutto come prima: il database blocca comunque */ }
  }

  // ---------- Accesso e database ----------
  // Ogni pagina interna richiede l'accesso: senza, si torna al login.
  // Le pagine che leggono dati usano:  dbPronto.then(db => db.from("articoli")…)
  document.documentElement.style.visibility = "hidden";
  window.dbPronto = (async () => {
    try {
      const db = await apriDb();
      const { data: { session } } = await db.auth.getSession();
      if (!session) {
        location.replace("login.html");
        return new Promise(() => {});   // la pagina non continua: si sta andando al login
      }
      const email = session.user.email || "";
      const nome = email.split("@")[0].replace(/[._-]+/g, " ");
      document.getElementById("utenteNome").textContent = nome;
      document.getElementById("utenteIniziali").textContent =
        nome.split(" ").filter(Boolean).map(p => p[0]).join("").slice(0, 2).toUpperCase() || "?";
      user.querySelector('[data-azione="esci"]').onclick = async e => {
        e.preventDefault();
        await registra("Uscita");
        await db.auth.signOut();
        location.replace("login.html");
      };
      user.querySelector('[data-azione="password"]').onclick = e => {
        e.preventDefault();
        user.classList.remove("open");
        apriImpostaPassword(db, email);
      };
      // Entrato ma non in "utenti_autorizzati": non vedrà nessun dato
      const { data: autorizzato } = await db.rpc("e_autorizzato");
      if (!autorizzato) {
        contenuto.insertAdjacentHTML("afterbegin", `<div class="avviso-accesso">⛔ L'indirizzo <b>${email}</b> non è tra gli utenti autorizzati:
          chiedi all'amministratore di aggiungerlo. Finché non è autorizzato, il gestionale non mostra nessun dato.</div>`);
      }
      if (autorizzato) await applicaPermessiSedi(db, email);
      // Utenti Sito: voce del menu solo per gli amministratori (12/12/2026, chiesto dall'utente)
      const { data: admin } = autorizzato ? await db.rpc("e_amministratore") : { data: false };
      window.SONO_AMMINISTRATORE = !!admin;
      if (admin) document.querySelectorAll("[data-solo-amministratori]").forEach(a => { a.hidden = false; });
      // Accesso nuovo (non una semplice pagina aperta): si annota una volta sola per ogni login
      const chiave = "accessoRegistrato:" + session.user.id;
      try {
        if (session.user.last_sign_in_at && localStorage.getItem(chiave) !== session.user.last_sign_in_at) {
          localStorage.setItem(chiave, session.user.last_sign_in_at);
          clientDb = db;
          registra("Accesso", session.user.app_metadata && session.user.app_metadata.provider === "email" ? "con email" : "");
        }
      } catch (e) {}
      return db;
    } catch (err) {
      contenuto.insertAdjacentHTML("afterbegin", `<div class="avviso-accesso">⚠️ Collegamento al database non riuscito (${err.message}). Controlla la connessione e ricarica la pagina.</div>`);
      return null;
    } finally {
      document.documentElement.style.visibility = "";
    }
  })();

})();

// Id di un record vero del database (fornitore, cliente, articolo…) e non di uno di esempio:
// è una sigla di 36 caratteri (uuid), quelli di esempio sono solo numeri
function idDb(v) {
  const s = String(v ?? "").trim();
  return /^[0-9a-f-]{36}$/i.test(s);
}

// Libreria Supabase (dal CDN) e configurazione del progetto, caricate solo quando servono.
// Sono funzioni (non costanti) perché il blocco qui sopra le usa prima che il file sia letto tutto.
function caricaScript(src) {
  return new Promise((ok, ko) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = () => ko(new Error("impossibile caricare " + src));
    document.head.appendChild(s);
  });
}
// Finestra "Imposta password": chi è entrato (anche con il link via email) sceglie la password per le volte dopo
function apriImpostaPassword(db, email) {
  let finestra = document.getElementById("finestraPassword");
  if (!finestra) {
    finestra = document.createElement("div");
    finestra.id = "finestraPassword";
    finestra.className = "modal-bg";
    finestra.innerHTML = `
      <form class="modal" role="dialog" aria-label="Imposta password" style="width:min(420px,100%)">
        <h2>Imposta la tua password</h2>
        <p>Dalla prossima volta entrerai con la tua email e questa password.</p>
        <div class="f" style="margin-bottom:10px"><label for="pw1">Nuova password (almeno 8 caratteri)</label><input id="pw1" type="password" autocomplete="new-password" minlength="8" required></div>
        <div class="f"><label for="pw2">Ripeti la password</label><input id="pw2" type="password" autocomplete="new-password" minlength="8" required></div>
        <p id="pwEsito" style="margin:10px 0 0" hidden></p>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px">
          <button type="button" class="btn btn-ghost" id="pwAnnulla">Annulla</button>
          <button type="submit" class="btn btn-primary" id="pwSalva">Salva password</button>
        </div>
      </form>`;
    document.body.appendChild(finestra);
    finestra.querySelector("#pwAnnulla").onclick = () => finestra.classList.remove("show");
    finestra.querySelector("form").onsubmit = async ev => {
      ev.preventDefault();
      const p1 = finestra.querySelector("#pw1").value, p2 = finestra.querySelector("#pw2").value;
      const esito = finestra.querySelector("#pwEsito");
      const mostra = (t, ok) => { esito.hidden = false; esito.style.color = ok ? "var(--ok)" : "var(--ko)"; esito.textContent = t; };
      if (p1.length < 8) return mostra("La password deve avere almeno 8 caratteri.");
      if (p1 !== p2) return mostra("Le due password non sono uguali.");
      finestra.querySelector("#pwSalva").disabled = true;
      const { error } = await db.auth.updateUser({ password: p1 });
      finestra.querySelector("#pwSalva").disabled = false;
      if (error) return mostra("Non salvata: " + error.message);
      mostra(`Fatto! Da ora entri con ${email} e questa password.`, true);
      setTimeout(() => finestra.classList.remove("show"), 1800);
    };
  }
  finestra.querySelector("form").reset();
  finestra.querySelector("#pwEsito").hidden = true;
  finestra.classList.add("show");
  finestra.querySelector("#pw1").focus();
}

// ---------- Registro delle attività (tabella registro_attivita, database/24-registro-attivita.sql) ----------
// Le modifiche ai dati le annota il database da solo; qui si annotano accessi, uscite, cambi di sede, stampe ed Excel.
// La mail la mette il database (quella con cui si è entrati). Se il registro non c'è ancora, non succede niente.
function dispositivo() {
  const u = navigator.userAgent;
  const browser = /Edg\//.test(u) ? "Edge" : /Chrome\//.test(u) ? "Chrome" : /Firefox\//.test(u) ? "Firefox" : /Safari\//.test(u) ? "Safari" : "Browser";
  const sistema = /Windows/.test(u) ? "Windows" : /Android/.test(u) ? "Android" : /iPhone|iPad/.test(u) ? "iPhone/iPad" : /Mac OS/.test(u) ? "Mac" : /Linux/.test(u) ? "Linux" : "";
  return [browser, sistema].filter(Boolean).join(" · ");
}
async function registra(attivita, dettagli = "", extra = {}) {
  try {
    const db = clientDb || (window.dbPronto && await window.dbPronto);
    if (!db) return;
    const { data: { session } } = await db.auth.getSession();
    if (!session) return;
    await db.from("registro_attivita").insert({
      email: session.user.email, sede: leggiSede() ? trovaSede(leggiSede()).nome : null,
      attivita, dettagli: String(dettagli || "").slice(0, 500) || null, dispositivo: dispositivo(), ...extra
    });
  } catch (e) { /* il registro non deve mai bloccare il lavoro */ }
}

// ---------- Fornitori della sede di lavoro (tabella fornitori_sedi, database/23-fornitori-per-sede.sql) ----------
// Come nel gestionale attuale ogni sede ha il suo elenco di fornitori (l'anagrafica è una sola).
// idSedeLavoroDb: id della sede di lavoro nel database. idFornitoriSedeDb: Set degli id dei fornitori della sede,
// oppure null se la tabella non c'è ancora o la sede non ha ancora nessun fornitore (allora si vedono tutti).
async function idSedeLavoroDb(db) {
  const nome = trovaSede(leggiSede()).nome;
  const { data } = await db.from("sedi").select("id").eq("nome", nome).maybeSingle();
  return data ? data.id : null;
}
async function idFornitoriSedeDb(db, sedeId) {
  sedeId = sedeId || await idSedeLavoroDb(db);
  if (!sedeId) return null;
  const ids = new Set();
  for (let da = 0; ; da += 1000) {
    const { data, error } = await db.from("fornitori_sedi").select("fornitore_id").eq("sede_id", sedeId).range(da, da + 999);
    if (error) return null;
    data.forEach(r => ids.add(r.fornitore_id));
    if (data.length < 1000) break;
  }
  return ids.size ? ids : null;
}
// Tiene solo i fornitori della sede (più quelli in "tenere", es. il fornitore già scelto in un documento vecchio)
async function soloFornitoriSede(db, lista, tenere = []) {
  const ids = await idFornitoriSedeDb(db);
  if (!ids) return lista;
  const resta = new Set(tenere.filter(Boolean));
  return lista.filter(f => ids.has(f.id) || resta.has(f.id));
}

var clientDb = null;   // "var": esiste già quando il blocco qui sopra chiama apriDb()
async function apriDb() {
  if (clientDb) return clientDb;
  if (!window.supabase) await caricaScript("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js");
  if (typeof SUPABASE_URL === "undefined") await caricaScript("js/supabase-config.js");
  clientDb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  return clientDb;
}

// Formato euro con punto delle migliaia anche sotto i 10.000
const euro = n => n.toLocaleString("it-IT", { style: "currency", currency: "EUR", useGrouping: "always" });
const numero = n => n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" });
// Tasto Excel degli elenchi: carica js/excel.js solo quando serve e scarica un vero file .xlsx (righe[0] = intestazioni)
async function esportaExcel(nome, foglio, righe, opzioni) {
  if (typeof tabellaExcel !== "function") await caricaScript("js/excel.js?v=20261205b");
  tabellaExcel(nome, foglio, righe, opzioni);
}
