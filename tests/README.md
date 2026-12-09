# Prove automatiche del gestionale (database)

Queste prove controllano le regole del database del gestionale: giacenze, carichi, vendite, trasferimenti, inventari, inevasi,
articoli, barcode, prezzi, lavoro da più computer insieme.

## Sicurezza
- Le prove **non toccano mai Supabase** né i dati veri. Ogni volta si crea un PostgreSQL temporaneo sul PC
  (cartella nel temp di Windows, porta 54330), si caricano gli script di `database/` e si inventano articoli e movimenti.
  A fine prova tutto viene buttato.
- Nessuna chiave, nessuna password, nessun indirizzo del database vero in questa cartella.

## REGOLA ZERO (06/12/2026)
- Il database vero (progetto Supabase `azjrpkxejrhmrhlpfmhx`) non si usa MAI per le prove. `support/sicurezza.js` ferma ogni script
  se l'indirizzo non è del PC (127.0.0.1 / localhost) o contiene quel codice; nel browser delle prove ogni richiesta verso di esso fa fallire la prova.
- Due database di prova, a scelta:
  - **PostgreSQL temporaneo** (default, `npm test`): si crea e si butta a ogni giro, non serve Docker.
  - **Supabase locale su Docker** (`http://127.0.0.1:54321`, Postgres `127.0.0.1:54322`, lo avvia l'utente): stesso schema del vero
    (confrontato colonna per colonna e funzione per funzione il 06/12/2026), con login, permessi (RLS) e API come online. Serve per Playwright.
    `node support/prepara-locale.mjs` lo svuota e ricarica schema + dati finti (`../supabase/seed.sql`: utenti `@prova.test`, password `Prova-2026!`).
    In `support/sicurezza.js` c'è solo la chiave pubblica del Supabase locale; la chiave secret non si scrive mai nei file.

## Come si lanciano
Serve Node.js. Una volta sola: `npm install` in questa cartella. Poi:

```powershell
npm test
```

- Le stesse prove sul Supabase locale (alla fine rimette i dati finti): `$env:DB='locale'; npm test`
  oppure doppio clic su `Verifica completa su Docker.bat` (prove del database + Playwright del prototipo).
  `prove/verifica-completa.test.js` (09/12/2026): fornitore2/provenienza spariti, fornitori e articoli cancellati, giacenza iniziale,
  vendite con pistola (barcode con anno o di oggi) e codice a mano, semilavorati A99/ e montaggio, inevasi mai negativi.
- Pagine vere del prototipo nel browser (Playwright; il prototipo è servito su http://localhost:8090, che usa il Supabase locale): `npx playwright test`
- Pagine vere della versione Angular (avvia da solo `ng serve` sulla 4200): `npx playwright test -c playwright.angular.config.mjs`
- Una prova sola: `npx vitest run prove/inventario.test.js`
- Prova casuale più lunga (26 sequenze invece di 6): `$env:SEMI_EXTRA=20; npx vitest run prove/invarianti.test.js`
- Altri semi: `$env:SEME_BASE=5000`.
- Com'era prima delle correzioni del file 43 (per vedere che le prove trovano i difetti): `$env:SENZA_CORREZIONI=1; npm test` (toglie il 43 e il 44)

## Cosa c'è
- `prove/collaudo-completo.test.js` – collaudo del 06/12/2026: calcolo VERO del prezzo della scheda articolo (sconti 0 / 100 / 33,33 / negativi / oltre 100,
  ricarichi e costi assurdi, migliaia di combinazioni: mai NaN, infiniti o negativi, sempre ai 10 centesimi), storico che non cambia cambiando
  prezzi e fornitori, inevasi annullati (arrivati + annullati mai oltre l'ordinato), eliminazioni senza righe orfane e con "Movimento eliminato"
  nel registro, trasferimenti a catena MC → Firenze → SMM → MC (somma sedi + in viaggio sempre uguale), montaggio (componenti esatti, blocco se
  manca 1 pezzo, eliminazione speculare), vendite negozio + e-commerce nello stesso giorno con IVA, inventario con rettifiche + e −, ora italiana.
- `e2e/` – Playwright sul prototipo: accesso e permessi (bloccato, non autorizzato, senza accesso), ricerche (articoli, carichi, fornitori:
  maiuscole, spazi, %, _, apostrofi, codici quasi uguali, barcode, disattivati), "Esamina una consegna arrivata", più operatori insieme in
  browser separati (ultimo pezzo, stesso articolo, stesso trasferimento dagli inevasi, utente bloccato che prova a scrivere dalla console).
- `e2e-angular/` – le stesse cose principali sulla versione Angular.
- `prove/articoli.test.js` – anagrafica, codici doppi, barcode, prezzi ai 10 centesimi, ricerca.
- `prove/movimenti.test.js` – carico, vendita, quantità non valide, modifica/annulla/elimina, lotti per anno, utenti non autorizzati, numeri di bolla.
- `prove/trasferimenti.test.js` – invio e ricezione, articoli non arrivati, ordini alle sedi e inevasi, carichi da ordini.
- `prove/inventario.test.js` – inventari (tutto il magazzino, una parte, per anno, eliminati, permessi) e inventari casuali;
  dal 08/12/2026 (database 46) blocco di carichi, scarichi e trasferimenti durante il conteggio, conferma anno per anno, annullo vietato con movimenti dopo.
- `prove/scenario-inventario.test.js` – scenario grande: Magazzino Centrale (tutto il magazzino) e CAL SMM con anni misti, correzioni, vendite;
  rapporto in `rapporto-inventario.json`.
- `prove/continuita-post-inventario.test.js` – dopo la chiusura dell'inventario: carichi, aumenti, trasferimenti (anche con mancanti e in viaggio),
  vendite negozio ed e-commerce, scarichi, diminuzioni, annulli, confrontati con un modello indipendente dei lotti; rapporto in `rapporto-continuita.json`.
- `prove/concorrenza.test.js` – più computer insieme (ultimo pezzo, giornata doppia, bolle, versioni, ricezioni).
- `prove/invarianti.test.js` – migliaia di operazioni a caso: la giacenza non è mai negativa, è sempre la somma dei movimenti e dei lotti.
- `prove/storico-e-report.test.js` – storico, elenchi, totali, Dashboard, ordini da cliente, montaggio.
- `prove/critici.test.js` – trasferimenti in due fasi, lotti per anno e modifiche al passato, ordini a cliente/fornitore collegati, inevasi.
- `prove/montaggio.test.js` – articoli composti: calcolo vero del prototipo (letto, non modificato) e regole del database.
- `prove/barcode-prototipo.test.js` – barcode del prototipo e quelli creati dal database.
- `prove/stress.test.js` – STRESS: 30 computer insieme (o di più) a ondate su pochi articoli: carichi, vendite incrociate, trasferimenti,
  ricezioni con articoli non arrivati, annullamenti, eliminazioni, modifiche con versione; dopo ogni ondata i conti devono tornare
  e nessun errore "strano" (deadlock ecc.). Più lunga: `$env:COMPUTER=50; $env:ONDATE=100; npx vitest run prove/stress.test.js`.
- `prove/stress-inevasi.test.js` – STRESS degli inevasi: riordini continui delle filiali, preparazioni parziali, inevasi mandati più
  volte, ricezioni con mancanti, cancellazioni, ordini e carichi parziali dai fornitori; controlla Dashboard e pagine Inevasi.
- `prove/anagrafiche-e-ordini.test.js` – articoli/fornitori/clienti creati da tanti computer insieme (barcode e codici mai doppi),
  utenti del sito, ordini tra sedi, giornate negozio ed e-commerce.
- Se la porta 54330 è occupata (un'altra prova ancora accesa): `$env:PORTA_PROVA=54341; npm test`.

## Importante
Gli script del repository da soli non ricostruiscono il database vero: la colonna `movimenti_righe.quantita` è `numeric(12,2)` sul
database vero ma `integer` in `database/01-tabelle.sql`. `support/schema-come-in-produzione.sql` rimedia (letto in sola lettura il 03/12/2026).
Il file `database/36-permessi-per-sede.sql` non è caricato perché sul database vero non è ancora stato eseguito.
