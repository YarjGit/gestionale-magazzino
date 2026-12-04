import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { DashboardSede, MovimentoAperto } from '../../core/models/database.types';
import { toNumber } from '../../core/models/database.types';
import { SedeService } from '../../core/services/sede.service';
import { ErroreDatabase, SupabaseService } from '../../core/services/supabase.service';
import { dataIt, euro } from '../../shared/formato';
import { percorsoMovimento } from '../../shared/percorsi-movimenti';
import { MovimentiService } from '../movimenti/movimenti.service';

/** Tipo di inevaso: da mandare alle filiali (noi siamo il fornitore), da ricevere da un'altra sede, da ricevere da un fornitore esterno. */
type TipoInev = 'mandare' | 'sede' | 'forn';
/** Un articolo inevaso nella lista della Dashboard. */
interface ArtInevaso { tipo: TipoInev; nome: string; ordineId: number; prot: string; data: string; codice: string; descrizione: string; ordinata: number; residuo: number;
  link: (string | number)[]; query: Record<string, string | number> }
/** Un ordine con articoli inevasi (riquadro con il tasto Apri). */
interface OrdineInevaso { chiave: string; tipo: TipoInev; nome: string; prot: string; data: string; articoli: number; pezzi: number;
  link: (string | number)[]; query: Record<string, string | number> }
/** Una consegna arrivata dal fornitore (carico Definitivo o Evaso) e gli articoli che contiene. */
interface Consegna { id: number; arts: Set<string>; testo: string }
/** Ordine di una filiale che aspetta articoli di una consegna. */
interface OrdineConsegna { id: number; prot: string; da: string; data: string; filiale: string; arts: string[]; pezzi: number }
const TIPI_INEV: Record<TipoInev, string> = { mandare: 'Da mandare a', sede: 'Da ricevere da', forn: 'Da ricevere da' };

/**
 * Dashboard della sede (prototipo/dashboard.html): merce in arrivo da confermare, ordini delle filiali da preparare,
 * nostri ordini da caricare (fornitori e sedi), ordini con articoli inevasi e lista di tutti gli inevasi filtrabile per fornitore/filiale
 * e per tipo (database/39), movimenti da finire, articoli sottoscorta. Tutto calcolato dal database (dashboard_sede e viste degli inevasi).
 */
@Component({
  selector: 'app-dashboard',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css'
})
export class Dashboard {
  protected readonly sede = inject(SedeService);
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);
  private readonly mov = inject(MovimentiService);
  protected readonly dati = signal<DashboardSede | null>(null);
  protected readonly errore = signal<string | null>(null);
  protected readonly selezionato = signal<number | null>(null);
  protected readonly dataIt = dataIt;
  protected readonly euro = euro;
  protected readonly toNumber = toNumber;
  protected readonly TIPI_INEV = TIPI_INEV;

  /** tutti gli articoli inevasi (null = in lettura) */
  protected readonly inevasi = signal<ArtInevaso[] | null>(null);
  protected readonly filtroNome = signal('');
  protected readonly filtroTipo = signal<TipoInev | ''>('');
  protected readonly nomiInevasi = computed(() => [...new Set((this.inevasi() ?? []).map(x => x.nome))].sort((a, b) => a.localeCompare(b)));
  protected readonly inevasiVisti = computed(() => (this.inevasi() ?? [])
    .filter(x => (!this.filtroNome() || x.nome === this.filtroNome()) && (!this.filtroTipo() || x.tipo === this.filtroTipo()))
    .sort((a, b) => a.nome.localeCompare(b.nome) || a.data.localeCompare(b.data)));
  protected readonly ordiniInevasi = computed(() => {
    const m = new Map<string, OrdineInevaso>();
    (this.inevasi() ?? []).forEach(x => {
      const k = x.tipo + '|' + x.ordineId;
      const o = m.get(k) ?? { chiave: k, tipo: x.tipo, nome: x.nome, prot: x.prot, data: x.data, articoli: 0, pezzi: 0, link: x.link, query: x.query };
      o.articoli++; o.pezzi += x.residuo;
      m.set(k, o);
    });
    return [...m.values()].sort((a, b) => a.data.localeCompare(b.data));
  });

  /** Esamina consegna: ultimi 10 carichi dai fornitori → ordini delle filiali (già preparati, con inevasi) che aspettano quegli articoli */
  protected readonly consegne = signal<Consegna[]>([]);
  protected readonly consegnaTesto = signal('');
  protected readonly ordiniConsegna = signal<OrdineConsegna[] | null>(null);
  protected readonly consegnaErrore = signal<string | null>(null);

  /** dal più recente al più vecchio (a parità di data prima il numero più alto) */
  protected readonly arriviOrdinati = computed(() => [...(this.dati()?.arrivi ?? [])]
    .sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id));
  protected readonly inArrivoOrdinati = computed(() => [...(this.dati()?.in_arrivo ?? [])]
    .sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id));

  protected readonly statistiche = computed(() => {
    const d = this.dati();
    if (!d) return [['Ordini in arrivo', '…'], ['Movimenti aperti', '…'], ['Valore da evadere', '…'], ['Articoli sottoscorta', '…']];
    return [['Ordini in arrivo', String(d.in_arrivo.length)], ['Movimenti aperti', String(d.aperti.length)],
      ['Valore da evadere', euro(d.aperti.reduce((s, m) => s + toNumber(m.totale), 0))], ['Articoli sottoscorta', String(d.sotto_scorta)]];
  });
  /** una sede che non riceve ordini (es. un negozio) non vede la sezione */
  protected readonly conRicevuti = computed(() => {
    const d = this.dati();
    return !d || d.ricevuti.length > 0 || (d.inevasi?.articoli ?? 0) > 0;
  });

  constructor() {
    void this.carica();
  }

  private async carica(): Promise<void> {
    try {
      this.dati.set(await this.supabase.rpc('dashboard_sede', { p_sede: this.sede.sedeId() ?? '' }));
    } catch (e) {
      this.errore.set(e instanceof Error ? e.message : String(e));
    }
    void this.caricaInevasi();
    void this.caricaConsegne();
  }

  private async caricaConsegne(): Promise<void> {
    try {
      const { data, error } = await this.supabase.client.from('movimenti')
        .select('id, data_movimento, data_documento, fornitori(ragione_sociale), movimenti_righe(articolo_id)')
        .eq('tipo', 'carico_fornitore').eq('sede_id', this.sede.sedeId() ?? '').in('stato', ['Definitivo', 'Evaso'])
        .order('data_movimento', { ascending: false }).order('id', { ascending: false }).limit(10);
      if (error) throw new ErroreDatabase(error);
      this.consegne.set((data ?? []).map(c => {
        const arts = new Set(c.movimenti_righe.map(r => r.articolo_id));
        return { id: c.id, arts, testo: `${dataIt(c.data_documento ?? c.data_movimento)}: ${c.fornitori?.ragione_sociale ?? 'senza fornitore'} (${arts.size} articoli) · #${c.id}` };
      }));
    } catch (e) {
      this.consegnaErrore.set(e instanceof Error ? e.message : String(e));
    }
  }

  /** Si sceglie una consegna: dal database gli inevasi veri (ordini Evasi) e si tengono quelli con articoli della consegna. */
  protected async scegliConsegna(testo: string): Promise<void> {
    this.consegnaTesto.set(testo);
    const c = this.consegne().find(x => x.testo === testo);
    if (!c) { this.ordiniConsegna.set(null); return; }
    this.ordiniConsegna.set(null);
    try {
      const evasi = await this.supabase.rpc('inevasi_dettaglio', { p_sede_fornitrice: this.sede.sedeId() ?? '', p_ordine: null, p_righe: null, p_richiedente: null, p_solo_evasi: true });
      if (this.consegnaTesto() !== testo) return;
      const m = new Map<number, OrdineConsegna>();
      evasi.filter(r => c.arts.has(r.articolo_id) && toNumber(r.residuo) > 0).forEach(r => {
        const o = m.get(r.ordine_id) ?? { id: r.ordine_id, prot: r.protocollo ?? '#' + r.ordine_id, da: r.nome_richiedente, data: r.data_ordine, filiale: r.sede_richiedente, arts: [], pezzi: 0 };
        o.arts.push(r.codice); o.pezzi += toNumber(r.residuo);
        m.set(r.ordine_id, o);
      });
      this.ordiniConsegna.set([...m.values()].sort((a, b) => a.data.localeCompare(b.data)));
    } catch (e) {
      this.ordiniConsegna.set([]);
      this.consegnaErrore.set(e instanceof Error ? e.message : String(e));
    }
  }
  protected valore(e: Event): string { return (e.target as HTMLInputElement).value; }

  /** Inevasi di tre tipi (come il prototipo): da mandare alle filiali, da ricevere dalle sedi, da ricevere dai fornitori. */
  private async caricaInevasi(): Promise<void> {
    const s = this.sede.sedeId() ?? '';
    try {
      const [mandare, attesa, forn] = await Promise.all([
        this.supabase.rpc('inevasi_dettaglio', { p_sede_fornitrice: s, p_ordine: null, p_righe: null, p_richiedente: null, p_solo_evasi: true }),
        this.supabase.rpc('inevasi_in_attesa', { p_sede: s }),
        this.mov.inevasiFornitori(s)
      ]);
      const l: ArtInevaso[] = [];
      mandare.forEach(r => l.push({ tipo: 'mandare', nome: r.nome_richiedente, ordineId: r.ordine_id, prot: r.protocollo ?? '#' + r.ordine_id, data: r.data_ordine,
        codice: r.codice, descrizione: r.descrizione, ordinata: toNumber(r.ordinata), residuo: toNumber(r.residuo),
        link: ['/trasferimenti/inevasi'], query: { filiale: r.sede_richiedente, ordine: r.ordine_id } }));
      // ordini già preparati (Evasi) a cui manca ancora qualcosa: quelli non ancora preparati sono tra "Ordini da caricare"
      attesa.filter(r => r.stato_ordine === 'Evaso').forEach(r => l.push({ tipo: 'sede', nome: r.sede, ordineId: r.ordine_id, prot: '#' + r.ordine_id, data: r.data_ordine,
        codice: r.codice, descrizione: r.descrizione, ordinata: toNumber(r.ordinata), residuo: toNumber(r.residuo),
        link: ['/trasferimenti/inevasi'], query: { vista: 'attesa', ordine: r.ordine_id } }));
      forn.forEach(r => l.push({ tipo: 'forn', nome: r.fornitore ?? '', ordineId: r.ordine_id, prot: r.protocollo ?? '#' + r.ordine_id, data: r.data_ordine,
        codice: r.codice, descrizione: r.descrizione, ordinata: r.ordinata, residuo: r.residuo,
        link: ['/trasferimenti/inevasi'], query: { vista: 'fornitori', ordine: r.ordine_id } }));
      this.inevasi.set(l);
    } catch (e) {
      this.inevasi.set([]);
      this.errore.set(e instanceof Error ? e.message : String(e));
    }
  }
  protected testo(e: Event): string { return (e.target as HTMLSelectElement).value; }
  protected scegliTipo(e: Event): void { const v = this.testo(e); this.filtroTipo.set(v === 'mandare' || v === 'sede' || v === 'forn' ? v : ''); }

  protected q(v: number | string): string { return (Math.round(toNumber(v) * 100) / 100).toLocaleString('it-IT'); }
  protected apriMovimento(m: MovimentoAperto): void {
    const p = percorsoMovimento(m.in_arrivo ? 'trasferimento_ricevuto' : m.tipo, m.id);
    if (p) void this.router.navigate(p);
  }
  protected vai(p: (string | number)[], query?: Record<string, string | number>): void { void this.router.navigate(p, { queryParams: query }); }
  protected esamina(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    this.selezionato.set(v === '' ? null : Number(v));
    setTimeout(() => document.querySelector('.card.selected')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
}
