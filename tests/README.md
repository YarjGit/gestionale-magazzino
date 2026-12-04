# Prove automatiche del gestionale (database)

Queste prove controllano le regole del database del gestionale: giacenze, carichi, vendite, trasferimenti, inventari, inevasi,
articoli, barcode, prezzi, lavoro da più computer insieme.

## Sicurezza
- Le prove **non toccano mai Supabase** né i dati veri. Ogni volta si crea un PostgreSQL temporaneo sul PC
  (cartella nel temp di Windows, porta 54330), si caricano gli script di `database/` e si inventano articoli e movimenti.
  A fine prova tutto viene buttato.
- Nessuna chiave, nessuna password, nessun indirizzo del database vero in questa cartella.

## Come si lanciano
Serve Node.js. Una volta sola: `npm install` in questa cartella. Poi:

```powershell
npm test
```

- Una prova sola: `npx vitest run prove/inventario.test.js`
- Prova casuale più lunga (26 sequenze invece di 6): `$env:SEMI_EXTRA=20; npx vitest run prove/invarianti.test.js`
- Altri semi: `$env:SEME_BASE=5000`.
- Com'era prima delle correzioni del file 43 (per vedere che le prove trovano i difetti): `$env:SENZA_CORREZIONI=1; npm test` (toglie il 43 e il 44)

## Cosa c'è
- `prove/articoli.test.js` – anagrafica, codici doppi, barcode, prezzi ai 10 centesimi, ricerca.
- `prove/movimenti.test.js` – carico, vendita, quantità non valide, modifica/annulla/elimina, lotti per anno, utenti non autorizzati, numeri di bolla.
- `prove/trasferimenti.test.js` – invio e ricezione, articoli non arrivati, ordini alle sedi e inevasi, carichi da ordini.
- `prove/inventario.test.js` – inventari (tutto il magazzino, una parte, per anno, eliminati, permessi) e inventari casuali.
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
