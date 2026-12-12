import { computed, inject, Injectable, signal } from '@angular/core';
import type { Sede, SedeId } from '../models/database.types';
import { ErroreDatabase, SupabaseService } from './supabase.service';

/**
 * Sede di lavoro, come nel prototipo (js/sedi.js): vale per la singola scheda del browser (sessionStorage),
 * una scheda nuova parte dall'ultima sede scelta (localStorage). Ogni scheda lavora separata.
 */
@Injectable({ providedIn: 'root' })
export class SedeService {
  private readonly supabase = inject(SupabaseService);

  readonly sedi = signal<Sede[]>([]);
  readonly sedeId = signal<SedeId | null>(SedeService.leggi());
  readonly sede = computed(() => this.sedi().find(s => s.id === this.sedeId()) ?? null);
  readonly sediAttive = computed(() => this.sedi().filter(s => s.attiva));
  /**
   * Permessi per sede (database/72, Utenti Sito): null = amministratore o permessi non letti (tutte le sedi);
   * altrimenti le sedi in cui lavora e quelle in cui può solo guardare. Le altre non compaiono nel tasto sede.
   * Il blocco vero è nel database: qui serve solo a non far perdere tempo a chi non può salvare.
   */
  readonly permessi = signal<{ lavora: ReadonlySet<SedeId>; lettura: ReadonlySet<SedeId> } | null>(null);
  readonly visibile = (id: SedeId): boolean => { const p = this.permessi(); return !p || p.lavora.has(id) || p.lettura.has(id); };
  readonly soloLetturaIn = (id: SedeId): boolean => { const p = this.permessi(); return !!p && !p.lavora.has(id); };
  readonly sediVisibili = computed(() => this.sediAttive().filter(s => this.visibile(s.id)));
  /** La sede di lavoro è "solo lettura" per questo utente. */
  readonly soloLettura = computed(() => { const id = this.sedeId(); return !!id && this.soloLetturaIn(id); });
  private permessiLetti = false;

  /** Legge una volta le sedi dell'utente collegato (Lavora / Solo lettura). Senza il 72 resta tutto visibile. */
  async caricaPermessi(email: string | null): Promise<void> {
    if (this.permessiLetti || !email) return;
    await this.caricaSedi();
    const { data, error } = await this.supabase.client.from('utenti_autorizzati').select('ruoli, sedi, sedi_lettura').eq('email', email.toLowerCase()).maybeSingle();
    this.permessiLetti = true;
    if (error || !data || data.ruoli.includes('amministratore')) { this.permessi.set(null); return; }
    const esiste = new Set(this.sedi().map(s => s.id));
    const lavora = new Set(data.sedi.filter(id => esiste.has(id)));
    const lettura = new Set(data.sedi_lettura.filter(id => esiste.has(id)));
    if (!lavora.size && !lettura.size) this.sedi().forEach(s => lettura.add(s.id));   // nessuna sede assegnata: guarda tutto, non salva niente
    this.permessi.set({ lavora, lettura });
  }

  /** Dimentica la sede di lavoro (es. non più permessa): si torna a "Da quale sede lavori oggi?". */
  dimentica(): void {
    this.sedeId.set(null);
    try { sessionStorage.removeItem('sede'); localStorage.removeItem('ultimaSede'); } catch { /* niente memoria del browser */ }
  }


  /** Le sedi sono poche (17): si leggono tutte una volta. */
  async caricaSedi(): Promise<void> {
    if (this.sedi().length) return;
    const { data, error } = await this.supabase.client.from('sedi').select('*').order('nome');
    if (error) throw new ErroreDatabase(error);
    this.sedi.set(data ?? []);
  }

  scegli(id: SedeId): void {
    this.sedeId.set(id);
    try {
      sessionStorage.setItem('sede', id);
      localStorage.setItem('ultimaSede', id);
    } catch {
      /* senza memoria del browser la sede vale solo finché la pagina è aperta */
    }
  }

  private static leggi(): SedeId | null {
    try {
      let s = sessionStorage.getItem('sede');
      if (!s) {
        s = localStorage.getItem('ultimaSede');
        if (s) sessionStorage.setItem('sede', s);
      }
      return s;
    } catch {
      return null;
    }
  }
}
