# Collaudo del prototipo collegato a ERPNext

Ogni riga è una funzione del prototipo. Una pagina passa a ERPNext solo quando tutte le sue righe sono **uguali al prototipo su Supabase**.
Prova: prototipo su ERPNext = http://localhost:8081 (avviare `strumenti/erpnext/server-erpnext.py`); prototipo su Supabase = http://localhost:8080 o il sito online.

Legenda: ⬜ da fare · 🔧 collegata, da provare · ✅ provata da Claude · 👍 provata dall'utente

## Prova automatica del collegamento (29/11/2026, 18 controlli OK, articolo finto poi annullato e disattivato)
Fatta da Claude con `js/erpnext.js` + `js/erpnext-db.js` contro ERPNext (senza browser):
- letture come le pagine: elenchi con unioni (fornitori, clienti, righe, articoli con IVA), giacenze, inevasi, sedi, utenti → ✅
- articolo nuovo con prezzo ai 10 centesimi → ✅ · aumento giacenza con anno scelto (lotto 2024) → ✅
- ordine SMM → Magazzino Centrale tra gli "ordini da preparare" del MC → ✅ · trasferimento: MC −4, 4 in viaggio, inevasi 2 → ✅
- mandare più del dovuto: `ORDINE_GIA_PREPARATO`, giacenza intatta → ✅ · SMM lo vede "Da ricevere" → ✅
- ricevuti 3 su 4: SMM 3 (lotto dell'anno di ricezione), MC 7, in viaggio 0, inevasi 3 → ✅
- vendite: giornata unica (`GIORNATA_ESISTE`), blocco sotto zero ("Giacenza insufficiente … ne mancano 6") con giacenza intatta, modifica della giornata → ✅
- due computer: `CONFLITTO` con chi e quando → ✅ · inventario "solo una parte" con anno 2022 → giacenza = contati nel lotto 2022 → ✅
- registro attività ("Nuovo movimento", "Conferma ricevuto") → ✅ · annullare e cancellare un movimento rimette la merce → ✅
Restano da provare **nel browser** tutte le righe qui sotto (grafica, tasti, stampe).

## 0. Base (tutte le pagine)
| Funzione | Stato |
|---|---|
| Login con email e password dell'utente ERPNext; utente non valido → messaggio | 🔧 |
| Uscita (menu in alto a destra) | 🔧 |
| Scelta sede dopo l'accesso, tasto colorato, cambio sede → Dashboard della sede | 🔧 |
| Registro attività: accesso, uscita, scelta sede, stampe, Excel → "Registro Attivita CAL" | 🔧 |
| Tutte le pagine collegate (js/erpnext-db.js) | 🔧 |
| Cambio password | ⬜ |

## 1. Articoli e ricerca (comune a tutte le schede)
| Funzione | Stato |
|---|---|
| Elenco articoli con giacenza della sede, schede Disponibili / Esauriti / Negativi, filtri, ordinamento, Excel | ✅ dati letti uguali (SMM 11.171,1 · MC 17.766,1); da provare nel browser |
| Filtro fornitore (nome o codice) | ✅ 276 fornitori; della sede: SMM 231, MC 51 |
| Ricerca "aggiungi articolo": parole in qualsiasi ordine, codice esatto e barcode in cima | 🔧 |
| Pistola: barcode della sede, altri barcode dell'articolo, barcode in comune → lista per scegliere | 🔧 |
| Articoli disattivati non si trovano né con la pistola | 🔧 |
| Scheda articolo `articolo.html`: dati, calcolo prezzo (ai 10 centesimi), avvisi codici simili / barcode usati, barcode EAN-13 nuovo al salvataggio | ⬜ |
| Scheda articolo: Giacenza per anno (lotti), Giacenza altre sedi, Movimenti, In arrivo, Prenotati, Disponibile previsto | ⬜ |
| Scheda articolo: Materiali | ⬜ |
| Pagina Giacenze (anni di acquisto, "Anche senza giacenza") | ⬜ |

## 2. Anagrafiche
| Funzione | Stato |
|---|---|
| Fornitori: elenco della sede, "Anche delle altre sedi", colonna "Usato da" | ⬜ |
| Scheda fornitore: codice automatico, sedi che lo usano, "Usalo anche a …", avvisi nome/P.IVA doppi, schede Articoli e Storico | ⬜ |
| Clienti: elenco, scheda, aggiunta al volo | ⬜ |
| Utenti Sito (ruoli, sedi, bloccato) e Attività Utenti | ⬜ |

## 3. Ordini, carichi, inevasi
| Funzione | Stato |
|---|---|
| Ordine a fornitore: solo articoli del fornitore, fornitore obbligatorio, Provvisorio/Definitivo, ⛔ Annulla ordine | ⬜ |
| Ordine a una sede (es. SMM → Magazzino Centrale): "Già in attesa", "Va bene / Ne servono di più", etichetta IN PIÙ | ⬜ |
| Carichi da Fornitori: riquadro "Ordini a fornitori da caricare" → carico collegato (Spedita = quanto manca) | ⬜ |
| Carico: righe (＋, cestino, frecce, − / +, IVA per riga, pistola), riga nuova automatica, righe vuote tolte, sconto, spese | ⬜ |
| Carico Definitivo → giacenza nell'anno del carico; etichette dal carico | ⬜ |
| Scheda "Mancanti": "Negli inevasi" / "Non arriverà più" (motivo obbligatorio) | ⬜ |
| Inevasi: pagina `inevasi.html` (da mandare, da ricevere dalle sedi, dai fornitori), tasti INEVASI / INEVASI IN ATTESA, scheda "Con inevasi" | ⬜ |

## 4. Trasferimenti
| Funzione | Stato |
|---|---|
| Dashboard MC: "Ordini da preparare ricevuti dalle filiali" → "Apri e prepara trasferimento" (Disponibili ora X di Y) | ⬜ |
| Trasferimento da ordine: articoli dell'ordine sopra, inevasi accumulati sotto da spuntare, "Stampa nota" | ⬜ |
| Non si manda più della giacenza (blocco); prezzo = costo d'acquisto | ⬜ |
| Chi riceve: "Da ricevere" in Dashboard e in Trasferimenti da Filiali, "Ricevi", etichette, "Conferma ricevuto" | ⬜ |
| "Segna articoli non arrivati": pezzi a chi manda e negli inevasi, o cancellati col motivo | ⬜ |
| Ordine evaso senza niente da mandare → Evaso senza trasferimento vuoto | ⬜ |

## 5. Vendite
| Funzione | Stato |
|---|---|
| Vendite giornaliere negozio: una giornata al giorno, "già create, vuoi riaprire?", nota obbligatoria per un'altra giornata | ⬜ |
| Vendite e-commerce: lista a parte, una riga per vendita con l'ora, "Aggiungi alle vendite di oggi" | ⬜ |
| "🖨️ Trasferimento del mese" e-commerce su carta intestata | ⬜ |
| Due colleghi che vendono insieme: articoli aggiunti alla stessa giornata | ⬜ |

## 6. Clienti, aumento, diminuzione, inventario
| Funzione | Stato |
|---|---|
| Ordine da cliente, sconto cliente %, DDT, "Vuoi scalare la merce?" → scarico una volta sola, numero bolla N/anno | ⬜ |
| Scarico a cliente (non più della giacenza), DDT "Spedizione a Cliente" | ⬜ |
| Aumento giacenza: motivo a riquadri, anno scelto a mano (anche passato), etichette | ⬜ |
| Diminuzione giacenza: motivo, esce dal lotto più vecchio, non più della giacenza | ⬜ |
| Inventario: tutto/una parte, pistola, cartellini ANNO2022, non sparati Lascia/Modifica/Elimina, avviso rosso, conferma solo amministratore/responsabile, Excel giacenza attuale / inventario, "Come si fa l'inventario" | ⬜ |

## 7. Stampe ed Excel
| Funzione | Stato |
|---|---|
| Etichette A4 4×12: codice, descrizione, anno, costo cifrato, prezzo ai 10 centesimi, barcode vero (EAN-13 / Code 128) | ⬜ |
| 🏷️ Doppia etichetta (solo CAL SMM Roma) | ⬜ |
| Etichette da movimento (carico, trasferimento ricevuto, aumento) | ⬜ |
| Cartellini anni (ANNO2015…ANNO CORRENTE) | ⬜ |
| Stampa nota del trasferimento | ⬜ |
| Carta intestata (ordine a fornitore, trasferimento) e DDT | ⬜ |
| Excel di carico, ordine, trasferimento, vendita, aumento (Riepilogo + Dettaglio) e degli elenchi | ⬜ |

## 8. Elenchi e Dashboard
| Funzione | Stato |
|---|---|
| Elenchi movimenti di ogni tipo (stato, tag "da confermare"/"ricevuto", totali) e Tutti i Movimenti | ⬜ |
| Dashboard: riquadri, inevasi, sottoscorta, movimenti da finire, statistiche | ⬜ |
| Lavoro da più computer: "un altro ha salvato prima di te" | ⬜ |
| Cambio sede con una scheda aperta in modifica → chiede conferma | ⬜ |

## 9. Montaggio (nuovo, 29/11/2026)
| Funzione | Stato |
|---|---|
| Scheda articolo "🧩 Composto da": pezzi aggiunti scrivendo o sparando il codice, quantità per 1, costo dai pezzi | 🔧 |
| Carico Definitivo con i pezzi → finestra "Montaggio" con il numero proposto, modificabile | ✅ logica (30 nodi + 30 coppe → 30 proposti) |
| Montaggio: pezzi tolti, calici nel lotto dell'anno del montaggio, costo = somma pezzi (provvisorio), blocco se mancano pezzi | ✅ logica (8 controlli) |
| "Stampa etichette dei montati" dalla finestra | 🔧 |
