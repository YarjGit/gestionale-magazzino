# Verifica a mano (dopo aver eseguito il file 43)

## 1. Subito, senza toccare niente di vero
Nella cartella `tests`:

```powershell
npm run verifica
```

Crea un database temporaneo sul PC, con dati inventati, e racconta passo per passo i casi chiave con il **messaggio esatto** che darà il database
(l'interfaccia mostra lo stesso testo). Alla fine deve dire "Tutti i controlli riusciti". Poi il database sparisce.

## 2. Nell'interfaccia (prototipo o Angular)
Le pagine parlano solo con Supabase: il database di prova del PC non ha le pagine web davanti. Quindi la prova a mano nell'interfaccia
si può fare solo su un **Supabase di prova** (progetto separato o branch) dove sia stato eseguito il 43. **Non farla sul database vero
finché non decidi di eseguire il 43.** Passi minimi, con articoli inventati:

### Vendita bloccata durante l'inventario
1. Sede A: Magazzino → Inventario → "Tutto il magazzino", spara/scrivi un articolo, **salva senza confermare** (resta "in corso").
2. Sede A: Vendite Giornaliere → nuova giornata. Atteso: banner rosso "le vendite sono **bloccate**…", e premendo Salva compare
   "Inventario in corso in questa sede: le vendite sono bloccate…".
3. Cambia sede (tasto colorato in alto) su un'altra: la vendita si salva normalmente.
4. Torna alla sede A, conferma l'inventario: banner sparito, la vendita si salva.

### Ordine a fornitore con merce caricata
1. Crea un ordine (fornitore, un articolo, 10 pezzi), poi da Carichi da Fornitori carica 4 pezzi collegati all'ordine.
2. Apri l'ordine: il tasto "Modifica" non c'è (ordine Evaso). Se riesci a salvare da una pagina vecchia con quantità/prezzo diversi,
   atteso l'errore "Questo ordine ha già merce collegata…".

### Montaggio e autocomposizione
1. Scheda articolo → "🧩 Composto da": prova ad aggiungere l'articolo stesso. Atteso: "Un articolo non può essere un pezzo di se stesso".
2. Calice = 1 nodo + 1 coppa. Carica 10 nodi e 6 coppe → la finestra Montaggio propone al massimo 6; monta 5.
   Atteso: calici 5, nodi 5, coppe 1.
3. "🧩 Monta adesso" con una coppa sola: "non si può montare nemmeno un pezzo".

## 3. Solo grafica, senza database
`npm start` in `frontend-angular`, poi `http://localhost:4200/?anteprima=1`: dati inventati, ma **senza** inventario aperto e senza le regole del
database, quindi non mostra il blocco delle vendite.

## Articoli per sede e fornitori per sede (collaudo del 10/12/2026)
Solo sul **Supabase locale** (Docker): prototipo da `http://localhost:8090`, Angular da `Avvia versione Angular.bat` con `?anteprima=0`.
Prima: in `tests` `node support/prepara-locale.mjs` (schema con 56, 61, 62 e dati finti). Utente `admin@prova.test`.

1. **Elenco per sede** – Sede CAL SMM Roma → Articoli: "Tutti" = solo gli articoli di SMM. Cerca un articolo che è solo del Magazzino
   Centrale: non c'è. Accendi "Anche articoli di altre sedi": compare e "Tutti" sale. Ripeti in Angular (interruttore nei Filtri).
2. **Ordine al Centrale** – SMM → Ordini a Fornitori → nuovo, fornitore MAGAZZINO CENTRALE: si trovano gli articoli del Centrale anche
   con fornitore esterno; non quelli che sono solo di un'altra sede.
3. **Ricezione** – Centrale: trasferimento a SMM di un articolo che SMM non ha. Prima di "Conferma ricevuto" SMM non lo vede in Articoli;
   dopo sì, con la giacenza.
4. **❌ Elimina da <sede>** – SMM: apri un articolo con giacenza → Elimina: messaggio "ne ha ancora … in giacenza". Un articolo a zero e
   anche del Centrale → Elimina: sparisce da SMM, resta al Centrale. Dal Centrale → Elimina: se non è di nessuno e senza movimenti, cancellato.
5. **Fornitori per sede** – SMM → Carico / Ordine: nella scelta del fornitore solo quelli di SMM (più quello già scelto). Fornitori →
   "Anche delle altre sedi": compaiono gli altri, colonna "Usato da" con le sedi.
