# Gestionale Magazzino

Rifacimento del gestionale di magazzino dell'utente (17 sedi in Italia, negozi "CAL" + laboratori e magazzino centrale).
Oggi il gestionale attuale è usato solo da **CAL SMM Roma** e **Magazzino Centrale**: si parte da queste due sedi, le altre verranno aggiunte dopo.
L'utente parla italiano e non è un programmatore: rispondere in italiano, semplice, senza gergo.

## REGOLA ZERO – database vero intoccabile nelle prove (decisa dall'utente il 06/12/2026, vincolo permanente)
- Il database vero è il progetto Supabase **`azjrpkxejrhmrhlpfmhx`** (`azjrpkxejrhmrhlpfmhx.supabase.co`).
  **Vietato** eseguire contro di esso test, seed, scritture, modifiche o cancellazioni, in qualsiasi forma.
- **Sola lettura consentita** (MCP `.mcp.json`, `read_only=true`) solo per allineare schema e tipi: esportare/confrontare lo schema
  (tabelle, vincoli, funzioni, trigger, policy) e rigenerare i tipi Angular; anche per controlli in sola lettura chiesti dall'utente.
- Prove, Playwright, seed e sviluppo: **solo il Supabase locale su Docker** (`http://127.0.0.1:54321`, Postgres `127.0.0.1:54322`,
  progetto Docker "gestionale-magazzino", lo avvia l'utente) oppure il PostgreSQL temporaneo di `tests/`.
  `environment.development.ts` punta al locale; il prototipo usa il locale solo se aperto da `http://localhost:8090`.
  `environment.ts`, `_headers` e il prototipo online/8080 restano sul database vero (produzione).
- Se in un file di test, in una configurazione di sviluppo o in una variabile d'ambiente delle prove compare `azjrpkxejrhmrhlpfmhx`:
  **fermarsi subito e avvisare l'utente** prima di eseguire qualsiasi comando. Gli script di prova lo controllano da soli
  (`tests/support/sicurezza.js`, `soloLocale()`): accettano solo indirizzi 127.0.0.1 / localhost.
- Mai la chiave secret/service_role nel codice del sito: quella del Supabase locale solo negli script di prova.

## Cosa fa e cosa no
- Serve solo a tenere sotto controllo il magazzino: carichi, ordini, trasferimenti tra filiali, vendite giornaliere come scarico, giacenze, etichette.
- Fatturazione elettronica (SDI) e scontrini/corrispettivi restano al commercialista: niente XML, niente registratore telematico. I documenti sono proforma/PDF interni su carta intestata.
- Login uguale per tutti (Google); la sede di lavoro si sceglie dopo l'accesso e si cambia dal tasto colorato in alto.
- **Ogni sede vede prodotti e movimenti di tutte le altre, senza limitazioni** (scelta dell'utente): niente filtri di sicurezza per sede, solo l'elenco di chi può entrare.
- Nelle sedi si usa una **pistola laser barcode** (si comporta come una tastiera: scrive il codice e preme Invio) per etichette, vendite e inventario. I barcode stampati devono essere veri: EAN-13 se la cifra di controllo è giusta, altrimenti Code 128 (vedi `prototipo/js/barcode.js`). Ogni campo "aggiungi articolo" deve accettare la pistola.
- Rimandati al futuro: collegamento all'e-commerce e menu Laboratori. Restano nel menu con l'etichetta "in futuro".

**Tutte le 17 sedi attive nel prototipo (30/11/2026, chiesto dall'utente)**: `SEDI_ATTIVE` = tutte in `js/sedi.js`, ognuna con Dashboard e pagine;
il tasto sede in alto mostra la sede di lavoro e le altre sotto "Altre sedi (16)" (`disegnaSedi` in `js/layout.js`). Database: `42-tutte-le-sedi-attive.sql`
(per Angular). Da fare: Angular (tasto "Altre sedi"). File js/css con `?v=20261130`: dopo ogni modifica controllare la sintassi di tutte le pagine
(`node --check` su TUTTI gli script delle pagine, anche `<script type="module">`), un commento a fine riga aveva bloccato carico, ordine e trasferimento il 29/11 e un a capo dentro una stringa il carico il 05/12.

## Come lavoriamo
- L'utente manda uno screenshot per ogni schermata del gestionale attuale; si rifà la schermata **simile ma mai identica**: cambiare sempre qualcosa nella grafica e dire cosa è cambiato.
- Prima la grafica (prototipo), la logica si decide insieme dopo. I pulsanti che salvano o stampano mostrano un avviso.
- **Ogni modifica: prima nel prototipo JS** (l'utente la prova), **poi in Angular** rispettando le 7 regole di `frontend-angular/CLAUDE.md`
  (funzioni del database per scrivere, giacenza dal database, ecc.) e `npx ng build` senza errori (deciso dall'utente il 26/11/2026).
- **Tipi del database in Angular: li rigenera Claude, sempre, senza che l'utente lo chieda** (deciso il 30/11/2026):
  all'inizio di ogni sessione (dopo il `git pull`) e ogni volta che l'utente dice di aver eseguito un file SQL, Claude rigenera
  `frontend-angular/src/app/core/models/supabase.generated.ts` (MCP Supabase `generate_typescript_types`), sistema
  `database.types.ts` se `controllo-tipi.ts` segnala differenze, fa `npx ng build` e salva su GitHub solo se qualcosa è cambiato.
- **Prezzi sempre con due decimali**: arrotondare prezzi unitari e totali al centesimo (anche quelli scritti a mano).
- **Prezzo di vendita finale (etichetta) ai 10 centesimi**: fino a 10,04 → 10,00, da 10,05 → 10,10 (anche scritto a mano e sulle etichette: mai 10,03).
- **IVA**: 22% per tutto, 4% solo per le ostie, 0% per i libri (codici Q, IVA pagata dall'editore) e per le sedi estere (`SEDI_ESTERE` in `js/sedi.js`).
- **Giacenza per anno di acquisto**; l'anno di carico si stampa su ogni etichetta prezzo, con il costo d'acquisto cifrato (M=1 A=2 G=3 I=4 S=5 T=6 E=7 R=8 P=9 D=0, es. 19,00 → MP-DD) e il prezzo. Fogli A4 4 × 12, barcode ~9 mm. I trasferimenti tra sedi entrano in automatico nella giacenza di chi riceve. Regole complete: `PROGETTO.md` → "Regole decise".
- Misure come il gestionale reale: righe tabella ~41 px, voci menu ~38 px, titolo 18 px (non "zoomato").
- Domande aperte e prossimi passi: `PROGETTO.md`.
- Come funziona il gestionale attuale (schede, campi, giacenze per anno di acquisto, calcolo dei prezzi): `STUDIO-GESTIONALE.md`. Leggerlo prima di rifare una schermata.

## Gestionale attuale (da studiare, mai da modificare)
- Indirizzo: https://gestionale.pddm.it:10443/apostolato-liturgico-smm-roma (accesso con Google).
- **Usare il Chrome dell'utente** (estensione "Claude in Chrome", strumenti `mcp__claude-in-chrome__*`), **non** il browser integrato dell'app:
  così le visite sembrano quelle solite dell'utente (stesso browser, stesso indirizzo). Deciso dall'utente il 22/10/2026.
  Se Claude in Chrome non è disponibile, dirlo e chiedere prima di usare altro.
- L'accesso lo fa **l'utente** (di solito in Chrome è già dentro): mai chiedere né scrivere password.
- **Solo lettura**: non inserire, modificare o cancellare record ("se no fai un caos nel database"); mai premere Salva/Crea/Elimina.
  Non toccare pulsanti che fanno azioni da soli: "Ricalcola giacenza", "Inventario", "Controlla traduzioni", voci di menu "Strumenti".
- **Andare piano, come una persona**: una pagina alla volta, 4-6 secondi tra un'apertura e l'altra (il server si blocca con troppe richieste).
  Leggere la pagina già aperta (testo, campi) non chiede niente al server.
- Gli appunti con dati reali restano in `riferimenti/`; in `STUDIO-GESTIONALE.md` solo la struttura.

## Schede movimento
- Righe articolo comuni a tutte le schede (＋, cestino, frecce, − / +, IVA per riga, pistola): `js/righe-movimento.js`. Niente riquadro "Aggiungi articolo" (tolto il 24/11/2026):
  si aggiunge col ＋ scrivendo o sparando il codice; dopo ogni articolo si apre da sola una riga nuova; le righe vuote si tolgono al salvataggio.
  Schede: `carico.html`, `ordine.html` (fornitore obbligatorio, articoli del fornitore), `vendita.html` (quantità solo in Spedita, prezzi IVA inclusa).
- **Vendite e-commerce** = `vendita.html?nuovo=1&canale=ecommerce` (tasto "🛒 Vendite e-commerce" in Vendite Giornaliere): una giornata al giorno, causale "E-COMMERCE – …".
  Nel vecchio era un trasferimento mensile alla Sede Centrale riempito per tutto il mese (date sbagliate, giacenza sotto zero). Regole di ogni giornata (negozio o e-commerce):
  se quella del giorno c'è già: finestra "già create, vuoi riaprire quelle di oggi?" (Sì = si riapre; No = un'altra giornata con nota obbligatoria,
  scritta nella causale e nelle annotazioni); su una giornata vecchia si chiede prima di aggiungere articoli, spostarla di giorno chiede conferma e mai in un altro anno.
  Trasferimenti: non si manda più della giacenza (blocco, non più solo conferma).
  Lista a parte `vendite-giornaliere.html?canale=ecommerce` (la lista normale mostra solo il negozio); "Aggiungi alle vendite di oggi" apre `vendita.html?db=N&modifica=1`.
  Nella giornata e-commerce ogni vendita è una riga a sé con l'ora (`righeSeparate`, colonna `movimenti_righe.aggiunto_il`, `database/26-ora-righe.sql`).
  Scarica dalla sede di lavoro. "🖨️ Trasferimento del mese": stampa su carta intestata (`stampa-documento.html`) "Trasferimento a Filiale" alla Sede Centrale Apostolato Liturgico
  (Via Portuense 739), identica a quella dell'ordine a fornitore (noi a sinistra, destinatario a destra; Pr. Unit. = costo d'acquisto, Sconto %, IVA, importo IVA inclusa ai 5 centesimi, niente note), una riga per articolo con i pezzi del mese, numero mese/anno, data = fine mese. L'Excel del mese è stato tolto (24/11/2026: non serve).
  In cima alla lista i tasti uniti "🏪 Vendite del centro / 🛒 Vendite e-commerce" (`.scelta-canale`), sempre nello stesso posto: quello della lista aperta è blu.
- **🗑️ Elimina** (29/11/2026) in `carico.html`, `ordine.html`, `trasferimento.html` (`eliminaDaScheda` / `eliminaMovimentoDb` in `js/movimenti-db.js`):
  il movimento sparisce del tutto (resta "Movimento eliminato" in Attività Utenti). Bloccato se altri movimenti sono collegati alle sue righe
  (ordine già arrivato), se il trasferimento è già ricevuto (o chi lo apre è chi riceve), se togliere il carico porta la giacenza sotto zero.
  Gli ordini Evasi da cui veniva tornano Definitivi se non è arrivato altro. "Annulla" resta per chi vuole tenerlo nello storico. In Angular dal 29/11/2026 (database/41).
  Menu ⋮ delle righe in Ordini a Fornitori, Carichi da Fornitori, Trasferimenti a Filiali (29/11/2026): solo **Modifica** (scheda con `&modifica=1`),
  **Stampa movimento** (`&stampa=1`, stampa subito) e **Annulla movimento** (`annullaDaElenco` / `annullaMovimentoDb`: stessi controlli di Elimina, resta barrato).
- **Il Magazzino Centrale non fa vendite** (né negozio né e-commerce, deciso dall'utente il 05/12/2026): `SEDI_SENZA_VENDITE` in `js/sedi.js`
  (Angular: `core/layout/menu.ts`, `venditeGuard`): niente "Vendite Giornaliere" nel menu, le pagine delle vendite tornano alla Dashboard con un avviso.
  La giornata e-commerce di prova del 24/11/2026 resta nello storico.
- **Cambio sede con una pagina aperta**: la pagina si ricarica con la sede nuova (prima un movimento aperto restava sulla sede vecchia); se si sta modificando, chiede conferma.
- **Ordini → carichi**: in Carichi da Fornitori il riquadro "Ordini a fornitori da caricare" (ordini aperti, esclusi quelli a una sede) apre `carico.html?nuovo=1&ordine=N`:
  fornitore e ordine già collegati, Spedita = quanto manca, poi − / +, sconto per riga e ✕. "Nuovo carico" resta per i carichi senza ordine.
  Allo stesso modo in Trasferimenti da Filiali il riquadro "Ordini alle sedi in attesa" (ordini della sede a un fornitore-sede, es. SMM → Magazzino Centrale):
  "Vedi ordine" finché non parte, "Ricevi" (apre il trasferimento collegato con `ordine_riga_id`) quando è partito. Stile comune `.ordini-da-caricare` in `css/elenco.css`.
- `trasferimento.html?nuovo=1&ordine=N` (dalla Dashboard del Magazzino Centrale o dal riquadro in Trasferimenti a Filiali): sopra gli articoli disponibili dell'ordine,
  sotto, separati, i nuovi inevasi e quelli accumulati dagli ordini precedenti della stessa filiale (si spuntano per mandarli); tasto "Stampa nota" (nota di preparazione).
  Prezzo tra filiali = **prezzo d'acquisto** (costo); un eventuale ricarico si deciderà più avanti.
- **Niente doppi ordini**: una filiale non deve riordinare quello che è già in attesa (inevasi o ordini non ancora preparati).
  In `ordine.html` verso un fornitore-sede: riquadro "Già in attesa" e l'articolo in attesa non entra (finestra "Va bene / Ne servono di più";
  i pezzi aggiunti lo stesso hanno l'etichetta IN PIÙ, anche nel trasferimento del Magazzino Centrale). Tasto "INEVASI IN ATTESA" in Ordini a Fornitori.
- **Ordini a una sede (09/12/2026)**: ordinando al Magazzino Centrale (o a qualsiasi fornitore-sede), da qualsiasi sede, si vedono subito tutti i suoi
  articoli: fornitore MAGAZZINO CENTRALE + quelli che il Centrale ha o ha avuto in giacenza anche se con fornitore esterno (602 al 09/12), senza
  "anche articoli di altri fornitori". `database/53-ordini-a-sede-tutti-gli-articoli.sql` (eseguito; `cerca_articoli`, usata da Angular: se si
  riesegue il 34, 48 o 52, rieseguire il 53) e `altroFornitore` in `ordine.html`. Solo la ricerca: fornitore dell'articolo, giacenze e inevasi invariati.
- **Ricezione dei trasferimenti** (`database/15-ricezione-trasferimenti.sql`): il trasferimento Definitivo toglie subito la merce a chi manda;
  chi riceve lo trova "Da ricevere" in Trasferimenti da Filiali e in Dashboard, lo apre (`trasferimento.html?db=N`), stampa le etichette e preme
  "Conferma ricevuto" (`ricevuto_il`, `ricevuto_da`): solo allora la merce entra nella sua giacenza. Dopo la ricezione chi manda non può più annullare.
- **Inevasi anche dei fornitori, per tutte le sedi** (`database/39-inevasi-fornitori.sql`, 27/11/2026): un carico Definitivo collegato a un ordine mette l'ordine Evaso
  anche se arrivato in parte; nella scheda "Mancanti" del carico per ogni articolo non arrivato si sceglie "Negli inevasi" o "Non arriverà più" (motivo obbligatorio).
  Vista `inevasi_fornitori`; in `inevasi.html` scheda "Da ricevere dai fornitori" → `carico.html?nuovo=1&righe=…`. Alla ricezione di un trasferimento
  "Segna articoli non arrivati" (`ricevi_con_mancanti`): la riga si riduce, i pezzi restano a chi manda e tornano negli inevasi, o si cancellano col motivo.
  Dashboard (tutte le sedi): a sinistra "Ordini da preparare ricevuti dalle filiali" (solo sedi che ricevono ordini), a destra "Ordini da caricare
  ricevuti dai fornitori", sotto "Ordini con articoli inevasi" e la lista di tutti gli articoli inevasi filtrabile per fornitore/filiale. In Angular dal 30/11/2026.
- **Prova di stress (05/12/2026)**: `tests/prove/stress.test.js`, `stress-inevasi.test.js`, `anagrafiche-e-ordini.test.js` (database temporaneo, mai Supabase).
  Difetti trovati e corretti in `database/44-correzioni-stress.sql` (da eseguire dall'utente dopo il 43): giornata e-commerce doppia (il trattino di
  "E-COMMERCE – …" la faceva passare per giornata con nota), carico doppio dello stesso ordine/inevaso del fornitore (`ORDINE_GIA_CARICATO`, la scheda
  carico chiede conferma e salva con `_oltre_ok`). Nel prototipo l'articolo nuovo senza barcode si salva con `salva_articolo` (barcode creato dal database
  nello stesso salvataggio: prima due computer potevano prendere lo stesso).
  **Data di oggi in ora italiana**: prima `new Date().toISOString().slice(0, 10)` = ora di Londra (tra mezzanotte e l'una le schede prendevano
  la data di ieri, a San Silvestro l'anno prima); ora `new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)`.
  Mai toISOString per "oggi". In Angular dal 05/12/2026 (messaggio e conferma ORDINE_GIA_CARICATO nel carico; la data era già giusta).
  **Esamina una consegna arrivata** (Dashboard, solo Magazzino Centrale, 05/12/2026, prototipo e Angular): ricerca tra i carichi dai fornitori degli ultimi
  6 mesi (fornitore, data, bolla, codice o nome articolo), consegne con articoli attesi in cima; scelta la consegna, gli articoli negli inevasi divisi per
  filiale (arrivati, giacenza, aspetta) da spuntare → "Prepara trasferimento" (`trasferimento.html?nuovo=1&righe=…`).
- `inevasi.html`: elenco degli ordini con inevasi (tasto INEVASI in Trasferimenti a Filiali e in Dashboard) → `?filiale=…&ordine=N` inevasi della filiale divisi per data dell'ordine, da spuntare per preparare il trasferimento.
- Sede **CAL Roma per Estero** (nel vecchio "Apostolato Liturgico Roma per Estero", `database/20-sede-roma-per-estero.sql`): carichi e ordini per le sedi estere, nella causale il paese di spedizione (stampato nelle Note). Carichi con IVA 22% come le altre: non è in `SEDI_ESTERE`. Alle sedi estere si passa la merce al costo + IVA, senza ricarico; il compenso per il servizio non è in bolla.
- `ordine-cliente.html` (elenco `ordini-clienti.html`, `database/21-ordini-clienti-ddt.sql`): ordine da cliente con **solo il cliente** (nel vecchio c'era anche
  "Fornitore" e il DDT usciva intestato a quello). Cliente cercato scrivendo o aggiunto al volo; prezzi di vendita IVA inclusa; numero bolla automatico "N/anno".
  Stampa **DDT** `stampa-ddt.html` identica a quella del gestionale attuale (richiesta dell'utente): "DA CONSEGNARE A" = sempre il cliente. L'ordine non scarica la giacenza:
  prima del DDT la finestra "Vuoi scalare la merce dalla giacenza?" (Sì = movimento `scarico_cliente` con le righe collegate via `ordine_riga_id`, una volta sola;
  No = niente). Da quale anno di acquisto scalare: da decidere con l'utente. Dopo il Sì l'ordine diventa Evaso e i suoi articoli non si cambiano più (si salvano solo i dati del documento).
- **Scarico a cliente** = stessa scheda `ordine-cliente.html` (`?nuovo=1&tipo=scarico`, o un `scarico_cliente` salvato): toglie la merce appena è Definitivo,
  non lascia mandare più della giacenza, DDT intitolato "Spedizione a Cliente". Lo scarico nato da un ordine tiene `ordine_riga_id` anche se si modifica (meno pezzi = spedizione parziale).
  Numero bolla unico per ordini e scarichi della sede. "Sconto cliente %" (es. librerie 35%) mette lo sconto su tutte le righe e su quelle aggiunte dopo.
  In Ordini da Clienti del Magazzino Centrale il riquadro "Ordini ricevuti dalle filiali" (→ trasferimento / inevasi), separato dagli ordini dei clienti.
- `aumento.html` (elenco `aumento-giacenza.html`): merce che entra senza fornitore. Motivo a riquadri (Inventario, Da altri centri o sedi chiuse,
  Donazione, Altro), **anno di acquisto scelto a mano** (anche passato: si stampa sulle etichette), prezzi di acquisto, quantità in "Arrivata".
  Colonne `motivo` e `anno_acquisto` in `database/16-aumento-giacenza.sql`.
- Tasto **Excel** in carico, ordine, trasferimento, vendita e aumento (`js/excel.js`, senza librerie): vero .xlsx come quello del gestionale attuale,
  fogli "Riepilogo" (Ente, tipo, numero, date, fornitore o sedi, totali e spese) e "Dettaglio" (Codice … Prezzo Totale); nome "ENTE_Tipo_N_#id.xlsx".
- **Utenti Sito** (`utenti-sito.html`, `database/25-utenti-sito.sql`) = chi può entrare nel gestionale (non l'e-commerce): mail, nome, ruoli
  (amministratore, responsabile magazzino, operatore, traduttore, diagnostica), sedi (dal 12/12/2026 permessi Lavora / Solo lettura, vedi "Permessi per sede"), bloccato. Si entra col link alla mail.
  Solo gli amministratori (`e_amministratore()`) modificano; nessuno può togliersi da solo il ruolo di amministratore. I ruoli per ora sono etichette:
  i permessi per ruolo si decideranno insieme. "Impersona" del gestionale attuale non c'è (serve la chiave segreta del database).
- **Attività Utenti** (`attivita-utenti.html`, `database/24-registro-attivita.sql`): tabella `registro_attivita` (solo lettura e aggiunta).
  Le modifiche a movimenti, articoli, fornitori, clienti, fornitori delle sedi e utenti le annota il database (trigger `registra`, mail dal login);
  accessi (una volta per login), uscite, scelta sede, stampa etichette, DDT ed Excel con `registra(attivita, dettagli)` di `layout.js`.
- **Regole nel database** (`database/27-funzioni-movimenti.sql`, 25/11/2026): `salva_movimento(id, movimento, righe)` salva tutto o niente, blocca la giacenza
  sotto zero (o più sotto di prima) nella sede del movimento e dà il numero di bolla "N/anno" con un lucchetto (niente doppioni); `scala_ordine_cliente(ordine)`
  crea lo scarico una volta sola e mette l'ordine in Evaso. `salvaMovimentoDb` le usa e, se non ci sono ancora, salva come prima.
  Edge Functions di Supabase: solo quando servono (collegamento e-commerce, email), per ora nessuna.
- **Lavoro da più computer insieme** (`database/28-lavoro-in-contemporanea.sql`, 25/11/2026): `salva_movimento` mette lucchetti per sede+articolo e per riga d'ordine
  (ultimo pezzo non venduto due volte, ordine di una filiale non preparato due volte: `ORDINE_GIA_PREPARATO`, salvo `_oltre_ok`), controlla la versione della scheda
  (`_versione` = `modificato_il` letto, in `VERSIONI_MOV` di `movimenti-db.js`; se un altro ha salvato prima: `CONFLITTO`, niente sovrascrittura) e tiene una sola giornata
  di vendite per giorno (`GIORNATA_ESISTE|id`, salvo nota " – "). In `vendita.html` `unisciAllaGiornata` aggiunge da solo i propri articoli alla giornata dell'altro
  (i colleghi vendono articoli diversi, quindi non si scontrano). Colonna `modificato_da`.
- `diminuzione.html` (come `aumento.html`): merce che esce senza vendita né trasferimento (rotta, mancante all'inventario, smarrita, uso interno, altro);
  niente anno (esce dal lotto più vecchio), niente etichette, non più pezzi di quelli in giacenza.
- **Inventario** `riallineamento.html` (`database/31-inventario.sql`, tipo "riallineamento"): tutto il magazzino o solo una parte; si sparano i pezzi
  (in corso = Provvisorio, quantita 0 e quantita_contata); non sparati (solo "tutto"): Lascia / Modifica / Elimina (giacenza a zero e articolo
  disattivato se le altre sedi non ne hanno); alla conferma per ogni articolo una riga −giacenza e una +contati sull'anno in corso.
  Confermano solo amministratore e responsabile magazzino. Inventario in corso: avviso rosso in vendite, scarichi, diminuzioni, trasferimenti.
  **Inventario riaperto (12/12/2026, `database/73-inventario-riaperto-solo-amministratore.sql`, eseguito)**: il #207 di SMM era rimasto in corso
  perché dopo "Riapri" si premeva "Salva e continua dopo" (il verde "Conferma" usciva dallo schermo). Ora `movimenti.riaperto_il/riaperto_da`;
  finché è riaperto lo modifica, conferma, annulla o elimina solo un amministratore (trigger `inventario_riaperto`); nel prototipo un solo tasto
  "💾 Salva e conferma di nuovo". Barra dei tasti in alto di tutte le pagine: va a capo (`.top-actions` in `css/app.css`). Angular: solo i tipi.
  **Inventario per anno (fatto il 27/11/2026, `database/38-inventario-per-anno.sql`, eseguito)**: `movimenti_righe.anno_acquisto`; si spara l'articolo
  (anno in corso) e subito dopo, se serve, il cartellino `ANNO2022` (`cartellini-anni.html`): l'ultimo sparo passa a quell'anno. Conferma solo con
  `conferma_inventario` del database: via tutta la giacenza, poi i contati anno per anno; "Tutto il magazzino" = non sparati a zero (azione 'azzera',
  restano attivi) salvo 'lascia'. Lotti (`_articolo_fifo` nel 38, `lottiSedeDb`, `articolo.html`): anno della riga e, nello stesso movimento, prima le uscite.
  Se si riesegue il 33, rieseguire anche il 38. "Info online" ha anche il ruolo responsabile_magazzino (27/11/2026). In Angular dal 29/11/2026.
  Proposta originale (26/11/2026): le quantità di oggi non sono affidabili
  (vengono dal vecchio gestionale), quindi l'inventario **sostituisce tutto**: giacenza = contati **per articolo e anno**, non sparati a zero
  (senza disattivarli), conferma fatta dal database (`conferma_inventario`, anche nel prototipo, che oggi calcola in pagina). Anno dall'etichetta con
  cartellini barcode 2015…2026 + "ANNO CORRENTE" in modalità "anno fisso" (riquadro grande "STAI CONTANDO: 2022", vale finché non si spara
  un altro cartellino) e pagina per stamparli; in futuro anno dentro il barcode delle etichette nuove. Nel vecchio si sparava articolo + barcode
  dell'anno per ogni pezzo (default anno corrente). Prove con dati veri consentite fino al primo inventario. Prototipo consigliato per l'inventario.
  Gli articoli disattivati non compaiono nella ricerca né con la pistola.
  **Collaudo e correzioni del 10/12/2026** (`database/64-inventario-etichette-e-un-solo-inventario.sql`, eseguito il 10/12/2026;
  se si riesegue il 34, 38 o 46, rieseguire il 64; tipi Angular rigenerati dal database): **un solo inventario in corso per sede**
  (trigger `INVENTARIO_GIA_APERTO|n|sede` + indice unico; le pagine "nuovo" mandano a quello in corso); **barcode doppio con la pistola**: al primo
  Invio non si conta, si sceglie dalla lista (come nelle altre schede); **disattivati con giacenza** nei "Non sparati" (segnati "disattivato",
  Lascia/Modifica) e contati nella finestra di conferma (`inventario_non_sparati` con `attivo`/`totale_disattivati`, esito `disattivati_azzerati`);
  **etichette da ristampare**: colonna 🏷️ nei contati (proposta in automatico per barcode mancante/doppio/non stampabile/cifra sbagliata e per
  l'articolo cercato a mano, si toglie), "🔧 Crea/Cambia barcode" (`crea_barcode`), tasto "🏷️ Ristampa etichette" (nuova scheda, una per pezzo
  contato con l'anno) durante e dopo la conferma: la conferma conserva `movimenti_righe.etichette` dei contati; `barcode_problemi(articoli)` per Angular.
  Prove: `tests/prove/inventario-due-sedi.test.js`, `tests/e2e/inventario-due-sedi.spec.mjs`, `tests/e2e-angular/inventario.spec.mjs`.
  Tasti "📊 Excel giacenza attuale" (prima di contare) e "📊 Excel inventario" (contati sull'anno dell'inventario + non sparati lasciati):
  colonne Codice art., Descrizione, Quantità, Costo, Totale, Anno, una riga per anno di acquisto (`lottiSedeDb` in `movimenti-db.js`;
  in Angular `giacenza_per_anno` nel 34). Tasto "📖 Come si fa l'inventario" con le regole; regola dell'anno ancora da definire.
  **Totale dell'inventario e Excel (05/12/2026, prototipo; da fare: Angular)**: nell'elenco "Valore contato" = pezzi contati × costo (prima la somma delle righe
  −giacenza e +contati: con contati uguali alla giacenza dava 0,00; in Angular è `tot_art`/`totale` di `_movimenti_filtrati`, serve un file SQL).
  I due Excel (giacenza attuale e inventario): colonne Codice art., Descrizione, **Fornitore**, Quantità, Costo, Totale, Anno; Costo e Totale sempre con due
  decimali; frecce di filtro sulle intestazioni; in fondo **TOTALE** (formula SUBTOTAL: segue i filtri) e **TOTALE GENERALE** (SUM). `tabellaExcel(nome, foglio, righe, {formati, filtro, totali})` in `js/excel.js`.
- Scheda articolo `articolo.html?cod=…` con calcolo del prezzo: (costo netto + spese) × (1 + ricarico) + IVA + arrotondamento.
  Schede Giacenza / Giacenza altre sedi / Movimenti calcolate dai movimenti veri (`caricaGiacenzaVera`): lotti per anno di acquisto,
  le uscite tolgono dal lotto più vecchio; In arrivo (ordini definitivi non caricati + inevasi), Prenotati (ordini clienti), Disponibile previsto.
  Barcode: serve solo per le nostre etichette (i barcode dei produttori non si usano): non si scrive a mano, al salvataggio di un articolo
  senza barcode si crea un EAN-13 nuovo e univoco della serie interna 200 + progressivo (da cambiare se 8030969 risultasse il codice azienda GS1).
  Scheda Materiali: righe scritte a mano (materiale, fornitore, quantità, info, costo) salvate in `articoli.materiali` (`database/30-materiali-articoli.sql`).

- **Montaggio** (29/11/2026, es. calice = nodo in alabastro + coppa): pezzi nella scheda "🧩 Composto da" di `articolo.html`
  (`articoli.componenti` [{articolo_id, quantita}]; `database/40-montaggio.sql`). Dopo un carico Definitivo (e dal 29/11/2026 anche dopo un aumento giacenza Definitivo, `aumento.html`) `proponiMontaggio` (`js/movimenti-db.js`) apre la finestra con il numero proposto
  (massimo con i pezzi in giacenza, modificabile) → movimento tipo `montaggio` (segno +1: +articolo montato nell'anno del montaggio,
  righe negative per i pezzi), poi "Stampa etichette dei montati". Pezzi mai venduti da soli. Tasto "🧩 Monta adesso" nella scheda "Composto da" (29/11/2026): monta con i pezzi già in giacenza della sede (quelli montati "a mente" nel vecchio); tasto "🧩 Monta" anche nelle schede di carico e aumento salvati. **Costo: da decidere con l'utente**
  (per ora somma dei pezzi, `costoMontato`).
  In Angular dal 30/11/2026: `shared/montaggio.ts` (MontaggioService + una sola finestra nella cornice), scheda "Composto da" con "Monta adesso",
  proposta dopo carico/aumento Definitivo e tasto "🧩 Monta" nelle schede salvate.

- **Barcode con l'anno** (deciso il 09/12/2026, prova con la pistola riuscita): dal 1/1/2027 le etichette nuove hanno l'EAN-13
  `2 + AA + numero interno (9 cifre) + controllo`; quelle di oggi restano valide. In vendita si toglie **sempre dal lotto più vecchio**
  (anche col codice scritto a mano). Database: `database/50-barcode-con-anno.sql` (`articoli.numero_interno`, `barcode_con_anno`,
  `leggi_barcode`; prove in `tests/prove/barcode-anno.test.js`), eseguito il 09/12/2026 (9.810 articoli numerati 1…9.810).
  Prototipo (09/12/2026): `leggiBarcodeAnno` / `barcodeConAnno` / `INIZIO_BARCODE_ANNO` in `js/dati-articoli.js` (ora caricato con `?v=`):
  ricerca e pistola di tutte le schede trovano l'articolo dal numero interno; inventario (`riallineamento.html`) mette il pezzo sull'anno
  dell'etichetta senza cartellino; `etichette.html` stampa il barcode con l'anno dal 2027 (`?conAnno=1` per provarlo prima).
  Angular (09/12/2026): `leggiBarcodeAnno` / `barcodeConAnno` in `shared/barcode.ts`, inventario sull'anno dell'etichetta, etichette con l'anno
  dal 2027 (`?conAnno=1`); la ricerca la fa `cerca_articoli` del database (`database/52-cerca-articoli-barcode-anno.sql`, eseguito il 09/12/2026;
  se si riesegue il 34 o il 48, rieseguire il 52).
- **Quantità sempre intere** (deciso dall'utente il 09/12/2026, anche le stoffe a metri): `database/51-quantita-intere.sql` (eseguito il 09/12/2026:
  0 decimali, 0 giacenze negative) ha arrotondato le 8 giacenze di partenza con decimali (12,50 → 13 …) e rifiuta ogni quantità con la virgola
  (`QUANTITA_DECIMALE`, vincoli su `movimenti_righe`, `inevasi_annullati` e composizione dei montati). Prototipo: caselle quantità arrotondate
  (`qtaIntera` in `righe-movimento.js`, inventario, "Composto da") e controllo in `salvaMovimentoDb`. I prezzi restano a due decimali;
  i "Materiali" della scheda articolo restano liberi. Angular (09/12/2026): quantità arrotondate in righe, trasferimento, inventario e "Composto da",
  messaggio `QUANTITA_DECIMALE` in `supabase.service.ts`.

- **Codici doppi uniti e barcode da creare** (09/12/2026): `database/54-unisci-codici-doppi.sql` (eseguito) ha unito i codici di CAL SMM in quelli
  del Magazzino Centrale (17 codici tolti, disattivati). Le vecchie etichette dei codici tolti **non** si ricollegano da sole (deciso dall'utente: si ristampano).
  `database/55-crea-barcode.sql` (**da eseguire dall'utente**): `_barcode_problema` (manca, spazi, caratteri non stampabili, cifra di controllo,
  uguale a un altro articolo attivo), `articoli_barcode_da_sistemare()`, `crea_barcode(articolo, barcode?, motivo?)` (serie 200 col numero interno
  se libero, altrimenti `nuovo_barcode`; un barcode che funziona si cambia solo col motivo; a mano: rifiutato se con l'anno, di un articolo attivo
  o non stampabile, tolto all'articolo disattivato che lo aveva). Tasti "Crea barcode" / "Cambia barcode…" / "Scrivi barcode…" nella scheda articolo
  (prototipo e Angular; tipi Angular aggiunti a mano: rigenerarli dopo il 55). Prove: `tests/prove/crea-barcode.test.js`, `prova-massiva.test.js`
  (giacenze per sede e anno ricontate pezzo per pezzo, inevasi, pezzi in viaggio; più grande con `$env:ARTICOLI=150; $env:GIRI=6`).
- **Articoli per sede** (deciso dall'utente il 10/12/2026): come nel vecchio gestionale ogni sede ha il suo elenco di articoli (anagrafica
  unica, stesso codice ovunque). `database/56-articoli-per-sede.sql` (eseguito il 10/12/2026; se si riesegue il 34, 48, 52 o 53, rieseguire il 56):
  tabella `articoli_sedi`, elenco di partenza (movimentati/ricevuti dalla sede, fornitori della sede, fornitore-sede), aggiunta automatica
  (righe di movimenti della sede tranne l'ordine a un'altra sede; trasferimento alla conferma del ricevuto; `articolo_in_sede` per l'articolo nuovo),
  `cerca_articoli`: ordinando a una sede si vedono tutti gli articoli del suo elenco, qualunque fornitore (il fornitore serve al Centrale per i suoi
  ordini/carichi). Prototipo: pagina Articoli solo con l'elenco della sede (anche Tutti/Disponibili/Esauriti/Negativi), interruttore
  "Anche articoli di altre sedi"; `articoliSedeDb` in `dati-articoli.js`; `ordine.html` usa l'elenco della sede-fornitore. Ricerca e pistola nelle
  altre schede: ancora tutti gli articoli (deciso: chi spara un articolo non suo ristampa l'etichetta). Angular (10/12/2026): pagina Articoli
  solo con l'elenco della sede e interruttore "Anche articoli di altre sedi" (`database/62-articoli-elenco-per-sede.sql`, eseguito: `articoli_elenco` /
  `articoli_conteggi` con `p_anche_altre`; **se si riesegue il 33 o il 43, rieseguire il 62**). Collaudo: `tests/prove/collaudo-sedi.test.js`, `tests/VERIFICA-A-MANO.md`. **Lista del Magazzino Centrale caricata il 10/12/2026** (2.622 articoli; `riferimenti/import/57-…` e `58-…`, solo PC di lavoro):
  dati e fornitori come nella lista (nomi dei fornitori della lista, tranne 900009 MAGAZZINO CENTRALE), elenco del Centrale = la lista; gli articoli tolti
  dall'elenco non sono ancora cancellati. **Prossimi passi**: confronto con CAL SMM → cancellare gli articoli che non sono in nessun elenco →
  **giacenze e movimenti di prova a zero in tutte le sedi** (deciso: "il programma deve partire da zero") → inventario.
  **Togli dalla sede** (10/12/2026): tasto rosso "❌ Elimina da <sede>" nella scheda articolo (prototipo e Angular) → `togli_articolo_da_sede`
  (`database/61-togli-articolo-da-sede.sql`, eseguito il 10/12/2026): esce solo dall'elenco della sede di lavoro; se non è di nessun'altra sede, senza
  movimenti e non pezzo di un montato sparisce del tutto; bloccato con giacenza nella sede o trasferimento in arrivo.
  "Centrale" = solo la sede Magazzino Centrale, mai i fornitori con "sede centrale" nel nome. Prove: `tests/prove/articoli-per-sede.test.js`, `e2e/articoli-per-sede.spec.mjs`.
- **Più computer su ordini SMM → Magazzino Centrale (10/12/2026)**: `tests/prove/ordini-smm-centrale-piu-pc.test.js` (4 PC a SMM, 3 al Centrale:
  ordini, annulla/cambia mentre si prepara, trasferimenti, ricezioni, inevasi) e `tests/e2e/piu-pc-ordini-centrale.spec.mjs` (6 browser sulle pagine).
  Difetto trovato: SMM poteva annullare (o cambiare) un ordine mentre il Centrale lo stava mandando → ordine Annullato con merce partita (19 volte su 20),
  o trasferimento scollegato dall'ordine / "deadlock detected". Corretto in `database/63-ordine-annullato-mentre-si-prepara.sql` (eseguito
  il 10/12/2026; se si riesegue il 33, 34, 39 o 41, rieseguire il 63): lucchetti sulle righe d'ordine (prima l'ordine, poi le righe), messaggi
  ORDINE_ANNULLATO / ORDINE_CAMBIATO (prototipo e Angular). Pulizie dei dati che cancellano ordini con merce collegata: prima
  `select set_config('gestionale.pulizia', '1', false);`.
- **Barcode per sede (deciso dall'utente l'11/12/2026, prove su Supabase locale; file SQL da eseguire dall'utente)**: ogni sede ha i SUOI barcode, indipendenti.
  Motivo: il Magazzino Centrale leggeva i numeri di CAL SMM (una casula risultava un colorante per cera liquida) perché l'anagrafica aveva un solo
  barcode per articolo. `database/65-barcode-per-sede.sql`: tabella `barcode_per_sede` (articolo, sede, barcode, principale = quello che si stampa, gli altri
  "extra" letti dalla pistola); `barcodes_sede` / `barcode_sede` / `articoli_per_barcode` / `barcode_articoli`; `cerca_articoli`, `articoli_elenco`,
  `_giacenze_filtrate`, `inventario_non_sparati`, `barcode_problemi`, `_barcode_problema`, `crea_barcode` (parametro `p_sede`; senza sede = come prima).
  In una sede valgono SOLO i barcode di quella sede; il barcode serie 200 dell'articolo (`articoli.barcode`, creato dal gestionale, mai doppio) vale nelle sedi che non
  hanno ancora barcode propri per quell'articolo; quelli con l'anno (dal 2027) valgono ovunque. Lo stesso numero in due sedi non è un problema. "Crea/Cambia barcode"
  vale solo per la sede di lavoro. Il 65 copia a ogni sede con un elenco (tranne il Magazzino Centrale) i barcode che l'articolo ha oggi, così SMM, Bari ecc. non perdono nulla;
  il Magazzino Centrale riceve i suoi dal vecchio gestionale con `riferimenti/import/66-barcode-magazzino-centrale.sql` (4.676 barcode, principali + extra, da
  `Articoli_MAGAZZINO_CENTRALE_2026-12-11…json`; solo PC di lavoro): **eseguire prima il 65, poi il 66**. Se si riesegue il 34, 50, 55, 56, 62 o 64, rieseguire il 65.
  Prototipo: `caricaBarcodeSede` / `barcodeDellaSede` / `barcodeSedeDb` in `js/dati-articoli.js` (`?v=20261211b`; se la tabella manca resta il barcode di prima);
  Angular: `shared/barcode-sede.ts` (BarcodeSedeService) + `p_sede` in inventario, scheda articolo, etichette, montaggio, schede movimento. Prove:
  `tests/prove/barcode-per-sede.test.js`, `e2e/barcode-per-sede.spec.mjs`, `e2e-angular/barcode-per-sede.spec.mjs` (casula/colorante). Non coperti: filtro per barcode
  negli elenchi dei movimenti (`_movimenti_filtrati` guarda ancora `articoli.barcode`); un articolo nuovo scritto a mano con barcode non serie 200 non vale in nessuna sede
  (il barcode non si scrive a mano: lo crea il gestionale).
- **Salvataggi sicuri (11/12/2026, prove sul Supabase locale; `database/70-invio-unico.sql` eseguito dall'utente l'11/12/2026: "involucri = 5")**:
  provato che ogni funzione del database salva tutto o niente (`tests/prove/atomicita.test.js`: errore forzato a metà e al COMMIT, tutto il database
  confrontato) e cosa succede con il database bloccato/fermato su Docker (`tests/prove/fermo-database.test.js`, solo con `$env:DB='locale'; $env:FERMO_DOCKER='1'`).
  Correzioni: **codice di invio** `_invio` (uuid) in ogni salvataggio di movimento: il 70 rinomina `salva_movimento`, `salva_carico`,
  `salva_movimento_ed_evadi`, `salva_articolo`, `salva_fornitore` in `_<nome>_base` e mette al loro posto un involucro (tabella `invii`, `esito_invio`):
  lo stesso invio ripetuto (blocco, doppio clic, pagina ricaricata) restituisce il movimento già salvato. **Se si riesegue un file che ridefinisce una di
  queste funzioni, rieseguire il 70.** Pagine: `prendiInvio`/`invioConfermato` in `js/movimenti-db.js`, `InvioService` in Angular (codice salvato sul computer
  per scheda); **tempo massimo** 30 s (`rpcConTempo` in `js/layout.js`, `SupabaseService.rpc`) con messaggio "Il server non risponde: prima di riprovare
  controlla l'elenco…" (codice SERVER_NON_RISPONDE); **copia di sicurezza** della scheda nel browser (`js/bozza-locale.js` in carico, vendita, trasferimento
  nuovo, ordine, aumento, diminuzione, ordine cliente, inventario; `BozzaService` + `configBozza()` delle schede Angular), cancellata a salvataggio confermato;
  **articolo e fornitore del prototipo in un solo salvataggio** (`salva_articolo` con `_sede`/`_crea_barcode`/`_barcode_se_manca`, `salva_fornitore`).
  Le funzioni di prima ignorano i campi con "_": le pagine nuove funzionano anche senza il 70 (ma senza la protezione dai doppioni).
  Tipi Angular rigenerati dal database dopo il 70. Niente coda offline: se il server non risponde si rifà a mano (la copia sul computer aiuta).
- **Pistola senza collegamento (12/12/2026)**: Angular cerca a ogni sparo nel database (`cerca_articoli`, tempo massimo 10 s): se la ricerca
  (o nell'inventario `articoli_per_barcode` / `barcode_problemi`) non riesce, avviso rosso "Senza collegamento: il codice … non è stato contato/aggiunto",
  suono d'errore e casella vuota (`shared/sparo-fallito.ts`; righe comuni, inventario, trasferimento, etichette). Prototipo: l'elenco articoli si scarica
  all'apertura; se non arriva (rete giù, 45 s) striscia rossa fissa "Elenco articoli NON caricato" con "Ricarica la pagina" e a ogni sparo avviso rosso,
  suono e casella vuota (`caricaArticoliDalDb` / `sparoSenzaArticoli` in `js/dati-articoli.js`). Prove: `e2e/pistola-senza-rete.spec.mjs`, `e2e-angular/pistola-senza-rete.spec.mjs`.
- **Collaudo massivo dell'inventario (12/12/2026)**: `tests/collaudo/inventario-massivo.mjs` (solo Supabase locale, su una copia dei dati caricata dal backup):
  inventario in due parti oltre l'80% degli articoli di CAL SMM e Magazzino Centrale, blocchi con l'inventario aperto, tutti i movimenti tra le parti e dopo,
  conto finale articolo per articolo (registro = giacenza = giacenza per anno). Risultato del 12/12: 157/157, 0 differenze. Il rapporto va fuori dal progetto
  (`COLLAUDO_RAPPORTO`) o in `tests/collaudo/rapporto-ultimo.json` (escluso da git: contiene codici reali). Dopo il collaudo: `node support/prepara-locale.mjs`.
  **Comportamento noto (deciso di lasciarlo così il 12/12/2026)**: l'"Excel di tutte le parti" mostra il costo ATTUALE dell'articolo, non quello del giorno del conteggio.
- **Permessi per sede (12/12/2026, chiesto dall'utente; `database/71-permessi-funzioni-interne.sql` e `72-permessi-per-sede.sql` eseguiti dall'utente
  il 12/12/2026 (trigger_ok = 6); se si riesegue il 33, rieseguire il 72)**: in Utenti Sito per ogni utente e sede ✏️ Lavora (`utenti_autorizzati.sedi`) /
  👁 Solo lettura (`sedi_lettura`, colonna nuova) / Nessuno. Si salva solo nelle sedi "Lavora" (trigger `controlla_sede` su movimenti, righe, inevasi
  cancellati, `articoli_sedi`, `fornitori_sedi`, `barcode_per_sede`; messaggio `SEDE_NON_TUA|…`); restano permessi: conferma del ricevuto da chi riceve,
  ordine di una filiale messo Evaso/riaperto dalla sede che lo prepara. Tasto sede solo con le sedi dell'utente (👁 = solo lettura), striscia arancione
  "solo lettura" (prototipo `applicaPermessiSedi` in `layout.js`, Angular `SedeService.caricaPermessi` + `sedeGuard`); utente senza nessuna sede = guarda
  tutto, non salva. La prima esecuzione del 72 mette a ogni utente tutte le altre sedi in "Solo lettura". **Utenti Sito solo per gli amministratori**
  (voce del menu nascosta, pagina che rimanda alla Dashboard, chi non è amministratore legge solo la sua riga di `utenti_autorizzati`).
  Tipi Angular rigenerati dal database dopo il 72. Prove: `tests/prove/permessi-per-sede.test.js`, `e2e/permessi-per-sede.spec.mjs`,
  `e2e-angular/permessi-per-sede.spec.mjs`; nelle prove gli utenti `resp@`/`oper@` lavorano in tutte le sedi.

## Idee in prova (si possono togliere)
- **Etichetta per la scatola** (commit fe553fc): nella pagina etichette casella "🏷️ Doppia etichetta" per riga → per ogni pezzo anche una
  seconda etichetta (per la scatola) con il codice nel riquadro nero (per ora solo per CAL SMM Roma: DOPPIA_ETICHETTA in etichette.html); tolto "Barcode duplicati". Se l'idea non piace: `git revert fe553fc`
  (lo stato di prima è segnato con il tag `prima-etichette-scatola`).

## Struttura
- `prototipo/` – il prototipo HTML/CSS/JS, senza build. Si apre con `Avvia prototipo.bat` (server PowerShell su http://localhost:8080).
  - `js/layout.js` menu laterale, barra in alto, scelta sede; `js/elenco.js` modello comune delle pagine elenco movimenti; `js/anagrafica.js` modello delle tabelle di Configurazione/Setup.
  - `js/dati-*.js` dati di esempio (anagrafiche finché non arriva il database). **Niente movimenti di esempio** negli elenchi e in Dashboard (chiesto dall’utente il 06/11/2026): solo quelli veri del database.
  - `carico.html` scheda carico (nuovo `?nuovo=1`, salvato `?db=N`); `etichette.html` stampa etichette. Tutti i tasti Excel scaricano .xlsx (`js/excel.js`, `esportaExcel` in `layout.js`), mai CSV.
- `riferimenti/` – screenshot del gestionale attuale: contengono dati reali, **non pubblicarli** (esclusi da `.gitignore`, esistono solo sul PC di lavoro).
- Online (GitHub Pages, pubblico, dalla radice del ramo `main`): https://yarjgit.github.io/gestionale-magazzino/ → `index.html` rimanda a `prototipo/login.html`.

## Due PC (lavoro e casa) con GitHub
L'utente lavora da due PC e usa GitHub solo dal sito: Git lo usa Claude.
- **All'inizio di ogni sessione:** `git pull` per avere l'ultima versione (l'utente lo chiede con "aggiorna da GitHub").
  Se la cartella non c'è ancora su quel PC: `git clone https://github.com/YarjGit/gestionale-magazzino.git "Gestionale Magazzino"` sul Desktop.
- **A fine lavoro (o quando l'utente lo chiede):** commit con messaggio in italiano e `git push` su `origin main`. Il sito si aggiorna da solo in 1–2 minuti.
- Il repository è **pubblico**: prima di ogni commit controllare che non entrino dati reali (screenshot, export JSON, email, IBAN, matricole).
- Autore dei commit: YarjGit con l'email noreply di GitHub, non l'email personale.
- Export articoli reali del gestionale attuale (JSON, 6.724 articoli, 45 campi, senza giacenze): `riferimenti/articoli-export.json` (solo PC di lavoro).
  `strumenti/importa-articoli.ps1` lo converte in `prototipo/js/dati-articoli-reali.js` (escluso da GitHub): se il file c'è, il prototipo locale usa gli articoli veri, online restano quelli di esempio.
  Nell'export fornitore e alcune aliquote sono codici interni (GUID): per collegarli servono gli export di Fornitori e Aliquote. Aliquote riconosciute dai prezzi: `4570c2b4…` = 4%, `9bc97d64…` e `3c5611a4…` = 0% (quale codice a zero: da confermare).
- **CAL Bari** (30/11/2026): usa un altro vecchio gestionale (DOMUS Magazzino, http://magazzino.pddm.it/index.php/, solo lettura; E.L. = giacenza di Bari,
  le altre colonne non servono). Letti gli articoli con E.L. positiva e i prezzi di vendita dalla "Stampa listino" (niente costo né anno di acquisto):
  `riferimenti/bari/` e `riferimenti/import/43-bari.sql` (fornitori di Bari, articoli nuovi con barcode serie 200, giacenza di partenza sul 2026; solo PC di lavoro,
  generato da `node riferimenti/bari/genera-bari.js`). Da eseguire dall'utente dopo il 42.
- Fornitori trascritti dagli screenshot (231, senza doppioni): `riferimenti/fornitori/fornitori-da-screenshot.csv` (solo PC di lavoro).
- **Ogni sede del gestionale attuale ha il suo elenco di fornitori e di articoli.** Magazzino Centrale (24/11/2026, solo PC di lavoro):
  53 fornitori → `riferimenti/import/23-fornitori-magazzino-centrale.sql` (27 mancanti); 4.836 articoli (Articoli → Import/Export → "Esporta JSON")
  in `riferimenti/magazzino-centrale/`, `strumenti/importa-articoli-mc.ps1` (non su GitHub: contiene nomi di fornitori) → `24-articoli-magazzino-centrale.sql` (2.603 articoli).
  **Codici quasi uguali** (stessi caratteri a parte spazi, slash, punti: "F06P1 AV" / "F06 P1 AV") a volte sono lo stesso articolo, a volte articoli diversi
  ("Q1103" / "Q11/03"): si uniscono solo se coincide anche l'inizio della descrizione. **Barcode uguali per articoli diversi** tra le sedi: l'articolo
  del Magazzino Centrale entra senza barcode. Elenco: `riferimenti/magazzino-centrale/codici-da-controllare.csv`.
  Nel nuovo: la scheda articolo avvisa per codici quasi uguali e barcode già usati e toglie gli spazi doppi dai codici nuovi;
  se la pistola legge un barcode presente su più articoli si sceglie dalla lista.
- **Fornitori per sede** (chiesto dall'utente il 24/11/2026, come nel gestionale attuale): anagrafica unica + tabella `fornitori_sedi`
  (`database/23-fornitori-per-sede.sql`; elenchi veri SMM 231 / Magazzino Centrale 51 / Roma per Estero 111 in `riferimenti/import/25-fornitori-per-sede.sql`).
  `soloFornitoriSede` / `idFornitoriSedeDb` in `layout.js`: carico, ordine e scheda articolo mostrano solo i fornitori della sede (più quello già scelto);
  l'elenco Fornitori ha il tasto "Anche delle altre sedi" e la colonna "Usato da". Senza la tabella o senza collegamenti si vedono tutti.
  **09/12/2026**: CAL SMM ha solo i 95 fornitori dell'elenco del vecchio gestionale; i vecchi fornitori di SMM non usati da altre sedi
  sono stati cancellati (quelli del Magazzino Centrale, di Bari e di Roma per Estero restano). Anagrafica articoli del Magazzino Centrale
  dall'Excel "Articoli_MAGAZZINO CENTRALE MODIFICATO" (semilavorati scritti **A99/…**, non più A99-…).
- **Un solo fornitore per articolo** (deciso dall'utente il 09/12/2026): tolti il secondo fornitore (`fornitore2_id`) e la provenienza
  da prototipo, Angular e database (`database/48-togli-fornitore2-provenienza.sql`: i 76 articoli montati che avevano due fornitori
  passano a MAGAZZINO CENTRALE 900009). Non rimetterli.
- Scheda fornitore `fornitore.html`: caselle "Sedi che usano questo fornitore" (il nuovo è della sede che lo crea); se esiste già in un'altra sede, "Usalo anche a …" invece del doppione.
  Scheda fornitore `fornitore.html` (`?nuovo=1`, `?cod=…`; colonne in `database/22-scheda-fornitori.sql`): codice automatico (il successivo sotto 003500),
  avviso se nome o partita IVA ci sono già (la P.IVA delle Pie Discepole è comune a tutte le sedi), schede Articoli e Storico.
- Articoli → fornitori: export Excel del gestionale attuale in `riferimenti/articoli-fornitori/articoli-fornitori.xlsx` (solo PC di lavoro, colonne Fornitore 1/2 con i nomi).
  `strumenti/collega-fornitori-excel.ps1` genera `riferimenti/import/08-fornitori-da-excel.sql` (da incollare su Supabase; sostituisce 04 e 07).
  Excel: 4.983 articoli; gli altri sono dedotti dal codice (famiglia prima dello slash, poi numero fornitore; senza slash = Magazzino Centrale) e segnati `fornitore_dedotto = true` (da verificare). I 234 rimasti senza sono del Magazzino Centrale (confermato): `database/12-senza-fornitore-a-magazzino-centrale.sql`.
  I prodotti nostri hanno come fornitore "MAGAZZINO CENTRALE" (900009), non "Produzione propria".
- Giacenze di partenza (lette dalla pagina Giacenze del gestionale attuale col Chrome dell'utente, 22/10/2026): `riferimenti/giacenze/` (solo PC di lavoro).
  `strumenti/importa-giacenze.ps1` genera `riferimenti/import/13-giacenze-iniziali.sql`: un movimento "esistenza" per sede e anno di acquisto; le quantità diventano numeriche (decimali per i metri).
- Database **Supabase**: progetto `gestionale-magazzino` (piano gratuito, regione Europa, separato dall'altra web app dell'utente su Vercel).
  URL e chiave publishable in `prototipo/js/supabase-config.js`. Tabelle in `database/01-tabelle.sql` (l'utente le incolla nel SQL Editor).
  Accesso: link via email (`signInWithOtp`). Su Supabase il **Site URL** è `https://yarjgit.github.io/gestionale-magazzino/prototipo/dashboard.html` (i Redirect URLs non sono riusciti a salvarli: il Site URL basta per il sito online). Google da aggiungere.
  Mai chiedere né salvare la chiave secret/service_role o la password del database.
  **Collegamento di Claude al database in sola lettura** (27/11/2026): `.mcp.json` nella radice = server MCP ufficiale di Supabase
  (`read_only=true`, solo questo progetto); l'accesso lo autorizza l'utente dal browser (OAuth), nessuna password nel progetto.
  Serve a guardare dati e funzioni veri per trovare i bug; le modifiche al database restano file SQL che esegue l'utente. Prima dell'uso quotidiano vero: passare a Pro (backup e niente pausa).
- **Backup del database** (piano gratuito, deciso il 24/11/2026): `Backup gestionale - imposta.bat` (una volta per PC: l'utente incolla l'indirizzo
  "Session pooler" con la password, salvato cifrato da Windows in `%LOCALAPPDATA%\GestionaleMagazzino`) e attiva il backup giornaliero alle 10:30 (era alle 13:00 fino al 12/12/2026)
  (Utilità di pianificazione, "Backup gestionale magazzino"); `Backup gestionale - adesso.bat` per farlo subito. Script in `strumenti/backup-database.ps1`
  (pg_dump di PostgreSQL 17 Command Line Tools), copie in `Documenti\Backup gestionale` (60 giorni, almeno 10), registro `backup.log`.

## Nuova versione in Angular (`frontend-angular/`)
- Gestionale rifatto in Angular (21, standalone, Signals, TypeScript strict) + `@supabase/supabase-js`, nella sottocartella
  `frontend-angular/`. Il prototipo `prototipo/` **resta com'è e funziona**: è il riferimento funzionale, non va modificato.
- **Tutte le 16 voci migrate** (26/11/2026): dashboard, articoli, giacenze, anagrafiche, elenchi e schede di tutti i movimenti
  (carico, ordine, vendita negozio ed e-commerce, trasferimento con inevasi, aumento/diminuzione, ordine cliente/scarico con DDT,
  inventario), pagina Inevasi, stampe (carta intestata, DDT, etichette), Setup (utenti, attività). Dettagli: `frontend-angular/MIGRAZIONE.md`.
- Regole architetturali obbligatorie: `frontend-angular/CLAUDE.md` (scritture solo tramite RPC/transazioni PostgreSQL, mai calcoli di
  giacenza solo lato client, paginazione e ricerca lato server, tipi allineati allo schema, `core/` `features/` `shared/`).
- Database per la nuova versione: `33-funzioni-sicure.sql` e `34-funzioni-angular.sql` (eseguiti il 26/11/2026; il 34 si riesegue
  quando cambia), `38-inventario-per-anno.sql` (eseguito il 27/11/2026, dopo il 33), `35-indici-e-controlli.sql` (eseguito il 26/11/2026), `36-permessi-per-sede.sql` (dopo aver spuntato la sede di ogni
  persona in Utenti Sito), `37-solo-funzioni.sql` (**solo** quando il prototipo non si usa più).
- Provarla: `Avvia versione Angular.bat` (serve Node.js); dati inventati con `http://localhost:4200/?anteprima=1`; con `?anteprima=0` dal 06/12/2026 usa il **Supabase locale** su Docker (REGOLA ZERO: in sviluppo mai il database vero; utenti `@prova.test` di `supabase/seed.sql`).
- **Pubblicata dal 10/12/2026** come Worker di Cloudflare: https://gestionale-magazzino.info-online.workers.dev (usa il database VERO; si aggiorna da sola
  a ogni push su `main`; impostazioni: `frontend-angular/wrangler.jsonc` e `frontend-angular/README.md`). Niente `_redirects` (il Worker lo rifiuta) e
  `inlineCritical` spento in `angular.json` (l'`onload` degli stili era bloccato dalle protezioni di `_headers`).
- E-commerce (Joomla 3 + VirtueMart): solo il piano in `frontend-angular/ECOMMERCE.md`, da non realizzare finché l'utente non lo chiede.
- **Portati in Angular il 26/11/2026** (34 rieseguito, "dà 24"; funzioni nuove: ordini_alle_sedi_in_attesa, annulla_ordine,
  evadi_ordini_senza_trasferimento, _giacenze_filtrate / giacenze_elenco / giacenze_riepilogo; provate sui dati veri solo in lettura):
  scheda "Con inevasi" al posto di Riordini (Ordini a Fornitori, Tutti i Movimenti) e colonna "Arrivato" senza i pezzi inevasi;
  "I nostri ordini in arrivo" in Dashboard e "Ordini alle sedi in attesa": solo ordini da preparare o con merce partita ("Ricevi" apre il trasferimento),
  non quelli con soli inevasi; trasferimento da ordine senza niente da mandare → ordine Evaso senza trasferimento vuoto; pagina Giacenze
  (dati veri, anni di acquisto, "Anche senza giacenza", niente Ricalcola) da confrontare col prototipo; carico da ordine con il fornitore
  dell'ordine anche se non è della sede; tasto "⛔ Annulla ordine" (Provvisorio/Definitivo senza niente arrivato → Annullato, non cancellato).
  Node.js 26 installato anche sul PC di lavoro (26/11/2026, con winget): `npm install` in `frontend-angular/` (cambia package-lock.json: non salvarlo) e `npx ng build` compila senza errori.
- Nel prototipo "Validazione" e "Record attuali" sono nascoste negli elenchi dei movimenti e in Configurazione (restano in Articoli, Categorie, Sottocategorie);
  i file `js/layout.js`, `js/elenco.js`, `js/movimenti-db.js` si caricano con `?v=…` (cambiarlo quando cambiano, se no il browser usa quelli vecchi).

## ERPNext (prova tolta il 10/12/2026)
- Era solo un esperimento a casa (29/11/2026), mai la direzione del progetto: lo sviluppo è sul prototipo JS con Supabase e su Angular.
  Il 10/12/2026 sono stati tolti dal prototipo `js/erpnext.js` e `js/erpnext-db.js` e ogni riferimento (login, layout, dati-articoli, articoli.html);
  i vecchi script `strumenti/erpnext/` e `COLLAUDO-ERPNEXT.md` erano già cancellati. Non rimetterli.

## Prove automatiche del database (3/12/2026)
- Cartella `tests/` (vitest + PostgreSQL temporaneo sul PC, **mai Supabase**, solo dati inventati): `npm test` in `tests/`; come funziona: `tests/README.md`.
  231 prove su articoli, movimenti, trasferimenti, inventari (anche casuali), concorrenza, storico e Dashboard. Ogni nuova regola del database: aggiungere la prova.
- `database/43-correzioni-collaudo.sql` (**da eseguire dall'utente su Supabase**, dopo il 42): giacenza sotto zero togliendo righe da un movimento già salvato,
  quantità negative, trasferimento già ricevuto modificabile, movimento annullato riaperto, trasferimento senza sede di arrivo, codici articolo doppi per maiuscole,
  valori negativi negli articoli, ricerca con % e _, motivo obbligatorio per cancellare un inevaso, ordini con merce collegata non modificabili, montaggio che rispetta la composizione, articolo non composto da sé stesso. Se si riesegue il 28/34 o si cambia `salva_movimento`, rieseguire il 43.
- Gli script di `database/` da soli non ricostruiscono il database vero (`movimenti_righe.quantita` è numeric(12,2) sul vero, integer nel 01): vedi `tests/support/schema-come-in-produzione.sql`.
- **Collaudo del 06/12/2026 sul Supabase locale** (REGOLA ZERO): `tests/support/prepara-locale.mjs` carica sul locale lo schema (identico al vero:
  confrontati colonne, vincoli, indici, policy, trigger e il testo di ogni funzione) e i dati finti `supabase/seed.sql`. 299 prove passano sia sul
  PostgreSQL temporaneo sia sul locale (`$env:DB='locale'; npm test`), più Playwright: 41 sul prototipo (`npx playwright test`, pagine da localhost:8090)
  e 13 su Angular (`npx playwright test -c playwright.angular.config.mjs`). Difetti trovati e corretti: **database in ora di Londra** (tra mezzanotte
  e l'una le funzioni pensavano fosse ieri: `database/45-ora-italiana.sql`, **da eseguire dall'utente**); scheda articolo del prototipo che con due
  persone sullo stesso articolo perdeva il lavoro del primo (ora `salva_articolo` con la versione, avviso "cambiata da un altro computer"); ricarico
  sotto −100% o valori "infiniti" che davano prezzi negativi (prototipo e Angular); colonna `articoli.fornitore_dedotto` mancante negli script
  (aggiunta in `tests/support/schema-come-in-produzione.sql`). Ogni nuova regola: aggiungere la prova anche in `e2e/` se riguarda una pagina.
- **Correzioni dell'inventario (08/12/2026, ramo `test/correzioni-inventario`, trovate con `tests/prove/scenario-inventario.test.js`)**:
  `database/46-correzioni-inventario.sql` (**da eseguire dall'utente dopo il 45**; se si riesegue il 38 o il 41, rieseguire il 46):
  durante un inventario in corso il database blocca nella sede tutto ciò che cambia la giacenza (carichi, aumenti, diminuzioni, montaggi,
  scarichi, trasferimenti in partenza, ricezioni; le bozze no), anche scrivendo direttamente nelle tabelle (trigger su movimenti e
  movimenti_righe); la conferma toglie la giacenza anno per anno (righe con `quantita_contata` null, anche positive per gli anni
  negativi: le pagine leggono i contati solo dalle righe con `quantita_contata`); un inventario confermato non si annulla né si elimina
  se dopo ci sono movimenti dei suoi articoli in quella sede. Pagina inventario (prototipo e Angular): contato a 0 la riga resta (va a zero).
  `database/47-totale-elenco-inventari.sql` (dopo il 46; **se si riesegue il 34, rieseguire il 47**): valore dell'inventario nell'elenco
  Angular = pezzi contati × costo. Prove: `pulisciSede` in `tests/support/helpers.js` cancella i movimenti nell'ordine che il 46 permette.

## Ambito operativo e risparmio token
- Il codice attivo principale del progetto è `prototipo/`. Per modifiche o analisi generiche sul gestionale, lavorare esclusivamente dentro `prototipo/`.
- `frontend-angular/` serve per la migrazione graduale del prototipo: non leggerlo, non esplorarlo e non modificarlo durante le attività ordinarie, a meno che l'utente non chieda esplicitamente di migrare o lavorare sulla versione Angular.
- Ignorare completamente `database/` e i file `Backup gestionale*`.
- Non leggere `riferimenti/` durante ricerche o esplorazioni generali: consultarli solo quando l'utente lo chiede esplicitamente.
- Evitare scansioni ampie dell'intera repository: limitare le ricerche ai file sorgente strettamente necessari.
