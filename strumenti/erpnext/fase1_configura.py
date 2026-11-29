"""Fase 1 – configurazione di ERPNext per il gestionale (rieseguibile: non crea doppioni).

Cosa fa, solo tramite API REST:
  1. impostazioni (contabilità di magazzino automatica spenta, prezzi liberi nei carichi, magazzino "in viaggio")
  2. tabelle nuove (DocType personalizzati, salvati nel database: nessun file core)
  3. campi personalizzati (Custom Field), tutti con il prefisso cal_
  4. magazzini delle 17 sedi, divisi nei 3 gruppi
  5. IVA 0% per i libri, tipi di movimento di magazzino, gruppi, clienti fissi delle vendite

Uso:  python3 strumenti/erpnext/fase1_configura.py
"""
import sys

from erp import AZIENDA, ERP, SIGLA, magazzino

erp = ERP()


def passo(titolo):
    print(f"\n== {titolo}")


# ---------------------------------------------------------------- 1. impostazioni
def impostazioni():
    passo("Impostazioni")
    transito = f"Merci in transito - {SIGLA}"
    az = erp.get("Company", AZIENDA)
    campi = {"default_in_transit_warehouse": transito}
    if az.get("enable_perpetual_inventory"):
        campi["enable_perpetual_inventory"] = 0
    erp.aggiorna("Company", AZIENDA, campi)
    print("  contabilità di magazzino automatica: spenta; magazzino in viaggio:", transito)
    # Nei carichi il prezzo può essere diverso da quello dell'ordine (come nel gestionale)
    erp.aggiorna("Buying Settings", "Buying Settings", {"maintain_same_rate": 0})
    erp.aggiorna("Selling Settings", "Selling Settings", {"maintain_same_rate": 0})
    print("  prezzi liberi in carichi e vendite rispetto all'ordine")
    erp.aggiorna("Stock Settings", "Stock Settings", {"allow_negative_stock": 0, "valuation_method": "FIFO",
                                                       "pick_serial_and_batch_based_on": "FIFO",
                                                       "enable_serial_and_batch_no_for_item": 1})
    print("  giacenza sotto zero bloccata, lotti (anno di acquisto) attivi, scarico dal lotto più vecchio")


# ---------------------------------------------------------------- 2. tabelle nuove
PERMESSI_COMPLETI = [
    {"role": r, "read": 1, "write": 1, "create": 1, "delete": 1, "report": 1, "export": 1}
    for r in ("System Manager", "Stock Manager")
] + [{"role": "Stock User", "read": 1, "write": 1, "create": 1, "report": 1}]

DOCTYPE_NUOVI = [
    {   # fornitori per sede (tabella dentro la scheda Fornitore)
        "name": "Sede Fornitore CAL", "istable": 1, "editable_grid": 1,
        "fields": [{"fieldname": "sede", "label": "Sede", "fieldtype": "Link", "options": "Warehouse",
                    "in_list_view": 1, "reqd": 1}],
    },
    {   # scheda Materiali dell'articolo
        "name": "Materiale Articolo CAL", "istable": 1, "editable_grid": 1,
        "fields": [
            {"fieldname": "materiale", "label": "Materiale", "fieldtype": "Data", "in_list_view": 1},
            {"fieldname": "fornitore", "label": "Fornitore", "fieldtype": "Data", "in_list_view": 1},
            {"fieldname": "quantita", "label": "Quantità", "fieldtype": "Float", "in_list_view": 1},
            {"fieldname": "info", "label": "Info", "fieldtype": "Data", "in_list_view": 1},
            {"fieldname": "costo", "label": "Costo", "fieldtype": "Currency", "in_list_view": 1},
        ],
    },
    {   # inevasi cancellati ("Non arriverà più"): chi, quando, quanto e perché
        "name": "Inevaso Annullato CAL", "autoname": "autoincrement", "track_changes": 1,
        "permissions": PERMESSI_COMPLETI,
        "fields": [
            {"fieldname": "tipo_documento", "label": "Tipo ordine", "fieldtype": "Link", "options": "DocType", "reqd": 1},
            {"fieldname": "documento", "label": "Ordine", "fieldtype": "Dynamic Link", "options": "tipo_documento",
             "reqd": 1, "in_list_view": 1, "in_standard_filter": 1},
            {"fieldname": "riga", "label": "Riga dell'ordine", "fieldtype": "Data", "reqd": 1, "search_index": 1},
            {"fieldname": "articolo", "label": "Articolo", "fieldtype": "Link", "options": "Item", "in_list_view": 1},
            {"fieldname": "quantita", "label": "Quantità", "fieldtype": "Float", "reqd": 1, "in_list_view": 1},
            {"fieldname": "motivo", "label": "Motivo", "fieldtype": "Small Text", "in_list_view": 1},
            {"fieldname": "annullato_da", "label": "Annullato da", "fieldtype": "Data"},
            {"fieldname": "annullato_il", "label": "Annullato il", "fieldtype": "Datetime"},
        ],
    },
    {   # Attività Utenti: si aggiunge e si legge, non si modifica
        "name": "Registro Attivita CAL", "autoname": "autoincrement", "sort_field": "creation",
        "permissions": [
            {"role": "System Manager", "read": 1, "create": 1, "report": 1, "export": 1},
            {"role": "Stock User", "read": 1, "create": 1, "report": 1},
        ],
        "fields": [
            {"fieldname": "quando", "label": "Quando", "fieldtype": "Datetime", "in_list_view": 1, "search_index": 1},
            {"fieldname": "email", "label": "Email", "fieldtype": "Data", "in_list_view": 1, "in_standard_filter": 1},
            {"fieldname": "sede", "label": "Sede", "fieldtype": "Data", "in_standard_filter": 1},
            {"fieldname": "attivita", "label": "Attività", "fieldtype": "Data", "in_list_view": 1, "in_standard_filter": 1},
            {"fieldname": "dettagli", "label": "Dettagli", "fieldtype": "Small Text"},
            {"fieldname": "tabella", "label": "Tabella", "fieldtype": "Data"},
            {"fieldname": "riferimento", "label": "Riferimento", "fieldtype": "Data"},
            {"fieldname": "dispositivo", "label": "Dispositivo", "fieldtype": "Data"},
        ],
    },
]


def tabelle_nuove():
    passo("Tabelle nuove (DocType personalizzati)")
    for d in DOCTYPE_NUOVI:
        doc = {"doctype": "DocType", "module": "Stock", "custom": 1, **d}
        if erp.esiste("DocType", d["name"]):
            print("  c'è già:", d["name"])
            continue
        erp.crea(doc)
        print("  creata:", d["name"])


# ---------------------------------------------------------------- 3. campi personalizzati
def C(fieldname, label, fieldtype, options=None, **extra):
    f = {"fieldname": fieldname, "label": label, "fieldtype": fieldtype}
    if options:
        f["options"] = options
    f.update(extra)
    return f


AOS = {"allow_on_submit": 1}  # modificabile anche dopo la conferma (dati del documento, DDT, ricezione)

TESTATA_MOVIMENTO = [
    C("cal_sb_gestionale", "Gestionale CAL", "Section Break", collapsible=0),
    C("cal_tipo_movimento", "Tipo movimento", "Data", in_standard_filter=1, search_index=1),
    C("cal_stato", "Stato gestionale", "Select", "\nProvvisorio\nDefinitivo\nRiordino\nEvaso\nAnnullato",
      in_standard_filter=1, in_list_view=1, search_index=1, **AOS),
    C("cal_sede", "Sede", "Link", "Warehouse", in_standard_filter=1, search_index=1),
    C("cal_sede_altra", "Altra sede", "Link", "Warehouse", search_index=1),
    C("cal_canale", "Canale vendite", "Select", "\nnegozio\necommerce"),
    C("cal_protocollo", "Protocollo", "Data", **AOS),
    C("cal_numero_documento", "Numero documento / bolla", "Data", search_index=1, **AOS),
    C("cal_data_documento", "Data documento", "Date", **AOS),
    C("cal_data_bolla", "Data bolla", "Date", **AOS),
    C("cal_cb1", "", "Column Break"),
    C("cal_causale", "Causale", "Data", **AOS),
    C("cal_motivo", "Motivo", "Data", **AOS),
    C("cal_anno_acquisto", "Anno di acquisto", "Int"),
    C("cal_porto", "Porto", "Data", **AOS),
    C("cal_condizione_pagamento", "Condizione di pagamento", "Data", **AOS),
    C("cal_spedizioniere", "Spedizioniere", "Data", **AOS),
    C("cal_tracking", "Tracking", "Data", **AOS),
    C("cal_cb2", "", "Column Break"),
    C("cal_colli", "Colli", "Int", **AOS),
    C("cal_peso", "Peso", "Float", **AOS),
    C("cal_contenuto", "Contenuto", "Data", **AOS),
    C("cal_spese", "Spese", "Currency", **AOS),
    C("cal_ricevuto_il", "Ricevuto il", "Datetime", **AOS),
    C("cal_ricevuto_da", "Ricevuto da", "Data", **AOS),
    C("cal_ordine_collegato", "Ordine collegato", "Data", search_index=1),
    C("cal_modificato_da", "Modificato da", "Data", **AOS),
    C("cal_id_supabase", "ID Supabase", "Data", read_only=1, search_index=1, no_copy=1),
    C("cal_annotazioni", "Annotazioni", "Small Text", **AOS),
]

RIGA_MOVIMENTO = [
    C("cal_etichette", "Etichette", "Int", **AOS),
    C("cal_anno_acquisto", "Anno di acquisto", "Int"),
    C("cal_aggiunto_il", "Aggiunto il", "Datetime"),
    C("cal_in_piu", "In più rispetto all'ordine", "Check"),
    C("cal_riga_ordine", "Riga ordine collegata", "Data", search_index=1),
    C("cal_id_supabase", "ID riga Supabase", "Data", read_only=1, no_copy=1),
]

MOVIMENTI = {  # testata -> righe
    "Purchase Order": "Purchase Order Item",
    "Purchase Receipt": "Purchase Receipt Item",
    "Material Request": "Material Request Item",
    "Stock Entry": "Stock Entry Detail",
    "Delivery Note": "Delivery Note Item",
    "Sales Order": "Sales Order Item",
    "Stock Reconciliation": "Stock Reconciliation Item",
    "Quotation": "Quotation Item",
}

CAMPI = {
    "Warehouse": [
        C("cal_sede_id", "Codice sede gestionale", "Data", unique=1),
        C("cal_colore", "Colore", "Color"),
        C("cal_attiva", "Usa il gestionale", "Check"),
        C("cal_estera", "Sede estera (IVA 0%)", "Check"),
    ],
    "Item": [
        C("cal_sb_prezzi", "Prezzi gestionale CAL", "Section Break"),
        C("cal_costo_lordo", "Costo lordo", "Currency"),
        C("cal_sconto", "Sconto %", "Percent"),
        C("cal_costo_netto", "Costo netto", "Currency"),
        C("cal_spese_confezione", "Spese confezione", "Currency"),
        C("cal_spese_imballaggio", "Spese imballaggio", "Currency"),
        C("cal_spese_accessorie", "Spese accessorie", "Currency"),
        C("cal_cb_prezzi", "", "Column Break"),
        C("cal_ricarico", "Ricarico %", "Percent"),
        C("cal_arrotondamento", "Arrotondamento", "Currency"),
        C("cal_prezzo_vendita", "Prezzo di vendita (senza IVA)", "Currency"),
        C("cal_prezzo_vendita_ivato", "Prezzo di vendita IVA inclusa", "Currency"),
        C("cal_anno_listino", "Anno listino", "Int"),
        C("cal_sb_altro", "Altri dati gestionale CAL", "Section Break"),
        C("cal_categoria", "Categoria", "Data"),
        C("cal_sottocategoria", "Sottocategoria", "Data"),
        C("cal_tipologia", "Tipologia", "Data"),
        C("cal_provenienza", "Provenienza", "Data"),
        C("cal_scaffale", "Scaffale", "Data"),
        C("cal_cb_altro", "", "Column Break"),
        C("cal_fornitore_dedotto", "Fornitore dedotto dal codice (da verificare)", "Check"),
        C("cal_scorta_minima", "Scorta minima", "Float"),
        # in ERPNext un barcode sta su un solo articolo: quello in comune con altri articoli resta qui,
        # così la pistola lo trova e fa scegliere dalla lista (come nel prototipo)
        C("cal_barcode_condiviso", "Barcode in comune con altri articoli", "Data", search_index=1),
        C("cal_id_supabase", "ID Supabase", "Data", read_only=1, unique=1, no_copy=1),
        C("cal_id_vecchio", "ID gestionale attuale", "Data", read_only=1, no_copy=1),
        C("cal_annotazioni", "Annotazioni", "Small Text"),
        C("cal_materiali", "Materiali", "Table", "Materiale Articolo CAL"),
    ],
    "Item Barcode": [C("cal_sede", "Sede", "Link", "Warehouse", in_list_view=1)],
    "Batch": [C("cal_anno_acquisto", "Anno di acquisto", "Int", in_list_view=1, in_standard_filter=1)],
    "Supplier": [
        C("cal_sb_gestionale", "Gestionale CAL", "Section Break"),
        C("cal_codice", "Codice fornitore", "Data", unique=1, in_standard_filter=1),
        C("cal_sede_collegata", "È una nostra sede", "Link", "Warehouse"),
        C("cal_cellulare", "Cellulare", "Data"),
        C("cal_id_supabase", "ID Supabase", "Data", read_only=1, unique=1, no_copy=1),
        C("cal_id_vecchio", "ID gestionale attuale", "Data", read_only=1, no_copy=1),
        C("cal_note", "Note", "Small Text"),
        C("cal_sedi", "Sedi che usano questo fornitore", "Table", "Sede Fornitore CAL"),
    ],
    "Customer": [
        C("cal_sb_gestionale", "Gestionale CAL", "Section Break"),
        C("cal_codice", "Codice cliente", "Data", unique=1),
        C("cal_tipo", "Tipo cliente", "Data"),
        C("cal_id_supabase", "ID Supabase", "Data", read_only=1, unique=1, no_copy=1),
        C("cal_id_vecchio", "ID gestionale attuale", "Data", read_only=1, no_copy=1),
    ],
    "User": [C("cal_sedi", "Sedi (gestionale CAL, solo informative)", "Small Text")],
}
for testata, righe in MOVIMENTI.items():
    CAMPI[testata] = list(TESTATA_MOVIMENTO)
    CAMPI[righe] = list(RIGA_MOVIMENTO)
CAMPI["Stock Entry Detail"] += [C("cal_prezzo", "Prezzo (gestionale)", "Currency"), C("cal_sconto", "Sconto %", "Percent")]
CAMPI["Stock Reconciliation Item"] += [
    C("cal_quantita_contata", "Quantità contata", "Float"),
    C("cal_azione", "Azione non sparati", "Select", "\nelimina\nlascia\nazzera"),
]


def campi_personalizzati():
    passo("Campi personalizzati")
    nuovi = 0
    for dt, campi in CAMPI.items():
        prima = None
        for f in campi:
            nome = f"{dt}-{f['fieldname']}"
            doc = {"doctype": "Custom Field", "dt": dt, **f}
            if prima:
                doc["insert_after"] = prima
            if not erp.esiste("Custom Field", nome):
                erp.crea(doc)
                nuovi += 1
            prima = f["fieldname"]
        print(f"  {dt}: {len(campi)} campi")
    print(f"  creati ora: {nuovi}")


# ---------------------------------------------------------------- 4. magazzini delle sedi
GRUPPI = ["Negozi CAL", "Laboratori e magazzino", "Altri punti vendita"]
SEDI = [  # id del gestionale, nome, gruppo, colore, attiva (da Supabase "sedi" e prototipo/js/sedi.js)
    ("cal-bari", "CAL Bari", 0, "#ffc0cb", 0),
    ("cal-cagliari", "CAL Cagliari", 0, "#ffff00", 0),
    ("cal-zugliano", "CAL Centrale di Zugliano", 0, "#a52a2a", 0),
    ("cal-cinisello", "CAL Cinisello Balsamo", 0, "#ffa500", 0),
    ("cal-firenze", "CAL Firenze", 0, "#0000ff", 0),
    ("cal-milano", "CAL Milano", 0, "#00d02a", 0),
    ("cal-palermo", "CAL Palermo", 0, "#40e0d0", 0),
    ("cal-roma-estero", "CAL Roma per Estero", 0, "#eaff6a", 1),
    ("cal-sede-roma", "CAL Sede di Roma", 0, "#2f4f4f", 0),
    ("cal-smm-roma", "CAL SMM Roma", 0, "#d4009c", 1),
    ("magazzino-centrale", "Magazzino Centrale", 1, "#990000", 1),
    ("lab-ceramiche", "Laboratorio Ceramiche", 1, "#808000", 0),
    ("lab-sede-centrale", "Laboratori Sede Centrale", 1, None, 0),
    ("lab-cinisello", "Laboratorio Cinisello Balsamo", 1, None, 0),
    ("lab-confezione", "Laboratorio Confezione Sede Centrale", 1, None, 0),
    ("libreria-caliendo", "Libreria Caliendo", 2, None, 0),
    ("negozio-flm", "Negozio Basilica Papale di San Paolo fuori le Mura - FLM", 2, None, 0),
]


def magazzini():
    passo("Magazzini delle sedi")
    radice = f"Tutti i magazzini - {SIGLA}"
    for g in GRUPPI:
        nome = magazzino(g)
        if not erp.esiste("Warehouse", nome):
            erp.crea({"doctype": "Warehouse", "warehouse_name": g, "is_group": 1,
                      "parent_warehouse": radice, "company": AZIENDA})
            print("  gruppo creato:", nome)
    for sid, nome_sede, gi, colore, attiva in SEDI:
        nome = magazzino(nome_sede)
        campi = {"parent_warehouse": magazzino(GRUPPI[gi]), "cal_sede_id": sid,
                 "cal_colore": colore, "cal_attiva": attiva, "cal_estera": 0}
        if erp.esiste("Warehouse", nome):  # es. "Magazzino Centrale - AL" c'era già
            erp.aggiorna("Warehouse", nome, campi)
            print("  aggiornato:", nome)
        else:
            erp.crea({"doctype": "Warehouse", "warehouse_name": nome_sede, "is_group": 0,
                      "company": AZIENDA, **campi})
            print("  creato:", nome)


# ---------------------------------------------------------------- 5. IVA, tipi, gruppi, clienti fissi
def varie():
    passo("IVA, tipi di movimento, gruppi, clienti fissi")
    # IVA 0% per i libri (codici Q) e per le sedi estere; 22% e 4% ci sono già ("Italy VAT 22% - AL", "Italy VAT 4% - AL")
    nome_iva0 = f"IVA 0% - {SIGLA}"
    if not erp.esiste("Item Tax Template", nome_iva0):
        erp.crea({"doctype": "Item Tax Template", "title": "IVA 0%", "company": AZIENDA,
                  "taxes": [{"tax_type": f"IVA 22% - {SIGLA}", "tax_rate": 0}]})
        print("  creato:", nome_iva0)
    tipi = [
        ("Aumento giacenza", "Material Receipt", 0),
        ("Diminuzione giacenza", "Material Issue", 0),
        ("Trasferimento a filiale", "Material Transfer", 1),   # la merce esce e va "in viaggio"
        ("Ricezione da filiale", "Material Transfer", 0),      # "Conferma ricevuto"
        ("Rientro non arrivati", "Material Transfer", 0),      # pezzi non arrivati: tornano a chi ha mandato
    ]
    for nome, scopo, transito in tipi:
        _, nuovo = erp.assicura({"doctype": "Stock Entry Type", "name": nome, "purpose": scopo,
                                 "add_to_transit": transito}, aggiorna=False)
        if nuovo:
            print("  tipo di movimento creato:", nome)
    for g in ("Fornitori", "Nostre sedi"):
        _, nuovo = erp.assicura({"doctype": "Supplier Group", "supplier_group_name": g, "name": g,
                                 "parent_supplier_group": "All Supplier Groups"}, aggiorna=False)
        if nuovo:
            print("  gruppo fornitori creato:", g)
    for nome in ("Vendite al banco", "Vendite e-commerce"):
        if not erp.lista("Customer", filtri=[["customer_name", "=", nome]]):
            erp.crea({"doctype": "Customer", "customer_name": nome, "customer_type": "Individual",
                      "customer_group": "Individual", "territory": "Italy"})
            print("  cliente fisso creato:", nome)


if __name__ == "__main__":
    fasi = [impostazioni, tabelle_nuove, campi_personalizzati, magazzini, varie]
    try:
        for f in fasi:
            f()
    except Exception as e:
        print("\nERRORE:", e)
        sys.exit(1)
    print("\nFatto.")
