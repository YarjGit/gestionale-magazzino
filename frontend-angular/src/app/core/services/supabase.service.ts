import { Injectable } from '@angular/core';
import { createClient, type PostgrestError, type SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';
import type { NomeRpc, Pagina, RpcFunzioni } from '../models/database.types';
import type { Database, NomeTabellaOVista } from '../models/supabase.generated';
// controllo in compilazione: tipi a mano = schema vero del database (vedi il file)
import '../models/controllo-tipi';
import { anteprimaAttiva, fetchFinto } from '../anteprima/anteprima';

/** Errore del database con il messaggio già tradotto per l'utente. */
export class ErroreDatabase extends Error {
  readonly codice: string;
  readonly originale: string;

  constructor(errore: PostgrestError | Error, codice?: string) {
    const testo = errore.message ?? String(errore);
    super(messaggioPerUtente(testo));
    this.name = 'ErroreDatabase';
    this.codice = codice ?? ('code' in errore && typeof errore.code === 'string' ? errore.code : '');
    this.originale = testo;
  }
}

/** Tempo massimo di attesa di una chiamata al database (salvataggi). */
export const TEMPO_MASSIMO = 30000;
const CODICI_SERVER_GIU = ['PGRST000', 'PGRST001', 'PGRST002', 'PGRST003', '57P01', '57P02', '57P03', '08000', '08001', '08003', '08004', '08006', '53300'];
/** Il server non ha risposto (rete assente, database fermo o bloccato): non è un rifiuto del database. */
export function serverNonRaggiungibile(error: { code?: string; message?: string }, status = 200): boolean {
  if (CODICI_SERVER_GIU.includes(error.code ?? '')) return true;
  if ([0, 502, 503, 504].includes(status) && !error.code) return true;
  return /Failed to fetch|NetworkError|Load failed|fetch failed|AbortError|aborted|terminating connection/i.test(error.message ?? '');
}
/** Il server non risponde: messaggio in italiano al posto degli errori tecnici in inglese. */
export class ErroreServer extends ErroreDatabase {
  /** testo tecnico dell'errore (per la console), non mostrato all'utente */
  readonly tecnico: string;
  constructor(cosa = 'il movimento', tecnico = '') {
    super(new Error(`Il server non risponde: prima di riprovare controlla l'elenco per verificare se ${cosa} è già stato registrato.`), 'SERVER_NON_RISPONDE');
    this.tecnico = tecnico;
  }
}

/** Traduce gli errori noti delle funzioni del database (database/27, 28) in italiano semplice. */
export function messaggioPerUtente(testo: string): string {
  if (testo.startsWith('CONFLITTO|')) {
    const [, chi] = testo.split('|');
    return `Nel frattempo questa scheda è stata modificata da ${chi ?? 'un altro computer'}: ricarica la pagina.`;
  }
  if (testo.startsWith('GIORNATA_ESISTE|')) return 'La giornata di vendite di oggi esiste già: aggiungi gli articoli a quella.';
  if (testo.startsWith('ORDINE_GIA_CARICATO|')) return `Questi articoli dell'ordine risultano già arrivati (forse un collega ha appena fatto lo stesso carico): ${testo.split('|')[1] ?? ''}`.trim();
  if (testo.startsWith('ORDINE_GIA_PREPARATO|')) return `Questo ordine è già stato preparato: ${testo.split('|')[1] ?? ''}`.trim();
  // ordine annullato o cambiato da chi l'aveva fatto proprio mentre lo si preparava (database/63)
  if (testo.startsWith('ORDINE_ANNULLATO|') || testo.startsWith('ORDINE_CAMBIATO|')) return testo.split('|').slice(1).join('|');
  if (testo.startsWith('Giacenza insufficiente')) return testo;
  // un solo inventario in corso per sede (database/64)
  if (testo.startsWith('INVENTARIO_GIA_APERTO|')) {
    const [, n, sede] = testo.split('|');
    return `In ${sede || 'questa sede'} c'è già un inventario in corso (#${n}): continua a contare in quello, oppure annullalo prima di aprirne un altro.`;
  }
  // eliminare un articolo da una sede (database/61)
  if (testo.startsWith('GIACENZA_PRESENTE|') || testo.startsWith('IN_ARRIVO|')) return testo.split('|').slice(1).join('|');
  // quantità sempre intere (database/51)
  if (testo.startsWith('QUANTITA_DECIMALE|') || /quantita_senza_decimali|componenti_senza_decimali/.test(testo))
    return 'Le quantità devono essere numeri interi, senza virgola: correggi e riprova.';
  if (/non autorizzato/i.test(testo)) return 'Questo utente non è autorizzato: chiedi all\'amministratore.';
  if (/Failed to fetch|NetworkError/i.test(testo)) return 'Connessione assente: controlla internet e riprova.';
  if (/JWT expired|invalid JWT|refresh token/i.test(testo)) return "La sessione è scaduta: entra di nuovo (in un'altra scheda, se stai modificando qualcosa) e riprova.";
  if (/duplicate key/i.test(testo)) return 'Questo dato esiste già (codice o numero doppio): controlla e riprova.';
  if (/violates check constraint "trasferimento_non_a_se_stessa"/.test(testo)) return 'Un trasferimento non può andare verso la stessa sede che lo manda.';
  if (/Utente non autorizzato a scrivere in questa sede|SEDE_NON_TUA/.test(testo)) return 'In questa sede hai solo la lettura: puoi guardare, ma salvare solo nelle sedi in cui lavori (le decide l\'amministratore in Utenti Sito).';
  return testo;
}

export interface OpzioniPagina {
  /** Colonne da leggere (sintassi PostgREST, anche con relazioni). */
  select: string;
  pagina: number;
  perPagina: number;
  ordina?: { colonna: string; crescente?: boolean };
  /** Ricerca lato server: testo cercato con ilike su queste colonne (OR). */
  cerca?: { testo: string; colonne: string[] };
  /** Filtri di uguaglianza (colonna → valore). */
  filtri?: Record<string, string | number | boolean | null>;
  /** Condizioni PostgREST in più, ognuna messa in .or() (es. 'partita_iva.is.null,partita_iva.eq.'); tra loro valgono tutte. */
  condizioni?: string[];
}

/**
 * Unico punto di accesso a Supabase.
 * Le SCRITTURE passano solo da `rpc()` (regola in frontend-angular/CLAUDE.md); le letture lunghe da `pagina()`.
 */
@Injectable({ providedIn: 'root' })
export class SupabaseService {
  /**
   * Client tipizzato con lo schema vero del database (`supabase.generated.ts`): nomi di tabelle, colonne nelle
   * select e nei filtri vengono controllati in compilazione.
   */
  readonly client: SupabaseClient<Database> = createClient<Database>(environment.supabaseUrl, environment.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    // solo sviluppo: risposte finte per vedere le schermate senza accesso (core/anteprima)
    ...(anteprimaAttiva() ? { global: { fetch: fetchFinto } } : {})
  });

  /**
   * Stesso client senza schema, solo per le funzioni generiche qui sotto (nome di funzione o tabella in una variabile):
   * i nomi sono già controllati da `NomeRpc` / `NomeTabellaOVista` e da `controllo-tipi.ts`.
   */
  private readonly generico = this.client as unknown as SupabaseClient;

  /**
   * Chiama una funzione del database tipizzata (transazioni e controlli stanno lì).
   * Tempo massimo di attesa (11/12/2026): se il server non risponde (database bloccato o fermo) l'errore ha codice
   * SERVER_NON_RISPONDE e un messaggio in italiano; ATTENZIONE: il salvataggio può essere arrivato lo stesso (vedi InvioService).
   */
  async rpc<N extends NomeRpc>(nome: N, args: RpcFunzioni[N]['args'], opzioni: { ms?: number; cosa?: string } = {}): Promise<RpcFunzioni[N]['ritorno']> {
    const ctl = new AbortController();
    let scaduto = false;
    const timer = setTimeout(() => { scaduto = true; ctl.abort(); }, opzioni.ms ?? TEMPO_MASSIMO);
    let risposta: { data: unknown; error: PostgrestError | null; status: number };
    try { risposta = await this.generico.rpc(nome, args).abortSignal(ctl.signal); }
    catch (e) { throw new ErroreServer(opzioni.cosa, e instanceof Error ? e.message : String(e)); }
    finally { clearTimeout(timer); }
    const { data, error, status } = risposta;
    if (error && (scaduto || serverNonRaggiungibile(error, status))) throw new ErroreServer(opzioni.cosa, error.message);
    if (error) throw new ErroreDatabase(error);
    return data as RpcFunzioni[N]['ritorno'];
  }

  /**
   * Come rpc() per le funzioni che restituiscono tante righe: il database ne manda al massimo 1000 per volta,
   * quindi si leggono a blocchi finché arrivano tutte (es. giacenza_per_anno per gli Excel dell'inventario).
   */
  async rpcTutte<N extends NomeRpc>(nome: N, args: RpcFunzioni[N]['args']): Promise<RpcFunzioni[N]['ritorno']> {
    const tutte: unknown[] = [];
    for (let da = 0; ; da += 1000) {
      const { data, error } = await this.generico.rpc(nome, args).range(da, da + 999);
      if (error) throw new ErroreDatabase(error);
      const blocco = (data ?? []) as unknown[];
      tutte.push(...blocco);
      if (blocco.length < 1000) break;
    }
    return tutte as RpcFunzioni[N]['ritorno'];
  }

  /** Legge una pagina di una tabella o vista con conteggio, ordinamento, filtri e ricerca lato server. */
  async pagina<T>(tabella: NomeTabellaOVista, o: OpzioniPagina): Promise<Pagina<T>> {
    const da = o.pagina * o.perPagina;
    let q = this.generico.from(tabella).select(o.select, { count: 'exact' });
    for (const [colonna, valore] of Object.entries(o.filtri ?? {})) {
      q = valore === null ? q.is(colonna, null) : q.eq(colonna, valore);
    }
    for (const c of o.condizioni ?? []) q = q.or(c);
    // ricerca a parole: ognuna deve comparire (anche a metà) in almeno una delle colonne
    // (virgole e parentesi rompono la sintassi di .or(): si tolgono dal testo cercato)
    const parole = (o.cerca?.testo ?? '').replace(/[,()%*]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6);
    for (const p of parole) q = q.or((o.cerca?.colonne ?? []).map(c => `${c}.ilike.%${p}%`).join(','));
    if (o.ordina) q = q.order(o.ordina.colonna, { ascending: o.ordina.crescente ?? true });
    const { data, error, count } = await q.range(da, da + o.perPagina - 1);
    if (error) throw new ErroreDatabase(error);
    return { righe: (data ?? []) as T[], totale: count ?? 0, pagina: o.pagina, perPagina: o.perPagina };
  }

  /** Conta le righe con questi filtri senza leggerle (numeri delle schede in alto). */
  async conta(tabella: NomeTabellaOVista, filtri: Record<string, string | number | boolean | null> = {}, condizioni: string[] = [], select = 'codice'): Promise<number> {
    let q = this.generico.from(tabella).select(select, { count: 'exact', head: true });
    for (const [colonna, valore] of Object.entries(filtri)) q = valore === null ? q.is(colonna, null) : q.eq(colonna, valore);
    for (const c of condizioni) q = q.or(c);
    const { count, error } = await q;
    if (error) throw new ErroreDatabase(error);
    return count ?? 0;
  }
}
