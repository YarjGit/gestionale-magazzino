import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toNumber } from '../../core/models/database.types';
import { SedeService } from '../../core/services/sede.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { AvvisiService } from '../../shared/avvisi.service';
import { tabellaExcel, type Cella } from '../../shared/excel';

interface Riga { id: string; codice: string; descrizione: string; barcode: string | null; giacenza: number | string }

/**
 * Articoli non inventariati finora (database/67, 11/12/2026): gli articoli dell'elenco della sede che nessun inventario confermato
 * ha ancora contato. Solo lettura: serve a non dimenticare cosa resta da fare quando si inventaria "una parte alla volta".
 * Dentro un inventario aperto la stessa lista è nella scheda "Articoli non inventariati finora" (con il tasto Conta).
 */
@Component({
  selector: 'app-non-inventariati',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page-head">
      <div><h1 class="page-title">Articoli non inventariati finora</h1>
        <div class="crumbs"><a routerLink="/dashboard">⌂</a><span>-</span><span>Movimenti</span><span>-</span><a routerLink="/inventario">Inventario</a><span>-</span><span>Non inventariati</span></div></div>
      <div class="azioni-top"><a class="btn btn-light" routerLink="/inventario">✕ Chiudi</a><button class="btn btn-light" (click)="excel()">📊 Excel</button></div>
    </div>
    <section class="card">
      <div class="nota-viola">📋 Articoli dell'elenco di {{ sede.sede()?.nome }} che <b>nessun inventario confermato ha ancora contato</b>.
        Man mano che si confermano gli inventari escono da questa lista.</div>
      <div class="barra-ns">
        <input type="search" placeholder="Cerca codice, nome o barcode…" [value]="cerca()" (input)="scrivi($event, 'cerca')" style="min-width:240px">
        <input placeholder="Codice da" [value]="da()" (input)="scrivi($event, 'da')" style="width:120px">
        <input placeholder="Codice a" [value]="a()" (input)="scrivi($event, 'a')" style="width:120px">
        <span class="spazio"></span><span style="color:var(--muted)">Da contare: <b>{{ totale() ?? '…' }}</b></span>
        <button class="btn btn-light" (click)="carica(pagina())">↻ Aggiorna</button>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Articolo</th><th>Barcode</th><th class="num">Giacenza</th><th></th></tr></thead>
        <tbody>
          @for (r of righe(); track r.id) {
            <tr><td class="art-cella"><span class="codice">{{ r.codice }}</span><b>{{ r.descrizione }}</b></td>
              <td><span class="barcode">{{ r.barcode || 'manca' }}</span></td><td class="num">{{ q2(r.giacenza) }}</td>
              <td style="white-space:nowrap"><a class="btn btn-light" [routerLink]="['/articoli', r.codice]">Scheda</a>
                <button class="btn btn-light" style="color:var(--ko)" (click)="togli(r)">Togli dalla sede</button></td></tr>
          } @empty { <tr><td colspan="4"><div class="vuoto"><b>{{ totale() === null ? 'Carico…' : 'Tutti gli articoli sono stati inventariati' }}</b></div></td></tr> }
        </tbody>
      </table></div>
      @if ((totale() ?? 0) > 50) {
        <div class="piede"><span></span><div class="pagine"><span>Pagina {{ pagina() + 1 }} di {{ pagine() }}</span>
          <button [disabled]="pagina() === 0" (click)="carica(pagina() - 1)">‹</button>
          <button [disabled]="(pagina() + 1) * 50 >= (totale() ?? 0)" (click)="carica(pagina() + 1)">›</button></div></div>
      }
    </section>
  `
})
export class NonInventariati {
  protected readonly sede = inject(SedeService);
  private readonly supabase = inject(SupabaseService);
  private readonly avvisi = inject(AvvisiService);
  protected readonly righe = signal<Riga[]>([]);
  protected readonly totale = signal<number | null>(null);
  protected readonly pagina = signal(0);
  protected readonly cerca = signal('');
  protected readonly da = signal('');
  protected readonly a = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() { void this.carica(0); }

  protected pagine(): number { return Math.max(1, Math.ceil((this.totale() ?? 0) / 50)); }
  protected q2(v: number | string): string { return (Math.round(toNumber(v) * 100) / 100).toLocaleString('it-IT', { maximumFractionDigits: 2 }); }
  protected scrivi(e: Event, campo: 'cerca' | 'da' | 'a'): void {
    const v = (e.target as HTMLInputElement).value;
    (campo === 'cerca' ? this.cerca : campo === 'da' ? this.da : this.a).set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.carica(0), 350);
  }
  private args(da: number, quanti: number) {
    return { p_sede: this.sede.sedeId() ?? '', p_cerca: this.cerca().trim() || null, p_cod_da: this.da().trim() || null, p_cod_a: this.a().trim() || null, p_da: da, p_quanti: quanti };
  }
  protected async carica(pagina = 0): Promise<void> {
    this.pagina.set(pagina);
    try {
      const r = await this.supabase.rpc('articoli_non_inventariati', this.args(pagina * 50, 50));
      this.righe.set(r);
      this.totale.set(r.length ? toNumber(r[0].totale) : 0);
    } catch (e) { this.avvisi.errore(e); }
  }
  /** Toglie l'articolo dall'elenco della sede (database/61, stesse protezioni della scheda articolo). */
  protected async togli(r: Riga): Promise<void> {
    const nome = this.sede.sede()?.nome ?? 'questa sede';
    if (!confirm(`Eliminare ${r.codice} dall'elenco di ${nome}?\n\nLe altre sedi che lo hanno lo tengono. Se non è di nessun'altra sede e non ha movimenti, viene cancellato del tutto. Con giacenza nella sede o trasferimento in arrivo è bloccato.`)) return;
    try {
      const esito = await this.supabase.rpc('togli_articolo_da_sede', { p_articolo: r.id, p_sede: this.sede.sedeId() ?? '' });
      this.avvisi.mostra(esito === 'cancellato' ? `${r.codice} cancellato: non era di nessun'altra sede` : `${r.codice} eliminato dall'elenco di ${nome}`);
      await this.carica(this.pagina());
    } catch (e) { this.avvisi.errore(e); }
  }
  protected async excel(): Promise<void> {
    this.avvisi.mostra("Preparo l'Excel degli articoli non inventariati…");
    try {
      const r = await this.supabase.rpc('articoli_non_inventariati', this.args(0, 20000));
      const nome = (this.sede.sede()?.nome ?? 'Sede').replace(/\s+/g, '_');
      tabellaExcel(`${nome}_NonInventariati`, 'Non inventariati',
        [['Codice art.', 'Descrizione', 'Barcode', 'Giacenza', 'Costo'] as Cella[]].concat(r.map(x => [x.codice, x.descrizione, x.barcode ?? '', toNumber(x.giacenza), toNumber(x.costo_netto)] as Cella[])));
    } catch (e) { this.avvisi.errore(e); }
  }
}
