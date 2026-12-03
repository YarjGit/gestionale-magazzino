# Gestionale Magazzino – Documento di progetto

Gestionale web per il controllo del magazzino su 17 sedi in Italia.
Uso interno: la parte fiscale (fatturazione elettronica, corrispettivi) resta al commercialista.

## Obiettivo

Avere sempre sotto controllo le giacenze di ogni sede e i movimenti di merce:
carichi da fornitori, ordini, trasferimenti tra filiali e vendite giornaliere.

## Sedi

Oggi il gestionale attuale è usato solo da **CAL SMM Roma** e **Magazzino Centrale**.
Il nuovo gestionale parte da queste due sedi; le altre (17 in tutto) si aggiungono in seguito.

## Cosa NON fa (gestito dal commercialista)

- Fatturazione elettronica XML / invio allo SDI
- Scontrini e corrispettivi telematici

## Stato del prototipo grafico (cartella `prototipo/`)

Rifatto sulla base degli screenshot del gestionale attuale (in `riferimenti/`), con grafica modificata.
Dati di esempio; i pulsanti di creazione e le azioni mostrano un avviso: la logica si definisce insieme.

- [x] Login (uguale per tutti) e scelta sede all'ingresso
- [x] Dashboard
- [x] Movimenti – 16 voci (entrate, uscite, rettifiche, tutti i movimenti)
- [x] Magazzino – Articoli, Categorie, Sottocategorie, Giacenze
- [x] Configurazione – 18 voci
- [x] Setup – Attività Utenti, Background Task, Sedi, Azioni Applicazione, Firewall Rules, Traduzioni, App Settings
- Rimandati: menu Laboratori e Setup → Utenti Sito (restano nel menu con l'etichetta "in futuro")
- Non rifatto: Controlla Traduzioni (strumento dei programmatori)

Per vederlo: avviare `prototipo/server.ps1` e aprire http://localhost:8080/

## Domande aperte

1. "Record attuali": cosa fa?
2. "Validazione": mostra solo i movimenti provvisori?
3. Pallino a inizio riga in Tutti i Movimenti: apre l'elenco articoli del movimento?
4. ~~Giacenze, colonna anni~~ RISOLTA (vedi STUDIO-GESTIONALE.md): anno di acquisto / quantità iniziale / quantità attuale del lotto, con il costo del lotto
5. Aliquote IVA: significato di "A" e "C" in Applicazione IVA
6. Gruppi (Configurazione): a cosa servono?
7. Macro gruppi di codici e Categorie: sono due classificazioni diverse?
8. Misura delle etichette prodotto e stampante usata
9. App Settings: aliquota IVA predefinita "23" non esiste tra le aliquote
10. Ordini a fornitori, prezzi e aliquote: il costo proposto è circa la metà del prezzo di vendita; il prezzo totale della riga è IVA inclusa (3 × 18,50 al 22% = 67,71). Da decidere insieme come si calcolano costo, ricarico e prezzo di rivendita e quale aliquota usare per riga — CHIARITO (STUDIO-GESTIONALE.md): prezzo = (costo + spese confezione/imballaggio/accessorie) × (1 + ricarico%) × IVA, poi arrotondato; con ricarico 100% il costo è la metà
11. ~~Vendite, Ordinata e Spedita~~ RISOLTA: nel gestionale attuale Ordinata resta vuota e la quantità venduta è in Spedita
12. Prezzo in etichetta: l'arrotondamento è sempre all'euro superiore (53,91 → 54,00) o a volte a 0,50 / 0,10? Nel prototipo il tasto "↑ €" propone l'euro superiore e si può correggere a mano
13. Scheda articolo: nel vecchio gestionale "Costo + IVA" (18,50) non torna con costo 16,65 × 1,22: è un valore vecchio o un altro calcolo?

## Regole decise (22/10/2026)

**Vendite e-commerce** (deciso il 19/11/2026)
- Sono una **vendita della sede che spedisce** (giornata "Vendite e-commerce", una al giorno con la data della vendita), non un trasferimento alla Sede Centrale come nel gestionale attuale.

**Giacenza**
- Gli articoli sono **divisi per anno di acquisto** (lotti): serve per una corretta gestione.
- L'**anno si stampa sull'etichetta del prezzo** di ogni articolo; le etichette si stampano ogni volta che la merce viene caricata in giacenza (anno = anno del carico).
- **Etichette**: foglio A4 con **4 etichette per riga e 12 righe** (48 per foglio, etichetta 41 × 24,7 mm centrata nella colonna), barcode alto circa 9 mm (non di meno: la pistola deve leggerlo). Su ogni etichetta: codice, descrizione, poi "26  MP-DD  45,60"
  (anno di carico in due cifre, **costo d'acquisto cifrato**, prezzo di vendita), barcode e cifre.
- **Cifrario del costo**: M=1 A=2 G=3 I=4 S=5 T=6 E=7 R=8 P=9 D=0; euro e centesimi separati da un trattino (19,00 → MP-DD, 2,20 → A-AD).
- La giacenza **aumenta** con un **Carico da fornitore** o con un **Trasferimento da filiale**.
- I **trasferimenti tra sedi sono automatici**: la sede che manda fa un Trasferimento a filiale scegliendo la sede che riceve; quando è definitivo la merce entra da sola nella giacenza di chi riceve (niente carico a mano).

**IVA**
- Tutto al **22%**, tranne le **ostie al 4%** e i **libri a 0%** (IVA già pagata dall'editore; codici che iniziano con Q).
  Anche la merce che arriva dai fornitori è sempre al 22% (ostie 4%).
- I 22 articoli non libri che il vecchio gestionale aveva a 0% passano al 22% con `database/09-iva-solo-libri-a-zero.sql` (eseguito il 22/10/2026: libri 49 a 0%, ostie 8 al 4%, 6.667 al 22%)
  (il prezzo in etichetta non cambia). Il "Vangelo medio piatto argento/pelle Prima Comunione" (Q11785/44) va cancellato: `database/11-cancella-vangelo-argento.sql`.
  "Vestire è servire" (Q11/05) è un libro: va a 0% con `database/10-libro-vestire-e-servire.sql`. Da decidere: Q08 Calendario liturgico (oggi 0%).
- Le **sedi estere** sono a **0%** (IVA non applicata). Da sapere: quali sono le sedi estere? (nel prototipo l'elenco `SEDI_ESTERE` in `js/sedi.js` è vuoto).
- **Roma per Estero** (deciso il 28/10/2026): alle sedi estere la merce si passa **al prezzo a cui la paghiamo noi** (costo + IVA 22%, come nella bolla di carico), **senza ricarico**. Il piccolo compenso per il servizio non è in bolla: resta fuori dal gestionale.

**Carico da fornitore** (salvataggio vero dal 22/10/2026)
- Scelto il fornitore, nella scheda Articoli si cercano **solo i suoi articoli** (interruttore "anche di altri fornitori" per le eccezioni). Lo stesso nell'ordine a fornitore.
- Con "Rendi definitivo" acceso, **Salva** carica subito la merce in giacenza; si riapre il carico e da **Etichette movimento** si stampano le etichette (anno del carico).
- **Movimenti collegati**: il carico si collega al suo ordine; gli articoli **non arrivati** vanno in un **nuovo ordine Provvisorio con scritto "ordine INEVASI"**.
  Da fare quando anche gli ordini si salvano nel database.

**Da fare nel database (quando si salvano i movimenti)**: segnare l'anno di acquisto su ogni riga di carico e trasferimento, e calcolare la giacenza per sede, articolo e anno.

## Inventario (come si fa oggi in magazzino)

- Si spara ogni pezzo con la pistola uno per uno; con quantità alte si spara un pezzo solo e si scrive la quantità a mano.
- Tutti i pezzi contati vanno sull'**anno in corso** (anno di acquisto).
- Durante l'inventario **non si fanno vendite né scarichi**, per non creare confusione.
- Si fa un paio di volte l'anno.
- Da chiedere alla collega: gli articoli non trovati vanno messi a zero? Chi conferma le differenze prima di aggiornare la giacenza?
- Partenza col nuovo gestionale: copiare le giacenze dal gestionale attuale (serve un export) oppure contare tutto da capo.

## Giacenze di partenza (importate il 22/10/2026)

- Lette dalla pagina Giacenze del gestionale attuale e caricate con `13-giacenze-iniziali.sql`: un movimento "esistenza" per sede e anno di acquisto.
- Risultato: Magazzino Centrale 762 articoli / 17.795,1 pezzi (uguale al vecchio gestionale); CAL SMM Roma 1.601 articoli / 10.926,1 pezzi dal vecchio gestionale, in più i carichi di prova fatti col nuovo.
- Da sistemare: 6 righe di SMM senza codice articolo nel vecchio gestionale (non importate); 212 articoli solo del Magazzino Centrale aggiunti all'anagrafica.
- **Deciso il 24/11/2026: il caricamento definitivo di giacenze e anagrafiche (articoli, fornitori, barcode) si fa DOPO l'inventario del Magazzino Centrale.**
  Intanto si continuano a costruire le funzioni del gestionale. I file già pronti (`riferimenti/import/23`–`26`) andranno rifatti con i dati aggiornati.
  Da sistemare nel vecchio prima dell'inventario: il barcode "vuoto" 8030969000003 su 256 articoli del Magazzino Centrale (4 con giacenza: A99-A0124,
  B9906, A99-A0224, F02T10-O VL), il barcode 9770042735001 su due articoli di SMM (R03MED e R02460/BD-SAN4 15X15 M/B).
- Barcode: nel vecchio ogni sede ha i suoi (SMM ristampa l'etichetta con prezzo ed elastico e la spara nelle vendite giornaliere; il Magazzino Centrale
  ha l'adesivo fisso senza prezzo). Nel nuovo servono **barcode per sede** sullo stesso articolo e devono funzionare tutti quelli di oggi.

## Prossimi passi

1. Rispondere alle domande aperte
2. Scegliere la tecnologia e il server per il programma vero (database centrale, accesso da browser)
3. Costruire la logica: anagrafiche, carico da fornitore con stampa etichette, giacenze per sede, trasferimenti
4. Proforma in PDF su carta intestata
5. Import dei dati dal gestionale attuale (Excel/CSV)
6. **Da verificare (3/12/2026):** nella Dashboard, schede "Ordini da preparare ricevuti dalle filiali": il prototipo mostra il numero di protocollo dell'ordine,
   Angular mostra `ordine #id`. Controllare se il protocollo è nei dati di `dashboard_sede` e, se serve, allinearli.

## In futuro

- Collegamento del magazzino all'e-commerce (Setup → Utenti Sito e sincronizzazione giacenze)
- Menu Laboratori (per ora non serve, da rivedere)
- **Montaggio – FATTO il 29/11/2026** (risposte dell'utente): dopo un carico Definitivo che porta dei pezzi si apre la finestra
  "Montaggio" con il numero già proposto (tutti i montabili con i pezzi in giacenza), che si può abbassare; i pezzi **non si vendono
  mai da soli**; l'articolo montato entra nell'**anno del montaggio**; **costo: ancora da decidere** (per ora somma dei pezzi, provvisorio).
  Pezzi nella scheda "🧩 Composto da" dell'articolo. Da fare: scheda per montare/annullare a mano senza carico, costo definitivo.
  Note dell'idea originale (27/11/2026):
- **Montaggio di prodotti dai pezzi dei laboratori** (idea approvata dall'utente il 27/11/2026, da fare dopo il collaudo di quello che c'è):
  es. il Magazzino Centrale ordina al laboratorio dell'alabastro un nodo in alabastro e una coppa in metallo, li monta a mano e ne esce un calice
  con il suo codice. Non in automatico all'arrivo dell'ordine (i pezzi arrivati non sono ancora montati, rotture, pezzi venduti da soli):
  - nella scheda del prodotto finito l'elenco dei pezzi che lo compongono (articoli veri collegati, non righe scritte a mano come in "Materiali");
  - i pezzi entrano con un carico normale;
  - nuova scheda movimento "Montaggio": si sceglie/spara il prodotto finito e quanti ne sono stati montati → toglie i pezzi e aggiunge i prodotti
    finiti in un colpo solo (salvataggio dal database, tutto o niente), bloccato se mancano pezzi; etichette da stampare; costo = somma dei pezzi.
  - Domande da fare all'utente prima di cominciare: i pezzi si vendono anche da soli? montano solo al Magazzino Centrale o anche altre sedi?
    manodopera da aggiungere al costo? anno di acquisto sull'etichetta = anno del montaggio (consigliato) o quello dei pezzi?
