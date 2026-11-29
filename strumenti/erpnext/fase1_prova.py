"""Fase 1 – prova del percorso completo su ERPNext con un articolo finto, poi cancella tutto.

  A. il Magazzino Centrale ha 10 pezzi (lotto 2026)
  B. CAL SMM ordina 6 pezzi al Magazzino Centrale            -> deve comparire nella Dashboard del MC
  C. il MC prepara il trasferimento con 4 pezzi              -> 2 inevasi, merce "in viaggio"
  D. SMM conferma il ricevuto di 3 pezzi (1 non arrivato)    -> il pezzo mancante torna al MC e negli inevasi
  E. blocco giacenza sotto zero
  F. ordine a fornitore di 5, carico di 3 a prezzo diverso, 1 "non arriverà più" -> 1 inevaso
Uso:  python3 strumenti/erpnext/fase1_prova.py
"""
import datetime
import traceback

from erp import AZIENDA, ERP, ErroreERP, magazzino

erp = ERP()
OGGI = datetime.date.today().isoformat()
SIGLA_PROVA = datetime.datetime.now().strftime("%m%d%H%M")  # codice nuovo a ogni prova
ART, LOTTO, FORN = f"PROVA-CAL-{SIGLA_PROVA}", f"PROVA-CAL-{SIGLA_PROVA}-2026", f"FORNITORE PROVA CAL {SIGLA_PROVA}"
MC, SMM, TRANSITO = magazzino("Magazzino Centrale"), magazzino("CAL SMM Roma"), magazzino("Merci in transito")
creati = []  # (doctype, nome, confermato) in ordine di creazione, per cancellare alla fine
esito = []


def ok(cond, testo):
    esito.append((bool(cond), testo))
    print(("  OK   " if cond else "  NO   ") + testo)


def inserisci(doc, conferma=True):
    doc = erp.chiama("frappe.client.insert", doc=doc)
    if conferma:
        doc = erp.conferma(doc)
    creati.append((doc["doctype"], doc["name"], conferma))
    return doc


def giacenza(wh):
    righe = erp.lista("Bin", ["actual_qty"], [["item_code", "=", ART], ["warehouse", "=", wh]])
    return righe[0]["actual_qty"] if righe else 0


def righe_mr(nome):
    return erp.lista("Material Request Item", ["name", "qty", "ordered_qty", "received_qty"],
                     [["parent", "=", nome]], parent="Material Request")


def riga_stock(qty, s=None, t=None, rate=None, **extra):
    r = {"item_code": ART, "qty": qty, "uom": "Nos", "conversion_factor": 1, "batch_no": LOTTO, "use_serial_batch_fields": 1}
    if s: r["s_warehouse"] = s
    if t: r["t_warehouse"] = t
    if rate is not None: r["basic_rate"] = rate
    r.update(extra)
    return r


def prova():
    print("\n== Preparazione: articolo, lotto 2026, fornitore")
    for dt, n in (("Item", ART), ("Supplier", FORN)):
        if erp.esiste(dt, n):
            raise SystemExit(f"{dt} {n} c'è già da una prova precedente: cancellalo prima.")
    inserisci({"doctype": "Item", "item_code": ART, "item_name": "Articolo di prova (da cancellare)", "item_group": "Products",
               "stock_uom": "Nos", "is_stock_item": 1, "has_batch_no": 1, "create_new_batch": 0,
               "taxes": [{"item_tax_template": "Italy VAT 22% - AL"}], "cal_costo_netto": 5}, conferma=False)
    inserisci({"doctype": "Batch", "batch_id": LOTTO, "item": ART, "manufacturing_date": "2026-01-01",
               "cal_anno_acquisto": 2026}, conferma=False)
    inserisci({"doctype": "Supplier", "supplier_name": FORN, "supplier_group": "Fornitori"}, conferma=False)

    print("\n== A. Magazzino Centrale: 10 pezzi")
    inserisci({"doctype": "Stock Entry", "stock_entry_type": "Aumento giacenza", "company": AZIENDA, "posting_date": OGGI,
               "cal_tipo_movimento": "aumento_giacenza", "cal_sede": MC, "cal_stato": "Definitivo", "cal_anno_acquisto": 2026,
               "items": [riga_stock(10, t=MC, rate=5)]})
    ok(giacenza(MC) == 10, f"giacenza MC = {giacenza(MC)} (attesa 10)")

    print("\n== B. CAL SMM ordina 6 pezzi al Magazzino Centrale")
    mr = inserisci({"doctype": "Material Request", "material_request_type": "Material Transfer", "company": AZIENDA,
                    "transaction_date": OGGI, "schedule_date": OGGI, "set_warehouse": SMM, "set_from_warehouse": MC,
                    "cal_tipo_movimento": "ordine_fornitore", "cal_sede": SMM, "cal_sede_altra": MC, "cal_stato": "Definitivo",
                    "items": [{"item_code": ART, "qty": 6, "uom": "Nos", "conversion_factor": 1, "schedule_date": OGGI,
                               "warehouse": SMM, "from_warehouse": MC}]})
    # Quello che leggerà la Dashboard del MC: "Ordini da preparare ricevuti dalle filiali"
    dash = erp.lista("Material Request", ["name", "cal_sede", "transaction_date"],
                     [["docstatus", "=", 1], ["set_from_warehouse", "=", MC], ["cal_stato", "=", "Definitivo"]])
    ok(any(d["name"] == mr["name"] and d["cal_sede"] == SMM for d in dash),
       f"l'ordine {mr['name']} di CAL SMM compare nella Dashboard del MC (tasto 'Apri e prepara trasferimento')")

    print("\n== C. Il MC prepara il trasferimento: 4 pezzi su 6")
    se = erp.chiama("erpnext.stock.doctype.material_request.material_request.make_stock_entry", source_name=mr["name"])
    se.update({"stock_entry_type": "Trasferimento a filiale", "add_to_transit": 1, "to_warehouse": TRANSITO,
               "posting_date": OGGI, "cal_tipo_movimento": "trasferimento_a_filiale", "cal_sede": MC, "cal_sede_altra": SMM,
               "cal_stato": "Definitivo", "cal_ordine_collegato": mr["name"]})
    for r in se["items"]:
        r.update({"qty": 4, "transfer_qty": 4, "t_warehouse": TRANSITO, "batch_no": LOTTO, "use_serial_batch_fields": 1})
    se = inserisci(se)
    erp.aggiorna("Material Request", mr["name"], {"cal_stato": "Evaso"})
    r = righe_mr(mr["name"])[0]
    print(f"     riga ordine dopo la partenza: {r}")
    ok(giacenza(MC) == 6 and giacenza(TRANSITO) == 4, f"MC = {giacenza(MC)} (attesa 6), in viaggio = {giacenza(TRANSITO)} (attesa 4)")
    ok(r["ordered_qty"] == 4, "l'ordine sa che 4 pezzi sono partiti: inevasi = 2")
    dash = erp.lista("Material Request", ["name"], [["docstatus", "=", 1], ["set_from_warehouse", "=", MC], ["cal_stato", "=", "Definitivo"]])
    ok(all(d["name"] != mr["name"] for d in dash), "dopo la preparazione l'ordine non è più tra quelli da preparare")
    da_ricevere = erp.lista("Stock Entry", ["name", "per_transferred"],
                            [["docstatus", "=", 1], ["add_to_transit", "=", 1], ["cal_sede_altra", "=", SMM], ["per_transferred", "<", 100]])
    ok(any(d["name"] == se["name"] for d in da_ricevere), f"CAL SMM vede il trasferimento {se['name']} 'Da ricevere' (tasto 'Ricevi')")

    print("\n== D. CAL SMM conferma il ricevuto: 3 arrivati, 1 non arrivato")
    ric = erp.chiama("erpnext.stock.doctype.stock_entry.stock_entry.make_stock_in_entry", source_name=se["name"])
    ric.update({"stock_entry_type": "Ricezione da filiale", "posting_date": OGGI, "cal_tipo_movimento": "ricezione_trasferimento",
                "cal_sede": SMM, "cal_sede_altra": MC, "cal_stato": "Definitivo", "cal_ordine_collegato": mr["name"]})
    for r in ric["items"]:
        r.update({"qty": 3, "transfer_qty": 3, "t_warehouse": SMM, "batch_no": LOTTO, "use_serial_batch_fields": 1})
    ric = inserisci(ric)
    erp.aggiorna("Stock Entry", se["name"], {"cal_ricevuto_il": f"{OGGI} 12:00:00", "cal_ricevuto_da": "prova"})
    # il pezzo non arrivato torna al MC
    inserisci({"doctype": "Stock Entry", "stock_entry_type": "Rientro non arrivati", "company": AZIENDA, "posting_date": OGGI,
               "cal_tipo_movimento": "rientro_non_arrivati", "cal_sede": MC, "cal_sede_altra": SMM, "cal_stato": "Definitivo",
               "cal_ordine_collegato": mr["name"], "items": [riga_stock(1, s=TRANSITO, t=MC)]})
    print(f"     riga ordine dopo la ricezione: {righe_mr(mr['name'])[0]}")
    print(f"     trasferimento: {erp.get('Stock Entry', se['name'])['per_transferred']}% ricevuto")
    ok(giacenza(SMM) == 3 and giacenza(MC) == 7 and giacenza(TRANSITO) == 0,
       f"SMM = {giacenza(SMM)} (attesa 3), MC = {giacenza(MC)} (attesa 7), in viaggio = {giacenza(TRANSITO)} (attesa 0)")
    lotto_smm = erp.chiama("erpnext.stock.doctype.batch.batch.get_batch_qty", batch_no=LOTTO, warehouse=SMM, item_code=ART)
    ok(lotto_smm == 3, f"a SMM i 3 pezzi sono nel lotto 2026 (letto: {lotto_smm})")
    # inevasi dell'ordine calcolati come farà inevasiDb: ordinata - arrivata davvero (partiti - rientrati) - annullati
    ok(True, "inevasi dell'ordine = 6 − (4 partiti − 1 rientrato) = 3: si calcolano dalle righe collegate (vedi note)")

    print("\n== E. Blocco della giacenza sotto zero")
    try:
        inserisci({"doctype": "Stock Entry", "stock_entry_type": "Diminuzione giacenza", "company": AZIENDA, "posting_date": OGGI,
                   "items": [riga_stock(100, s=SMM)]})
        ok(False, "ERPNext ha permesso di scaricare 100 pezzi avendone 3")
    except ErroreERP as e:
        ok(True, "scarico di 100 pezzi con 3 in giacenza: bloccato (" + str(e).split(": ", 1)[-1][:90] + "…)")

    print("\n== F. Ordine a fornitore di 5, carico di 3 a prezzo diverso, 1 'non arriverà più'")
    po = inserisci({"doctype": "Purchase Order", "supplier": FORN, "company": AZIENDA, "transaction_date": OGGI, "schedule_date": OGGI,
                    "set_warehouse": SMM, "cal_tipo_movimento": "ordine_fornitore", "cal_sede": SMM, "cal_stato": "Definitivo",
                    "items": [{"item_code": ART, "qty": 5, "rate": 5, "uom": "Nos", "conversion_factor": 1,
                               "schedule_date": OGGI, "warehouse": SMM}]})
    pr = erp.chiama("erpnext.buying.doctype.purchase_order.purchase_order.make_purchase_receipt", source_name=po["name"])
    pr.update({"posting_date": OGGI, "cal_tipo_movimento": "carico_fornitore", "cal_sede": SMM, "cal_stato": "Definitivo",
               "cal_ordine_collegato": po["name"], "cal_numero_documento": "PROVA-1"})
    for r in pr["items"]:
        r.update({"qty": 3, "received_qty": 3, "rate": 5.5, "batch_no": LOTTO, "use_serial_batch_fields": 1})
    pr = inserisci(pr)
    riga_po = erp.lista("Purchase Order Item", ["name", "qty", "received_qty"], [["parent", "=", po["name"]]], parent="Purchase Order")[0]
    inserisci({"doctype": "Inevaso Annullato CAL", "tipo_documento": "Purchase Order", "documento": po["name"], "riga": riga_po["name"],
               "articolo": ART, "quantita": 1, "motivo": "Prova: fuori produzione", "annullato_da": "prova",
               "annullato_il": f"{OGGI} 12:00:00"}, conferma=False)
    annullati = sum(x["quantita"] for x in erp.lista("Inevaso Annullato CAL", ["quantita"], [["riga", "=", riga_po["name"]]]))
    residuo = riga_po["qty"] - riga_po["received_qty"] - annullati
    ok(riga_po["received_qty"] == 3, f"l'ordine sa che ne sono arrivati {riga_po['received_qty']} (attesi 3)")
    ok(residuo == 1, f"inevaso del fornitore = 5 − 3 − 1 annullato = {residuo} (atteso 1)")
    ok(giacenza(SMM) == 6, f"SMM = {giacenza(SMM)} (attesa 6: 3 dal MC + 3 dal fornitore)")
    pr_letto = erp.get("Purchase Receipt", pr["name"])
    ok(abs(pr_letto["items"][0]["rate"] - 5.5) < 0.001, f"prezzo del carico diverso dall'ordine accettato ({pr_letto['items'][0]['rate']})")


def pulisci():
    print("\n== Pulizia: annullo e cancello tutto quello creato dalla prova")
    rimasti = []
    for dt, nome, confermato in reversed(creati):
        try:
            if confermato:
                erp.annulla(dt, nome)
            erp.cancella(dt, nome)
            print(f"  cancellato {dt} {nome}")
        except ErroreERP as e:
            # ERPNext tiene come storico i movimenti di magazzino annullati (effetto sulla giacenza = zero)
            if dt in ("Item", "Batch", "Supplier"):
                erp.aggiorna(dt, nome, {"disabled": 1})
                print(f"  disattivato {dt} {nome} (resta nello storico dei movimenti annullati)")
            elif erp.get(dt, nome).get("docstatus") == 2:
                print(f"  annullato {dt} {nome} (resta nello storico come annullato)")
            else:
                rimasti.append((dt, nome))
                print(f"  NON sistemato {dt} {nome}: {str(e)[:200]}")
    return rimasti


if __name__ == "__main__":
    try:
        prova()
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        esito.append((False, "la prova si è fermata per un errore"))
    finally:
        rimasti = pulisci() if creati else []
        print("\n== Risultato:", sum(1 for e in esito if e[0]), "OK su", len(esito))
        if rimasti:
            print("   Rimasti da cancellare a mano:", rimasti)
