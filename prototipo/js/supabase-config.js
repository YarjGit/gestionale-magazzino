// Collegamento al database Supabase del gestionale.
// La chiave "publishable" è fatta apposta per stare nel sito: i dati sono protetti dalle regole
// del database (solo gli utenti in "utenti_autorizzati" li vedono). La chiave secret/service_role NON va mai qui.
// PROVE: aperto da http://localhost:8090 (prove automatiche, "tests/") usa SOLO il Supabase locale su Docker,
// mai il database vero. Online e su localhost:8080 resta il database vero.
const PROVA_LOCALE = ["localhost", "127.0.0.1"].includes(location.hostname) && location.port === "8090";
const SUPABASE_URL = PROVA_LOCALE ? "http://127.0.0.1:54321" : "https://azjrpkxejrhmrhlpfmhx.supabase.co";
const SUPABASE_KEY = PROVA_LOCALE ? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH" : "sb_publishable_Mguy4jtdrwaHK0fmxy5MgA_jAv9L4AR";
