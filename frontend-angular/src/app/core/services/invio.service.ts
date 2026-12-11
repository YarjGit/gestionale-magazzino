import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { ErroreDatabase, SupabaseService } from './supabase.service';

/** Codice di invio di un salvataggio: resta lo stesso finché il server non conferma (database/70). */
interface Invio { codice: string; inDubbio: boolean; quando: number; }

const PREFISSO = 'gestionale.invio:';

/**
 * Codice di invio unico (11/12/2026, database/70), come movimenti-db.js del prototipo.
 * Ogni salvataggio di un movimento manda "_invio"; se la risposta non arriva (database bloccato o fermo) il codice resta
 * "in dubbio" e si riusa: il database riconosce lo stesso invio e non registra il movimento due volte.
 * Il codice è salvato sul computer per scheda (indirizzo della pagina + tipo di movimento), così vale anche ricaricando.
 */
@Injectable({ providedIn: 'root' })
export class InvioService {
  private readonly router = inject(Router);
  private readonly supabase = inject(SupabaseService);
  private readonly inPagina = new Map<string, Invio>();

  /** Indirizzo della scheda senza le indicazioni che non cambiano la scheda (?stampa, ?modifica). */
  chiaveScheda(): string {
    const [percorso, query = ''] = this.router.url.split('?');
    const q = new URLSearchParams(query);
    q.delete('stampa'); q.delete('modifica');
    return percorso + '?' + [...q].sort().map(([k, v]) => `${k}=${v}`).join('&');
  }
  private chiave(tipo: string): string { return PREFISSO + this.chiaveScheda() + '|' + tipo; }
  private leggi(k: string): Invio | null {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(k) ?? 'null');
      return v && typeof v === 'object' && 'codice' in v && typeof v.codice === 'string'
        ? { codice: v.codice, inDubbio: 'inDubbio' in v && v.inDubbio === true, quando: 'quando' in v && typeof v.quando === 'number' ? v.quando : Date.now() } : null;
    } catch { return null; }
  }
  private scrivi(k: string, v: Invio | null): void {
    if (v) this.inPagina.set(k, v); else this.inPagina.delete(k);
    try { if (v) localStorage.setItem(k, JSON.stringify(v)); else localStorage.removeItem(k); } catch { /* senza memoria vale solo in questa pagina */ }
  }

  /**
   * Salva con il codice di invio: `salva(codice)` chiama la funzione del database con `_invio: codice`.
   * Se l'invio precedente era rimasto senza risposta, prima chiede al database se era arrivato (errore GIA_SALVATO).
   */
  async conInvio<T>(tipo: string, salva: (codice: string) => Promise<T>, dopo?: () => void): Promise<T> {
    const k = this.chiave(tipo);
    const inv = this.leggi(k) ?? this.inPagina.get(k) ?? { codice: crypto.randomUUID(), inDubbio: false, quando: Date.now() };
    if (inv.inDubbio) {
      const gia = await this.esito(inv.codice);
      if (gia) {
        this.scrivi(k, null); dopo?.();
        throw new ErroreDatabase(new Error(`Il salvataggio interrotto prima era già arrivato al server (movimento #${gia}): non l'ho registrato una seconda volta. Apri il movimento dall'elenco per controllarlo.`), 'GIA_SALVATO');
      }
    }
    this.scrivi(k, inv);
    try {
      const r = await salva(inv.codice);
      this.scrivi(k, null); dopo?.();
      return r;
    } catch (e) {
      if (e instanceof ErroreDatabase && e.codice === 'SERVER_NON_RISPONDE') this.scrivi(k, { ...inv, inDubbio: true });
      throw e;
    }
  }

  /** null se l'invio non è arrivato (o se il database non ha ancora la funzione del file 70). */
  private async esito(codice: string): Promise<string | null> {
    try { return await this.supabase.rpc('esito_invio', { p_codice: codice }, { ms: 15000 }); }
    catch (e) {
      if (e instanceof ErroreDatabase && e.codice === 'SERVER_NON_RISPONDE') throw e;
      return null;
    }
  }

  /** All'apertura di una scheda: gli invii rimasti in dubbio sono arrivati? Restituisce gli id arrivati (e li dimentica). */
  async controllaInSospeso(): Promise<string[]> {
    const pref = PREFISSO + this.chiaveScheda() + '|';
    const arrivati: string[] = [];
    let chiavi: string[] = [];
    try { chiavi = Object.keys(localStorage).filter(k => k.startsWith(pref)); } catch { return arrivati; }
    for (const k of chiavi) {
      const inv = this.leggi(k);
      if (!inv?.inDubbio) continue;
      try {
        const gia = await this.esito(inv.codice);
        if (gia) { this.scrivi(k, null); arrivati.push(gia); }
      } catch { /* server ancora irraggiungibile */ }
    }
    return arrivati;
  }

  /** Dimentica gli invii di questa scheda (l'utente ha scartato la copia di sicurezza). */
  dimenticaScheda(): void {
    const pref = PREFISSO + this.chiaveScheda() + '|';
    try { Object.keys(localStorage).filter(k => k.startsWith(pref)).forEach(k => localStorage.removeItem(k)); } catch { /* niente */ }
    [...this.inPagina.keys()].filter(k => k.startsWith(pref)).forEach(k => this.inPagina.delete(k));
  }
}
