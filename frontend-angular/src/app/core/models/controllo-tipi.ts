/**
 * Controllo automatico (solo in compilazione, non produce codice): i tipi scritti a mano in `database.types.ts`
 * devono avere gli stessi nomi di colonne, parametri e risultati del database vero (`supabase.generated.ts`).
 * Se il database cambia (si rigenera supabase.generated.ts) e i tipi a mano non sono aggiornati, `ng build` si ferma
 * qui e il messaggio d'errore dice quale tabella o funzione non coincide.
 * I tipi dei valori restano quelli a mano (più precisi: stati, sedi, numeri che arrivano come testo).
 */
import type {
  AliquotaIva, Articolo, Cliente, Fornitore, FornitoreSede, Giacenza, Inevaso, InevasoAnnullato, Movimento,
  MovimentoRiga, NomeRpc, RegistroAttivita, RpcFunzioni, Sede, TipoMovimento, UtenteAutorizzato
} from './database.types';
import type { FunzioniDb, Tables } from './supabase.generated';

type Uguali<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Chiavi di un oggetto; `never` per "nessun parametro" (Record<string, never> a mano, never nel generato). */
type Chiavi<T> = [T] extends [never] ? never : string extends keyof T ? never : keyof T;
type Riga<T> = T extends readonly (infer R)[] ? R : never;

// ---------- Funzioni del database ----------

/** Funzioni usate dal frontend che nel database non esistono. */
type FunzioniMancanti = Exclude<NomeRpc, keyof FunzioniDb>;
/** Funzioni con parametri diversi (nomi) da quelli del database. */
type ParametriDiversi = {
  [N in NomeRpc]: N extends keyof FunzioniDb
    ? Uguali<Chiavi<RpcFunzioni[N]['args']>, Chiavi<FunzioniDb[N]['Args']>> extends true ? never : N
    : never;
}[NomeRpc];
/** Funzioni che restituiscono righe con colonne diverse da quelle del database. */
type RisultatiDiversi = {
  [N in NomeRpc]: N extends keyof FunzioniDb
    ? FunzioniDb[N]['Returns'] extends readonly Record<string, unknown>[]
      ? Uguali<keyof Riga<RpcFunzioni[N]['ritorno']>, keyof Riga<FunzioniDb[N]['Returns']>> extends true ? never : N
      : never
    : never;
}[NomeRpc];

// ---------- Tabelle e viste ----------

type Coppie = {
  sedi: Sede; aliquote_iva: AliquotaIva; fornitori: Fornitore; fornitori_sedi: FornitoreSede; clienti: Cliente;
  articoli: Articolo; tipi_movimento: TipoMovimento; movimenti: Movimento; movimenti_righe: MovimentoRiga;
  inevasi_annullati: InevasoAnnullato; utenti_autorizzati: UtenteAutorizzato; registro_attivita: RegistroAttivita;
  giacenze: Giacenza; inevasi: Inevaso;
};
/** Tabelle con colonne diverse da quelle del database. */
type TabelleDiverse = { [T in keyof Coppie]: Uguali<keyof Coppie[T], keyof Tables<T>> extends true ? never : T }[keyof Coppie];

/** Colonne che mancano nei tipi a mano (o che nel database non ci sono più), per ogni tabella diversa. */
export type ColonneDiverse<T extends keyof Coppie> = {
  soloNelDatabase: Exclude<keyof Tables<T>, keyof Coppie[T]>;
  soloAMano: Exclude<keyof Coppie[T], keyof Tables<T>>;
};

// Ogni riga qui sotto dà errore se l'elenco tra parentesi angolari non è vuoto: il messaggio mostra i nomi.
type Vuoto<T> = [T] extends [never] ? true : { daSistemare: T };
export const controlloTipi: [
  Vuoto<FunzioniMancanti>, Vuoto<ParametriDiversi>, Vuoto<RisultatiDiversi>, Vuoto<TabelleDiverse>
] = [true, true, true, true];
