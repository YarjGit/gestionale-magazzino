// Collegamento del prototipo a ERPNext (API REST ufficiali, nessun file di ERPNext toccato).
// Attivo solo quando le pagine si aprono da http://localhost:8081 (strumenti/erpnext/server-erpnext.py),
// che passa le richieste /api/... a ERPNext: ognuno entra con il suo utente ERPNext, nessuna chiave nelle pagine.
// Altrove (sito online, localhost:8080) il prototipo resta su Supabase come prima.

// Pagine collegate a ERPNext: tutte (js/erpnext-db.js fa da "Supabase" sopra ERPNext). Avanzamento delle prove: COLLAUDO-ERPNEXT.md
const PAGINE_ERPNEXT = null;
const AZIENDA_ERP = "Apostolato Liturgico";
// Aliquote IVA di ERPNext (Item Tax Template) → percentuale del prototipo
const IVA_ERP = { "Italy VAT 22% - AL": 22, "Italy VAT 10% - AL": 10, "Italy VAT 4% - AL": 4, "IVA 0% - AL": 0 };

const ERP = (() => {
  let csrf = null;

  // Messaggio leggibile da una risposta di errore di ERPNext
  function messaggio(dati, testo, stato) {
    try {
      if (dati && dati._server_messages)
        return JSON.parse(dati._server_messages).map(m => { try { return JSON.parse(m).message; } catch (e) { return m; } })
          .join(" · ").replace(/<[^>]+>/g, "");
    } catch (e) {}
    if (dati && dati.message && typeof dati.message === "string") return dati.message;
    if (dati && dati.exception) return String(dati.exception).split(":").slice(1).join(":").trim() || dati.exception;
    return `errore ${stato}${testo ? ": " + testo.slice(0, 200) : ""}`;
  }

  async function prendiCsrf() {
    // la pagina /app contiene il codice anti-falsificazione della sessione (serve per salvare)
    const html = await fetch("/app", { credentials: "same-origin" }).then(r => r.text()).catch(() => "");
    const m = html.match(/csrf_token\s*[=:]\s*["']([^"']+)["']/);
    csrf = m ? m[1] : null;
  }

  async function richiesta(metodo, url, corpo, riprova = true) {
    const h = { Accept: "application/json" };
    if (corpo !== undefined) h["Content-Type"] = "application/json";
    if (csrf && metodo !== "GET") h["X-Frappe-CSRF-Token"] = csrf;
    const r = await fetch(url, { method: metodo, headers: h, credentials: "same-origin",
      body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const testo = await r.text();
    let dati = null;
    try { dati = testo ? JSON.parse(testo) : {}; } catch (e) {}
    if (!r.ok) {
      if (riprova && metodo !== "GET" && dati && /CSRFTokenError/.test(dati.exc_type || dati.exception || "")) {
        await prendiCsrf();
        return richiesta(metodo, url, corpo, false);
      }
      const err = new Error(messaggio(dati, testo, r.status));
      err.stato = r.status;
      err.tipo = dati && (dati.exc_type || "");
      throw err;
    }
    return dati || {};
  }

  const q = s => encodeURIComponent(s);
  const parametri = o => Object.entries(o).filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${q(k)}=${q(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

  return {
    erpnext: true,
    async login(usr, pwd) { await richiesta("POST", "/api/method/login", { usr, pwd }); csrf = null; },
    async logout() { try { await richiesta("POST", "/api/method/logout", {}); } catch (e) {} },
    // Utente entrato (la sua email) o null
    async utente() {
      try {
        const m = (await richiesta("GET", "/api/method/frappe.auth.get_logged_user")).message;
        return m && m !== "Guest" ? m : null;
      } catch (e) {
        if (e.stato === 401 || e.stato === 403) return null;
        throw e;
      }
    },
    // Elenco di documenti (anche righe di tabelle: parent = tipo del documento padre). limite 0 = tutti
    async lista(doctype, campi = ["name"], filtri = [], { ordine, limite = 0, parent } = {}) {
      const p = parametri({ doctype, fields: campi, filters: filtri, order_by: ordine, limit_page_length: limite, parent });
      // elenchi lunghi di filtri (es. molti codici): la richiesta va nel corpo, non nell'indirizzo
      if (p.length > 1800) return (await richiesta("POST", "/api/method/frappe.client.get_list",
        { doctype, fields: campi, filters: filtri, order_by: ordine, limit_page_length: limite, parent })).message || [];
      return (await richiesta("GET", "/api/method/frappe.client.get_list?" + p)).message || [];
    },
    async get(doctype, nome) {
      try { return (await richiesta("GET", `/api/resource/${q(doctype)}/${q(nome)}`)).data; }
      catch (e) { if (e.stato === 404) return null; throw e; }
    },
    async crea(doc) { return (await richiesta("POST", `/api/resource/${q(doc.doctype)}`, doc)).data; },
    async cancella(doctype, nome) { await richiesta("DELETE", `/api/resource/${q(doctype)}/${q(nome)}`); },
    async aggiorna(doctype, nome, campi) { return (await richiesta("PUT", `/api/resource/${q(doctype)}/${q(nome)}`, campi)).data; },
    async chiama(metodo, params = {}, { get = false } = {}) {
      const d = get ? await richiesta("GET", `/api/method/${metodo}?` + parametri(params))
        : await richiesta("POST", `/api/method/${metodo}`, params);
      return d.message;
    },
    // Le pagine non ancora collegate chiamano db.from(...) di Supabase: errore chiaro invece di dati sbagliati
    from() { throw new Error("questa pagina non è ancora collegata a ERPNext"); },
    rpc() { throw new Error("questa pagina non è ancora collegata a ERPNext"); }
  };
})();

// ---------- Sedi: id del gestionale ("cal-smm-roma") ↔ magazzino di ERPNext ("CAL SMM Roma - AL") ----------
let _sediErp = null;
async function sediErp() {
  if (!_sediErp) {
    const righe = await ERP.lista("Warehouse", ["name", "cal_sede_id"], [["cal_sede_id", "is", "set"]]);
    _sediErp = { magazzino: new Map(righe.map(r => [r.cal_sede_id, r.name])), id: new Map(righe.map(r => [r.name, r.cal_sede_id])) };
  }
  return _sediErp;
}
async function magazzinoErp(sedeId) {
  const m = (await sediErp()).magazzino.get(sedeId);
  if (!m) throw new Error(`la sede "${sedeId}" non ha un magazzino in ERPNext`);
  return m;
}
const sedeIdDaNomeErp = async nome => (await sediErp()).id.get(`${nome} - AL`) || null;

// ---------- Articoli ----------
// Giacenza di una sede: Map codice articolo → pezzi (dai saldi di ERPNext, "Bin")
async function giacenzeDaErp(sedeId) {
  const righe = await ERP.lista("Bin", ["item_code", "actual_qty"], [["warehouse", "=", await magazzinoErp(sedeId)]]);
  return new Map(righe.map(r => [r.item_code, +r.actual_qty]));
}
// Tutti gli articoli attivi nella forma di ARTICOLI del prototipo (js/dati-articoli.js: articoloDalDb).
// L'id dell'articolo è il suo codice ERPNext. Barcode mostrato: quello della sede, poi gli altri dell'articolo,
// infine quello in comune con altri articoli (la pistola fa scegliere dalla lista, come prima).
async function articoliDaErp(sedeId) {
  const [items, barcode, predefiniti, tasse, giac] = await Promise.all([
    ERP.lista("Item", ["name", "item_name", "cal_costo_netto", "cal_prezzo_vendita_ivato", "cal_sconto", "cal_anno_listino",
      "cal_scorta_minima", "cal_fornitore_dedotto", "cal_barcode_condiviso"], [["disabled", "=", 0]], { ordine: "name asc" }),
    ERP.lista("Item Barcode", ["parent", "barcode", "cal_sede"], [], { parent: "Item" }),
    ERP.lista("Item Default", ["parent", "default_supplier"], [["company", "=", AZIENDA_ERP]], { parent: "Item" }),
    ERP.lista("Item Tax", ["parent", "item_tax_template"], [], { parent: "Item" }),
    giacenzeDaErp(sedeId)
  ]);
  const magazzino = await magazzinoErp(sedeId);
  const bc = new Map(), forn = new Map(), iva = new Map();
  barcode.forEach(b => { const l = bc.get(b.parent) || []; l.push(b); bc.set(b.parent, l); });
  predefiniti.forEach(d => forn.set(d.parent, d.default_supplier || null));
  tasse.forEach(t => { if (!iva.has(t.parent)) iva.set(t.parent, IVA_ERP[t.item_tax_template] ?? 22); });
  return items.map(a => {
    const propri = (bc.get(a.name) || []).sort((x, y) => (y.cal_sede === magazzino) - (x.cal_sede === magazzino));
    const tutti = propri.map(b => b.barcode).concat(a.cal_barcode_condiviso ? [a.cal_barcode_condiviso] : []);
    return {
      id: a.name, codice: a.name, descr: a.item_name, barcode: tutti[0] || "", altriBarcode: tutti.slice(1),
      costo: +a.cal_costo_netto || 0, prezzo: +a.cal_prezzo_vendita_ivato || 0, giac: giac.get(a.name) ?? 0,
      sconto: +a.cal_sconto || 0, forn: forn.get(a.name) || null, fornDedotto: !!a.cal_fornitore_dedotto, prov: "",
      iva: iva.has(a.name) ? iva.get(a.name) : 22, importato: false, anno: a.cal_anno_listino || "", scorta: +a.cal_scorta_minima || 0
    };
  });
}

// ---------- Fornitori ----------
// Nella forma usata dalle pagine: { id, codice, ragione_sociale } (id = nome del fornitore in ERPNext)
async function fornitoriDaErp() {
  const righe = await ERP.lista("Supplier", ["name", "cal_codice", "supplier_name"], [["disabled", "=", 0]], { ordine: "supplier_name asc" });
  return righe.map(f => ({ id: f.name, codice: f.cal_codice || "", ragione_sociale: f.supplier_name }));
}
// Fornitori usati da una sede (tabella "Sede Fornitore CAL" dentro il fornitore): Set dei nomi, o null se nessuno
async function idFornitoriSedeErp(sedeId) {
  const righe = await ERP.lista("Sede Fornitore CAL", ["parent"], [["sede", "=", await magazzinoErp(sedeId)]], { parent: "Supplier" });
  return righe.length ? new Set(righe.map(r => r.parent)) : null;
}

// ---------- Registro attività ("Registro Attivita CAL") ----------
const oraLocaleErp = () => {
  const d = new Date(), z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
};
async function registraErp(email, sede, attivita, dettagli, dispositivo, extra = {}) {
  await ERP.crea({ doctype: "Registro Attivita CAL", quando: oraLocaleErp(), email, sede, attivita,
    dettagli: String(dettagli || "").slice(0, 500) || null, dispositivo, ...extra });
}
