import { Injectable, signal } from '@angular/core';

export interface Avviso { testo: string; errore: boolean; id: number }

/** Avvisi in basso (come avviso() del prototipo): i rossi restano di più. */
@Injectable({ providedIn: 'root' })
export class AvvisiService {
  readonly corrente = signal<Avviso | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private n = 0;

  /** Un messaggio che comincia con "Errore", "Non sono riuscito"… è un errore anche se chi lo chiama non l'ha segnato. */
  private static readonly ERRORE_NEL_TESTO = /^\s*(errore|non sono riuscit|impossibile|non salvat|non riuscit|attenzione:)/i;

  /** Gli errori sono sempre rossi e restano almeno 10 secondi (di più se il testo è lungo); un clic li chiude. */
  mostra(testo: string, errore = false): void {
    clearTimeout(this.timer);
    const e = errore || AvvisiService.ERRORE_NEL_TESTO.test(testo);
    this.corrente.set({ testo, errore: e, id: ++this.n });
    this.timer = setTimeout(() => this.corrente.set(null), e ? Math.max(10000, testo.length * 90) : 2600);
  }
  chiudi(): void { clearTimeout(this.timer); this.corrente.set(null); }
  errore(e: unknown): void {
    this.mostra(e instanceof Error ? e.message : String(e), true);
  }
}
