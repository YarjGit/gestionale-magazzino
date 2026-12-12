import { avviaDatabaseDiProva } from './db.js';
import { preparaLocale } from './prepara-locale.mjs';
import { LOCALE } from './sicurezza.js';
import pg from 'pg';
let db, locale = false;
// utenti inventati (nessuna mail vera) usati dalle prove; resp e oper lavorano in tutte le sedi (permessi per sede: database/72)
const UTENTI = `insert into utenti_autorizzati (email, nome, ruolo, ruoli, sedi, bloccato) values
    ('admin@prova.test', 'Amministratore Prova', 'amministratore', '{amministratore}', '{}', false),
    ('resp@prova.test', 'Responsabile Prova', 'operatore', '{responsabile_magazzino}', (select array_agg(id) from sedi), false),
    ('oper@prova.test', 'Operatore Prova', 'operatore', '{operatore}', (select array_agg(id) from sedi), false),
    ('bloccato@prova.test', 'Bloccato', 'operatore', '{operatore}', '{}', true)`;
export async function setup(project) {
  // DB=locale: le prove girano sul Supabase LOCALE su Docker (127.0.0.1:54322), schema ricaricato da zero; a fine giro si rimettono i dati finti.
  // Altrimenti (default): PostgreSQL temporaneo sul PC.
  if (process.env.DB === 'locale') {
    locale = true;
    await preparaLocale({ conDati: false, log: () => {} });
    const c = new pg.Client({ connectionString: LOCALE.db }); await c.connect();
    await c.query(UTENTI); await c.end();
    project.provide('dbUrl', LOCALE.db);
    return;
  }
  db = await avviaDatabaseDiProva(Number(process.env.PORTA_PROVA ?? 54330));   // PORTA_PROVA: se la 54330 è occupata
  if (db.errori.length) throw new Error('Script SQL non caricati: ' + db.errori.join(' | '));
  await db.admin.query(UTENTI);
  project.provide('dbUrl', db.url);
}
export async function teardown() {
  if (locale) await preparaLocale({ conDati: true, log: () => {} });   // pulizia: il locale torna con i soli dati finti
  if (db) await db.chiudi();
}
