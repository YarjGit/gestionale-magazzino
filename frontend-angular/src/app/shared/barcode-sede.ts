import { inject, Injectable } from '@angular/core';
import type { SedeId } from '../core/models/database.types';
import { SupabaseService } from '../core/services/supabase.service';

/** Barcode di un articolo nella sede di lavoro: quello principale (che si stampa) e gli altri (letti dalla pistola). */
export interface BarcodeSede { barcode: string | null; altri: string[] }

/**
 * I barcode sono PER SEDE (database/65-barcode-per-sede.sql, 11/12/2026): ogni sede ha i suoi, il Magazzino Centrale non legge più
 * quelli di CAL SMM. Le pagine che leggono gli articoli direttamente dalla tabella (schede, etichette, scheda articolo) chiedono qui
 * i barcode giusti per la sede; ricerche ed elenchi li danno già giusti dal database (cerca_articoli, articoli_elenco…).
 * Se il file 65 non è ancora nel database, restituisce null e le pagine tengono il barcode dell'articolo come prima.
 */
@Injectable({ providedIn: 'root' })
export class BarcodeSedeService {
  private readonly supabase = inject(SupabaseService);

  async mappa(ids: string[], sede: SedeId | null): Promise<Map<string, BarcodeSede> | null> {
    const unici = [...new Set(ids)];
    if (!sede || !unici.length) return unici.length ? null : new Map();
    const m = new Map<string, BarcodeSede>();
    try {
      for (let i = 0; i < unici.length; i += 500) {
        const r = await this.supabase.rpc('barcode_articoli', { p_articoli: unici.slice(i, i + 500), p_sede: sede });
        r.forEach(x => m.set(x.articolo_id, { barcode: x.barcode, altri: x.altri ?? [] }));
      }
    } catch { return null; }   // funzione non ancora nel database: barcode come prima
    return m;
  }
}
