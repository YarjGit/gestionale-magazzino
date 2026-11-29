"""Collegamento a ERPNext tramite le API REST ufficiali (nessun file core toccato).

La chiave API NON sta nel progetto: si legge da ~/.config/gestionale-magazzino/erpnext.env
(righe ERPNEXT_URL=..., ERPNEXT_API_KEY=..., ERPNEXT_API_SECRET=...).
"""
import json
import os
import pathlib
import urllib.parse

import requests

FILE_CHIAVI = pathlib.Path.home() / ".config" / "gestionale-magazzino" / "erpnext.env"
AZIENDA = "Apostolato Liturgico"
SIGLA = "AL"  # sigla dell'azienda: ERPNext la aggiunge ai nomi dei magazzini ("CAL SMM Roma - AL")


def _leggi_chiavi():
    valori = {}
    for riga in FILE_CHIAVI.read_text().splitlines():
        if "=" in riga and not riga.strip().startswith("#"):
            k, v = riga.split("=", 1)
            valori[k.strip()] = v.strip()
    valori.update({k: v for k, v in os.environ.items() if k.startswith("ERPNEXT_")})
    return valori


class ErroreERP(Exception):
    pass


class ERP:
    def __init__(self):
        c = _leggi_chiavi()
        self.url = c["ERPNEXT_URL"].rstrip("/")
        self.s = requests.Session()
        self.s.headers.update({
            "Authorization": f"token {c['ERPNEXT_API_KEY']}:{c['ERPNEXT_API_SECRET']}",
            "Accept": "application/json",
        })

    # ---------- base ----------
    def _risposta(self, r):
        try:
            dati = r.json()
        except ValueError:
            dati = {}
        if r.status_code >= 400:
            msg = dati.get("exception") or dati.get("message") or r.text[:500]
            if dati.get("_server_messages"):
                try:
                    msg = " | ".join(json.loads(m).get("message", m) for m in json.loads(dati["_server_messages"]))
                except Exception:
                    pass
            raise ErroreERP(f"{r.status_code} {r.request.method} {urllib.parse.unquote(r.url)[:200]}: {msg}")
        return dati

    @staticmethod
    def _q(testo):
        return urllib.parse.quote(str(testo), safe="")

    def get(self, doctype, nome):
        r = self.s.get(f"{self.url}/api/resource/{self._q(doctype)}/{self._q(nome)}", timeout=60)
        if r.status_code == 404:
            return None
        return self._risposta(r)["data"]

    def esiste(self, doctype, nome):
        r = self.s.get(f"{self.url}/api/method/frappe.client.get_value", params={
            "doctype": doctype, "filters": json.dumps({"name": nome}), "fieldname": "name"}, timeout=60)
        dati = self._risposta(r).get("message")
        return bool(dati)

    def lista(self, doctype, campi=("name",), filtri=None, ordine=None, limite=0, parent=None):
        params = {"doctype": doctype, "fields": json.dumps(list(campi)),
                  "filters": json.dumps(filtri or []), "limit_page_length": limite}
        if ordine:
            params["order_by"] = ordine
        if parent:
            params["parent"] = parent
        r = self.s.get(f"{self.url}/api/method/frappe.client.get_list", params=params, timeout=120)
        return self._risposta(r)["message"]

    def crea(self, doc):
        r = self.s.post(f"{self.url}/api/resource/{self._q(doc['doctype'])}", json=doc, timeout=120)
        return self._risposta(r)["data"]

    def aggiorna(self, doctype, nome, campi):
        r = self.s.put(f"{self.url}/api/resource/{self._q(doctype)}/{self._q(nome)}", json=campi, timeout=120)
        return self._risposta(r)["data"]

    def cancella(self, doctype, nome):
        r = self.s.delete(f"{self.url}/api/resource/{self._q(doctype)}/{self._q(nome)}", timeout=120)
        self._risposta(r)

    def chiama(self, metodo, **params):
        r = self.s.post(f"{self.url}/api/method/{metodo}", json=params, timeout=180)
        return self._risposta(r).get("message")

    # ---------- documenti con conferma (docstatus) ----------
    def conferma(self, doc):
        """Conferma (submit) un documento già salvato o un dizionario nuovo. Restituisce il documento confermato."""
        if not doc.get("name") or doc.get("__islocal"):
            doc = self.crea(doc)
        doc = self.get(doc["doctype"], doc["name"])  # versione fresca (modified aggiornato)
        return self.chiama("frappe.client.submit", doc=doc)

    def annulla(self, doctype, nome):
        return self.chiama("frappe.client.cancel", doctype=doctype, name=nome)

    # ---------- utilità ----------
    def assicura(self, doc, nome=None, aggiorna=True):
        """Crea il documento se manca; se c'è, aggiorna i campi indicati. Rieseguibile senza doppioni."""
        nome = nome or doc.get("name")
        if nome and self.esiste(doc["doctype"], nome):
            if aggiorna:
                campi = {k: v for k, v in doc.items() if k not in ("doctype", "name")}
                if campi:
                    self.aggiorna(doc["doctype"], nome, campi)
            return nome, False
        return self.crea(doc)["name"], True


def magazzino(nome_sede):
    """Nome del magazzino ERPNext di una sede: 'CAL SMM Roma' -> 'CAL SMM Roma - AL'."""
    return f"{nome_sede} - {SIGLA}"
