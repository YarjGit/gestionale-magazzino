import { inject, Injectable } from '@angular/core';
import type { Articolo, LottoArticolo, MovimentoArticolo, PrevistoSede, RegistroAttivita, SedeId } from '../../core/models/database.types';
import { componentiDa, materialiDa, toNumber } from '../../core/models/database.types';
import { ErroreDatabase, SupabaseService } from '../../core/services/supabase.service';
import { BarcodeSedeService } from '../../shared/barcode-sede';

/** Articolo letto per la scheda, con la percentuale IVA della sua aliquota. */
export type ArticoloScheda = Articolo & { aliquote_iva: { aliquota: number | string } | null };

/**
 * Dati della scheda articolo (prototipo/articolo.html). Si legge con query mirate (un articolo, le sue righe calcolate dal
 * database); si scrive SOLO con la funzione salva_articolo (database/33), che controlla la versione e crea il barcode.
 */
@Injectable({ providedIn: 'root' })
export class SchedaArticoloService {
  private readonly supabase = inject(SupabaseService);
  private readonly barcodeSede = inject(BarcodeSedeService);

  /** Articolo per la scheda; con la sede il barcode è quello della sede (database/65: i barcode sono per sede). */
  async leggi(codice: string, sede: SedeId | null = null): Promise<ArticoloScheda | null> {
    const { data, error } = await this.supabase.client.from('articoli').select('*, aliquote_iva(aliquota)').eq('codice', codice).maybeSingle();
    if (error) throw new ErroreDatabase(error);
    if (!data) return null;
    const bc = sede ? (await this.barcodeSede.mappa([data.id], sede))?.get(data.id) : undefined;
    return { ...data, ...(bc ? { barcode: bc.barcode } : {}), materiali: materialiDa(data.materiali), componenti: componentiDa(data.componenti) };
  }

  /** Codice, descrizione e costo dei pezzi di un articolo montato (scheda "Composto da"). */
  async pezzi(ids: string[]): Promise<Map<string, { codice: string; descrizione: string; costo: number }>> {
    const m = new Map<string, { codice: string; descrizione: string; costo: number }>();
    if (!ids.length) return m;
    const { data, error } = await this.supabase.client.from('articoli').select('id, codice, descrizione, costo_netto').in('id', ids);
    if (error) throw new ErroreDatabase(error);
    (data ?? []).forEach(x => m.set(x.id, { codice: x.codice, descrizione: x.descrizione, costo: Math.round(toNumber(x.costo_netto) * 100) / 100 }));
    return m;
  }

  /** Ricerca di un pezzo da montare: codice o barcode esatto in cima, poi parte del codice o della descrizione (cerca_articoli). */
  async cercaPezzi(testo: string, sede: SedeId): Promise<{ id: string; codice: string; descrizione: string; costo: number; esatto: boolean }[]> {
    const l = await this.supabase.rpc('cerca_articoli', { p_testo: testo, p_sede: sede, p_fornitore: null, p_solo_fornitore: false, p_sede_altra: null, p_quanti: 15 });
    return l.map(a => ({ id: a.id, codice: a.codice, descrizione: a.descrizione, costo: Math.round(toNumber(a.costo_netto) * 100) / 100, esatto: a.esatto }));
  }

  lotti(articolo: string, sede: SedeId): Promise<LottoArticolo[]> {
    return this.supabase.rpc('articolo_lotti', { p_articolo: articolo, p_sede: sede });
  }

  previsto(articolo: string): Promise<PrevistoSede[]> {
    return this.supabase.rpc('articolo_previsto', { p_articolo: articolo });
  }

  movimenti(articolo: string, sede: SedeId, da: number, quanti: number): Promise<MovimentoArticolo[]> {
    return this.supabase.rpc('articolo_movimenti', { p_articolo: articolo, p_sede: sede, p_da: da, p_quanti: quanti });
  }

  /** Storico modifiche: le righe del registro attività di questo articolo (scritte dal trigger del database). */
  async storico(codice: string): Promise<RegistroAttivita[]> {
    const { data, error } = await this.supabase.client.from('registro_attivita').select('*')
      .eq('tabella', 'articoli').eq('riferimento', codice).order('quando', { ascending: false }).limit(100);
    if (error) throw new ErroreDatabase(error);
    return data ?? [];
  }

  simili(codice: string | null, barcode: string | null, escludi: string | null): Promise<{ codice: string; descrizione: string; motivo: 'codice' | 'barcode' }[]> {
    return this.supabase.rpc('articoli_simili', { p_codice: codice, p_barcode: barcode, p_escludi: escludi });
  }

  salva(id: string | null, dati: Partial<Articolo>, versione: string | null): Promise<string> {
    return this.supabase.rpc('salva_articolo', { p_id: id, p_dati: dati, p_versione: versione });
  }

  /** Che cosa non va nel barcode dell'articolo (null = va bene). database/55-crea-barcode.sql */
  problemaBarcode(barcode: string | null, articolo: string, sede: SedeId | null = null): Promise<string | null> {
    return this.supabase.rpc('_barcode_problema', { p_barcode: barcode, p_articolo: articolo, ...(sede ? { p_sede: sede } : {}) });
  }

  /** Crea (barcode null) o assegna un barcode all'articolo; per cambiare un barcode che funziona serve il motivo. */
  /** Elimina l'articolo dall'elenco della sede (database/61): 'tolto' o 'cancellato' (non era di nessun'altra sede). */
  eliminaDaSede(articolo: string, sede: string): Promise<string> {
    return this.supabase.rpc('togli_articolo_da_sede', { p_articolo: articolo, p_sede: sede });
  }

  creaBarcode(articolo: string, barcode: string | null, motivo: string | null, sede: SedeId | null = null): Promise<string> {
    return this.supabase.rpc('crea_barcode', { p_articolo: articolo, p_barcode: barcode, p_motivo: motivo, ...(sede ? { p_sede: sede } : {}) });
  }
}
