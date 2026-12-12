/**
 * Modelli del database Supabase del gestionale, ricavati dagli script in `database/` (01-tabelle … 31-inventario)
 * e dalle query del prototipo in JavaScript puro (`prototipo/`).
 *
 * Note sui tipi:
 * - le colonne `numeric` arrivano da PostgREST come numero o come stringa: usare sempre `toNumber()` prima dei calcoli;
 * - le date (`date`) sono stringhe 'AAAA-MM-GG', i `timestamptz` stringhe ISO.
 * Se lo schema cambia, aggiornare qui (in futuro si possono generare con `supabase gen types typescript`).
 */

export type Numerico = number | string;
export const toNumber = (v: Numerico | null | undefined): number => (v == null ? 0 : typeof v === 'number' ? v : Number(v) || 0);

// ---------- Codici fissi ----------

/** Id delle sedi nel database (tabella `sedi`). Oggi lavorano CAL SMM Roma e Magazzino Centrale. */
export type SedeId = 'cal-smm-roma' | 'magazzino-centrale' | 'cal-roma-estero' | (string & {});

/** Tipi di movimento (tabella `tipi_movimento`): il segno decide come cambia la giacenza della sede. */
export type TipoMovimentoCodice =
  | 'carico_fornitore'        // +1
  | 'ordine_fornitore'        //  0
  | 'trasferimento_da_filiale'// +1 (non usato: l'arrivo è il trasferimento_a_filiale ricevuto)
  | 'reso_da_cliente'         // +1
  | 'aumento_giacenza'        // +1
  | 'altro_carico'            // +1
  | 'vendite_giornaliere'     // -1 (negozio ed e-commerce)
  | 'scarico_cliente'         // -1
  | 'ordine_cliente'          //  0
  | 'reso_a_fornitore'        // -1
  | 'trasferimento_a_filiale' // -1 per chi manda, +1 per chi riceve dopo "Conferma ricevuto"
  | 'preventivo'              //  0
  | 'diminuzione_giacenza'    // -1
  | 'altro_scarico'           // -1
  | 'esistenza'               // +1 (giacenza iniziale importata)
  | 'riallineamento'          // +1 con quantità con segno (inventario)
  | 'montaggio';              // +1 con quantità con segno: +articoli montati, −pezzi usati (database/40)

export type StatoMovimento = 'Provvisorio' | 'Definitivo' | 'Riordino' | 'Evaso' | 'Annullato';

/** Ruoli in `utenti_autorizzati.ruoli` (database/25-utenti-sito.sql). */
export type Ruolo = 'amministratore' | 'responsabile_magazzino' | 'operatore' | 'traduttore' | 'diagnostica';

// ---------- Dal database ai tipi precisi (controlli veri, mai "fidati") ----------
// Il database (tipi generati) dice solo "testo" o "JSON": qui si controlla che il valore sia uno di quelli previsti.

const STATI: readonly StatoMovimento[] = ['Provvisorio', 'Definitivo', 'Riordino', 'Evaso', 'Annullato'];
const TIPI: readonly TipoMovimentoCodice[] = ['carico_fornitore', 'ordine_fornitore', 'trasferimento_da_filiale', 'reso_da_cliente', 'aumento_giacenza',
  'altro_carico', 'vendite_giornaliere', 'scarico_cliente', 'ordine_cliente', 'reso_a_fornitore', 'trasferimento_a_filiale', 'preventivo',
  'diminuzione_giacenza', 'altro_scarico', 'esistenza', 'riallineamento', 'montaggio'];
const RUOLI: readonly Ruolo[] = ['amministratore', 'responsabile_magazzino', 'operatore', 'traduttore', 'diagnostica'];
const AZIONI: readonly NonNullable<MovimentoRiga['azione']>[] = ['elimina', 'lascia', 'azzera'];

/** Stato del movimento; uno sconosciuto si tratta come Provvisorio (non muove merce). */
export const statoDa = (s: string): StatoMovimento => STATI.find(x => x === s) ?? 'Provvisorio';
/** Tipo del movimento: se il database ne ha uno nuovo che il programma non conosce, lo dice chiaramente. */
export const tipoDa = (s: string): TipoMovimentoCodice => {
  const t = TIPI.find(x => x === s);
  if (!t) throw new Error(`Tipo di movimento "${s}" non ancora gestito dalla nuova versione`);
  return t;
};
/** Ruoli conosciuti (gli altri si ignorano). */
export const ruoliDa = (l: readonly string[] | null): Ruolo[] => (l ?? []).flatMap(s => RUOLI.filter(r => r === s));
/** Azione della riga d'inventario. */
export const azioneDa = (s: string | null): MovimentoRiga['azione'] => AZIONI.find(x => x === s) ?? null;

type JsonDb = string | number | boolean | null | { [k: string]: JsonDb | undefined } | JsonDb[];
const oggetti = (j: JsonDb): { [k: string]: JsonDb | undefined }[] =>
  Array.isArray(j) ? j.flatMap(x => (x && typeof x === 'object' && !Array.isArray(x) ? [x] : [])) : [];
const testoDa = (v: JsonDb | undefined): string => (v == null ? '' : typeof v === 'object' ? '' : String(v));
/** articoli.componenti (jsonb): pezzi con un articolo_id di testo (database/40). */
export const componentiDa = (j: JsonDb): ComponenteArticolo[] =>
  oggetti(j).flatMap(x => { const id = x['articolo_id']; return typeof id === 'string' ? [{ articolo_id: id, quantita: Number(x['quantita']) || 1 }] : []; });
/** articoli.materiali (jsonb, database/30). */
export const materialiDa = (j: JsonDb): MaterialeArticolo[] =>
  oggetti(j).map(x => ({ materiale: testoDa(x['materiale']), fornitore: testoDa(x['fornitore']), quantita: Number(x['quantita']) || 0, info: testoDa(x['info']), costo: Number(x['costo']) || 0 }));

// ---------- Tabelle ----------

export interface Sede {
  id: SedeId;
  nome: string;
  gruppo: string;              // Negozi CAL / Laboratori e magazzino / Altri punti vendita
  colore: string | null;
  attiva: boolean;
  codice: string | null;
  citta: string | null;
  indirizzo: string | null;
  email: string | null;
}

export interface AliquotaIva {
  codice: string;              // '22', '04', '0', '--', '41', '72' …
  descrizione: string;
  aliquota: Numerico;
  applicazione: string | null; // 'A' / 'C'
  id_vecchio: string | null;
}

export interface Fornitore {
  id: string;                  // uuid
  codice: string;
  ragione_sociale: string;
  partita_iva: string | null;
  codice_fiscale: string | null;
  aliquota_iva: Numerico | null;
  /** Se valorizzato il fornitore è una sede (es. 900009 MAGAZZINO CENTRALE → 'magazzino-centrale'). */
  sede_collegata: SedeId | null;
  note: string | null;
  indirizzo: string | null;
  cap: string | null;
  citta: string | null;
  provincia: string | null;
  nazione: string | null;
  telefono: string | null;
  cellulare: string | null;
  email: string | null;
  id_vecchio: string | null;
  creato_il: string;
  modificato_il: string | null;
}

/** Quali fornitori usa ogni sede (database/23-fornitori-per-sede.sql). */
export interface FornitoreSede {
  fornitore_id: string;
  sede_id: SedeId;
  creato_il: string;
}

export interface Cliente {
  id: string;
  codice: string;
  nome: string;
  tipo: string | null;
  codice_fiscale: string | null;
  partita_iva: string | null;
  email: string | null;
  telefono: string | null;
  indirizzo: string | null;
  cap: string | null;
  citta: string | null;
  provincia: string | null;
  nazione: string | null;
  id_vecchio: string | null;
  creato_il: string;
}

/** Una riga della scheda Materiali (articoli.materiali, database/30-materiali-articoli.sql). */
export interface MaterialeArticolo {
  materiale: string;
  fornitore: string;
  quantita: number;
  info: string;
  costo: number;
}

/** Un pezzo di un articolo montato (articoli.componenti, es. calice = nodo + coppa). */
export interface ComponenteArticolo {
  articolo_id: string;
  quantita: number;
}

export interface Articolo {
  id: string;
  codice: string;
  descrizione: string;
  /** EAN-13 della serie interna 200… creato dal gestionale (o vecchio barcode importato). */
  barcode: string | null;
  /** Numero fisso dell'articolo, dentro i barcode con l'anno (database/50-barcode-con-anno.sql); lo dà il database. */
  numero_interno: number | null;
  fornitore_id: string | null;
  fornitore_dedotto: boolean;
  aliquota_iva: string | null; // codice in aliquote_iva (può mancare: allora 22%)
  costo_lordo: Numerico;
  sconto: Numerico;
  costo_netto: Numerico;
  prezzo_vendita: Numerico;    // senza IVA
  /** Prezzo in etichetta: sempre ai 10 centesimi (trigger database/29-prezzi-ai-10-centesimi.sql). */
  prezzo_vendita_ivato: Numerico;
  ricarico: Numerico | null;   // % (100 = prezzo doppio del costo)
  arrotondamento: Numerico;
  spese_confezione: Numerico;
  spese_imballaggio: Numerico;
  spese_accessorie: Numerico;
  scorta_minima: number;
  anno_listino: number | null;
  unita_misura: string | null;
  tipologia: string | null;
  categoria: string | null;
  sottocategoria: string | null;
  scaffale: string | null;     // usato solo dal Magazzino Centrale
  annotazioni: string | null;
  materiali: MaterialeArticolo[];
  /** Montaggio: pezzi che compongono l'articolo (database/40-montaggio.sql); vuoto = articolo semplice. */
  componenti: ComponenteArticolo[];
  attivo: boolean;            // false = disattivato (es. eliminato con l'inventario): non si cerca e non si spara
  id_vecchio: string | null;
  creato_il: string;
  modificato_il: string;
}

export interface TipoMovimento {
  codice: TipoMovimentoCodice;
  nome: string;
  segno: -1 | 0 | 1;
}

export interface Movimento {
  id: number;
  tipo: TipoMovimentoCodice;
  stato: StatoMovimento;
  sede_id: SedeId;               // sede che fa il movimento
  sede_altra_id: SedeId | null;  // trasferimenti: sede che riceve
  fornitore_id: string | null;
  cliente_id: string | null;
  protocollo: string | null;
  numero_documento: string | null;
  data_movimento: string;
  data_documento: string | null;
  data_bolla: string | null;
  causale: string | null;
  annotazioni: string | null;
  motivo: string | null;          // aumento/diminuzione; inventario: 'Tutto il magazzino' | 'Solo una parte'
  anno_acquisto: number | null;   // lotto (anno stampato sulle etichette)
  porto: string | null;
  condizione_pagamento: string | null;
  spedizioniere: string | null;
  tracking: string | null;
  colli: number | null;
  contenuto: string | null;
  peso: Numerico | null;
  spese: Numerico;
  ordine_collegato_id: number | null;
  ricevuto_il: string | null;     // trasferimenti: conferma di chi riceve (la merce entra solo allora)
  ricevuto_da: string | null;
  /** Inventario "Solo una parte" riaperto dall'amministratore (database/73): finché è in corso lo tocca solo un amministratore. */
  riaperto_il: string | null;
  riaperto_da: string | null;
  creato_da: string | null;
  creato_il: string;
  modificato_il: string;          // usato come "versione" per il lavoro in contemporanea
  modificato_da: string | null;
}

/** Esito della conferma di un inventario (conferma_inventario, database/38). */
/** Esito di conferma_inventario; dal database/64 anche i disattivati azzerati e quanti articoli hanno etichette da ristampare. */
export interface EsitoInventario { contati: number; azzerati: number; lasciati: number; eliminati: number; non_disattivati: string[]; disattivati_azzerati?: string[]; etichette?: number }

export interface MovimentoRiga {
  id: number;
  movimento_id: number;
  articolo_id: string;
  quantita_ordinata: Numerico | null;
  /** Pezzi del movimento (con segno solo nel riallineamento). */
  quantita: Numerico;
  quantita_contata: Numerico | null; // inventario
  /** inventario: non sparato da eliminare (a zero e disattivato), da lasciare com'è o messo a zero (database/38) */
  azione: 'elimina' | 'lascia' | 'azzera' | null;
  /** anno di acquisto della singola riga (inventario per anno, montaggio: database/38); null = quello del movimento */
  anno_acquisto: number | null;
  ordine_riga_id: number | null;     // riga d'ordine evasa da questa riga (trasferimenti, scarichi cliente)
  prezzo: Numerico;
  sconto: Numerico;
  etichette: number;
  totale: Numerico;                  // calcolata dal database
  aggiunto_il: string | null;
}

/** Riga da mandare a `salva_movimento` (senza id, movimento_id e totale). */
export type RigaDaSalvare = Pick<MovimentoRiga, 'articolo_id'> &
  Partial<Pick<MovimentoRiga, 'quantita_ordinata' | 'quantita_contata' | 'azione' | 'anno_acquisto' | 'ordine_riga_id' | 'sconto' | 'etichette'>> & {
    quantita: number;
    aggiunto_il?: string | null;
    prezzo: number;
  };

/** Dati del movimento da mandare a `salva_movimento`. I campi che iniziano con "_" sono indicazioni per il database. */
export type MovimentoDaSalvare = Partial<Omit<Movimento, 'id' | 'creato_il' | 'creato_da' | 'modificato_il' | 'modificato_da'>> &
  Pick<Movimento, 'tipo' | 'stato' | 'sede_id'> & {
    _versione?: string;   // modificato_il letto: se nel frattempo è cambiato → errore CONFLITTO
    _doppia_ok?: boolean; // seconda giornata di vendite nello stesso giorno (con nota)
    _oltre_ok?: boolean;  // trasferimento che manda (o carico che riceve) più di quanto ordinato (database/28, 44)
    _invio?: string;      // codice unico dell'invio (database/70): lo stesso invio ripetuto non registra il movimento due volte
  };

export interface InevasoAnnullato {
  id: number;
  ordine_riga_id: number;
  quantita: Numerico;
  motivo: string | null;
  annullato_da: string | null;
  annullato_il: string;
}

export interface UtenteAutorizzato {
  email: string;
  nome: string | null;
  ruolo: string;          // vecchia colonna (un solo ruolo), resta per compatibilità
  ruoli: Ruolo[];
  bloccato: boolean;
  sedi: SedeId[];          // sedi in cui LAVORA (database/72)
  sedi_lettura: SedeId[];  // sedi in cui può solo guardare (database/72)
  creato_il: string;
}

export interface RegistroAttivita {
  id: number;
  quando: string;
  email: string | null;
  sede: string | null;
  attivita: string;
  dettagli: string | null;
  tabella: string | null;
  riferimento: string | null;
  dispositivo: string | null;
}

// ---------- Viste (sola lettura) ----------

/** Vista `giacenze`: somma dei movimenti Definitivi/Evasi per sede e articolo (ricalcolata dal database). */
export interface Giacenza {
  sede_id: SedeId;
  articolo_id: string;
  quantita: Numerico;
}

/** Vista `inevasi`: righe d'ordine verso una sede con quanto resta da mandare. */
export interface Inevaso {
  ordine_riga_id: number;
  ordine_id: number;
  protocollo: string | null;
  data_ordine: string;
  stato_ordine: 'Definitivo' | 'Evaso';
  sede_richiedente: SedeId;
  sede_fornitrice: SedeId;
  articolo_id: string;
  ordinata: Numerico;
  trasferita: Numerico;
  annullata: Numerico;
  residuo: Numerico;
}

// ---------- Funzioni del database (RPC) ----------

export interface RpcFunzioni {
  /** true se l'utente è in utenti_autorizzati e non è bloccato. */
  e_autorizzato: { args: Record<string, never>; ritorno: boolean };
  e_amministratore: { args: Record<string, never>; ritorno: boolean };
  /**
   * Salva un movimento tutto-o-niente (database/27 e 28): controllo giacenza (mai sotto zero), lucchetto per sede/articolo,
   * versione (CONFLITTO), giornata di vendite unica (GIORNATA_ESISTE), ordine già preparato (ORDINE_GIA_PREPARATO).
   * Restituisce l'id del movimento.
   */
  salva_movimento: { args: { p_id: number | null; p_mov: MovimentoDaSalvare; p_righe: RigaDaSalvare[] }; ritorno: number };
  /** Ordine da cliente → scarico a cliente (una volta sola). Restituisce l'id dello scarico. */
  scala_ordine_cliente: { args: { p_ordine: number }; ritorno: number };

  // --- database/33-funzioni-sicure.sql ---
  /** Salva un movimento e mette "Evaso" gli ordini indicati nella stessa transazione (trasferimento da ordine, carico). */
  salva_movimento_ed_evadi: { args: { p_id: number | null; p_mov: MovimentoDaSalvare; p_righe: RigaDaSalvare[]; p_evadi: number[] }; ritorno: number };
  /** La sede che riceve conferma l'arrivo di un trasferimento (la merce entra nella sua giacenza). */
  conferma_ricezione: { args: { p_id: number }; ritorno: null };
  /**
   * database/39: conferma l'arrivo segnando i pezzi NON arrivati: la riga si riduce, i pezzi restano a chi manda e
   * tornano negli inevasi ('inevaso') o si cancellano col motivo ('cancella'); tutto scritto nelle annotazioni.
   */
  ricevi_con_mancanti: { args: { p_id: number; p_mancanti: MancanteRicezione[] }; ritorno: null };
  /** Annulla un movimento; un trasferimento già ricevuto non si annulla; controllo giacenza. */
  annulla_movimento: { args: { p_id: number }; ritorno: null };
  /** database/41: toglie del tutto un movimento (stessi controlli di annulla_movimento) */
  elimina_movimento: { args: { p_id: number }; ritorno: null };
  /** database/41: perché un movimento non si può eliminare/annullare (null = si può) */
  motivo_non_eliminabile: { args: { p_id: number }; ritorno: string | null };
  /** Cancella in tutto o in parte un inevaso (resta registrato). */
  annulla_inevaso: { args: { p_riga: number; p_quantita: number; p_motivo: string }; ritorno: null };
  /** Ordine scalato: si aggiornano solo i dati del documento. */
  aggiorna_documento_movimento: { args: { p_id: number; p_dati: Partial<Movimento> }; ritorno: null };
  /** Conferma l'inventario calcolando le differenze nel database. */
  /** database/38: contati, non sparati messi a zero, lasciati, eliminati (disattivati) e quelli non disattivati perché in altre sedi */
  conferma_inventario: { args: { p_id: number }; ritorno: EsitoInventario };
  salva_articolo: { args: { p_id: string | null; p_dati: Partial<Articolo>; p_versione: string | null }; ritorno: string };
  salva_fornitore: { args: { p_id: string | null; p_dati: Partial<Fornitore>; p_sedi: SedeId[] | null }; ritorno: string };
  salva_cliente: { args: { p_id: string | null; p_dati: Partial<Cliente> }; ritorno: string };
  salva_utente: { args: { p_email: string; p_dati: Partial<Pick<UtenteAutorizzato, 'nome' | 'ruoli' | 'bloccato' | 'sedi' | 'sedi_lettura'>>; p_nuovo: boolean }; ritorno: null };
  registra_evento: { args: { p_attivita: string; p_dettagli: string; p_sede: string | null; p_dispositivo: string | null }; ritorno: null };
  /** Giacenze di una sede, una pagina alla volta (con il totale delle righe in ogni riga). */
  giacenze_sede: {
    args: { p_sede: SedeId; p_cerca: string | null; p_solo_presenti: boolean; p_sotto_scorta: boolean; p_da: number; p_quanti: number };
    ritorno: GiacenzaSedeRiga[];
  };
  /** Pagina Giacenze (come prototipo/giacenze.html): una pagina con anni di acquisto, giacenza a inizio anno, ordinato e prenotato. */
  giacenze_elenco: { args: GiacenzeArgs & { p_scheda: string; p_ordina: string; p_crescente: boolean; p_da: number; p_quanti: number }; ritorno: GiacenzaElencoRiga[] };
  /** Numeri delle schede della pagina Giacenze e totali del piede, con gli stessi filtri. */
  giacenze_riepilogo: { args: GiacenzeArgs; ritorno: { tutti: number; disp: number; scorta: number; zero: number; neg: number; pezzi: Numerico; valore: Numerico }[] };
  /** Elenco Articoli: una pagina con filtri, ricerca, schede e giacenza della sede. */
  articoli_elenco: { args: ArticoliElencoArgs; ritorno: ArticoloElencoRiga[] };
  articoli_conteggi: { args: { p_sede: SedeId; p_anche_altre?: boolean }; ritorno: { tutti: number; disponibili: number; esauriti: number; negativi: number }[] };
  /** Scheda articolo: lotti per anno di acquisto nella sede (uscite dal lotto più vecchio). */
  articolo_lotti: { args: { p_articolo: string; p_sede: SedeId }; ritorno: LottoArticolo[] };
  /** Scheda articolo: movimenti nella sede dal più recente, una pagina alla volta. */
  articolo_movimenti: { args: { p_articolo: string; p_sede: SedeId; p_da: number; p_quanti: number }; ritorno: MovimentoArticolo[] };
  /** Scheda articolo: giacenza, in arrivo, prenotati e disponibile previsto per ogni sede attiva. */
  articolo_previsto: { args: { p_articolo: string }; ritorno: PrevistoSede[] };
  /** Prima di salvare: codici quasi uguali e barcode già usati da altri articoli. */
  /** Elenchi dei movimenti (database/34): una pagina con i filtri, e il riepilogo per stato. */
  movimenti_elenco: { args: MovimentiFiltri & { p_stato: string | null; p_ordina: string; p_crescente: boolean; p_da: number; p_quanti: number }; ritorno: MovimentoElencoRiga[] };
  movimenti_riepilogo: { args: MovimentiFiltri; ritorno: { stato: string; movimenti: number; pezzi: Numerico; totale: Numerico }[] };
  ordini_da_caricare: { args: { p_sede: SedeId }; ritorno: { id: number; prot: string; data: string; stato: string; fornitore: string; righe: number; pezzi: Numerico; fornitore_id: string | null }[] };
  ordini_da_preparare: { args: { p_sede: SedeId }; ritorno: { id: number; da: string; data: string; righe: number; pezzi: Numerico; disponibili: number }[] };
  ordini_alle_sedi: { args: { p_sede: SedeId }; ritorno: { id: number; prot: string; data: string; stato: string; sede: string; righe: number; pezzi: Numerico; trasferimento_da_ricevere: number | null }[] };
  ordini_alle_sedi_in_attesa: { args: { p_sede: SedeId }; ritorno: { id: number; prot: string; data: string; stato: string; sede: string; righe: number; pezzi: Numerico; trasferimento_da_ricevere: number | null }[] };
  annulla_ordine: { args: { p_id: number }; ritorno: null };
  evadi_ordini_senza_trasferimento: { args: { p_ordini: number[] }; ritorno: null };
  inevasi_in_attesa: { args: { p_sede: SedeId }; ritorno: InevasoInAttesa[] };
  /** Ricerca articoli per le righe dei movimenti (anche pistola): codice o barcode esatto in cima. */
  cerca_articoli: { args: { p_testo: string; p_sede: SedeId; p_fornitore: string | null; p_solo_fornitore: boolean; p_sede_altra: SedeId | null; p_quanti: number }; ritorno: ArticoloTrovato[] };
  giacenze_articoli: { args: { p_sede: SedeId; p_articoli: string[] }; ritorno: { articolo_id: string; quantita: Numerico }[] };
  /** Carico: salva e mette Evasi gli ordini collegati arrivati per intero, nella stessa transazione. */
  salva_carico: { args: { p_id: number | null; p_mov: MovimentoDaSalvare; p_righe: RigaDaSalvare[]; p_ordini: number[] }; ritorno: number };
  ordine_da_caricare_righe: { args: { p_ordine: number }; ritorno: { ordine_riga_id: number; articolo_id: string; prezzo: Numerico; ordinata: Numerico; arrivata: Numerico; residuo: Numerico }[] };
  /** Inevasi con articolo e giacenza della sede fornitrice (trasferimento da ordine, pagina Inevasi). */
  inevasi_dettaglio: { args: { p_sede_fornitrice: SedeId; p_ordine: number | null; p_righe: number[] | null; p_richiedente: SedeId | null; p_solo_evasi: boolean }; ritorno: InevasoDettaglio[] };
  /** Registro degli inevasi cancellati che riguardano la sede (mandati o ordinati). */
  inevasi_annullati_sede: { args: { p_sede: SedeId }; ritorno: { id: number; annullato_il: string; annullato_da: string | null; quantita: Numerico; motivo: string | null; ordine_id: number; codice: string; descrizione: string; filiale: string | null }[] };
  /** Scarico a cliente già fatto per un ordine (null = non ancora scalato). */
  scarico_di_ordine: { args: { p_ordine: number }; ritorno: number | null };
  /** Inventario di tutto il magazzino: articoli con giacenza non ancora sparati, una pagina alla volta. */
  giacenza_per_anno: { args: { p_sede: SedeId }; ritorno: { articolo_id: string; codice: string; descrizione: string; costo: Numerico; anno: number; quantita: Numerico }[] };
  /** database/69: riapre un inventario "Solo una parte" confermato (solo amministratori). */
  riapri_inventario: { args: { p_id: number }; ritorno: { inventario: number; articoli: number } };
  /** (database/70) un invio rimasto senza risposta è arrivato? id salvato oppure null */
  esito_invio: { args: { p_codice: string }; ritorno: string | null };
  /** database/68: righe di tutti gli inventari "Solo una parte" confermati di una sede (sola lettura, per l'Excel unico). */
  inventari_parte_righe: { args: { p_sede: SedeId; p_dal?: string | null; p_al?: string | null }; ritorno: { inventario: Numerico; data: string; note: string | null; codice: string; descrizione: string; fornitore: string | null; quantita: Numerico; costo: Numerico; anno: number }[] };
  /** database/67: articoli dell'elenco della sede che nessun inventario ha ancora contato (sola lettura). */
  articoli_non_inventariati: { args: { p_sede: SedeId; p_contati?: string[]; p_cerca?: string | null; p_cod_da?: string | null; p_cod_a?: string | null; p_da?: number; p_quanti?: number }; ritorno: { id: string; codice: string; descrizione: string; barcode: string | null; costo_netto: Numerico; giacenza: Numerico; totale: Numerico }[] };
  inventario_non_sparati: { args: { p_sede: SedeId; p_contati: string[]; p_da: number; p_quanti: number }; ritorno: { id: string; codice: string; descrizione: string; barcode: string | null; costo_netto: Numerico; giacenza: Numerico; attivo: boolean; totale: number; totale_disattivati: number }[] };
  /** database/64: cosa non va nel barcode di alcuni articoli (solo quelli con un problema). */
  barcode_problemi: { args: { p_articoli: string[]; p_sede?: SedeId }; ritorno: { articolo_id: string; problema: string }[] };
  /** Dashboard della sede, tutta calcolata dal database (database/34). */
  dashboard_sede: { args: { p_sede: SedeId }; ritorno: DashboardSede };
  /** Scheda fornitore: fornitori con lo stesso nome o la stessa partita IVA. */
  fornitori_doppi: { args: { p_nome: string | null; p_piva: string | null; p_escludi: string | null }; ritorno: { id: string; codice: string; ragione_sociale: string }[] };
  /** "Usalo anche a …": aggiunge un fornitore esistente ai fornitori della sede. */
  aggiungi_fornitore_sede: { args: { p_fornitore: string; p_sede: SedeId }; ritorno: null };
  articoli_simili: { args: { p_codice: string | null; p_barcode: string | null; p_escludi: string | null }; ritorno: { codice: string; descrizione: string; motivo: 'codice' | 'barcode' }[] };
  // barcode mancante o che non funziona (database/55-crea-barcode.sql)
  _barcode_problema: { args: { p_barcode: string | null; p_articolo: string; p_sede?: SedeId }; ritorno: string | null };
  articoli_barcode_da_sistemare: { args: { p_quanti?: number; p_sede?: SedeId }; ritorno: { id: string; codice: string; descrizione: string; barcode: string | null; problema: string }[] };
  crea_barcode: { args: { p_articolo: string; p_barcode?: string | null; p_motivo?: string | null; p_sede?: SedeId }; ritorno: string };
  /** database/65: articoli che in quella sede hanno quel barcode (principale o altro). */
  articoli_per_barcode: { args: { p_barcode: string; p_sede: SedeId }; ritorno: string[] };
  /** database/65: barcode di tanti articoli nella sede (principale e altri); i barcode sono per sede. */
  barcode_articoli: { args: { p_articoli: string[]; p_sede: SedeId }; ritorno: { articolo_id: string; barcode: string | null; altri: string[] }[] };
  /** database/61: esce dall'elenco della sede; 'cancellato' se non era di nessun'altra sede e senza movimenti. */
  togli_articolo_da_sede: { args: { p_articolo: string; p_sede: string }; ritorno: string };
}

/** Un articolo non arrivato alla ricezione di un trasferimento (ricevi_con_mancanti). */
export interface MancanteRicezione {
  /** id della riga del trasferimento */
  riga: number;
  quantita: number;
  /** inevaso = arriverà dopo; cancella = non arriverà più (motivo obbligatorio) */
  scelta: 'inevaso' | 'cancella';
  motivo: string;
}

export interface ArticoloTrovato {
  id: string;
  codice: string;
  descrizione: string;
  barcode: string | null;
  fornitore_id: string | null;
  costo_netto: Numerico;
  prezzo_vendita_ivato: Numerico;
  iva: Numerico;
  anno_listino: number | null;
  unita_misura: string | null;
  /** null = mai movimentato nella sede */
  giacenza: Numerico | null;
  giacenza_altra: Numerico | null;
  altro_fornitore: boolean;
  esatto: boolean;
}

export interface MovimentiFiltri {
  p_sede: SedeId;
  /** null = tutti i tipi (Tutti i movimenti) */
  p_tipo: TipoMovimentoCodice | null;
  p_in_arrivo: boolean;
  p_canale: 'ecommerce' | 'negozio' | null;
  p_cerca: string | null;
  p_dal: string | null;
  p_al: string | null;
  p_anno: number | null;
  p_controparte: string | null;
  p_articolo: string | null;
}

export interface MovimentoElencoRiga {
  id: number;
  tipo: string;
  tipo_nome: string;
  segno: number;
  stato: string;
  stato_db: string;
  protocollo: string | null;
  numero_documento: string | null;
  data_documento: string | null;
  data: string;
  data_bolla: string | null;
  causale: string | null;
  controparte: string;
  colore: string | null;
  tot_art: Numerico;
  totale: Numerico;
  pezzi: Numerico;
  ricevuti: Numerico;
  etichetta: string | null;
  in_arrivo: boolean;
  righe_totali: number;
}

export interface InevasoDettaglio {
  ordine_riga_id: number;
  ordine_id: number;
  protocollo: string | null;
  data_ordine: string;
  stato_ordine: string;
  sede_richiedente: SedeId;
  nome_richiedente: string;
  articolo_id: string;
  codice: string;
  descrizione: string;
  barcode: string | null;
  costo_netto: Numerico;
  prezzo_vendita_ivato: Numerico;
  iva: Numerico;
  anno_listino: number | null;
  unita_misura: string | null;
  giacenza: Numerico;
  ordinata: Numerico;
  trasferita: Numerico;
  annullata: Numerico;
  residuo: Numerico;
}

export interface InevasoInAttesa {
  ordine_riga_id: number;
  ordine_id: number;
  data_ordine: string;
  stato_ordine: string;
  sede: string;
  articolo_id: string;
  codice: string;
  descrizione: string;
  ordinata: Numerico;
  trasferita: Numerico;
  residuo: Numerico;
}

export interface MovimentoAperto {
  id: number;
  tipo: TipoMovimentoCodice;
  tipo_nome: string;
  stato: string;
  data: string;
  nome: string;
  totale: Numerico;
  pezzi: Numerico;
  /** trasferimento di un'altra sede verso questa */
  in_arrivo: boolean;
}

export interface DashboardSede {
  /** tr = trasferimento già partito da ricevere (solo per gli ordini a una sede) */
  in_arrivo: { id: number; prot: string; data: string; nome: string; righe: number; pezzi: Numerico; tipo: 'Ordine a fornitore' | 'Ordine a sede'; tr: number | null }[];
  aperti: MovimentoAperto[];
  sotto_scorta: number;
  arrivi: { id: number; data: string; da: string; articoli: number; pezzi: Numerico }[];
  ricevuti: { id: number; da: string; data: string; righe: number; pezzi: Numerico; disponibili: number }[];
  inevasi: { ordini: number; articoli: number } | null;
}

export interface LottoArticolo {
  anno: number;
  iniziale: Numerico;
  caricata: Numerico;
  venduta: Numerico;
  altre_uscite: Numerico;
  finale: Numerico;
}

export interface MovimentoArticolo {
  movimento_id: number;
  data: string;
  tipo: string;            // codice del tipo, o 'trasferimento_ricevuto'
  nome: string;
  stato: string;
  q: Numerico;
  prima: Numerico;
  dopo: Numerico;
  /** anno di acquisto → pezzi (+ entrati, − usciti) */
  lotti: Record<string, number>;
  ordinati: Numerico;
  prenotati: Numerico;
  totale: number;
}

export interface PrevistoSede {
  sede_id: SedeId;
  sede_nome: string;
  giacenza: Numerico;
  in_arrivo: Numerico;
  prenotati: Numerico;
  previsto: Numerico;
}

export type SchedaArticoli = '' | 'disp' | 'esauriti' | 'neg';
export type OrdinaArticoli = 'codice' | 'descrizione' | 'giacenza' | 'prezzo' | 'barcode' | 'iva';

export interface ArticoliElencoArgs {
  p_sede: SedeId;
  p_cerca: string | null;
  p_fornitore: string | null;
  p_cod_da: string | null;
  p_cod_a: string | null;
  p_anno: number | null;
  p_prezzo_min: number | null;
  p_prezzo_max: number | null;
  p_iva: number | null;
  p_scheda: SchedaArticoli;
  p_solo_giacenza: boolean;
  p_ordina: OrdinaArticoli;
  p_crescente: boolean;
  p_da: number;
  p_quanti: number;
  /** false = solo l'elenco della sede di lavoro (database/62); true = "Anche articoli di altre sedi". */
  p_anche_altre: boolean;
}

export interface ArticoloElencoRiga {
  id: string;
  codice: string;
  descrizione: string;
  barcode: string | null;
  costo_netto: Numerico;
  prezzo_vendita_ivato: Numerico;
  iva: Numerico;
  fornitore_id: string | null;
  anno_listino: number | null;
  /** null = mai movimentato in questa sede */
  quantita: Numerico | null;
  totale: number;
}

/** Filtri della pagina Giacenze (giacenze_elenco / giacenze_riepilogo, database/34). */
export interface GiacenzeArgs {
  p_sede: SedeId; p_cerca: string | null; p_tutti: boolean; p_senza_costo: boolean;
  p_categoria: string | null; p_cod_da: string | null; p_cod_a: string | null; p_anno: number | null;
}
/** Riga della pagina Giacenze: anni = pezzi per anno di acquisto, forn = ordinato e non arrivato, cli = prenotato dai clienti. */
export interface GiacenzaElencoRiga {
  articolo_id: string; codice: string; descrizione: string; barcode: string | null; costo: Numerico; scorta: number;
  q_attuale: Numerico; q_iniziale: Numerico; anni: { anno: number; q: Numerico }[]; forn: Numerico; cli: Numerico; righe_totali: number;
}
export interface GiacenzaSedeRiga {
  articolo_id: string;
  codice: string;
  descrizione: string;
  barcode: string | null;
  costo_netto: Numerico;
  prezzo_vendita_ivato: Numerico;
  scorta_minima: number;
  quantita: Numerico;
  totale: number;
}

export type NomeRpc = keyof RpcFunzioni;

// ---------- Paginazione lato server ----------

export interface Pagina<T> {
  righe: T[];
  totale: number;   // count esatto restituito dal database
  pagina: number;   // da 0
  perPagina: number;
}
