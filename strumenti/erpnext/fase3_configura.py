"""Fase 3 – tabelle in ERPNext per collegare il prototipo senza cambiarne la logica (rieseguibile).

I movimenti del gestionale (carichi, ordini, trasferimenti, vendite, inventari…) si salvano in "Movimento CAL" e
"Riga Movimento CAL", con gli stessi campi delle tabelle movimenti / movimenti_righe di Supabase: le pagine fanno le
stesse domande e ottengono le stesse risposte (prototipo/js/erpnext-db.js). La merce la muove il magazzino vero di
ERPNext: ogni movimento Definitivo crea i suoi "Stock Entry" (campo documenti_magazzino).

Fa anche: campi indirizzo di fornitori e clienti (come nel prototipo), utenti autorizzati, inevasi cancellati,
giacenze di partenza come movimenti "esistenza" (una per sede e anno, già presenti in magazzino dalla fase 2).
Uso:  python3 strumenti/erpnext/fase3_configura.py
"""
import csv
import json
import pathlib
from collections import defaultdict

from erp import ERP, ErroreERP

erp = ERP()
CARTELLA = pathlib.Path(__file__).resolve().parents[2] / "riferimenti" / "supabase-export"
csv.field_size_limit(10_000_000)

PERMESSI = [{"role": r, "read": 1, "write": 1, "create": 1, "delete": 1, "report": 1, "export": 1}
            for r in ("System Manager", "Stock Manager", "Stock User")]


def F(nome, tipo="Data", **extra):
    return {"fieldname": nome, "label": nome.replace("_", " ").capitalize(), "fieldtype": tipo, **extra}


IDX = {"search_index": 1}
DOCTYPE = [
    {"name": "Movimento CAL", "autoname": "autoincrement", "sort_field": "creation", "track_changes": 1, "fields": [
        F("tipo", **IDX, in_list_view=1, in_standard_filter=1), F("stato", **IDX, in_list_view=1, in_standard_filter=1),
        F("sede_id", **IDX, in_list_view=1, in_standard_filter=1), F("sede_altra_id", **IDX), F("fornitore_id", **IDX),
        F("cliente_id", **IDX), F("protocollo"), F("numero_documento", **IDX), F("data_movimento", "Date", **IDX, in_list_view=1),
        F("data_documento", "Date"), F("data_bolla", "Date"), F("causale", "Small Text"), F("annotazioni", "Long Text"),
        F("porto"), F("condizione_pagamento"), F("spedizioniere"), F("tracking"), F("spese", "Float"),
        F("ordine_collegato_id", "Int", **IDX), F("creato_da"), F("creato_il", "Datetime"), F("modificato_il", "Datetime"),
        F("modificato_da"), F("ricevuto_il", "Datetime"), F("ricevuto_da"), F("motivo"), F("anno_acquisto", "Int"),
        F("colli", "Int"), F("peso", "Float"), F("contenuto"),
        F("documenti_magazzino", "Long Text", read_only=1),     # Stock Entry di ERPNext creati da questo movimento (JSON)
        F("magazzino_esterno", "Check", read_only=1),            # giacenza già caricata a parte (migrazione): non si tocca
        F("id_supabase", "Int"),
    ]},
    {"name": "Riga Movimento CAL", "autoname": "autoincrement", "sort_field": "creation", "fields": [
        F("movimento_id", "Int", **IDX, reqd=1, in_list_view=1), F("articolo_id", **IDX, reqd=1, in_list_view=1),
        F("quantita_ordinata", "Float"), F("quantita", "Float", in_list_view=1), F("prezzo", "Float"), F("sconto", "Float"),
        F("etichette", "Int"), F("totale", "Float"), F("ordine_riga_id", "Int", **IDX), F("aggiunto_il", "Datetime"),
        F("quantita_contata", "Float"), F("azione"), F("anno_acquisto", "Int"),
    ]},
    {"name": "Inevasi Annullati CAL", "autoname": "autoincrement", "fields": [
        F("ordine_riga_id", "Int", **IDX, reqd=1), F("quantita", "Float", reqd=1), F("motivo", "Small Text"),
        F("annullato_da"), F("annullato_il", "Datetime"),
    ]},
    {"name": "Utente Autorizzato CAL", "autoname": "field:email", "fields": [
        F("email", reqd=1, unique=1, in_list_view=1), F("nome", in_list_view=1), F("ruolo"),
        F("sedi", "Small Text"), F("ruoli", "Small Text", in_list_view=1), F("bloccato", "Check"), F("creato_il", "Datetime"),
    ]},
]

INDIRIZZO = ["indirizzo", "cap", "citta", "provincia", "telefono", "email", "nazione"]


def tabelle():
    print("== Tabelle dei movimenti")
    for d in DOCTYPE:
        if erp.esiste("DocType", d["name"]):
            print("  c'è già:", d["name"])
            continue
        erp.crea({"doctype": "DocType", "module": "Stock", "custom": 1, "permissions": PERMESSI, **d})
        print("  creata:", d["name"])
    print("== Campi indirizzo di fornitori e clienti")
    for dt in ("Supplier", "Customer"):
        prima = "cal_id_vecchio"
        for c in INDIRIZZO:
            nome = f"{dt}-cal_{c}"
            if not erp.esiste("Custom Field", nome):
                erp.crea({"doctype": "Custom Field", "dt": dt, "fieldname": f"cal_{c}", "label": c.capitalize(),
                          "fieldtype": "Data", "insert_after": prima})
            prima = f"cal_{c}"
    if not erp.esiste("Custom Field", "Customer-cal_cellulare"):
        erp.crea({"doctype": "Custom Field", "dt": "Customer", "fieldname": "cal_cellulare", "label": "Cellulare",
                  "fieldtype": "Data", "insert_after": "cal_telefono"})


def montaggio():
    """Articoli montati (es. calice = nodo in alabastro + coppa): tabella dei pezzi dentro l'articolo."""
    print("== Montaggio: pezzi che compongono un articolo")
    if not erp.esiste("DocType", "Componente Articolo CAL"):
        erp.crea({"doctype": "DocType", "module": "Stock", "custom": 1, "istable": 1, "editable_grid": 1, "name": "Componente Articolo CAL",
                  "fields": [F("articolo", "Link", options="Item", reqd=1, in_list_view=1),
                             F("quantita", "Float", reqd=1, in_list_view=1, default="1")]})
        print("  creata: Componente Articolo CAL")
    if not erp.esiste("Custom Field", "Item-cal_componenti"):
        erp.crea({"doctype": "Custom Field", "dt": "Item", "fieldname": "cal_componenti", "label": "Composto da (pezzi da montare)",
                  "fieldtype": "Table", "options": "Componente Articolo CAL", "insert_after": "cal_materiali"})
        print("  creato il campo Item-cal_componenti")


def leggi(nome):
    with (CARTELLA / nome).open(newline="", encoding="utf-8-sig") as fh:
        return list(csv.DictReader(fh))


def indirizzi():
    print("== Indirizzi di fornitori e clienti (dai CSV di Supabase)")
    for dt, file in (("Supplier", "fornitori_rows.csv"), ("Customer", "clienti_rows.csv")):
        mappa = {x["cal_id_supabase"]: x["name"] for x in erp.lista(dt, ["name", "cal_id_supabase"], [["cal_id_supabase", "is", "set"]])}
        n = 0
        for r in leggi(file):
            campi = {f"cal_{c}": (r.get(c) or "").strip() or None for c in INDIRIZZO}
            if dt == "Customer":
                campi["cal_cellulare"] = None
            if r["id"] in mappa and any(campi.values()):
                erp.aggiorna(dt, mappa[r["id"]], campi)
                n += 1
        print(f"  {dt}: {n} aggiornati")


def utenti():
    """Utenti autorizzati da riferimenti/supabase-export/utenti-autorizzati.json (dati veri: il file non va su GitHub)."""
    print("== Utenti autorizzati")
    file = CARTELLA / "utenti-autorizzati.json"
    if not file.exists():
        return print("  manca", file.name, "- saltato")
    for u in json.loads(file.read_text(encoding="utf-8")):
        email, nome, ruoli = u["email"], u.get("nome"), u.get("ruoli") or ["operatore"]
        if not erp.esiste("Utente Autorizzato CAL", email):
            erp.crea({"doctype": "Utente Autorizzato CAL", "email": email, "nome": nome, "ruolo": ruoli[0],
                      "sedi": "[]", "ruoli": json.dumps(ruoli), "bloccato": 0})
            print("  aggiunto:", email)


def esistenze():
    """Giacenza di partenza come movimenti 'esistenza' (uno per sede e anno, data 01/01): così i calcoli del prototipo
    fatti sui movimenti (lotti per anno, scheda articolo) tornano uguali alla giacenza vera di ERPNext."""
    print("== Giacenze di partenza come movimenti 'esistenza'")
    if erp.lista("Movimento CAL", ["name"], [["tipo", "=", "esistenza"]], limite=1):
        return print("  già fatte")
    art = {x["cal_id_supabase"]: x["name"] for x in erp.lista("Item", ["name", "cal_id_supabase"], [["cal_id_supabase", "is", "set"]])}
    gruppi = defaultdict(list)
    for r in leggi("giacenze-per-anno.csv"):
        q = float(r["quantita"])
        if q > 0 and r["articolo_id"] in art:
            gruppi[(r["sede_id"], int(float(r["anno"])))].append((art[r["articolo_id"]], q, float(r["costo"] or 0)))
    for (sede, anno), righe in sorted(gruppi.items()):
        m = erp.crea({"doctype": "Movimento CAL", "tipo": "esistenza", "stato": "Definitivo", "sede_id": sede,
                      "data_movimento": f"{anno}-01-01", "anno_acquisto": anno, "causale": "Giacenza iniziale (da Supabase)",
                      "spese": 0, "magazzino_esterno": 1, "creato_da": "migrazione", "documenti_magazzino": "[]"})
        for it, q, c in righe:
            erp.crea({"doctype": "Riga Movimento CAL", "movimento_id": int(m["name"]), "articolo_id": it, "quantita": q,
                      "prezzo": c, "sconto": 0, "etichette": 0, "totale": round(q * c, 2), "anno_acquisto": anno})
        print(f"  {sede} {anno}: {len(righe)} righe (movimento #{m['name']})", flush=True)


def tipi_magazzino():
    print("== Tipi di movimento di magazzino")
    for nome, scopo in (("Carico gestionale", "Material Receipt"), ("Scarico gestionale", "Material Issue"),
                        ("Trasferimento in viaggio", "Material Transfer")):
        if not erp.esiste("Stock Entry Type", nome):
            erp.crea({"doctype": "Stock Entry Type", "name": nome, "purpose": scopo})
            print("  creato:", nome)


if __name__ == "__main__":
    for f in (tabelle, tipi_magazzino, indirizzi, utenti, esistenze, montaggio):
        try:
            f()
        except ErroreERP as e:
            print("ERRORE:", e)
            raise SystemExit(1)
    print("Fatto.")
