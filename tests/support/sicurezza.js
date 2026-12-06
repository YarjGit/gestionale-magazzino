// REGOLA ZERO: le prove non toccano MAI il database vero (progetto Supabase azjrpkxejrhmrhlpfmhx).
// Ogni script di prova controlla l'indirizzo con queste funzioni prima di collegarsi: se non è il PC (127.0.0.1 / localhost) si ferma.
export const PRODUZIONE = 'azjrpkxejrhmrhlpfmhx';

export function soloLocale(indirizzo, cosa = 'indirizzo') {
  const s = String(indirizzo ?? '');
  if (s.toLowerCase().includes(PRODUZIONE)) throw new Error(`REGOLA ZERO: ${cosa} punta al database VERO (${PRODUZIONE}). Prova fermata.`);
  let host;
  try { host = new URL(s.replace(/^postgres(ql)?:/, 'http:')).hostname; } catch { throw new Error(`REGOLA ZERO: ${cosa} non valido: ${s}`); }
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) throw new Error(`REGOLA ZERO: ${cosa} non è sul PC (${host}). Prova fermata.`);
  return s;
}

// Supabase locale su Docker (avviato dall'utente): chiavi di sviluppo locali, valgono solo su questo PC.
export const LOCALE = {
  url: soloLocale(process.env.SUPABASE_LOCALE_URL ?? 'http://127.0.0.1:54321', 'Supabase locale'),
  anon: process.env.SUPABASE_LOCALE_ANON ?? 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH',
  // chiave secret del Supabase locale: MAI scritta nei file (repository pubblico); se uno script la richiede, si passa con la variabile d'ambiente
  servizio: process.env.SUPABASE_LOCALE_SECRET ?? null,
  db: soloLocale(process.env.SUPABASE_LOCALE_DB ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres', 'database locale')
};
