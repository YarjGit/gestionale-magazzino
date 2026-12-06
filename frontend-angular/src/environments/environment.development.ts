// SVILUPPO E PROVE: solo il Supabase LOCALE su Docker (http://127.0.0.1:54321), mai il database vero.
// REGOLA ZERO (CLAUDE.md): in sviluppo e nei test è vietato puntare al progetto di produzione.
// Il sito pubblicato usa environment.ts (database vero). MAI mettere qui la chiave secret / service_role.
export const environment = {
  produzione: false,
  /** Modalità anteprima con dati finti (solo sviluppo, si accende con localStorage anteprima=1). */
  anteprimaPossibile: true,
  supabaseUrl: 'http://127.0.0.1:54321',
  supabasePublishableKey: 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH'
};
