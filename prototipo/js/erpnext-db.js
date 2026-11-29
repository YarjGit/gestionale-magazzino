// Il prototipo su ERPNext, senza cambiarne la logica.
// creaDbErp() restituisce un oggetto che si usa come il client di Supabase (db.from("movimenti").select(...).eq(...),
// db.rpc("salva_movimento", ...), db.auth.getSession()), ma legge e scrive in ERPNext con le API REST (js/erpnext.js).
//  - Tabelle del gestionale → DocType di ERPNext: movimenti → "Movimento CAL", movimenti_righe → "Riga Movimento CAL",
//    articoli → Item, fornitori → Supplier, clienti → Customer, sedi → Warehouse, fornitori_sedi → "Sede Fornitore CAL",
//    inevasi_annullati → "Inevasi Annullati CAL", registro_attivita → "Registro Attivita CAL", utenti_autorizzati → "Utente Autorizzato CAL".
//  - Viste giacenze / inevasi / inevasi_fornitori e funzioni salva_movimento, scala_ordine_cliente, ricevi_con_mancanti,
//    conferma_inventario: stesse regole del database Supabase (database/14, 15, 27, 28, 31, 38, 39), rifatte qui.
//  - La merce la muove il magazzino vero di ERPNext: ogni movimento Definitivo/Evaso crea i suoi Stock Entry
//    (entrate nel lotto ARTICOLO-ANNO, uscite dal lotto più vecchio). ERPNext non lascia mai andare sotto zero.

const TRANSITO_ERP = "Merci in transito - AL";
const TIPI_MOV_ERP = [
  ["carico_fornitore", "Carico da Fornitore", 1], ["ordine_fornitore", "Ordine a Fornitore", 0],
  ["trasferimento_da_filiale", "Trasferimento da Filiale", 1], ["reso_da_cliente", "Reso da Cliente", 1],
  ["aumento_giacenza", "Aumento Giacenza", 1], ["altro_carico", "Altro Carico", 1], ["vendite_giornaliere", "Vendite Giornaliere", -1],
  ["scarico_cliente", "Scarico a Cliente", -1], ["ordine_cliente", "Ordine da Cliente", 0], ["reso_a_fornitore", "Reso a Fornitore", -1],
  ["trasferimento_a_filiale", "Trasferimento a Filiale", -1], ["preventivo", "Preventivo", 0], ["diminuzione_giacenza", "Diminuzione Giacenza", -1],
  ["altro_scarico", "Altro Scarico", -1], ["esistenza", "Esistenza (inventario)", 1], ["riallineamento", "Riallineamento giacenza (inventario)", 1],
  ["montaggio", "Montaggio", 1]   // articoli montati: +articolo montato, −pezzi (righe negative)
].map(([codice, nome, segno]) => ({ codice, nome, segno }));
const SEGNO_ERP = Object.fromEntries(TIPI_MOV_ERP.map(t => [t.codice, t.segno]));
const ALIQUOTE_DB_ERP = [
  { codice: "22", descrizione: "Aliquota 22%", aliquota: 22, applicazione: "A", id_vecchio: "iva-22" },
  { codice: "04", descrizione: "Aliquota 4%", aliquota: 4, applicazione: "A", id_vecchio: null },
  { codice: "0", descrizione: "Non assegnata", aliquota: 0, applicazione: "A", id_vecchio: null }
];
const TEMPLATE_IVA_ERP = { "22": "Italy VAT 22% - AL", "04": "Italy VAT 4% - AL", "4": "Italy VAT 4% - AL" };   // il resto: IVA 0%
const CODICE_IVA_ERP = { "Italy VAT 22% - AL": "22", "Italy VAT 10% - AL": "22", "Italy VAT 4% - AL": "04", "IVA 0% - AL": "0" };

// ---------- date: ERPNext "2026-11-29 22:00:00.123456" (ora di Roma) ↔ pagine "2026-11-29T22:00:00.123456" ----------
const daErpDt = v => v ? String(v).replace(" ", "T") : null;
function aErpDt(v) {
  if (!v) return null;
  const s = String(v);
  if (/[zZ]$|[+-]\d\d:?\d\d$/.test(s)) {   // con fuso (es. toISOString()): si porta all'ora locale
    const d = new Date(s), z = (n, k = 2) => String(n).padStart(k, "0");
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}.${z(d.getMilliseconds(), 3)}`;
  }
  return s.replace("T", " ");
}
const oraErp = () => aErpDt(new Date().toISOString());
const versioneErp = v => String(v || "").replace("T", " ").slice(0, 23);
const giornoOra = v => { const d = new Date(String(v).replace(" ", "T")), z = n => String(n).padStart(2, "0"); return `${z(d.getDate())}/${z(d.getMonth() + 1)} ${z(d.getHours())}:${z(d.getMinutes())}`; };
const tondo2 = n => Math.round((+n || 0) * 100) / 100;

function erroreDb(e, codice) {
  const err = new Error(e && e.message ? e.message : String(e));
  if (codice || (e && e.code)) err.code = codice || e.code;
  return err;
}

// ======================================================================== tabelle
// Tabella "documento" di ERPNext con le stesse colonne della tabella Supabase (id = name autoincrement, oppure un campo chiave)
function tabellaDoc(doctype, colonne, { chiave = "id", dt = [], json = [], check = [] } = {}) {
  const t = {
    doctype, colonne, chiave,
    campo: c => c === chiave ? "name" : colonne.includes(c) ? c : null,
    daErp(r) {
      const o = { [chiave]: chiave === "id" ? Number(r.name) : r.name };
      colonne.forEach(c => {
        if (c === chiave) return;
        let v = r[c];
        if (dt.includes(c)) v = daErpDt(v);
        else if (json.includes(c)) { try { v = v ? JSON.parse(v) : []; } catch (e) { v = []; } }
        else if (check.includes(c)) v = !!v;
        o[c] = v === undefined || v === "" ? null : v;
      });
      return o;
    },
    aErp(o) {
      const d = {};
      Object.entries(o).forEach(([c, v]) => {
        if (c === chiave && chiave === "id") return;
        if (!colonne.includes(c)) return;
        d[c] = dt.includes(c) ? aErpDt(v) : json.includes(c) ? JSON.stringify(v || []) : check.includes(c) ? (v ? 1 : 0) : v === undefined ? null : v;
      });
      return d;
    },
    async carica(filtri) {
      const campi = ["name", ...colonne.filter(c => c !== chiave)];
      return (await ERP.lista(doctype, campi, filtriPush(t, filtri), { ordine: "creation asc" })).map(r => t.daErp(r));
    },
    async inserisci(righe) {
      const docs = righe.map(o => ({ doctype, ...t.aErp(o), ...(chiave !== "id" ? { [chiave]: o[chiave] } : {}) }));
      const fatti = [];
      for (let i = 0; i < docs.length; i += 150) {
        const blocco = docs.slice(i, i + 150);
        if (blocco.length === 1) fatti.push(t.daErp(await ERP.crea(blocco[0])));
        else {
          const nomi = await ERP.chiama("frappe.client.insert_many", { docs: blocco });
          nomi.forEach((n, k) => fatti.push(t.daErp({ ...blocco[k], name: n })));
        }
      }
      return fatti;
    },
    async aggiorna(id, campi) { return t.daErp(await ERP.aggiorna(doctype, id, t.aErp(campi))); },
    async elimina(id) { await ERP.cancella(doctype, id); }
  };
  return t;
}
// Filtri semplici sulle colonne della tabella → filtri di ERPNext (gli altri si applicano dopo, nella pagina)
function filtriPush(t, filtri) {
  const op = { eq: "=", neq: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "like", in: "in" };
  const out = [];
  (filtri || []).forEach(([c, o, v]) => {
    if (!c || c.includes(".")) return;
    const f = t.campo(c);
    if (!f) return;
    if (o === "is" && v === null) out.push([f, "is", "not set"]);
    else if (o === "not.is" && v === null) out.push([f, "is", "set"]);
    else if (op[o] && v !== undefined && !(o === "in" && !v.length)) out.push([f, op[o], typeof v === "boolean" ? (v ? 1 : 0) : v]);
  });
  return out;
}

const COL_MOV = ["tipo", "stato", "sede_id", "sede_altra_id", "fornitore_id", "cliente_id", "protocollo", "numero_documento", "data_movimento",
  "data_documento", "data_bolla", "causale", "annotazioni", "porto", "condizione_pagamento", "spedizioniere", "tracking", "spese",
  "ordine_collegato_id", "creato_da", "creato_il", "modificato_il", "modificato_da", "ricevuto_il", "ricevuto_da", "motivo", "anno_acquisto",
  "colli", "peso", "contenuto", "documenti_magazzino", "magazzino_esterno"];
const COL_RIGA = ["movimento_id", "articolo_id", "quantita_ordinata", "quantita", "prezzo", "sconto", "etichette", "totale", "ordine_riga_id",
  "aggiunto_il", "quantita_contata", "azione", "anno_acquisto"];
const TAB = {
  movimenti: tabellaDoc("Movimento CAL", COL_MOV, { dt: ["creato_il", "modificato_il", "ricevuto_il"], check: ["magazzino_esterno"] }),
  movimenti_righe: tabellaDoc("Riga Movimento CAL", COL_RIGA, { dt: ["aggiunto_il"] }),
  inevasi_annullati: tabellaDoc("Inevasi Annullati CAL", ["ordine_riga_id", "quantita", "motivo", "annullato_da", "annullato_il"], { dt: ["annullato_il"] }),
  registro_attivita: tabellaDoc("Registro Attivita CAL", ["quando", "email", "sede", "attivita", "dettagli", "tabella", "riferimento", "dispositivo"], { dt: ["quando"] }),
  utenti_autorizzati: tabellaDoc("Utente Autorizzato CAL", ["email", "nome", "ruolo", "sedi", "ruoli", "bloccato", "creato_il"],
    { chiave: "email", dt: ["creato_il"], json: ["sedi", "ruoli"], check: ["bloccato"] }),
  tipi_movimento: { statica: () => TIPI_MOV_ERP.map(t => ({ ...t })) },
  aliquote_iva: { statica: () => ALIQUOTE_DB_ERP.map(a => ({ ...a })) }
};
// totale della riga come la colonna calcolata di Supabase
const conTotale = r => ({ ...r, totale: tondo2(+r.quantita * +r.prezzo * (1 - (+r.sconto || 0) / 100)) });

// ---------- sedi (Warehouse) ----------
TAB.sedi = {
  campo: () => null,
  async carica() {
    const r = await ERP.lista("Warehouse", ["name", "warehouse_name", "parent_warehouse", "cal_sede_id", "cal_colore", "cal_attiva", "city", "address_line_1", "email_id"],
      [["cal_sede_id", "is", "set"]]);
    return r.map(w => ({ id: w.cal_sede_id, nome: w.warehouse_name, gruppo: String(w.parent_warehouse || "").replace(/ - AL$/, ""),
      colore: w.cal_colore || null, attiva: !!w.cal_attiva, codice: null, citta: w.city || null, indirizzo: w.address_line_1 || null, email: w.email_id || null }));
  }
};

// ---------- giacenze (saldi "Bin" di ERPNext) ----------
TAB.giacenze = {
  campo: () => null,
  async carica(filtri) {
    const s = await sediErp(), f = [];
    (filtri || []).forEach(([c, o, v]) => {
      if (c === "sede_id" && o === "eq") f.push(["warehouse", "=", s.magazzino.get(v) || "-"]);
      if (c === "sede_id" && o === "in") f.push(["warehouse", "in", v.map(x => s.magazzino.get(x) || "-")]);
      if (c === "articolo_id" && o === "eq") f.push(["item_code", "=", v]);
      if (c === "articolo_id" && o === "in" && v.length) f.push(["item_code", "in", v]);
    });
    const r = await ERP.lista("Bin", ["item_code", "warehouse", "actual_qty"], f);
    return r.filter(b => s.id.has(b.warehouse)).map(b => ({ sede_id: s.id.get(b.warehouse), articolo_id: b.item_code, quantita: +b.actual_qty }));
  }
};

// ---------- articoli (Item con le sue tabelle) ----------
const CAMPI_ITEM = ["name", "item_name", "disabled", "stock_uom", "creation", "modified", "cal_costo_lordo", "cal_sconto", "cal_costo_netto",
  "cal_prezzo_vendita", "cal_prezzo_vendita_ivato", "cal_scorta_minima", "cal_anno_listino", "cal_fornitore_dedotto", "cal_provenienza",
  "cal_tipologia", "cal_categoria", "cal_sottocategoria", "cal_scaffale", "cal_annotazioni", "cal_ricarico", "cal_spese_confezione",
  "cal_spese_imballaggio", "cal_spese_accessorie", "cal_arrotondamento", "cal_barcode_condiviso", "cal_id_vecchio"];
const ITEM_DA_COL = { costo_lordo: "cal_costo_lordo", sconto: "cal_sconto", costo_netto: "cal_costo_netto", prezzo_vendita: "cal_prezzo_vendita",
  prezzo_vendita_ivato: "cal_prezzo_vendita_ivato", scorta_minima: "cal_scorta_minima", anno_listino: "cal_anno_listino",
  fornitore_dedotto: "cal_fornitore_dedotto", provenienza: "cal_provenienza", tipologia: "cal_tipologia", categoria: "cal_categoria",
  sottocategoria: "cal_sottocategoria", scaffale: "cal_scaffale", annotazioni: "cal_annotazioni", ricarico: "cal_ricarico",
  spese_confezione: "cal_spese_confezione", spese_imballaggio: "cal_spese_imballaggio", spese_accessorie: "cal_spese_accessorie",
  arrotondamento: "cal_arrotondamento", id_vecchio: "cal_id_vecchio" };
const NUMERI_ITEM = ["costo_lordo", "sconto", "costo_netto", "prezzo_vendita", "prezzo_vendita_ivato", "scorta_minima", "spese_confezione",
  "spese_imballaggio", "spese_accessorie", "arrotondamento"];
// prezzo di vendita finale ai 10 centesimi (fino a ,04 giù, da ,05 su), come il trigger di Supabase
const ai10centesimi = p => Math.round((+p || 0) * 10 + 1e-7) / 10;
const ean13Ok = c => /^\d{13}$/.test(c) && (10 - [...c.slice(0, 12)].reduce((s, d, i) => s + +d * (i % 2 ? 3 : 1), 0) % 10) % 10 === +c[12];

TAB.articoli = {
  campo: c => c === "id" || c === "codice" ? "name" : c === "descrizione" ? "item_name" : null,
  async carica(filtri) {
    const f = filtriPush(TAB.articoli, filtri);
    const items = await ERP.lista("Item", CAMPI_ITEM, f, { ordine: "name asc" });
    const nomi = items.map(i => i.name);
    const perPadre = nomi.length && nomi.length <= 300 ? [["parent", "in", nomi]] : [];
    const [bc, forn, pred, tasse, mat, comp] = await Promise.all([
      ERP.lista("Item Barcode", ["parent", "barcode", "idx"], perPadre, { parent: "Item", ordine: "idx asc" }),
      ERP.lista("Item Supplier", ["parent", "supplier", "idx"], perPadre, { parent: "Item", ordine: "idx asc" }),
      ERP.lista("Item Default", ["parent", "default_supplier"], perPadre.concat([["company", "=", AZIENDA_ERP]]), { parent: "Item" }),
      ERP.lista("Item Tax", ["parent", "item_tax_template"], perPadre, { parent: "Item" }),
      ERP.lista("Materiale Articolo CAL", ["parent", "materiale", "fornitore", "quantita", "info", "costo", "idx"], perPadre, { parent: "Item", ordine: "idx asc" }),
      ERP.lista("Componente Articolo CAL", ["parent", "articolo", "quantita", "idx"], perPadre, { parent: "Item", ordine: "idx asc" })
    ]);
    const gruppo = lista => { const m = new Map(); lista.forEach(x => { const l = m.get(x.parent) || []; l.push(x); m.set(x.parent, l); }); return m; };
    const B = gruppo(bc), S = gruppo(forn), D = gruppo(pred), T = gruppo(tasse), M = gruppo(mat), C = gruppo(comp);
    return items.map(i => {
      const fornitori = (S.get(i.name) || []).map(s => s.supplier);
      const f1 = ((D.get(i.name) || [])[0] || {}).default_supplier || fornitori[0] || null;
      const o = { id: i.name, codice: i.name, descrizione: i.item_name,
        barcode: ((B.get(i.name) || [])[0] || {}).barcode || i.cal_barcode_condiviso || null,
        fornitore_id: f1, fornitore2_id: fornitori.find(x => x !== f1) || null,
        aliquota_iva: CODICE_IVA_ERP[((T.get(i.name) || [])[0] || {}).item_tax_template] || "22",
        attivo: !i.disabled, creato_il: daErpDt(i.creation), modificato_il: daErpDt(i.modified),
        unita_misura: i.stock_uom === "Meter" ? "Metri" : null,
        materiali: (M.get(i.name) || []).map(m => ({ materiale: m.materiale, fornitore: m.fornitore, quantita: m.quantita, info: m.info, costo: m.costo })),
        componenti: (C.get(i.name) || []).map(c => ({ articolo_id: c.articolo, quantita: +c.quantita || 1 })) };
      Object.entries(ITEM_DA_COL).forEach(([c, f]) => { o[c] = i[f] === undefined || i[f] === "" ? null : i[f]; });
      NUMERI_ITEM.forEach(c => { o[c] = +o[c] || 0; });
      o.fornitore_dedotto = !!o.fornitore_dedotto;
      return o;
    });
  },
  // campi del gestionale → documento Item (doc: documento esistente o nuovo)
  async applica(doc, o) {
    Object.entries(ITEM_DA_COL).forEach(([c, f]) => { if (c in o) doc[f] = c === "fornitore_dedotto" ? (o[c] ? 1 : 0) : o[c]; });
    if ("prezzo_vendita_ivato" in o) doc.cal_prezzo_vendita_ivato = ai10centesimi(o.prezzo_vendita_ivato);
    if ("costo_netto" in o) doc.valuation_rate = +o.costo_netto || 0;
    if ("descrizione" in o) { doc.item_name = String(o.descrizione || doc.item_code).slice(0, 140); doc.description = o.descrizione; }
    if ("attivo" in o) doc.disabled = o.attivo === false ? 1 : 0;
    if ("unita_misura" in o && !doc.name) doc.stock_uom = /^metr/i.test(o.unita_misura || "") ? "Meter" : "Nos";
    if ("aliquota_iva" in o) doc.taxes = [{ item_tax_template: TEMPLATE_IVA_ERP[o.aliquota_iva] || "IVA 0% - AL" }];
    if ("materiali" in o) doc.cal_materiali = (o.materiali || []).map(m => ({ materiale: m.materiale, fornitore: m.fornitore, quantita: m.quantita, info: m.info, costo: m.costo }));
    if ("componenti" in o) doc.cal_componenti = (o.componenti || []).filter(c => c.articolo_id).map(c => ({ articolo: c.articolo_id, quantita: +c.quantita || 1 }));
    if ("fornitore_id" in o || "fornitore2_id" in o) {
      const vecchi = (doc.supplier_items || []).map(s => s.supplier);
      const f1 = "fornitore_id" in o ? o.fornitore_id : ((doc.item_defaults || [])[0] || {}).default_supplier || vecchi[0];
      const f2 = "fornitore2_id" in o ? o.fornitore2_id : vecchi.find(x => x !== f1);
      doc.supplier_items = [...new Set([f1, f2].filter(Boolean))].map(s => ({ supplier: s }));
      doc.item_defaults = [{ ...((doc.item_defaults || []).find(d => d.company === AZIENDA_ERP) || {}), company: AZIENDA_ERP, default_supplier: f1 || null }];
    }
    if ("barcode" in o) {
      const b = (o.barcode || "").trim();
      const usato = b ? (await ERP.lista("Item Barcode", ["parent"], [["barcode", "=", b]], { parent: "Item" })).filter(x => x.parent !== doc.name) : [];
      doc.cal_barcode_condiviso = b && usato.length ? b : null;   // già su un altro articolo: la pistola farà scegliere
      doc.barcodes = b && !usato.length ? [{ barcode: b, barcode_type: ean13Ok(b) ? "EAN" : "" }] : [];
    }
  },
  async inserisci(righe) {
    const fatti = [];
    for (const o of righe) {
      const doc = { doctype: "Item", item_code: String(o.codice).trim(), item_group: "Products", stock_uom: "Nos", is_stock_item: 1,
        include_item_in_manufacturing: 0, has_batch_no: 1, create_new_batch: 0, item_name: o.codice };
      await TAB.articoli.applica(doc, o);
      const d = await ERP.crea(doc);
      fatti.push((await TAB.articoli.carica([["id", "eq", d.name]]))[0]);
    }
    return fatti;
  },
  async aggiorna(id, campi) {
    if (campi.codice && campi.codice !== id) {   // codice cambiato: si rinomina l'articolo in ERPNext
      await ERP.chiama("frappe.client.rename_doc", { doctype: "Item", old_name: id, new_name: String(campi.codice).trim() });
      id = String(campi.codice).trim();
    }
    const doc = await ERP.get("Item", id);
    await TAB.articoli.applica(doc, campi);
    await ERP.aggiorna("Item", id, doc);
    return (await TAB.articoli.carica([["id", "eq", id]]))[0];
  },
  async elimina(id) { await ERP.cancella("Item", id); }
};

// ---------- fornitori (Supplier) e clienti (Customer) ----------
const INDIRIZZO_ERP = ["indirizzo", "cap", "citta", "provincia", "telefono", "cellulare", "email", "nazione"];
function anagrafica(doctype, nomeCampo, colNome, extra) {
  const campi = ["name", nomeCampo, "cal_codice", "tax_id", "fiscal_code", "cal_id_vecchio", "creation", "modified", ...INDIRIZZO_ERP.map(c => "cal_" + c), ...extra.campi];
  const t = {
    campo: c => c === "id" ? "name" : c === "codice" ? "cal_codice" : c === colNome ? nomeCampo : null,
    async carica(filtri) {
      const s = await sediErp();
      return (await ERP.lista(doctype, campi, filtriPush(t, filtri), { ordine: nomeCampo + " asc" })).map(r => {
        const o = { id: r.name, codice: r.cal_codice || "", [colNome]: r[nomeCampo], partita_iva: r.tax_id || null, codice_fiscale: r.fiscal_code || null,
          id_vecchio: r.cal_id_vecchio || null, creato_il: daErpDt(r.creation), modificato_il: daErpDt(r.modified) };
        INDIRIZZO_ERP.forEach(c => { o[c] = r["cal_" + c] || (c === "nazione" ? "Italia" : null); });
        extra.daErp(o, r, s);
        return o;
      });
    },
    async aErp(o) {
      const d = {};
      if (colNome in o) d[nomeCampo] = o[colNome];
      if ("codice" in o) d.cal_codice = o.codice;
      if ("partita_iva" in o) d.tax_id = o.partita_iva;
      if ("codice_fiscale" in o) d.fiscal_code = o.codice_fiscale;
      INDIRIZZO_ERP.forEach(c => { if (c in o) d["cal_" + c] = o[c]; });
      await extra.aErp(d, o);
      return d;
    },
    async inserisci(righe) {
      const fatti = [];
      for (const o of righe) {
        const doc = { doctype, ...extra.nuovo(o), ...(await t.aErp(o)) };
        let d;
        try { d = await ERP.crea(doc); }
        catch (e) {   // nome già usato da un altro: si aggiunge il codice
          if (!/esiste|exist|duplicat/i.test(e.message)) throw e;
          d = await ERP.crea({ ...doc, [nomeCampo]: `${o[colNome]} (${o.codice})` });
        }
        fatti.push((await t.carica([["id", "eq", d.name]]))[0]);
      }
      return fatti;
    },
    async aggiorna(id, campi) { await ERP.aggiorna(doctype, id, await t.aErp(campi)); return (await t.carica([["id", "eq", id]]))[0]; },
    async elimina(id) { await ERP.cancella(doctype, id); }
  };
  return t;
}
TAB.fornitori = anagrafica("Supplier", "supplier_name", "ragione_sociale", {
  campi: ["cal_sede_collegata", "cal_note", "disabled"],
  daErp: (o, r, s) => { o.aliquota_iva = 22; o.sede_collegata = r.cal_sede_collegata ? s.id.get(r.cal_sede_collegata) || null : null; o.note = r.cal_note || null; },
  aErp: async (d, o) => {
    if ("note" in o) d.cal_note = o.note;
    if ("sede_collegata" in o) d.cal_sede_collegata = o.sede_collegata ? await magazzinoErp(o.sede_collegata) : null;
  },
  nuovo: o => ({ supplier_group: o.sede_collegata ? "Nostre sedi" : "Fornitori", supplier_type: "Company", country: "Italy" })
});
TAB.clienti = anagrafica("Customer", "customer_name", "nome", {
  campi: ["cal_tipo"],
  daErp: (o, r) => { o.tipo = r.cal_tipo || null; },
  aErp: async (d, o) => { if ("tipo" in o) d.cal_tipo = o.tipo; },
  nuovo: o => ({ customer_type: o.partita_iva ? "Company" : "Individual", customer_group: o.partita_iva ? "Commercial" : "Individual", territory: "Italy" })
});

// ---------- fornitori_sedi (tabella "Sede Fornitore CAL" dentro il fornitore) ----------
TAB.fornitori_sedi = {
  campo: () => null,
  async carica() {
    const s = await sediErp();
    return (await ERP.lista("Sede Fornitore CAL", ["parent", "sede", "creation"], [], { parent: "Supplier" }))
      .map(r => ({ fornitore_id: r.parent, sede_id: s.id.get(r.sede) || null, creato_il: daErpDt(r.creation) }));
  },
  async cambia(fornitore, aggiungi, togli) {
    const doc = await ERP.get("Supplier", fornitore);
    const s = await sediErp();
    let righe = (doc.cal_sedi || []).filter(r => !togli.includes(s.id.get(r.sede)));
    for (const sede of aggiungi) {
      const w = await magazzinoErp(sede);
      if (!righe.some(r => r.sede === w)) righe.push({ sede: w });
    }
    await ERP.aggiorna("Supplier", fornitore, { cal_sedi: righe });
  },
  async inserisci(righe) {
    const per = new Map();
    righe.forEach(r => { const l = per.get(r.fornitore_id) || []; l.push(r.sede_id); per.set(r.fornitore_id, l); });
    for (const [f, sedi] of per) await TAB.fornitori_sedi.cambia(f, sedi, []);
    return righe;
  },
  async eliminaRighe(righe) {
    const per = new Map();
    righe.forEach(r => { const l = per.get(r.fornitore_id) || []; l.push(r.sede_id); per.set(r.fornitore_id, l); });
    for (const [f, sedi] of per) await TAB.fornitori_sedi.cambia(f, [], sedi);
  }
};

// ---------- viste degli INEVASI (stesse regole di database/14 e 39) ----------
async function datiOrdiniErp(tipoArrivo, statiOrdine) {
  const ordini = await TAB.movimenti.carica([["tipo", "eq", "ordine_fornitore"], ["stato", "in", statiOrdine]]);
  if (!ordini.length) return { ordini: [], righe: [], arrivi: new Map(), annullate: new Map(), fornitori: new Map() };
  const righe = await TAB.movimenti_righe.carica([["movimento_id", "in", ordini.map(o => o.id)]]);
  const ids = righe.map(r => r.id);
  const [collegate, annullati, forn] = await Promise.all([
    ids.length ? TAB.movimenti_righe.carica([["ordine_riga_id", "in", ids]]) : [],
    ids.length ? TAB.inevasi_annullati.carica([["ordine_riga_id", "in", ids]]) : [],
    TAB.fornitori.carica([["id", "in", [...new Set(ordini.map(o => o.fornitore_id).filter(Boolean))]]])
  ]);
  const movArrivo = collegate.length ? await TAB.movimenti.carica([["id", "in", [...new Set(collegate.map(r => r.movimento_id))]]]) : [];
  const valido = new Set(movArrivo.filter(m => m.tipo === tipoArrivo && ["Definitivo", "Evaso"].includes(m.stato)).map(m => m.id));
  const arrivi = new Map(), annullate = new Map();
  collegate.filter(r => valido.has(r.movimento_id)).forEach(r => arrivi.set(r.ordine_riga_id, (arrivi.get(r.ordine_riga_id) || 0) + +r.quantita));
  annullati.forEach(a => annullate.set(a.ordine_riga_id, (annullate.get(a.ordine_riga_id) || 0) + +a.quantita));
  return { ordini, righe, arrivi, annullate, fornitori: new Map(forn.map(f => [f.id, f])) };
}
TAB.inevasi = {
  campo: () => null,
  async carica() {
    const d = await datiOrdiniErp("trasferimento_a_filiale", ["Definitivo", "Evaso"]);
    const ord = new Map(d.ordini.map(o => [o.id, o]));
    return d.righe.map(r => {
      const m = ord.get(r.movimento_id), f = d.fornitori.get(m.fornitore_id);
      if (!f || !f.sede_collegata) return null;
      const tr = d.arrivi.get(r.id) || 0, an = d.annullate.get(r.id) || 0;
      return { ordine_riga_id: r.id, ordine_id: m.id, protocollo: m.protocollo, data_ordine: m.data_movimento, stato_ordine: m.stato,
        sede_richiedente: m.sede_id, sede_fornitrice: f.sede_collegata, articolo_id: r.articolo_id, ordinata: +r.quantita,
        trasferita: tr, annullata: an, residuo: +r.quantita - tr - an };
    }).filter(Boolean);
  }
};
TAB.inevasi_fornitori = {
  campo: () => null,
  async carica() {
    const d = await datiOrdiniErp("carico_fornitore", ["Evaso"]);
    const ord = new Map(d.ordini.map(o => [o.id, o]));
    return d.righe.map(r => {
      const m = ord.get(r.movimento_id), f = d.fornitori.get(m.fornitore_id);
      if (f && f.sede_collegata && f.sede_collegata !== m.sede_id) return null;
      const ar = d.arrivi.get(r.id) || 0, an = d.annullate.get(r.id) || 0;
      return { ordine_riga_id: r.id, ordine_id: m.id, protocollo: m.protocollo, data_ordine: m.data_movimento, stato_ordine: m.stato,
        sede_richiedente: m.sede_id, fornitore_id: m.fornitore_id, fornitore: f ? f.ragione_sociale : null, articolo_id: r.articolo_id,
        prezzo: +r.prezzo, ordinata: +r.quantita, arrivata: ar, annullata: an, residuo: +r.quantita - ar - an };
    }).filter(Boolean);
  }
};

// Unioni tra tabelle usate dalle pagine: uno = la riga punta a un'altra (fornitore_id → fornitori.id); molti = righe figlie
const REL_ERP = {
  movimenti: { fornitori: ["fornitori", true, "fornitore_id", "id"], clienti: ["clienti", true, "cliente_id", "id"], movimenti_righe: ["movimenti_righe", false, "id", "movimento_id"] },
  movimenti_righe: { movimenti: ["movimenti", true, "movimento_id", "id"], articoli: ["articoli", true, "articolo_id", "id"] },
  articoli: { aliquote_iva: ["aliquote_iva", true, "aliquota_iva", "codice"], fornitori: ["fornitori", true, "fornitore_id", "id"] }
};

// ======================================================================== domande "come Supabase"
function leggiSelect(testo) {
  const out = { campi: [], rel: [] };
  let i = 0;
  const s = String(testo || "*");
  const parte = () => {
    let nome = "", livello = 0, sub = null;
    while (i < s.length) {
      const ch = s[i];
      if (ch === "(") { livello++; const inizio = ++i; let p = 1; while (i < s.length && p) { if (s[i] === "(") p++; if (s[i] === ")") p--; i++; } sub = s.slice(inizio, i - 1); livello--; continue; }
      if (ch === "," && livello === 0) { i++; break; }
      nome += ch; i++;
    }
    return { nome: nome.trim(), sub };
  };
  while (i < s.length) {
    const { nome, sub } = parte();
    if (!nome) continue;
    if (sub === null) out.campi.push(nome);
    else { const [n, mod] = nome.split("!"); out.rel.push({ nome: n.trim(), inner: mod === "inner", sel: leggiSelect(sub) }); }
  }
  if (!out.campi.length && !out.rel.length) out.campi.push("*");
  return out;
}
const valorePercorso = (r, p) => p.split(".").reduce((o, k) => o == null ? undefined : o[k], r);
function uguale(a, b) {
  if (a == null || b == null) return a == b;
  if (typeof a === "number" || typeof b === "number") return +a === +b;
  if (typeof a === "boolean" || typeof b === "boolean") return String(a) === String(b);
  return String(a) === String(b);
}
const daLike = (p, i) => new RegExp("^" + String(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$", i ? "i" : "");
function confronta(v, o, x) {
  switch (o) {
    case "eq": return uguale(v, x);
    case "neq": return !uguale(v, x);
    case "gt": return v != null && v > x;
    case "gte": return v != null && v >= x;
    case "lt": return v != null && v < x;
    case "lte": return v != null && v <= x;
    case "in": return (x || []).some(y => uguale(v, y));
    case "is": return x === null ? v == null : uguale(v, x);
    case "not.is": return x === null ? v != null : !uguale(v, x);
    case "not.eq": return !uguale(v, x);
    case "like": return v != null && daLike(x).test(String(v));
    case "ilike": return v != null && daLike(x, true).test(String(v));
    default: return true;
  }
}
function filtroOr(r, testo) {
  return String(testo).split(",").some(pezzo => {
    const [c, o, ...resto] = pezzo.split(".");
    return confronta(r[c], o, resto.join(".") === "null" ? null : resto.join("."));
  });
}

async function caricaTabella(nome, filtri) {
  const t = TAB[nome];
  if (!t) throw new Error(`tabella "${nome}" non collegata a ERPNext`);
  return t.statica ? t.statica() : t.carica(filtri);
}
// Righe di una tabella con le unioni richieste dalla select
async function conUnioni(nome, righe, sel) {
  for (const rel of sel.rel) {
    const def = (REL_ERP[nome] || {})[rel.nome];
    if (!def) throw new Error(`unione ${nome} → ${rel.nome} non prevista`);
    const [altra, uno, loc, rem] = def;
    const chiavi = [...new Set(righe.map(r => r[loc]).filter(v => v != null))];
    let altre = chiavi.length ? await caricaTabella(altra, [[rem, "in", chiavi]]) : [];
    altre = altre.filter(a => chiavi.some(k => uguale(a[rem], k)));
    altre = await conUnioni(altra, altre, rel.sel);
    const indice = new Map();
    altre.forEach(a => { const k = String(a[rem]); const l = indice.get(k) || []; l.push(proietta(a, rel.sel)); indice.set(k, l); });
    righe.forEach(r => { const l = indice.get(String(r[loc])) || []; r[rel.nome] = uno ? (l[0] || null) : l; });
  }
  return righe;
}
function proietta(r, sel) {
  if (sel.campi.includes("*")) return r;
  const o = {};
  sel.campi.forEach(c => { const [n, alias] = c.split(":").reverse(); o[alias ? n : c.trim()] = r[(alias ? n : c).trim()]; });
  sel.rel.forEach(rel => { o[rel.nome] = r[rel.nome]; });
  return o;
}

class DomandaErp {
  constructor(db, nome) { Object.assign(this, { db, nome, az: "select", sel: "*", ritorna: null, f: [], ord: [], da: null, a: null, lim: null, uno: null, dati: null, opz: {} }); }
  select(c = "*") { if (this.az === "select") this.sel = c; else this.ritorna = c; return this; }
  insert(d) { this.az = "insert"; this.dati = d; return this; }
  update(d) { this.az = "update"; this.dati = d; return this; }
  upsert(d, o) { this.az = "upsert"; this.dati = d; this.opz = o || {}; return this; }
  delete() { this.az = "delete"; return this; }
  eq(c, v) { this.f.push([c, "eq", v]); return this; }
  neq(c, v) { this.f.push([c, "neq", v]); return this; }
  gt(c, v) { this.f.push([c, "gt", v]); return this; }
  gte(c, v) { this.f.push([c, "gte", v]); return this; }
  lt(c, v) { this.f.push([c, "lt", v]); return this; }
  lte(c, v) { this.f.push([c, "lte", v]); return this; }
  like(c, v) { this.f.push([c, "like", v]); return this; }
  ilike(c, v) { this.f.push([c, "ilike", v]); return this; }
  in(c, v) { this.f.push([c, "in", v || []]); return this; }
  is(c, v) { this.f.push([c, "is", v]); return this; }
  not(c, o, v) { this.f.push([c, "not." + o, v]); return this; }
  or(t) { this.f.push([null, "or", t]); return this; }
  order(c, { ascending = true } = {}) { this.ord.push([c, ascending]); return this; }
  range(a, b) { this.da = a; this.a = b; return this; }
  limit(n) { this.lim = n; return this; }
  maybeSingle() { this.uno = "forse"; return this; }
  single() { this.uno = "si"; return this; }
  then(ok, ko) { return this.esegui().then(ok, ko); }

  filtra(righe, sel) {
    let out = righe;
    this.f.forEach(([c, o, v]) => {
      if (o === "or") { out = out.filter(r => filtroOr(r, v)); return; }
      if (!c.includes(".")) { out = out.filter(r => confronta(r[c], o, v)); return; }
      const [relNome, ...resto] = c.split(".");
      const rel = sel && sel.rel.find(x => x.nome === relNome);
      const campo = resto.join(".");
      out = out.filter(r => {
        const x = r[relNome];
        if (Array.isArray(x)) { r[relNome] = x.filter(y => confronta(valorePercorso(y, campo), o, v)); return !(rel && rel.inner) || r[relNome].length > 0; }
        const ok = x != null && confronta(valorePercorso(x, campo), o, v);
        if (!ok && !(rel && rel.inner)) { r[relNome] = null; return true; }
        return ok;
      });
    });
    if (sel) sel.rel.filter(r => r.inner).forEach(rel => { out = out.filter(r => Array.isArray(r[rel.nome]) ? r[rel.nome].length : r[rel.nome] != null); });
    return out;
  }
  ordina(righe) {
    if (!this.ord.length) return righe;
    return righe.slice().sort((x, y) => {
      for (const [c, su] of this.ord) {
        const a = valorePercorso(x, c), b = valorePercorso(y, c);
        if (a == null && b == null) continue;
        if (a == null) return su ? 1 : -1;
        if (b == null) return su ? -1 : 1;
        const d = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
        if (d) return su ? d : -d;
      }
      return 0;
    });
  }
  async leggi(sel) {
    const base = this.f.filter(([c]) => c && !c.includes("."));
    let righe = (await caricaTabella(this.nome, base)).map(r => ({ ...r }));
    righe = righe.filter(r => base.every(([c, o, v]) => confronta(r[c], o, v)));
    righe = await conUnioni(this.nome, righe, sel);
    righe = this.ordina(this.filtra(righe, sel));
    if (this.da != null) righe = righe.slice(this.da, this.a + 1);
    if (this.lim != null) righe = righe.slice(0, this.lim);
    return righe.map(r => proietta(r, sel));
  }
  risultato(righe) {
    if (!this.uno) return { data: righe, error: null };
    if (righe.length > 1 && this.uno === "si") return { data: null, error: erroreDb("più righe trovate", "PGRST116") };
    if (!righe.length && this.uno === "si") return { data: null, error: erroreDb("nessuna riga trovata", "PGRST116") };
    return { data: righe[0] || null, error: null };
  }
  async esegui() {
    try {
      if (this.az === "select") return this.risultato(await this.leggi(leggiSelect(this.sel)));
      const t = TAB[this.nome];
      if (!t || t.statica) throw new Error(`la tabella "${this.nome}" non si può modificare`);
      let fatte = [];
      if (this.az === "insert" || this.az === "upsert") fatte = await scriviNuove(this.db, this.nome, [].concat(this.dati), this.az === "upsert");
      if (this.az === "update") fatte = await aggiornaRighe(this.db, this.nome, this.dati, await this.leggi(leggiSelect("*")));
      if (this.az === "delete") fatte = await eliminaRighe(this.db, this.nome, await this.leggi(leggiSelect("*")));
      if (this.ritorna == null) return { data: null, error: null };
      const sel = leggiSelect(this.ritorna);
      return this.risultato(fatte.map(r => proietta(r, sel)));
    } catch (e) {
      return { data: null, error: erroreDb(e) };
    }
  }
}

// ======================================================================== scritture
async function scriviNuove(db, nome, righe, upsert) {
  const t = TAB[nome];
  if (nome === "fornitori_sedi") {
    const ci = await TAB.fornitori_sedi.carica();
    const nuove = righe.filter(r => !ci.some(c => c.fornitore_id === r.fornitore_id && c.sede_id === r.sede_id));
    await TAB.fornitori_sedi.inserisci(nuove);
    for (const r of nuove) await registraModificaErp(db, nome, "INSERT", null, r);
    return righe;
  }
  if (nome === "movimenti_righe") righe = righe.map(conTotale);
  if (nome === "movimenti") righe = righe.map(r => ({ ...r, creato_il: r.creato_il || oraErp(), modificato_il: oraErp(), creato_da: r.creato_da || db.email, documenti_magazzino: "[]" }));
  if (nome === "inevasi_annullati") righe = righe.map(r => ({ ...r, annullato_il: r.annullato_il || oraErp(), annullato_da: r.annullato_da || db.email }));
  if (nome === "registro_attivita") righe = righe.map(r => ({ ...r, quando: r.quando || oraErp(), email: r.email || db.email }));
  if (nome === "utenti_autorizzati") righe = righe.map(r => ({ ...r, creato_il: r.creato_il || oraErp() }));
  const fatte = await t.inserisci(righe);
  for (const r of fatte) {
    await registraModificaErp(db, nome, "INSERT", null, r);
    if (nome === "movimenti") await sincronizzaMovimentoErp(r.id);
  }
  if (nome === "movimenti_righe") for (const id of new Set(fatte.map(r => r.movimento_id))) await sincronizzaMovimentoErp(id);
  return fatte;
}
async function aggiornaRighe(db, nome, dati, righe) {
  const t = TAB[nome], fatte = [];
  for (const vecchia of righe) {
    let campi = { ...dati };
    const chiave = t.chiave || "id";
    if (nome === "movimenti") {
      campi = { ...campi, modificato_il: oraErp(), modificato_da: db.email };
      // la merce segue il movimento: prima il magazzino (se non riesce, il movimento non cambia)
      const nuovo = { ...vecchia, ...campi };
      const righeMov = await TAB.movimenti_righe.carica([["movimento_id", "eq", vecchia.id]]);
      campi.documenti_magazzino = await allineaMagazzinoErp(vecchia, righeMov, nuovo, righeMov);
    }
    if (nome === "movimenti_righe" && ("quantita" in campi || "prezzo" in campi || "sconto" in campi)) campi = conTotale({ ...vecchia, ...campi });
    const nuova = await t.aggiorna(vecchia[chiave], campi);
    await registraModificaErp(db, nome, "UPDATE", vecchia, nuova);
    fatte.push(nuova);
  }
  if (nome === "movimenti_righe") for (const id of new Set(fatte.map(r => r.movimento_id))) await sincronizzaMovimentoErp(id);
  return fatte;
}
async function eliminaRighe(db, nome, righe) {
  if (nome === "fornitori_sedi") { await TAB.fornitori_sedi.eliminaRighe(righe); for (const r of righe) await registraModificaErp(db, nome, "DELETE", r, null); return righe; }
  const t = TAB[nome];
  for (const r of righe) {
    if (nome === "movimenti") {   // prima si toglie la merce mossa, poi le righe e il movimento
      const righeMov = await TAB.movimenti_righe.carica([["movimento_id", "eq", r.id]]);
      await allineaMagazzinoErp(r, righeMov, { ...r, stato: "Annullato" }, []);
      await Promise.all(righeMov.map(x => TAB.movimenti_righe.elimina(x.id)));
    }
    await t.elimina(r[t.chiave || "id"]);
    await registraModificaErp(db, nome, "DELETE", r, null);
  }
  if (nome === "movimenti_righe") for (const id of new Set(righe.map(r => r.movimento_id))) await sincronizzaMovimentoErp(id);
  return righe;
}
// Registro delle modifiche, come il trigger "registra" di Supabase (database/24-registro-attivita.sql)
async function registraModificaErp(db, tabella, op, vecchio, nuovo) {
  try {
    const r = nuovo || vecchio;
    let cosa, dett, rif = null, sede = null;
    const campiCambiati = () => op === "UPDATE" ? Object.keys(nuovo).filter(k => !["modificato_il", "creato_il", "documenti_magazzino", "modificato_da"].includes(k)
      && JSON.stringify(nuovo[k]) !== JSON.stringify(vecchio[k])).sort().join(", ") : "";
    if (op === "UPDATE" && !campiCambiati()) return;
    if (tabella === "movimenti") {
      rif = String(r.id); sede = r.sede_id;
      dett = `${r.tipo} #${r.id}${r.numero_documento ? " · n. " + r.numero_documento : ""}`;
      if (op === "INSERT") { cosa = "Nuovo movimento"; dett += " · " + (r.stato || ""); }
      else if (op === "DELETE") cosa = "Movimento eliminato";
      else if (!vecchio.ricevuto_il && nuovo.ricevuto_il) cosa = "Conferma ricevuto";
      else if (vecchio.stato !== nuovo.stato) { cosa = "Cambio stato"; dett += `: ${vecchio.stato || ""} → ${nuovo.stato || ""}`; }
      else { cosa = "Modifica movimento"; dett += ` (${campiCambiati()})`; }
    } else if (["articoli", "fornitori", "clienti"].includes(tabella)) {
      const nomi = { articoli: ["articolo", "descrizione"], fornitori: ["fornitore", "ragione_sociale"], clienti: ["cliente", "nome"] }[tabella];
      rif = r.codice; dett = `${r.codice} · ${r[nomi[1]] || ""}`;
      cosa = op === "INSERT" ? `Nuovo ${nomi[0]}` : op === "DELETE" ? `${nomi[0][0].toUpperCase() + nomi[0].slice(1)} eliminato` : `Modifica ${nomi[0]}`;
      if (op === "UPDATE") dett += ` (${campiCambiati()})`;
    } else if (tabella === "fornitori_sedi") {
      sede = r.sede_id; rif = r.fornitore_id; dett = r.fornitore_id;
      cosa = op === "INSERT" ? "Fornitore aggiunto alla sede" : "Fornitore tolto dalla sede";
    } else if (tabella === "utenti_autorizzati") {
      rif = r.email; dett = r.email + (r.ruolo ? " · " + r.ruolo : "");
      cosa = op === "INSERT" ? "Utente autorizzato" : op === "DELETE" ? "Utente tolto" : "Modifica utente";
      if (op === "UPDATE") dett += ` (${campiCambiati()})`;
    } else return;
    await TAB.registro_attivita.inserisci([{ quando: oraErp(), email: db.email, sede, attivita: cosa, dettagli: String(dett).slice(0, 500), tabella, riferimento: rif }]);
  } catch (e) { /* il registro non deve mai bloccare il lavoro */ }
}

// ======================================================================== magazzino vero di ERPNext
// Cosa deve aver fatto in magazzino un movimento: elenco di operazioni { op: carico | scarico | viaggio, wh, righe: [{ art, q, anno, prezzo }] }
async function pianoMagazzinoErp(m, righe) {
  if (!m || m.magazzino_esterno || !["Definitivo", "Evaso"].includes(m.stato)) return [];
  const segno = SEGNO_ERP[m.tipo] || 0;
  if (!segno) return [];
  const wh = await magazzinoErp(m.sede_id);
  const annoMov = +m.anno_acquisto || +String(m.data_movimento || new Date().toISOString()).slice(0, 4);
  const costo = r => tondo2(+r.prezzo * (1 - (+r.sconto || 0) / 100));
  const valide = (righe || []).filter(r => +r.quantita);
  if (m.tipo === "trasferimento_a_filiale") {
    const uscita = valide.filter(r => +r.quantita > 0).map(r => ({ art: r.articolo_id, q: +r.quantita }));
    if (!m.ricevuto_il) return uscita.length ? [{ op: "viaggio", wh, righe: uscita }] : [];
    // ricevuto: la merce esce da chi manda ed entra da chi riceve nell'anno di ricezione (come la vista giacenze di Supabase)
    const annoRic = +String(m.ricevuto_il).slice(0, 4);
    return [{ op: "scarico", wh, righe: uscita },
      { op: "carico", wh: await magazzinoErp(m.sede_altra_id), righe: valide.filter(r => +r.quantita > 0).map(r => ({ art: r.articolo_id, q: +r.quantita, anno: annoRic, prezzo: costo(r) })) }]
      .filter(o => o.righe.length);
  }
  const entrate = [], uscite = [];
  valide.forEach(r => {
    const q = +r.quantita * segno;
    if (q > 0) entrate.push({ art: r.articolo_id, q, anno: +r.anno_acquisto || annoMov, prezzo: costo(r) });
    else uscite.push({ art: r.articolo_id, q: -q });
  });
  // stesso movimento: prima le uscite, poi le entrate (l'inventario toglie tutto e rimette i contati anno per anno)
  return [uscite.length && { op: "scarico", wh, righe: uscite }, entrate.length && { op: "carico", wh, righe: entrate }].filter(Boolean);
}
const lottiCreati = new Set();
async function lottoErp(art, anno) {
  const nome = `${art}-${anno}`;
  if (lottiCreati.has(nome)) return nome;
  if (!(await ERP.get("Batch", nome))) {
    try { await ERP.crea({ doctype: "Batch", batch_id: nome, item: art, manufacturing_date: `${anno}-01-01`, cal_anno_acquisto: anno }); }
    catch (e) { if (!/esiste|exist|duplicat/i.test(e.message)) throw e; }
  }
  lottiCreati.add(nome);
  return nome;
}
// Uscita dal lotto più vecchio: righe di Stock Entry con il lotto giusto; se non basta, errore come in Supabase
async function righeUscitaErp(op) {
  const perArt = new Map();
  op.righe.forEach(r => perArt.set(r.art, (perArt.get(r.art) || 0) + r.q));
  const out = [], mancano = [];
  for (const [art, serve] of perArt) {
    const lotti = ((await ERP.chiama("erpnext.stock.doctype.batch.batch.get_batch_qty", { item_code: art, warehouse: op.wh }, { get: true })) || [])
      .filter(l => +l.qty > 0)
      .map(l => ({ ...l, anno: +((String(l.batch_no).match(/-(\d{4})$/) || [])[1] || 9999) }))
      .sort((a, b) => a.anno - b.anno || String(a.batch_no).localeCompare(String(b.batch_no)));
    const disponibile = lotti.reduce((s, l) => s + +l.qty, 0);
    if (disponibile + 1e-9 < serve) { mancano.push(`${art} (in giacenza ${tondo2(Math.max(disponibile, 0))}, ne mancano ${tondo2(serve - disponibile)})`); continue; }
    let resta = serve;
    for (const l of lotti) {
      if (resta <= 1e-9) break;
      const x = Math.min(resta, +l.qty);
      out.push({ item_code: art, qty: tondo2(x), batch_no: l.batch_no, use_serial_batch_fields: 1 });
      resta -= x;
    }
  }
  if (mancano.length) throw erroreDb("Giacenza insufficiente: " + mancano.join("; "));
  return out;
}
async function aspettaStatoErp(doctype, nome, stato) {
  for (let i = 0; i < 60; i++) {
    const d = await ERP.get(doctype, nome);
    if (!d || d.docstatus === stato) return d;
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error(`ERPNext non ha finito di registrare ${nome}: controlla più tardi`);
}
async function eseguiPianoErp(piano, m) {
  const fatti = [];
  try {
    for (const op of piano) {
      let righe, scopo, tipo;
      if (op.op === "carico") {
        scopo = "Material Receipt"; tipo = "Carico gestionale";
        righe = [];
        for (const r of op.righe) righe.push({ item_code: r.art, qty: r.q, t_warehouse: op.wh, basic_rate: r.prezzo || 0,
          allow_zero_valuation_rate: r.prezzo ? 0 : 1, batch_no: await lottoErp(r.art, r.anno), use_serial_batch_fields: 1 });
      } else {
        righe = (await righeUscitaErp(op)).map(r => op.op === "viaggio" ? { ...r, s_warehouse: op.wh, t_warehouse: TRANSITO_ERP } : { ...r, s_warehouse: op.wh });
        scopo = op.op === "viaggio" ? "Material Transfer" : "Material Issue";
        tipo = op.op === "viaggio" ? "Trasferimento in viaggio" : "Scarico gestionale";
      }
      const doc = await ERP.chiama("frappe.client.insert", { doc: { doctype: "Stock Entry", stock_entry_type: tipo, purpose: scopo, company: AZIENDA_ERP,
        remarks: `Movimento CAL #${m.id} (${m.tipo})`, cal_tipo_movimento: m.tipo, cal_sede: op.wh, cal_stato: m.stato,
        cal_ordine_collegato: String(m.id), items: righe } });
      fatti.push(doc.name);
      await ERP.chiama("frappe.client.submit", { doc: await ERP.get("Stock Entry", doc.name) });
      await aspettaStatoErp("Stock Entry", doc.name, 1);
    }
    return fatti;
  } catch (e) {
    await annullaDocsErp(fatti).catch(() => {});
    throw e;
  }
}
async function annullaDocsErp(nomi) {
  for (const n of [...nomi].reverse()) {
    const d = await ERP.get("Stock Entry", n);
    if (!d) continue;
    if (d.docstatus === 1) { await ERP.chiama("frappe.client.cancel", { doctype: "Stock Entry", name: n }); await aspettaStatoErp("Stock Entry", n, 2); }
    else if (d.docstatus === 0) await ERP.cancella("Stock Entry", n).catch(() => {});
  }
}
const statoMagErp = m => { try { const s = JSON.parse(m.documenti_magazzino || "[]"); return Array.isArray(s) ? { firma: "[]", docs: s } : s; } catch (e) { return { firma: "[]", docs: [] }; } };
// Porta il magazzino dallo stato del movimento "vecchio" a quello "nuovo". Restituisce il nuovo documenti_magazzino (JSON).
// Se non riesce, rimette com'era e dà errore (il movimento allora non si salva).
async function allineaMagazzinoErp(mVecchio, righeVecchie, mNuovo, righeNuove) {
  const stato = statoMagErp(mVecchio || {});
  if ((mVecchio && mVecchio.magazzino_esterno) || mNuovo.magazzino_esterno) return mVecchio ? mVecchio.documenti_magazzino : "[]";
  const piano = await pianoMagazzinoErp({ ...mNuovo, id: mNuovo.id || (mVecchio && mVecchio.id) }, righeNuove);
  const firma = JSON.stringify(piano);
  if (firma === stato.firma && stato.docs.length === piano.length) return JSON.stringify(stato);
  await annullaDocsErp(stato.docs);
  try {
    const docs = await eseguiPianoErp(piano, { ...mNuovo, id: mNuovo.id || (mVecchio && mVecchio.id) });
    return JSON.stringify({ firma, docs });
  } catch (e) {
    if (mVecchio && stato.docs.length) {   // si rimette la merce com'era
      try {
        const docs = await eseguiPianoErp(await pianoMagazzinoErp(mVecchio, righeVecchie), mVecchio);
        await TAB.movimenti.aggiorna(mVecchio.id, { documenti_magazzino: JSON.stringify({ firma: stato.firma, docs }) });
      } catch (e2) { console.error("Ripristino del magazzino non riuscito", e2); }
    }
    throw e;
  }
}
// Dopo scritture dirette sulle righe: il magazzino segue lo stato salvato del movimento
async function sincronizzaMovimentoErp(id) {
  const [m] = await TAB.movimenti.carica([["id", "eq", id]]);
  if (!m) return;
  const righe = await TAB.movimenti_righe.carica([["movimento_id", "eq", id]]);
  const doc = await allineaMagazzinoErp(m, righe, m, righe);
  if (doc !== m.documenti_magazzino) await TAB.movimenti.aggiorna(id, { documenti_magazzino: doc });
}

// ======================================================================== funzioni del database (rpc)
async function ruoliErp(db) {
  const [u] = await TAB.utenti_autorizzati.carica([["email", "eq", db.email]]);
  return u && !u.bloccato ? u.ruoli || [] : [];
}
async function inevasiRigheErp(ids) {
  const tutte = await TAB.inevasi.carica();
  return tutte.filter(r => ids.some(i => uguale(i, r.ordine_riga_id)));
}
const RPC_ERP = {
  async e_autorizzato(db) { return (await ruoliErp(db)).length > 0; },
  async e_amministratore(db) { return (await ruoliErp(db)).includes("amministratore"); },

  // database/27 + 28: salvataggio tutto o niente, giornata unica, numero di bolla, versione, ordine già preparato
  async salva_movimento(db, { p_id, p_mov, p_righe }) {
    p_righe = Array.isArray(p_righe) ? p_righe : [];
    let vecchio = null, righeVecchie = [];
    if (p_id) {
      [vecchio] = await TAB.movimenti.carica([["id", "eq", p_id]]);
      if (!vecchio) throw new Error(`Movimento ${p_id} non trovato`);
      righeVecchie = await TAB.movimenti_righe.carica([["movimento_id", "eq", p_id]]);
      if (p_mov._versione && versioneErp(p_mov._versione) !== versioneErp(vecchio.modificato_il))
        throw new Error(`CONFLITTO|${vecchio.modificato_da || vecchio.creato_da || "un altro computer"}|${giornoOra(vecchio.modificato_il)}`);
    }
    const sede = p_mov.sede_id || (vecchio && vecchio.sede_id), tipo = p_mov.tipo || (vecchio && vecchio.tipo);
    const stato = p_mov.stato || (vecchio && vecchio.stato);
    const data = p_mov.data_movimento || (vecchio && vecchio.data_movimento) || new Date().toISOString().slice(0, 10);
    if (tipo === "vendite_giornaliere" && stato !== "Annullato" && !p_mov._doppia_ok) {
      const causale = p_mov.causale ?? (vecchio && vecchio.causale) ?? "";
      const ecom = /^E-?COMMERCE/i.test(causale);
      const altre = (await TAB.movimenti.carica([["tipo", "eq", "vendite_giornaliere"], ["sede_id", "eq", sede], ["data_movimento", "eq", data]]))
        .filter(x => x.stato !== "Annullato" && /^E-?COMMERCE/i.test(x.causale || "") === ecom && !uguale(x.id, p_id)).sort((a, b) => a.id - b.id);
      if (altre.length && (!p_id || !/ – /.test((vecchio && vecchio.causale) || "")) && !/ – /.test(p_mov.causale || ""))
        throw new Error(`GIORNATA_ESISTE|${altre[0].id}`);
    }
    const mov = Object.fromEntries(Object.entries(p_mov).filter(([k]) => COL_MOV.includes(k) && !["creato_il", "creato_da", "modificato_il", "modificato_da", "documenti_magazzino", "magazzino_esterno"].includes(k)));
    if (["ordine_cliente", "scarico_cliente"].includes(tipo) && !String(mov.numero_documento ?? (vecchio && vecchio.numero_documento) ?? "").trim()) {
      const anno = String(p_mov.data_bolla || p_mov.data_movimento || new Date().toISOString()).slice(0, 4);
      const tutti = await TAB.movimenti.carica([["tipo", "in", ["ordine_cliente", "scarico_cliente"]], ["sede_id", "eq", sede], ["numero_documento", "like", `%/${anno}`]]);
      mov.numero_documento = `${tutti.reduce((x, r) => Math.max(x, parseInt(r.numero_documento, 10) || 0), 0) + 1}/${anno}`;
    }
    const righe = p_righe.map(r => conTotale(Object.fromEntries(Object.entries(r).filter(([k]) => COL_RIGA.includes(k) && k !== "movimento_id"))));
    // ordine di una filiale: non si manda più di quanto resta da mandare (salvo _oltre_ok)
    if (tipo === "trasferimento_a_filiale" && ["Definitivo", "Evaso"].includes(stato) && !p_mov._oltre_ok) {
      const ids = [...new Set(righe.map(r => r.ordine_riga_id).filter(v => v != null))];
      if (ids.length) {
        const inev = await inevasiRigheErp(ids);
        const prima = vecchio && ["Definitivo", "Evaso"].includes(vecchio.stato) ? righeVecchie : [];
        const troppo = inev.map(i => {
          const ora = righe.filter(r => uguale(r.ordine_riga_id, i.ordine_riga_id)).reduce((s, r) => s + +r.quantita, 0);
          const gia = prima.filter(r => uguale(r.ordine_riga_id, i.ordine_riga_id)).reduce((s, r) => s + +r.quantita, 0);
          return { i, residuo: i.residuo + gia - ora, ora };
        }).filter(x => x.ora && x.residuo < 0);
        if (troppo.length) throw new Error("ORDINE_GIA_PREPARATO|" + troppo.map(x => `${x.i.articolo_id} (mancavano ${tondo2(x.residuo + x.ora)})`).join("; "));
      }
    }
    const nuovo = { ...(vecchio || {}), ...mov, modificato_il: oraErp(), modificato_da: db.email };
    if (!vecchio) Object.assign(nuovo, { creato_il: oraErp(), creato_da: db.email, documenti_magazzino: "[]" });
    // 1) il movimento (senza ancora la merce), 2) la merce in ERPNext, 3) le righe
    let id = p_id;
    if (!vecchio) {
      const [creato] = await TAB.movimenti.inserisci([{ ...nuovo, stato: ["Definitivo", "Evaso"].includes(stato) ? "Provvisorio" : stato }]);
      id = creato.id;
    }
    let docMag;
    try {
      docMag = await allineaMagazzinoErp(vecchio, righeVecchie, { ...nuovo, id }, righe);
    } catch (e) {
      if (!vecchio) await TAB.movimenti.elimina(id).catch(() => {});
      throw e;
    }
    const salvato = await TAB.movimenti.aggiorna(id, { ...nuovo, documenti_magazzino: docMag });
    await Promise.all(righeVecchie.map(r => TAB.movimenti_righe.elimina(r.id)));
    if (righe.length) await TAB.movimenti_righe.inserisci(righe.map(r => ({ ...r, movimento_id: id })));
    await registraModificaErp(db, "movimenti", vecchio ? "UPDATE" : "INSERT", vecchio, salvato);
    return id;
  },

  // database/21: scarico dell'ordine da cliente una volta sola, ordine Evaso
  async scala_ordine_cliente(db, { p_ordine }) {
    const [o] = await TAB.movimenti.carica([["id", "eq", p_ordine]]);
    if (!o || o.tipo !== "ordine_cliente") throw new Error(`Ordine da cliente ${p_ordine} non trovato`);
    if (o.stato === "Annullato") throw new Error(`L'ordine ${p_ordine} è annullato`);
    const righe = await TAB.movimenti_righe.carica([["movimento_id", "eq", p_ordine]]);
    if (righe.length) {
      const collegate = await TAB.movimenti_righe.carica([["ordine_riga_id", "in", righe.map(r => r.id)]]);
      if (collegate.length) {
        const movs = await TAB.movimenti.carica([["id", "in", [...new Set(collegate.map(r => r.movimento_id))]]]);
        const gia = movs.find(m => m.tipo === "scarico_cliente" && m.stato !== "Annullato");
        if (gia) return gia.id;
      }
    }
    const oggi = new Date().toISOString().slice(0, 10);
    const id = await RPC_ERP.salva_movimento(db, { p_id: null, p_mov: { tipo: "scarico_cliente", stato: "Definitivo", sede_id: o.sede_id, cliente_id: o.cliente_id,
      data_movimento: oggi, data_documento: o.data_bolla || o.data_movimento, numero_documento: o.numero_documento, data_bolla: o.data_bolla,
      causale: `Scarico dell'ordine da cliente #${o.id}`, spese: 0 },
      p_righe: righe.map(r => ({ articolo_id: r.articolo_id, quantita: r.quantita, prezzo: r.prezzo, sconto: r.sconto, etichette: 0, ordine_riga_id: r.id })) });
    if (!["Evaso", "Annullato"].includes(o.stato)) await TAB.movimenti.aggiorna(o.id, { stato: "Evaso", modificato_il: oraErp() });
    return id;
  },

  // database/39: ricezione con articoli non arrivati (restano a chi manda e negli inevasi, o si cancellano col motivo)
  async ricevi_con_mancanti(db, { p_id, p_mancanti }) {
    const [m] = await TAB.movimenti.carica([["id", "eq", p_id]]);
    if (!m || m.tipo !== "trasferimento_a_filiale") throw new Error(`Trasferimento ${p_id} non trovato`);
    if (!["Definitivo", "Evaso"].includes(m.stato)) throw new Error(`Il trasferimento non è ancora stato spedito (è ${m.stato})`);
    if (m.ricevuto_il) throw new Error(`Trasferimento già ricevuto il ${giornoOra(m.ricevuto_il)}`);
    const righe = await TAB.movimenti_righe.carica([["movimento_id", "eq", p_id]]);
    const nuove = righe.map(r => ({ ...r })), annullati = [];
    let note = "";
    for (const x of p_mancanti || []) {
      const r = nuove.find(y => uguale(y.id, x.riga));
      if (!r) throw new Error(`Riga ${x.riga} non trovata nel trasferimento`);
      const q = tondo2(x.quantita);
      if (q <= 0) continue;
      if (q > +r.quantita) throw new Error(`Non arrivati: al massimo ${r.quantita} pezzi per questa riga`);
      if ((x.scelta || "inevaso") === "cancella" && !String(x.motivo || "").trim()) throw new Error("Scrivi il motivo per gli articoli che non arriveranno più");
      r.quantita = +r.quantita - q;
      if (x.scelta === "cancella" && r.ordine_riga_id != null)
        annullati.push({ ordine_riga_id: r.ordine_riga_id, quantita: q, motivo: String(x.motivo).trim(), annullato_da: db.email, annullato_il: oraErp() });
      note += `\n- ${r.articolo_id}: ${q} non arrivati${x.scelta === "cancella" ? " (non arriveranno più)" : " (negli inevasi)"}${String(x.motivo || "").trim() ? " – " + String(x.motivo).trim() : ""}`;
    }
    const restano = nuove.filter(r => +r.quantita > 0);
    const nuovo = { ...m, ricevuto_il: oraErp(), ricevuto_da: db.email, modificato_il: oraErp(),
      annotazioni: note ? [m.annotazioni, "Alla ricezione:" + note].filter(Boolean).join("\n") : m.annotazioni };
    nuovo.documenti_magazzino = await allineaMagazzinoErp(m, righe, nuovo, restano);
    for (const r of nuove) {
      const prima = righe.find(y => y.id === r.id);
      if (+r.quantita <= 0) await TAB.movimenti_righe.elimina(r.id);
      else if (+r.quantita !== +prima.quantita) await TAB.movimenti_righe.aggiorna(r.id, conTotale(r));
    }
    if (annullati.length) await TAB.inevasi_annullati.inserisci(annullati);
    const salvato = await TAB.movimenti.aggiorna(p_id, nuovo);
    await registraModificaErp(db, "movimenti", "UPDATE", m, salvato);
    return null;
  },

  // database/31 + 38: conferma dell'inventario (via tutta la giacenza, poi i contati anno per anno)
  async conferma_inventario(db, { p_id }) {
    const ruoli = await ruoliErp(db);
    if (!ruoli.includes("amministratore") && !ruoli.includes("responsabile_magazzino"))
      throw new Error("Solo l'amministratore o il responsabile magazzino possono confermare l'inventario");
    const [m] = await TAB.movimenti.carica([["id", "eq", p_id]]);
    if (!m || m.tipo !== "riallineamento") throw new Error(`Inventario ${p_id} non trovato`);
    if (m.stato !== "Provvisorio") throw new Error(`L'inventario non è in corso (è ${m.stato})`);
    const tutto = (m.motivo || "") !== "Solo una parte";
    const annoOggi = new Date().getFullYear();
    const inv = (await TAB.movimenti_righe.carica([["movimento_id", "eq", p_id]]))
      .map(r => ({ art: r.articolo_id, anno: +r.anno_acquisto || annoOggi, contati: +r.quantita_contata || 0, azione: r.azione || null, prezzo: +r.prezzo || 0 }));
    const giacSede = await TAB.giacenze.carica([["sede_id", "eq", m.sede_id]]);
    const lascia = new Set(inv.filter(r => r.azione === "lascia").map(r => r.art));
    const articoli = new Set(inv.filter(r => !r.azione || r.azione === "elimina").map(r => r.art));
    if (tutto) giacSede.filter(g => g.quantita !== 0 && !lascia.has(g.articolo_id)).forEach(g => articoli.add(g.articolo_id));
    const giac = new Map(giacSede.map(g => [g.articolo_id, g.quantita]));
    const costi = new Map((await TAB.articoli.carica([["id", "in", [...articoli]]])).map(a => [a.id, a.costo_netto]));
    const conti = [...articoli].map(a => {
      const mie = inv.filter(r => r.art === a);
      return { art: a, giac: giac.get(a) || 0, contati: mie.filter(r => !r.azione).reduce((s, r) => s + r.contati, 0),
        elimina: mie.some(r => r.azione === "elimina"), sparato: mie.some(r => !r.azione),
        prezzo: mie.length ? Math.max(...mie.map(r => r.prezzo)) : costi.get(a) || 0 };
    });
    const nuove = [];
    conti.filter(c => c.giac !== 0 || !c.sparato).forEach(c => nuove.push({ articolo_id: c.art, quantita: -c.giac, quantita_contata: null,
      azione: c.elimina && !c.sparato ? "elimina" : !c.sparato ? "azzera" : null, prezzo: c.prezzo, etichette: 0, sconto: 0 }));
    const perAnno = new Map();
    inv.filter(r => !r.azione).forEach(r => { const k = r.art + "|" + r.anno; const x = perAnno.get(k) || { art: r.art, anno: r.anno, q: 0, prezzo: 0 }; x.q += r.contati; x.prezzo = Math.max(x.prezzo, r.prezzo); perAnno.set(k, x); });
    [...perAnno.values()].filter(x => x.q > 0).forEach(x => nuove.push({ articolo_id: x.art, quantita: x.q, quantita_contata: x.q, anno_acquisto: x.anno, prezzo: x.prezzo, etichette: 0, sconto: 0 }));
    [...lascia].forEach(a => nuove.push({ articolo_id: a, quantita: 0, azione: "lascia", prezzo: Math.max(...inv.filter(r => r.art === a).map(r => r.prezzo)), etichette: 0, sconto: 0 }));
    const nuovo = { ...m, stato: "Definitivo", data_movimento: new Date().toISOString().slice(0, 10), anno_acquisto: annoOggi, modificato_il: oraErp(), modificato_da: db.email };
    const vecchie = await TAB.movimenti_righe.carica([["movimento_id", "eq", p_id]]);
    nuovo.documenti_magazzino = await allineaMagazzinoErp(m, vecchie, nuovo, nuove);
    await Promise.all(vecchie.map(r => TAB.movimenti_righe.elimina(r.id)));
    if (nuove.length) await TAB.movimenti_righe.inserisci(nuove.map(r => conTotale({ ...r, movimento_id: p_id })));
    const salvato = await TAB.movimenti.aggiorna(p_id, nuovo);
    await registraModificaErp(db, "movimenti", "UPDATE", m, salvato);
    // eliminati: disattivati solo se nessun'altra sede ne ha
    const eliminati = conti.filter(c => c.elimina && !c.sparato).map(c => c.art), tenuti = [];
    if (eliminati.length) {
      const altrove = await TAB.giacenze.carica([["articolo_id", "in", eliminati]]);
      for (const a of eliminati) {
        if (altrove.some(g => g.articolo_id === a && g.sede_id !== m.sede_id && g.quantita !== 0)) tenuti.push(a);
        else await ERP.aggiorna("Item", a, { disabled: 1 });
      }
    }
    return { contati: conti.filter(c => c.sparato).length, azzerati: conti.filter(c => !c.sparato && !c.elimina).length, lasciati: lascia.size,
      eliminati: eliminati.length, non_disattivati: tenuti.sort() };
  }
};

// ======================================================================== il "client"
function creaDbErp(email) {
  const db = {
    ...ERP, erpnext: true, email,
    from: nome => new DomandaErp(db, nome),
    rpc(nome, params = {}) {
      const f = RPC_ERP[nome];
      const p = f ? f(db, params) : Promise.reject(new Error(`funzione ${nome} non disponibile con ERPNext`));
      return p.then(data => ({ data, error: null }), e => ({ data: null, error: erroreDb(e) }));
    },
    auth: {
      getSession: async () => ({ data: { session: db.email ? { user: { id: db.email, email: db.email, last_sign_in_at: null, app_metadata: { provider: "erpnext" } } } : null } }),
      signOut: async () => { await ERP.logout(); return { error: null }; },
      updateUser: async () => ({ error: erroreDb("con ERPNext la password si cambia dal profilo di ERPNext") })
    }
  };
  return db;
}
