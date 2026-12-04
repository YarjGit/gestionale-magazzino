// Verifica guidata sul database di PROVA (PostgreSQL temporaneo sul PC, dati inventati, mai Supabase).
// Si lancia con:  npm run verifica
// Racconta passo per passo i casi chiave e mostra il messaggio ESATTO che il database dà (lo stesso che vedrà l'interfaccia).
import { avviaDatabaseDiProva } from './support/db.js';
import { utente, servizio, rpc, errore, nuovoArticolo, nuovoFornitore, salva, carico, vendita, giacenza, SEDI } from './support/helpers.js';

const db = await avviaDatabaseDiProva();
if (db.errori.length) { console.error('Script SQL non caricati:', db.errori.join(' | ')); await db.chiudi(); process.exit(1); }
await db.admin.query(`insert into utenti_autorizzati (email, nome, ruolo, ruoli, sedi) values ('admin@prova.test', 'Amministratore Prova', 'amministratore', '{amministratore}', '{}')`);
const u = await utente(db.url), s = await servizio(db.url);
let ko = 0;
const passo = (titolo) => console.log(`\n▶ ${titolo}`);
const atteso = (ok, testo) => { if (!ok) ko++; console.log(`   ${ok ? '✅' : '❌'} ${testo}`); };
const rifiutata = async (promessa, parte, testo) => { const e = await errore(promessa); atteso(e !== null && new RegExp(parte).test(e), `${testo}\n        messaggio: ${e ?? '(nessun errore: la regola NON ha funzionato)'}`); };

try {
  const A = SEDI.smm, B = SEDI.fi;

  console.log('══ 1. VENDITA BLOCCATA DURANTE L\'INVENTARIO ══');
  const art = await nuovoArticolo(s), art2 = await nuovoArticolo(s);
  await carico(u, A, art.id, 10); await carico(u, A, art2.id, 10); await carico(u, B, art.id, 10);
  passo('CAL SMM Roma apre un inventario (tutto il magazzino) e conta 7 pezzi');
  const inv = await salva(u, { tipo: 'riallineamento', sede_id: A, stato: 'Provvisorio', motivo: 'Tutto il magazzino' }, [{ articolo_id: art.id, quantita: 0, quantita_contata: 7, prezzo: 5 }]);
  atteso(true, `inventario n. ${inv} aperto (Provvisorio)`);
  passo('Vendita nella stessa sede → deve essere bloccata');
  await rifiutata(vendita(u, A, [{ articolo_id: art2.id, quantita: 1 }]), 'Inventario in corso', 'vendita di un articolo non ancora contato rifiutata');
  passo('Vendita in un\'altra sede → deve passare');
  await vendita(u, B, [{ articolo_id: art.id, quantita: 1 }]);
  atteso((await giacenza(s, B, art.id)) === 9, 'Firenze vende normalmente (giacenza 10 → 9)');
  passo('Conferma dell\'inventario → le vendite ripartono');
  await rpc(u, 'conferma_inventario', [inv], ['bigint']);
  await vendita(u, A, [{ articolo_id: art.id, quantita: 2 }]);
  atteso((await giacenza(s, A, art.id)) === 5, 'dopo la conferma la giacenza è 7 e la vendita da 2 la porta a 5');

  console.log('\n══ 2. ORDINE A FORNITORE CON MERCE GIÀ CARICATA ══');
  const prod = await nuovoArticolo(s), forn = await nuovoFornitore(s);
  const ord = await salva(u, { tipo: 'ordine_fornitore', sede_id: A, fornitore_id: forn }, [{ articolo_id: prod.id, quantita: 10, prezzo: 10 }]);
  const riga = (await s.query('select id from movimenti_righe where movimento_id = $1', [ord])).rows[0];
  passo('Arrivano 4 pezzi su 10 (carico collegato all\'ordine)');
  await rpc(u, 'salva_carico', [null, { tipo: 'carico_fornitore', sede_id: A, stato: 'Definitivo', fornitore_id: forn, ordine_collegato_id: ord },
    [{ articolo_id: prod.id, quantita: 4, prezzo: 10, ordine_riga_id: riga.id }], [ord]], ['bigint', 'jsonb', 'jsonb', 'bigint[]']);
  const base = { tipo: 'ordine_fornitore', sede_id: A, fornitore_id: forn, stato: 'Definitivo' };
  passo('Prova a modificare l\'ordine');
  await rifiutata(salva(u, base, [{ articolo_id: prod.id, quantita: 12, prezzo: 10 }], ord), 'merce collegata', 'quantità cambiata: rifiutato');
  await rifiutata(salva(u, base, [{ articolo_id: prod.id, quantita: 10, prezzo: 99 }], ord), 'merce collegata', 'prezzo cambiato: rifiutato');
  await rifiutata(salva(u, { ...base, stato: 'Annullato' }, [{ articolo_id: prod.id, quantita: 10, prezzo: 10 }], ord), 'merce collegata', 'annullo tramite salvataggio: rifiutato');
  await salva(u, { ...base, annotazioni: 'nota aggiunta dopo' }, [{ articolo_id: prod.id, quantita: 10, prezzo: 10 }], ord);
  atteso(true, 'una nota sul documento si può ancora aggiungere');
  atteso((await s.query('select count(*)::int n from movimenti_righe where ordine_riga_id = $1', [riga.id])).rows[0].n === 1, 'il collegamento ordine ↔ carico è rimasto intatto');

  console.log('\n══ 3. MONTAGGIO E AUTOCOMPOSIZIONE ══');
  const calice = await nuovoArticolo(s), nodo = await nuovoArticolo(s), coppa = await nuovoArticolo(s);
  await carico(u, SEDI.mc, nodo.id, 10); await carico(u, SEDI.mc, coppa.id, 6);
  passo('Composizione del calice: 1 nodo + 1 coppa');
  await s.query('update articoli set componenti = $1::jsonb where id = $2', [JSON.stringify([{ articolo_id: nodo.id, quantita: 1 }, { articolo_id: coppa.id, quantita: 1 }]), calice.id]);
  passo('Montaggio corretto di 5 calici');
  await salva(u, { tipo: 'montaggio', sede_id: SEDI.mc, anno_acquisto: 2026 }, [{ articolo_id: calice.id, quantita: 5 }, { articolo_id: nodo.id, quantita: -5 }, { articolo_id: coppa.id, quantita: -5 }]);
  atteso((await giacenza(s, SEDI.mc, calice.id)) === 5 && (await giacenza(s, SEDI.mc, nodo.id)) === 5 && (await giacenza(s, SEDI.mc, coppa.id)) === 1, 'calici 5, nodi 5, coppe 1 (avanza 1 coppa)');
  passo('Montaggio sbagliato: 3 calici ma nessun pezzo che esce (merce dal nulla)');
  await rifiutata(salva(u, { tipo: 'montaggio', sede_id: SEDI.mc, anno_acquisto: 2026 }, [{ articolo_id: calice.id, quantita: 3 }]), 'Montaggio non valido', 'rifiutato');
  passo('Montaggio sbagliato: 1 calice ma esce solo il nodo (manca la coppa)');
  await rifiutata(salva(u, { tipo: 'montaggio', sede_id: SEDI.mc, anno_acquisto: 2026 }, [{ articolo_id: calice.id, quantita: 1 }, { articolo_id: nodo.id, quantita: -1 }]), 'Montaggio non valido', 'rifiutato');
  passo('Articolo composto da se stesso');
  await rifiutata(s.query('update articoli set componenti = $1::jsonb where id = $2', [JSON.stringify([{ articolo_id: calice.id, quantita: 1 }]), calice.id]), 'articoli_non_composto_da_se_stesso', 'il database lo rifiuta');
} finally {
  await u.end(); await s.end(); await db.chiudi();
}
console.log(ko ? `\n❌ ${ko} controlli NON riusciti` : '\n✅ Tutti i controlli riusciti');
process.exit(ko ? 1 : 0);
