import { ChangeDetectionStrategy, Component, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import type { SedeId } from '../core/models/database.types';
import { componentiDa, toNumber } from '../core/models/database.types';
import { RegistroService } from '../core/services/registro.service';
import { InvioService } from '../core/services/invio.service';
import { ErroreDatabase, SupabaseService } from '../core/services/supabase.service';
import { AvvisiService } from './avvisi.service';
import { BarcodeSedeService } from './barcode-sede';
import { cent, numero } from './formato';
import { salvaPerStampa } from './intestazioni';

/**
 * Montaggio di articoli (es. calice = nodo in alabastro + coppa), come prototipo/js/movimenti-db.js (29/11/2026, database/40).
 * Nella scheda dell'articolo montato ("Composto da") ci sono i pezzi e quanti ne servono per uno (articoli.componenti).
 * I pezzi non si vendono mai da soli: dopo un carico o un aumento giacenza Definitivo che porta dei pezzi si propone di montare
 * tutti gli articoli possibili con i pezzi in giacenza (numero modificabile, es. pezzi rotti). Il montaggio è un movimento
 * "montaggio" salvato con salva_movimento: +articoli montati (anno del montaggio), righe negative per i pezzi usati
 * (il database controlla che i pezzi ci siano).
 */

/** Un pezzo dell'articolo montato, con quanti ne servono per uno, la giacenza della sede e quanti ne porta il movimento. */
export interface PezzoMontaggio { id: string; codice: string; descrizione: string; costo: number; q: number; giac: number; nelCarico: number }
/** Un articolo che si può montare: massimo = quanti se ne possono fare con i pezzi in giacenza. */
export interface VoceMontaggio { id: string; codice: string; descrizione: string; barcode: string | null; prezzo: number; pezzi: PezzoMontaggio[]; massimo: number }
/** Origine del montaggio: scritta nella causale del movimento. */
export type OrigineMontaggio = 'carico' | 'aumento' | 'articolo';

/** Costo dell'articolo montato: per ora la somma dei pezzi (il calcolo del costo è ancora da decidere con l'utente). */
export const costoMontato = (v: VoceMontaggio): number => cent(v.pezzi.reduce((s, p) => s + p.costo * p.q, 0));


interface Richiesta { sede: SedeId; voci: VoceMontaggio[]; movimentoId: number | null; origine: OrigineMontaggio; soloArticolo: boolean; fatto: (etichette: boolean) => void }

@Injectable({ providedIn: 'root' })
export class MontaggioService {
  private readonly supabase = inject(SupabaseService);
  private readonly invio = inject(InvioService);
  private readonly barcodeSede = inject(BarcodeSedeService);
  private readonly avvisi = inject(AvvisiService);
  /** finestra aperta (la disegna FinestraMontaggio, una sola per tutta l'app) */
  readonly richiesta = signal<Richiesta | null>(null);

  /**
   * Articoli composti che si possono montare: quelli con almeno un pezzo nelle righe del movimento,
   * oppure solo `soloArticolo` (tasto "Monta adesso" della scheda articolo) con i pezzi già in giacenza.
   */
  async possibili(sede: SedeId, righe: { articolo_id: string; quantita: number }[], soloArticolo: string | null = null): Promise<VoceMontaggio[]> {
    let q = this.supabase.client.from('articoli').select('id, codice, descrizione, barcode, prezzo_vendita_ivato, attivo, componenti').neq('componenti', '[]');
    if (soloArticolo) q = q.eq('id', soloArticolo);
    const { data, error } = await q.limit(2000);
    if (error) throw new ErroreDatabase(error);
    const nelCarico = new Map<string, number>();
    righe.forEach(r => nelCarico.set(r.articolo_id, (nelCarico.get(r.articolo_id) ?? 0) + r.quantita));
    const composti = (data ?? []).map(a => ({ ...a, comp: componentiDa(a.componenti) }))
      .filter(a => a.attivo !== false && a.comp.length && (soloArticolo ? a.id === soloArticolo : a.comp.some(c => nelCarico.has(c.articolo_id))));
    if (!composti.length) return [];
    const ids = [...new Set(composti.flatMap(a => a.comp.map(c => c.articolo_id)))];
    const [{ data: pezzi, error: e2 }, giac] = await Promise.all([
      this.supabase.client.from('articoli').select('id, codice, descrizione, costo_netto').in('id', ids),
      this.supabase.rpc('giacenze_articoli', { p_sede: sede, p_articoli: ids })
    ]);
    if (e2) throw new ErroreDatabase(e2);
    const bc = await this.barcodeSede.mappa(composti.map(a => a.id), sede);   // barcode della sede (database/65)
    const P = new Map((pezzi ?? []).map(x => [x.id, x]));
    const G = new Map(giac.map(x => [x.articolo_id, toNumber(x.quantita)]));
    return composti.map(a => {
      const pz: PezzoMontaggio[] = a.comp.map(c => {
        const p = P.get(c.articolo_id);
        return { id: c.articolo_id, codice: p?.codice ?? c.articolo_id, descrizione: p?.descrizione ?? '', costo: cent(toNumber(p?.costo_netto)),
          q: toNumber(c.quantita) || 1, giac: G.get(c.articolo_id) ?? 0, nelCarico: nelCarico.get(c.articolo_id) ?? 0 };
      });
      return { id: a.id, codice: a.codice, descrizione: a.descrizione, barcode: bc ? (bc.get(a.id)?.barcode ?? null) : a.barcode, prezzo: cent(toNumber(a.prezzo_vendita_ivato)), pezzi: pz,
        massimo: Math.max(0, Math.floor(Math.min(...pz.map(p => p.giac / p.q)) + 1e-9)) };
    });
  }

  /** true se con i pezzi del movimento (e quelli in giacenza) si può montare almeno un articolo: per mostrare il tasto "🧩 Monta". */
  async siPuoMontare(sede: SedeId, righe: { articolo_id: string; quantita: number }[]): Promise<boolean> {
    try { return (await this.possibili(sede, righe)).some(v => v.massimo > 0); } catch { return false; }
  }

  /**
   * Apre la finestra "Montaggio" (dopo un carico/aumento Definitivo, dal tasto Monta o da "Monta adesso").
   * Si risolve quando l'utente ha finito: true se è andato a stampare le etichette dei montati.
   */
  async proponi(sede: SedeId, righe: { articolo_id: string; quantita: number }[], movimentoId: number | null, origine: OrigineMontaggio, soloArticolo: string | null = null): Promise<boolean> {
    let voci: VoceMontaggio[];
    try { voci = (await this.possibili(sede, righe, soloArticolo)).filter(v => v.massimo > 0); }
    catch (e) { this.avvisi.mostra('Non sono riuscito a controllare gli articoli da montare: ' + (e instanceof Error ? e.message : String(e)), true); return false; }
    if (!voci.length) { if (soloArticolo) this.avvisi.mostra('Con i pezzi in giacenza in questa sede non si può montare nemmeno un pezzo', true); return false; }
    return new Promise(fatto => this.richiesta.set({ sede, voci, movimentoId, origine, soloArticolo: !!soloArticolo, fatto }));
  }

  /** Salva il movimento di montaggio: +articoli montati (anno del montaggio), −pezzi. Restituisce l'id. */
  salva(sede: SedeId, voci: { voce: VoceMontaggio; n: number }[], movimentoId: number | null, origine: OrigineMontaggio): Promise<number> {
    const oggi = new Date().toLocaleDateString('sv-SE'), anno = new Date().getFullYear();
    const righe = voci.filter(x => x.n > 0).flatMap(({ voce, n }) => [
      { articolo_id: voce.id, quantita: n, prezzo: costoMontato(voce), sconto: 0, etichette: n, anno_acquisto: anno },
      ...voce.pezzi.map(p => ({ articolo_id: p.id, quantita: -cent(n * p.q), prezzo: p.costo, sconto: 0, etichette: 0 }))
    ]);
    const causale = movimentoId ? `Montaggio da${origine === 'aumento' ? "ll'aumento giacenza" : 'l carico'} #${movimentoId}` : 'Montaggio con i pezzi in giacenza';
    // codice di invio (database/70): ripremendo dopo un blocco del server il montaggio non si registra due volte
    return this.invio.conInvio('montaggio', codice => this.supabase.rpc('salva_movimento', { p_id: null, p_mov: { tipo: 'montaggio', stato: 'Definitivo', sede_id: sede, data_movimento: oggi, anno_acquisto: anno,
      ordine_collegato_id: movimentoId, causale, spese: 0, _invio: codice }, p_righe: righe }));
  }
}

/**
 * Finestra "🧩 Montaggio", una sola per tutta l'app (nella cornice): numero proposto = massimo con i pezzi in giacenza,
 * modificabile; dopo il montaggio "Stampa etichette dei montati" (anno del montaggio, costo dai pezzi).
 */
@Component({
  selector: 'app-finestra-montaggio',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (m.richiesta(); as r) {
      <div class="modal-bg show"><div class="modal" role="dialog" aria-label="Montaggio" style="width:min(820px,100%)">
        <h2>🧩 Montaggio</h2>
        <p>{{ r.soloArticolo ? 'Con i pezzi che ci sono in giacenza si può montare questo articolo.' : 'Con i pezzi arrivati si possono montare questi articoli.' }}
          Correggi il numero se qualche pezzo è rotto o non va montato adesso: i pezzi usati escono dalla giacenza ed entrano gli articoli montati, con l'anno <b>{{ anno }}</b>.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>Articolo montato</th><th>Pezzi (codice x per 1 + arrivati = in giacenza)</th><th class="num">Costo</th><th class="num" style="width:130px">Da montare</th></tr></thead>
          <tbody>
            @for (v of r.voci; track v.id; let i = $index) {
              <tr>
                <td><span class="codice">{{ v.codice }}</span> <b>{{ v.descrizione }}</b></td>
                <td style="font-size:.85rem">@for (p of v.pezzi; track p.id) { <div>{{ p.codice }} x{{ p.q }} + {{ p.nelCarico }} = {{ p.giac }}</div> }</td>
                <td class="num" title="Per ora la somma dei pezzi: il calcolo del costo è da decidere">{{ numero(costo(v)) }}</td>
                <td class="num"><input type="number" min="0" [max]="v.massimo" step="1" [value]="quanti()[i]" [disabled]="!!esito()"
                  (change)="cambia(i, $event)" style="width:80px;text-align:right"> <small>max {{ v.massimo }}</small></td>
              </tr>
            }
          </tbody>
        </table></div>
        @if (esito()) { <p>✅ Montati: <b>{{ esito() }}</b></p> }
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px">
          @if (esito()) {
            <button type="button" class="btn btn-ghost" (click)="chiudi(false)">Chiudi</button>
            <button type="button" class="btn btn-primary" (click)="etichette()">🏷️ Stampa etichette dei montati</button>
          } @else {
            <button type="button" class="btn btn-ghost" [disabled]="lavoro()" (click)="chiudi(false)">Non montare adesso</button>
            <button type="button" class="btn btn-primary" [disabled]="lavoro()" (click)="monta()">🧩 Monta</button>
          }
        </div>
      </div></div>
    }
  `
})
export class FinestraMontaggio {
  protected readonly m = inject(MontaggioService);
  private readonly avvisi = inject(AvvisiService);
  private readonly registro = inject(RegistroService);
  private readonly router = inject(Router);
  protected readonly numero = numero;
  protected readonly costo = costoMontato;
  protected readonly anno = new Date().getFullYear();
  protected readonly quanti = signal<number[]>([]);
  protected readonly esito = signal('');
  protected readonly lavoro = signal(false);
  private montati: { voce: VoceMontaggio; n: number }[] = [];
  private movimento = 0;

  constructor() {
    // nuova richiesta: si parte dal massimo possibile per ogni articolo
    effect(() => {
      const r = this.m.richiesta();
      if (r) untracked(() => { this.quanti.set(r.voci.map(v => v.massimo)); this.esito.set(''); this.lavoro.set(false); });
    });
  }

  protected cambia(i: number, e: Event): void {
    const v = Math.max(0, Math.floor(Number((e.target as HTMLInputElement).value) || 0));
    this.quanti.update(l => l.map((x, j) => (j === i ? v : x)));
  }

  protected async monta(): Promise<void> {
    const r = this.m.richiesta();
    if (!r || this.lavoro()) return;
    const voci = r.voci.map((voce, i) => ({ voce, n: this.quanti()[i] ?? 0 }));
    const troppi = voci.find(x => x.n > x.voce.massimo);
    if (troppi) { this.avvisi.mostra(`${troppi.voce.codice}: con i pezzi in giacenza se ne possono montare al massimo ${troppi.voce.massimo}`, true); return; }
    if (!voci.some(x => x.n > 0)) { this.chiudi(false); return; }
    this.lavoro.set(true);
    try {
      this.movimento = await this.m.salva(r.sede, voci, r.movimentoId, r.origine);
      this.montati = voci.filter(x => x.n > 0);
      const testo = this.montati.map(x => `${x.n} × ${x.voce.codice}`).join(', ');
      void this.registro.registra('Montaggio', `${testo} (movimento #${this.movimento})`);
      this.esito.set(`${testo} (movimento #${this.movimento})`);
    } catch (e) {
      this.avvisi.mostra('Montaggio non salvato: ' + (e instanceof Error ? e.message : String(e)), true);
    } finally {
      this.lavoro.set(false);
    }
  }

  /** Etichette degli articoli montati: anno del montaggio, costo cifrato = costo dai pezzi. */
  protected etichette(): void {
    salvaPerStampa('etichette', { titolo: `Montaggio #${this.movimento}`, ritorno: this.router.url,
      righe: this.montati.map(x => ({ art: { codice: x.voce.codice, descr: x.voce.descrizione, barcode: x.voce.barcode ?? '', costo: costoMontato(x.voce), prezzo: x.voce.prezzo }, n: x.n, anno: this.anno })) });
    this.chiudi(true);
    void this.router.navigate(['/etichette'], { queryParams: { da: 'sessione' } });
  }

  protected chiudi(etichette: boolean): void {
    const r = this.m.richiesta();
    this.m.richiesta.set(null);
    r?.fatto(etichette);
  }
}
