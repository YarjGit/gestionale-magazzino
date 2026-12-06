// Prepara il Supabase LOCALE (Docker, 127.0.0.1:54322) per le prove: cancella lo schema public, ricarica tabelle e funzioni
// dagli script di database/ (come le prove sul PostgreSQL temporaneo) e poi i dati finti di supabase/seed.sql.
// Uso:  node support/prepara-locale.mjs            (schema + dati finti)
//       node support/prepara-locale.mjs --solo-schema
// MAI sul database vero: soloLocale() ferma tutto se l'indirizzo non è del PC.
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCRIPT } from './db.js';
import { LOCALE, soloLocale } from './sicurezza.js';

const qui = path.dirname(fileURLToPath(import.meta.url));
const cartellaSql = path.resolve(qui, '../../database');
const seed = path.resolve(qui, '../../supabase/seed.sql');

export async function preparaLocale({ conDati = true, log = console.log } = {}) {
  const c = new pg.Client({ connectionString: soloLocale(LOCALE.db, 'database locale') });
  await c.connect();
  try {
    const { rows: [{ db }] } = await c.query('select current_database() db');
    log(`Database locale: ${db}`);
    await c.query(`drop schema if exists public cascade; create schema public; grant usage on schema public to anon, authenticated, service_role;
      grant all on schema public to postgres, service_role;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
      alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
    for (const nome of SCRIPT) {
      if (nome === '14-inevasi') await c.query(fs.readFileSync(path.join(qui, 'schema-come-in-produzione.sql'), 'utf8'));
      try { await c.query(fs.readFileSync(path.join(cartellaSql, nome + '.sql'), 'utf8')); }
      catch (e) { throw new Error(`${nome}: ${e.message}`); }
    }
    if (conDati && fs.existsSync(seed)) { await c.query(fs.readFileSync(seed, 'utf8')); log('Dati finti caricati (supabase/seed.sql)'); }
    await c.query(`notify pgrst, 'reload schema'`);   // PostgREST rilegge tabelle e funzioni
    log('Schema caricato: ' + SCRIPT.length + ' script');
  } finally { await c.end(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  preparaLocale({ conDati: !process.argv.includes('--solo-schema') }).catch(e => { console.error('ERRORE: ' + e.message); process.exit(1); });
}
