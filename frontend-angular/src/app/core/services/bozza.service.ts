import { inject, Injectable, type WritableSignal } from '@angular/core';
import { AvvisiService } from '../../shared/avvisi.service';
import { InvioService } from './invio.service';

/** Un pezzo della scheda da copiare sul computer (di solito un signal). */
export interface CampoBozza { leggi: () => unknown; scrivi: (valore: unknown) => void; }
/**
 * Campo della copia di sicurezza da un signal. Il valore riletto viene dal localStorage di questo computer (scritto da noi
 * con lo stesso signal), non dal database: per questo qui la conversione di tipo è ammessa.
 */
export function campoBozza<T>(s: WritableSignal<T>): CampoBozza { return { leggi: () => s(), scrivi: v => s.set(v as T) }; }

export interface ConfigBozza {
  campi: Record<string, CampoBozza>;
  /** true quando c'è qualcosa da copiare (scheda in modifica) */
  attiva: () => boolean;
  descrivi?: (dati: Record<string, unknown>) => string;
  /** per una scheda già salvata: entra in modifica prima di rimettere i dati */
  entraInModifica?: () => void;
  /** versione letta dal server (modificato_il) per avvisare se nel frattempo è cambiata */
  versione?: () => string | null;
  dopoRipristino?: () => void;
}

const PREFISSO = 'gestionale.bozza:';

/**
 * Copia di sicurezza sul computer della scheda aperta (11/12/2026), come js/bozza-locale.js del prototipo.
 * Ogni secondo e mezzo i dati della scheda in modifica (articoli sparati, quantità, campi) si copiano nel browser;
 * riaprendo la stessa scheda dopo una chiusura, un ricaricamento o un blocco del server si può recuperare il lavoro.
 * La copia si cancella quando il salvataggio è confermato dal server (InvioService → salvata()).
 */
@Injectable({ providedIn: 'root' })
export class BozzaService {
  private readonly avvisi = inject(AvvisiService);
  private readonly invio = inject(InvioService);
  private stato: { chiave: string; base: string | null | undefined; timer: ReturnType<typeof setInterval>; avvisato: boolean } | null = null;

  async avvia(cfg: ConfigBozza): Promise<void> {
    this.ferma();
    const chiave = PREFISSO + this.invio.chiaveScheda();
    const stato = { chiave, base: undefined as string | null | undefined, timer: setInterval(() => this.giro(cfg, stato), 1500), avvisato: false };
    this.stato = stato;
    let copia: { quando: number; versione: string | null; dati: Record<string, unknown> } | null = null;
    try {
      const v: unknown = JSON.parse(localStorage.getItem(chiave) ?? 'null');
      if (v && typeof v === 'object' && 'dati' in v && v.dati && typeof v.dati === 'object' && 'quando' in v && typeof v.quando === 'number')
        copia = { quando: v.quando, versione: 'versione' in v && typeof v.versione === 'string' ? v.versione : null, dati: { ...v.dati } };
    } catch { copia = null; }

    // salvataggi rimasti senza risposta: se sono arrivati, il lavoro è già sul server
    const arrivati = await this.invio.controllaInSospeso();
    if (arrivati.length) {
      this.togli(chiave); copia = null;
      this.avvisi.mostra(`Il salvataggio interrotto prima era arrivato al server (movimento #${arrivati.join(', #')}): non serve rifarlo. Controllalo dall'elenco.`);
    }
    if (copia && this.stato === stato) {
      const quando = new Date(copia.quando);
      const attuale = cfg.versione?.() ?? null;
      const cambiata = !!copia.versione && !!attuale && copia.versione !== attuale;
      const ok = confirm(`Su questo computer c'è del lavoro NON ancora salvato di questa scheda (${quando.toLocaleDateString('it-IT')} alle ${quando.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`
        + `${cfg.descrivi ? ', ' + cfg.descrivi(copia.dati) : ''}).\n\nVuoi recuperarlo?`
        + (cambiata ? '\n\nAttenzione: nel frattempo la scheda è stata salvata da qualcuno (o da un altro computer): controlla bene prima di salvare.' : '')
        + '\n\nAnnulla = la copia viene cancellata.');
      if (ok) {
        if (!cfg.attiva()) cfg.entraInModifica?.();
        for (const [nome, c] of Object.entries(cfg.campi)) if (nome in copia.dati) c.scrivi(copia.dati[nome]);
        cfg.dopoRipristino?.();
        stato.base = null;   // la copia resta finché non si salva
        this.avvisi.mostra('Lavoro recuperato: ricordati di salvare.');
      } else {
        this.togli(chiave);
        this.invio.dimenticaScheda();
      }
    }
    this.giro(cfg, stato);
  }

  /** Il salvataggio è arrivato sul server: la copia non serve più (lo stato attuale diventa quello "pulito"). */
  salvata(): void {
    if (!this.stato) return;
    this.togli(this.stato.chiave);
    this.stato.base = undefined;
  }
  /** Scheda chiusa: smette di copiare (la copia già fatta resta, se c'è lavoro non salvato). */
  ferma(): void {
    if (this.stato) clearInterval(this.stato.timer);
    this.stato = null;
  }

  private togli(chiave: string): void { try { localStorage.removeItem(chiave); } catch { /* niente */ } }
  private giro(cfg: ConfigBozza, stato: NonNullable<BozzaService['stato']>): void {
    if (this.stato !== stato) return;
    let testo: string | null = null, dati: Record<string, unknown> | null = null;
    try {
      if (cfg.attiva()) { dati = {}; for (const [nome, c] of Object.entries(cfg.campi)) dati[nome] = c.leggi(); testo = JSON.stringify(dati); }
    } catch { return; }
    if (stato.base === undefined) { stato.base = testo; return; }
    try {
      if (testo === null || testo === stato.base) this.togli(stato.chiave);
      else localStorage.setItem(stato.chiave, JSON.stringify({ quando: Date.now(), versione: cfg.versione?.() ?? null, dati }));
    } catch {
      if (!stato.avvisato) { stato.avvisato = true; this.avvisi.mostra('Attenzione: non riesco a fare la copia di sicurezza sul computer (memoria del browser piena)', true); }
    }
  }
}
