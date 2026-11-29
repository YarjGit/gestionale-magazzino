"""Fase 2 – migrazione dei dati da Supabase a ERPNext (rieseguibile: salta quello che c'è già).

Legge i CSV esportati da Supabase in riferimenti/supabase-export/ (cartella esclusa da GitHub: dati veri).
Ogni file si riconosce dalle colonne, il nome non conta:
  articoli, fornitori, fornitori_sedi, clienti, registro_attivita (Table Editor -> Export CSV)
  giacenze per anno (query nel SQL Editor -> Download CSV)

Cosa porta:  fornitori (+ indirizzo e contatto), clienti, articoli (barcode, fornitori, IVA, prezzi, materiali),
             giacenza attuale per sede e anno di acquisto (lotti + "Stock Reconciliation" di apertura), registro attività.
Cosa NON porta: i movimenti di prova di Supabase (resta la giacenza che ne risulta) e gli utenti (si fanno con il login, fase 3).

Uso:  python3 strumenti/erpnext/fase2_migra.py                      (tutto)
      python3 strumenti/erpnext/fase2_migra.py fornitori articoli    (solo alcune parti)
"""
import csv
import datetime
import json
import os
import pathlib
import sys
import threading
import zoneinfo
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed

from erp import AZIENDA, ERP, ErroreERP

csv.field_size_limit(10_000_000)
CARTELLA = pathlib.Path(os.environ.get("CARTELLA_EXPORT") or pathlib.Path(__file__).resolve().parents[2] / "riferimenti" / "supabase-export")
RAPPORTO = CARTELLA / "rapporto-migrazione.txt"
OGGI = datetime.date.today().isoformat()
ROMA = zoneinfo.ZoneInfo("Europe/Rome")
erp = ERP()
problemi = defaultdict(list)
_lock = threading.Lock()


def problema(parte, testo):
    with _lock:
        problemi[parte].append(testo)


# ---------------------------------------------------------------- lettura dei CSV
FIRME = {  # colonne che riconoscono ogni file
    "articoli": {"codice", "descrizione", "costo_netto", "prezzo_vendita_ivato"},
    "fornitori": {"codice", "ragione_sociale"},
    "fornitori_sedi": {"fornitore_id", "sede_id"},
    "clienti": {"codice", "nome", "partita_iva"},
    "registro": {"quando", "attivita", "dettagli"},
    "giacenze": {"sede_id", "articolo_id", "anno", "quantita"},
}


def leggi_csv():
    trovati = {}
    for f in sorted(CARTELLA.glob("*.csv")):
        with f.open(newline="", encoding="utf-8-sig") as fh:
            righe = list(csv.DictReader(fh))
        colonne = set(righe[0].keys()) if righe else set()
        for nome, firma in FIRME.items():
            if firma <= colonne and nome not in trovati:
                # fornitori_sedi ha anche "creato_il"; "fornitori" non ha sede_id: le firme non si sovrappongono
                if nome == "clienti" and "ragione_sociale" in colonne:
                    continue
                trovati[nome] = righe
                print(f"  {f.name}: {nome} ({len(righe)} righe)")
                break
    return trovati


def v(x):
    """Valore vuoto -> None."""
    return None if x is None or str(x).strip() == "" else str(x).strip()


def num(x, predef=0.0):
    try:
        return float(x) if v(x) is not None else predef
    except ValueError:
        return predef


def vero(x):
    return str(x).strip().lower() in ("true", "t", "1", "yes")


def paese(nazione):
    n = (v(nazione) or "Italia").lower()
    return {"italia": "Italy", "italy": "Italy", "san marino": "San Marino", "città del vaticano": "Holy See (Vatican City State)",
            "vaticano": "Holy See (Vatican City State)", "germania": "Germany", "francia": "France", "spagna": "Spain",
            "svizzera": "Switzerland", "austria": "Austria", "polonia": "Poland", "malta": "Malta"}.get(n, "Italy")


def ean13_valido(code):
    if not code or len(code) != 13 or not code.isdigit():
        return False
    s = sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(code[:12]))
    return (10 - s % 10) % 10 == int(code[12])


def parallelo(funzione, elementi, lavoratori=4, etichetta=""):
    fatti = 0
    with ThreadPoolExecutor(lavoratori) as ex:
        futuri = [ex.submit(funzione, e) for e in elementi]
        for _ in as_completed(futuri):
            fatti += 1
            if fatti % 250 == 0:
                print(f"    {etichetta} {fatti}/{len(elementi)}", flush=True)


# ---------------------------------------------------------------- mappe già presenti in ERPNext
def mappa(doctype):
    return {x["cal_id_supabase"]: x["name"] for x in
            erp.lista(doctype, ["name", "cal_id_supabase"], [["cal_id_supabase", "is", "set"]])}


def mappa_sedi():
    return {x["cal_sede_id"]: x["name"] for x in erp.lista("Warehouse", ["name", "cal_sede_id"], [["cal_sede_id", "is", "set"]])}


# ---------------------------------------------------------------- indirizzi e contatti
def indirizzo_e_contatto(r, doctype, nome, titolo):
    if v(r.get("citta")) or v(r.get("indirizzo")):
        try:
            erp.crea({"doctype": "Address", "address_title": titolo, "address_type": "Billing",
                      "address_line1": v(r.get("indirizzo")) or v(r.get("citta")), "city": v(r.get("citta")) or "-",
                      "pincode": v(r.get("cap")), "state": v(r.get("provincia")), "country": paese(r.get("nazione")),
                      "is_primary_address": 1, "links": [{"link_doctype": doctype, "link_name": nome}]})
        except ErroreERP as e:
            problema(doctype, f"{titolo}: indirizzo non salvato ({str(e)[-150:]})")
    email, tel, cell = v(r.get("email")), v(r.get("telefono")), v(r.get("cellulare"))
    if email or tel or cell:
        c = {"doctype": "Contact", "first_name": titolo[:140], "links": [{"link_doctype": doctype, "link_name": nome}],
             "email_ids": [], "phone_nos": []}
        if email:
            c["email_ids"].append({"email_id": email.split(";")[0].split(",")[0].strip(), "is_primary": 1})
        if tel:
            c["phone_nos"].append({"phone": tel, "is_primary_phone": 1})
        if cell:
            c["phone_nos"].append({"phone": cell, "is_primary_mobile_no": 1})
        try:
            erp.crea(c)
        except ErroreERP as e:
            problema(doctype, f"{titolo}: contatto non salvato ({str(e)[-150:]})")


# ---------------------------------------------------------------- fornitori
def fornitori(dati):
    print("\n== Fornitori")
    righe, sedi = dati.get("fornitori"), mappa_sedi()
    if not righe:
        return print("  manca il CSV dei fornitori")
    per_sede = defaultdict(list)
    for fs in dati.get("fornitori_sedi", []):
        if fs["sede_id"] in sedi:
            per_sede[fs["fornitore_id"]].append({"sede": sedi[fs["sede_id"]]})
    gia = mappa("Supplier")
    nuovi = 0

    def uno(r):
        nonlocal nuovi
        if r["id"] in gia:
            return
        nome = v(r["ragione_sociale"]) or v(r["codice"])
        doc = {"doctype": "Supplier", "supplier_name": nome,
               "supplier_group": "Nostre sedi" if v(r.get("sede_collegata")) else "Fornitori",
               "supplier_type": "Company", "country": paese(r.get("nazione")),
               "tax_id": v(r.get("partita_iva")), "fiscal_code": v(r.get("codice_fiscale")),
               "cal_codice": v(r["codice"]), "cal_sede_collegata": sedi.get(v(r.get("sede_collegata")) or ""),
               "cal_cellulare": v(r.get("cellulare")), "cal_note": v(r.get("note")),
               "cal_id_supabase": r["id"], "cal_id_vecchio": v(r.get("id_vecchio")), "cal_sedi": per_sede.get(r["id"], [])}
        try:
            creato = erp.crea(doc)
        except ErroreERP as e:
            if "Duplicate" in str(e) or "esiste" in str(e).lower():
                doc["supplier_name"] = f"{nome} ({r['codice']})"
                creato = erp.crea(doc)
                problema("Supplier", f"{nome}: nome già usato, salvato come '{doc['supplier_name']}'")
            else:
                return problema("Supplier", f"{nome} ({r['codice']}): NON salvato – {str(e)[-200:]}")
        indirizzo_e_contatto(r, "Supplier", creato["name"], nome)
        with _lock:
            nuovi += 1

    parallelo(uno, righe, etichetta="fornitori")
    print(f"  nuovi: {nuovi}, già presenti: {len(gia)}")


# ---------------------------------------------------------------- clienti
def clienti(dati):
    print("\n== Clienti")
    righe = dati.get("clienti")
    if not righe:
        return print("  manca il CSV dei clienti")
    gia = mappa("Customer")
    nuovi = 0
    for r in righe:
        if r["id"] in gia:
            continue
        nome = v(r["nome"]) or v(r["codice"])
        azienda = bool(v(r.get("partita_iva")))
        doc = {"doctype": "Customer", "customer_name": nome, "customer_type": "Company" if azienda else "Individual",
               "customer_group": "Commercial" if azienda else "Individual", "territory": "Italy",
               "tax_id": v(r.get("partita_iva")), "fiscal_code": v(r.get("codice_fiscale")),
               "cal_codice": v(r["codice"]), "cal_tipo": v(r.get("tipo")), "cal_id_supabase": r["id"],
               "cal_id_vecchio": v(r.get("id_vecchio"))}
        try:
            creato = erp.crea(doc)
        except ErroreERP as e:
            problema("Customer", f"{nome}: NON salvato – {str(e)[-200:]}")
            continue
        indirizzo_e_contatto(r, "Customer", creato["name"], nome)
        nuovi += 1
    print(f"  nuovi: {nuovi}, già presenti: {len(gia)}")


# ---------------------------------------------------------------- articoli
IVA = {"22": "Italy VAT 22% - AL", "04": "Italy VAT 4% - AL", "4": "Italy VAT 4% - AL"}  # tutto il resto: 0%


def materiali(testo):
    try:
        lista = json.loads(testo) if v(testo) else []
    except ValueError:
        return []
    campi = ("materiale", "fornitore", "quantita", "info", "costo")
    return [{k: m.get(k) for k in campi if m.get(k) not in (None, "")} for m in lista if isinstance(m, dict)]


def articoli(dati):
    print("\n== Articoli")
    righe = dati.get("articoli")
    if not righe:
        return print("  manca il CSV degli articoli")
    forn = mappa("Supplier")
    gia = mappa("Item")
    conta_barcode = Counter(v(r.get("barcode")) for r in righe if v(r.get("barcode")))
    nuovi = 0

    def uno(r):
        nonlocal nuovi
        if r["id"] in gia:
            return
        codice = r["codice"].strip()
        if "<" in codice or ">" in codice:  # ERPNext non li accetta nei codici
            nuovo = codice.replace(">", "+").replace("<", "-")
            problema("Item", f"{codice}: codice cambiato in '{nuovo}' (ERPNext non accetta < e >)")
            codice = nuovo
        descr = v(r["descrizione"]) or codice
        bc = v(r.get("barcode"))
        f1, f2 = forn.get(v(r.get("fornitore_id")) or ""), forn.get(v(r.get("fornitore2_id")) or "")
        um = "Meter" if (v(r.get("unita_misura")) or "").lower().startswith("metr") else "Nos"
        doc = {
            "doctype": "Item", "item_code": codice, "item_name": descr[:140], "description": descr,
            "item_group": "Products", "stock_uom": um, "is_stock_item": 1, "include_item_in_manufacturing": 0,
            "has_batch_no": 1, "create_new_batch": 0, "disabled": 0 if vero(r.get("attivo", "true")) else 1,
            "valuation_rate": num(r.get("costo_netto")),
            "taxes": [{"item_tax_template": IVA.get(v(r.get("aliquota_iva")) or "22", "IVA 0% - AL")}],
            "barcodes": [], "supplier_items": [], "item_defaults": [{"company": AZIENDA, "default_supplier": f1}],
            "cal_costo_lordo": num(r.get("costo_lordo")), "cal_sconto": num(r.get("sconto")),
            "cal_costo_netto": num(r.get("costo_netto")), "cal_ricarico": num(r.get("ricarico")),
            "cal_spese_confezione": num(r.get("spese_confezione")), "cal_spese_imballaggio": num(r.get("spese_imballaggio")),
            "cal_spese_accessorie": num(r.get("spese_accessorie")), "cal_arrotondamento": num(r.get("arrotondamento")),
            "cal_prezzo_vendita": num(r.get("prezzo_vendita")), "cal_prezzo_vendita_ivato": num(r.get("prezzo_vendita_ivato")),
            "cal_anno_listino": int(num(r.get("anno_listino"))) or None, "cal_categoria": v(r.get("categoria")),
            "cal_sottocategoria": v(r.get("sottocategoria")), "cal_tipologia": v(r.get("tipologia")),
            "cal_provenienza": v(r.get("provenienza")), "cal_scaffale": v(r.get("scaffale")),
            "cal_fornitore_dedotto": 1 if vero(r.get("fornitore_dedotto")) else 0,
            "cal_scorta_minima": num(r.get("scorta_minima")), "cal_annotazioni": v(r.get("annotazioni")),
            "cal_id_supabase": r["id"], "cal_id_vecchio": v(r.get("id_vecchio")), "cal_materiali": materiali(r.get("materiali")),
        }
        if bc and conta_barcode[bc] > 1:
            doc["cal_barcode_condiviso"] = bc  # in comune con altri articoli: la pistola farà scegliere
        elif bc:
            doc["barcodes"].append({"barcode": bc, "barcode_type": "EAN" if ean13_valido(bc) else ""})
        for f in dict.fromkeys(x for x in (f1, f2) if x):
            doc["supplier_items"].append({"supplier": f})
        try:
            erp.crea(doc)
        except ErroreERP as e:
            return problema("Item", f"{codice}: NON salvato – {str(e)[-250:]}")
        with _lock:
            nuovi += 1

    parallelo(uno, righe, etichetta="articoli")
    condivisi = sum(1 for b, n in conta_barcode.items() if n > 1)
    if condivisi:
        problema("Item", f"{condivisi} barcode sono su più articoli: salvati in 'Barcode in comune con altri articoli'")
    print(f"  nuovi: {nuovi}, già presenti: {len(gia)}")


# ---------------------------------------------------------------- giacenze per anno
def giacenze(dati):
    print("\n== Giacenze per sede e anno di acquisto")
    righe = dati.get("giacenze")
    if not righe:
        return print("  manca il CSV delle giacenze per anno")
    sedi, art = mappa_sedi(), mappa("Item")
    fatti = {x["cal_id_supabase"] for x in erp.lista("Stock Reconciliation", ["cal_id_supabase"],
                                                      [["cal_tipo_movimento", "=", "esistenza"], ["docstatus", "in", [0, 1]]])}  # 0 = in coda di conferma
    per_sede = defaultdict(list)
    for r in righe:
        q = num(r["quantita"])
        item, wh, anno = art.get(r["articolo_id"]), sedi.get(r["sede_id"]), int(num(r["anno"]))
        if not item:
            problema("Giacenze", f"{r['sede_id']} {r.get('codice')} {anno}: articolo non migrato, saltato ({q})")
        elif not wh:
            problema("Giacenze", f"sede {r['sede_id']} sconosciuta, saltata")
        elif q < 0:
            problema("Giacenze", f"{r['sede_id']} {r.get('codice')} anno {anno}: quantità NEGATIVA {q} – non caricata (da controllare)")
        elif q > 0:
            per_sede[r["sede_id"]].append((item, anno, q, num(r.get("costo"))))

    # lotti: uno per articolo e anno, con data 01/01 dell'anno (così si scarica prima il più vecchio)
    lotti = {(i, a) for rs in per_sede.values() for i, a, _, _ in rs}
    esistenti = {x["name"] for x in erp.lista("Batch", ["name"], [["batch_id", "like", "%-%"]])}

    def crea_lotto(ia):
        item, anno = ia
        nome = f"{item}-{anno}"
        if nome in esistenti:
            return
        try:
            erp.crea({"doctype": "Batch", "batch_id": nome, "item": item, "manufacturing_date": f"{anno}-01-01",
                      "cal_anno_acquisto": anno})
        except ErroreERP as e:
            if "Duplicate" not in str(e):
                problema("Giacenze", f"lotto {nome} non creato – {str(e)[-150:]}")

    print(f"  lotti da preparare: {len(lotti)}")
    parallelo(crea_lotto, sorted(lotti), etichetta="lotti")

    for sede_id, rs in per_sede.items():
        wh = sedi[sede_id]
        rs.sort()
        for n, i in enumerate(range(0, len(rs), 300), start=1):
            chiave = f"esistenza-{sede_id}-{n}"
            if chiave in fatti:
                print(f"  {wh} blocco {n}: già caricato")
                continue
            items = [{"item_code": it, "warehouse": wh, "qty": q, "valuation_rate": c, "allow_zero_valuation_rate": 1 if c == 0 else 0,
                      "batch_no": f"{it}-{a}", "use_serial_batch_fields": 1, "cal_anno_acquisto": a}
                     for it, a, q, c in rs[i:i + 300]]
            doc = {"doctype": "Stock Reconciliation", "company": AZIENDA, "purpose": "Opening Stock",
                   "posting_date": OGGI, "set_posting_time": 1, "posting_time": "00:00:01",
                   "cal_tipo_movimento": "esistenza", "cal_sede": wh, "cal_stato": "Definitivo",
                   "cal_causale": "Giacenza iniziale da Supabase", "cal_id_supabase": chiave, "items": items}
            try:
                try:
                    erp.conferma(erp.chiama("frappe.client.insert", doc=doc))
                except ErroreERP as e:
                    # articolo con lotti divisi tra due blocchi: il secondo blocco è una rettifica, non un'apertura
                    if "already have stock transactions" not in str(e) and "hanno già" not in str(e):
                        raise
                    doc["purpose"] = "Stock Reconciliation"
                    erp.conferma(erp.chiama("frappe.client.insert", doc=doc))
                print(f"  {wh} blocco {n}: {len(items)} righe caricate", flush=True)
            except ErroreERP as e:
                problema("Giacenze", f"{wh} blocco {n} NON caricato – {str(e)[-300:]}")
                print(f"  {wh} blocco {n}: ERRORE (vedi rapporto)")


# ---------------------------------------------------------------- registro attività
def registro(dati):
    print("\n== Registro attività")
    righe = dati.get("registro")
    if not righe:
        return print("  manca il CSV del registro")
    if erp.lista("Registro Attivita CAL", ["name"], limite=1):
        return print("  già caricato")

    def ora(t):
        try:
            d = datetime.datetime.fromisoformat(t.replace(" ", "T").replace("+00", "+00:00") if t.endswith("+00") else t.replace(" ", "T"))
            return (d.astimezone(ROMA) if d.tzinfo else d).strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            return None

    for r in sorted(righe, key=lambda x: x["quando"]):
        erp.crea({"doctype": "Registro Attivita CAL", "quando": ora(r["quando"]), "email": v(r.get("email")),
                  "sede": v(r.get("sede")), "attivita": v(r.get("attivita")) or "-", "dettagli": v(r.get("dettagli")),
                  "tabella": v(r.get("tabella")), "riferimento": v(r.get("riferimento")), "dispositivo": v(r.get("dispositivo"))})
    print(f"  righe caricate: {len(righe)}")


# ---------------------------------------------------------------- confronto finale
def confronto(dati):
    print("\n== Confronto Supabase / ERPNext")
    sedi = mappa_sedi()
    attesi = defaultdict(float)
    for r in dati.get("giacenze", []):
        if num(r["quantita"]) > 0:
            attesi[r["sede_id"]] += num(r["quantita"])
    for sede_id, q in sorted(attesi.items()):
        wh = sedi.get(sede_id)
        letti = sum(b["actual_qty"] for b in erp.lista("Bin", ["actual_qty"], [["warehouse", "=", wh]]))
        segno = "OK" if abs(letti - q) < 0.01 else "DIVERSO"
        print(f"  {segno:8} {wh}: Supabase {q:,.1f} pezzi (senza i negativi) / ERPNext {letti:,.1f}")
    for dt, parte in (("Supplier", "fornitori"), ("Customer", "clienti"), ("Item", "articoli")):
        print(f"  {dt}: Supabase {len(dati.get(parte, []))} / ERPNext {len(mappa(dt))}")


PARTI = {"fornitori": fornitori, "clienti": clienti, "articoli": articoli, "giacenze": giacenze, "registro": registro}

if __name__ == "__main__":
    scelte = sys.argv[1:] or list(PARTI)
    print("== File trovati in", CARTELLA)
    dati = leggi_csv()
    for s in scelte:
        PARTI[s](dati)
    confronto(dati)
    with RAPPORTO.open("w", encoding="utf-8") as fh:
        fh.write(f"Migrazione del {datetime.datetime.now():%d/%m/%Y %H:%M}\n")
        for parte, lista in problemi.items():
            fh.write(f"\n== {parte} ({len(lista)})\n" + "\n".join(lista) + "\n")
    print(f"\nProblemi: {sum(len(x) for x in problemi.values())} – elenco completo in {RAPPORTO}")
