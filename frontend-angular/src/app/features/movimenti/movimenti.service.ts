import { inject, Injectable } from '@angular/core';
import type { Cliente, EsitoInventario, Fornitore, MancanteRicezione, Movimento, MovimentoDaSalvare, MovimentoRiga, RigaDaSalvare, SedeId } from '../../core/models/database.types';
import { azioneDa, statoDa, tipoDa, toNumber } from '../../core/models/database.types';
import { BozzaService } from '../../core/services/bozza.service';
import { InvioService } from '../../core/services/invio.service';
import { ErroreDatabase, SupabaseService } from '../../core/services/supabase.service';
import { BarcodeSedeService } from '../../shared/barcode-sede';
import { cent } from '../../shared/formato';
import type { ArticoloRiga, RigaMovimento } from '../../shared/righe-movimento';

/** Movimento letto con le sue righe (articolo con la giacenza della sede di lavoro). */
export interface MovimentoLetto {
  mov: Movimento & { fornitori: Pick<Fornitore, 'id' | 'codice' | 'ragione_sociale' | 'sede_collegata'> | null; clienti: Cliente | null };
  righe: (RigaMovimento & { id: number; quantitaContata: number | null; azione: MovimentoRiga['azione']; annoRiga: number | null })[];
}

/** Articolo ordinato a un fornitore esterno e non ancora arrivato (inevasi_fornitori, database/39). */
export interface InevasoFornitoreRiga {
  ordine_riga_id: number; ordine_id: number; protocollo: string | null; data_ordine: string; fornitore_id: string | null; fornitore: string | null;
  articolo_id: string; codice: string; descrizione: string; prezzo: number; ordinata: number; arrivata: number; residuo: number; giacenza: number;
}

type ArticoloDb = { id: string; codice: string; descrizione: string; barcode: string | null; fornitore_id: string | null; costo_netto: number | string;
  prezzo_vendita_ivato: number | string; anno_listino: number | null; unita_misura: string | null; aliquote_iva: { aliquota: number | string } | null };

export const articoloDaDb = (a: ArticoloDb, giacenza: number | null, barcodeSede?: { barcode: string | null }): ArticoloRiga => ({
  id: a.id, codice: a.codice, descrizione: a.descrizione, barcode: barcodeSede ? barcodeSede.barcode : a.barcode, fornitore_id: a.fornitore_id, costo: cent(toNumber(a.costo_netto)),
  prezzo: cent(toNumber(a.prezzo_vendita_ivato)), iva: a.aliquote_iva ? toNumber(a.aliquote_iva.aliquota) : 22, anno: a.anno_listino, unita: a.unita_misura,
  giacenza, giacenzaAltra: null, altroFornitore: false
});
export const CAMPI_ARTICOLO = 'id, codice, descrizione, barcode, fornitore_id, costo_netto, prezzo_vendita_ivato, anno_listino, unita_misura, aliquote_iva(aliquota)';

/**
 * Movimenti: lettura di uno (con righe e giacenze) e TUTTE le scritture tramite funzioni del database:
 * salva_movimento (tutto o niente, versione, giacenza mai sotto zero, numero di bolla), salva_carico, salva_movimento_ed_evadi,
 * conferma_ricezione, annulla_movimento, aggiorna_documento_movimento, scala_ordine_cliente, conferma_inventario, annulla_inevaso.
 */
@Injectable({ providedIn: 'root' })
export class MovimentiService {
  private readonly supabase = inject(SupabaseService);
  private readonly barcodeSede = inject(BarcodeSedeService);
  private readonly invio = inject(InvioService);
  private readonly bozza = inject(BozzaService);

  async leggi(id: number, sede: SedeId): Promise<MovimentoLetto | null> {
    const { data, error } = await this.supabase.client.from('movimenti')
      .select(`*, fornitori(id, codice, ragione_sociale, sede_collegata), clienti(*), movimenti_righe(id, quantita, quantita_ordinata, ordine_riga_id, prezzo, sconto, etichette, aggiunto_il, quantita_contata, azione, anno_acquisto, articoli(${CAMPI_ARTICOLO}))`)
      .eq('id', id).maybeSingle();
    if (error) throw new ErroreDatabase(error);
    if (!data) return null;
    const { movimenti_righe: righeDb, ...resto } = data;
    const mov: MovimentoLetto['mov'] = { ...resto, tipo: tipoDa(resto.tipo), stato: statoDa(resto.stato) };
    const m = { ...mov, movimenti_righe: righeDb.map(r => ({ ...r, azione: azioneDa(r.azione) })) };
    const ids = [...new Set(m.movimenti_righe.map(r => r.articoli.id))];
    const giac = new Map<string, number>();
    if (ids.length) (await this.supabase.rpc('giacenze_articoli', { p_sede: sede, p_articoli: ids })).forEach(g => giac.set(g.articolo_id, toNumber(g.quantita)));
    const bc = await this.barcodeSede.mappa(ids, sede);   // barcode della sede di lavoro (database/65)
    const righe = m.movimenti_righe.sort((a, b) => a.id - b.id).map((r, i) => {
      const q = toNumber(r.quantita);
      return {
        id: r.id, pos: i + 1, articolo: articoloDaDb(r.articoli, giac.get(r.articoli.id) ?? null, bc?.get(r.articoli.id)), qta: r.quantita_ordinata != null ? toNumber(r.quantita_ordinata) : q, sped: q,
        prezzo: toNumber(r.prezzo), sconto: toNumber(r.sconto), iva: '22', etichette: r.etichette ?? q, etichetteMan: (r.etichette ?? q) !== q,
        ordinata: r.quantita_ordinata == null ? null : toNumber(r.quantita_ordinata), ordineRigaId: r.ordine_riga_id, oltreAttesa: false,
        ora: r.aggiunto_il ?? m.creato_il, giaScaricati: 0, quantitaContata: r.quantita_contata == null ? null : toNumber(r.quantita_contata), azione: r.azione, annoRiga: r.anno_acquisto ?? null
      };
    });
    return { mov, righe };
  }

  /** Articoli già con la giacenza della sede (per riempire righe da un ordine). */
  async articoli(ids: string[], sede: SedeId): Promise<Map<string, ArticoloRiga>> {
    const mappa = new Map<string, ArticoloRiga>();
    if (!ids.length) return mappa;
    const [{ data, error }, giac, bc] = await Promise.all([
      this.supabase.client.from('articoli').select(CAMPI_ARTICOLO).in('id', ids),
      this.supabase.rpc('giacenze_articoli', { p_sede: sede, p_articoli: ids }),
      this.barcodeSede.mappa(ids, sede)
    ]);
    if (error) throw new ErroreDatabase(error);
    const g = new Map(giac.map(x => [x.articolo_id, toNumber(x.quantita)]));
    (data ?? []).forEach(a => mappa.set(a.id, articoloDaDb(a, g.get(a.id) ?? null, bc?.get(a.id))));
    return mappa;
  }

  /** Righe della pagina → righe per il database (solo quelle con articolo e pezzi; spedita = quantità che conta). */
  daSalvare(righe: RigaMovimento[], o: { spedita?: boolean; conOrdinata?: boolean; conOra?: boolean } = {}): RigaDaSalvare[] {
    return righe.filter(r => r.articolo && (o.spedita ? r.sped : r.qta) > 0).map(r => ({
      articolo_id: r.articolo!.id, quantita: o.spedita ? r.sped : r.qta, prezzo: r.prezzo, sconto: r.sconto || 0, etichette: r.etichette,
      quantita_ordinata: o.conOrdinata ? r.ordinata : null, ordine_riga_id: r.ordineRigaId,
      ...(o.conOra ? { aggiunto_il: r.ora } : {})
    }));
  }

  /**
   * Salvataggi con il codice di invio (database/70): se la risposta non arriva e si ripreme Salva (anche dopo aver
   * ricaricato la pagina) il database non registra il movimento due volte. A salvataggio confermato la copia di
   * sicurezza sul computer (BozzaService) si cancella.
   */
  private conInvio(mov: MovimentoDaSalvare, versione: string | null, salva: (m: MovimentoDaSalvare) => Promise<number>): Promise<number> {
    return this.invio.conInvio(mov.tipo, codice => salva({ ...mov, ...(versione ? { _versione: versione } : {}), _invio: codice }), () => this.bozza.salvata());
  }
  salva(id: number | null, mov: MovimentoDaSalvare, righe: RigaDaSalvare[], versione: string | null): Promise<number> {
    return this.conInvio(mov, versione, m => this.supabase.rpc('salva_movimento', { p_id: id, p_mov: m, p_righe: righe }));
  }
  salvaCarico(id: number | null, mov: MovimentoDaSalvare, righe: RigaDaSalvare[], versione: string | null, ordini: number[]): Promise<number> {
    return this.conInvio(mov, versione, m => this.supabase.rpc('salva_carico', { p_id: id, p_mov: m, p_righe: righe, p_ordini: ordini }));
  }
  salvaEdEvadi(id: number | null, mov: MovimentoDaSalvare, righe: RigaDaSalvare[], versione: string | null, evadi: number[]): Promise<number> {
    return this.conInvio(mov, versione, m => this.supabase.rpc('salva_movimento_ed_evadi', { p_id: id, p_mov: m, p_righe: righe, p_evadi: evadi }));
  }
  confermaRicezione(id: number): Promise<null> { return this.supabase.rpc('conferma_ricezione', { p_id: id }); }
  /** Ricezione con articoli non arrivati (database/39): con la lista vuota è come confermaRicezione. */
  riceviConMancanti(id: number, mancanti: MancanteRicezione[]): Promise<null> {
    return mancanti.length ? this.supabase.rpc('ricevi_con_mancanti', { p_id: id, p_mancanti: mancanti }) : this.confermaRicezione(id);
  }
  annulla(id: number): Promise<null> { return this.supabase.rpc('annulla_movimento', { p_id: id }); }
  /** 🗑️ Elimina (database/41): il movimento sparisce del tutto; i controlli li fa il database. */
  elimina(id: number): Promise<null> { return this.supabase.rpc('elimina_movimento', { p_id: id }); }
  /** Perché non si può eliminare o annullare (null = si può): per avvisare prima di chiedere conferma. */
  motivoNonEliminabile(id: number): Promise<string | null> { return this.supabase.rpc('motivo_non_eliminabile', { p_id: id }); }
  /**
   * Tasto 🗑️ Elimina delle schede (carico, ordine, trasferimento), come eliminaDaScheda del prototipo: controlla, chiede conferma, elimina.
   * Restituisce true se eliminato.
   */
  async eliminaConConferma(id: number, nome: string, merce: string, avvisa: (testo: string, errore?: boolean) => void): Promise<boolean> {
    const motivo = await this.motivoNonEliminabile(id);
    if (motivo) { avvisa('Non si può eliminare: ' + motivo, true); return false; }
    if (!confirm(`ELIMINARE ${nome}?\n\nSparisce del tutto dagli elenchi e non si può recuperare (resta solo la riga in Attività Utenti).${merce ? '\n' + merce : ''}`)) return false;
    await this.elimina(id);
    avvisa(nome[0].toUpperCase() + nome.slice(1) + ' eliminato');
    return true;
  }
  aggiornaDocumento(id: number, dati: Partial<Movimento>): Promise<null> { return this.supabase.rpc('aggiorna_documento_movimento', { p_id: id, p_dati: dati }); }
  scalaOrdineCliente(id: number): Promise<number> { return this.supabase.rpc('scala_ordine_cliente', { p_ordine: id }); }
  confermaInventario(id: number): Promise<EsitoInventario> { return this.supabase.rpc('conferma_inventario', { p_id: id }, { ms: 180000, cosa: "l'inventario" }); }
  annullaInevaso(riga: number, quantita: number, motivo: string): Promise<null> { return this.supabase.rpc('annulla_inevaso', { p_riga: riga, p_quantita: quantita, p_motivo: motivo }); }

  /**
   * Inevasi dei fornitori della sede (vista inevasi_fornitori, database/39): ordini ai fornitori Evasi ma arrivati in parte,
   * con quello che manca ancora, codice e descrizione dell'articolo e giacenza della sede. Dal più vecchio.
   */
  async inevasiFornitori(sede: SedeId): Promise<InevasoFornitoreRiga[]> {
    const { data, error } = await this.supabase.client.from('inevasi_fornitori')
      .select('ordine_riga_id, ordine_id, protocollo, data_ordine, fornitore_id, fornitore, articolo_id, prezzo, ordinata, arrivata, residuo')
      .eq('sede_richiedente', sede).gt('residuo', 0).order('data_ordine').order('ordine_riga_id').limit(5000);
    if (error) throw new ErroreDatabase(error);
    // nelle viste ogni colonna può essere vuota (tipi generati): si tengono solo le righe con riga, ordine e articolo
    const righe = (data ?? []).flatMap(r => (r.ordine_riga_id != null && r.ordine_id != null && r.articolo_id != null
      ? [{ ...r, ordine_riga_id: r.ordine_riga_id, ordine_id: r.ordine_id, articolo_id: r.articolo_id }] : []));
    if (!righe.length) return [];
    const art = await this.articoli([...new Set(righe.map(r => r.articolo_id))], sede);
    return righe.map(r => ({ ordine_riga_id: r.ordine_riga_id, ordine_id: r.ordine_id, protocollo: r.protocollo, data_ordine: r.data_ordine ?? '',
      fornitore_id: r.fornitore_id, fornitore: r.fornitore, articolo_id: r.articolo_id,
      ordinata: toNumber(r.ordinata), arrivata: toNumber(r.arrivata), residuo: toNumber(r.residuo), prezzo: toNumber(r.prezzo),
      codice: art.get(r.articolo_id)?.codice ?? '?', descrizione: art.get(r.articolo_id)?.descrizione ?? '', giacenza: art.get(r.articolo_id)?.giacenza ?? 0 }));
  }

  /** Inventario in corso nella sede (riallineamento provvisorio): vendite, scarichi, diminuzioni e trasferimenti lo dicono in rosso. */
  async inventarioInCorso(sede: SedeId): Promise<{ id: number; data_movimento: string } | null> {
    const { data } = await this.supabase.client.from('movimenti').select('id, data_movimento').eq('tipo', 'riallineamento').eq('sede_id', sede).eq('stato', 'Provvisorio').limit(1);
    return (data ?? [])[0] ?? null;
  }

  /** Storico del movimento dal registro attività (scritto dal trigger del database). */
  async storico(id: number): Promise<{ id: number; quando: string; email: string | null; attivita: string; dettagli: string | null }[]> {
    const { data, error } = await this.supabase.client.from('registro_attivita').select('id, quando, email, attivita, dettagli')
      .eq('tabella', 'movimenti').eq('riferimento', String(id)).order('quando', { ascending: false }).limit(100);
    if (error) throw new ErroreDatabase(error);
    return data ?? [];
  }
}
