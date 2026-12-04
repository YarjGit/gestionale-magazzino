import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { DashboardSede, InevasoDettaglio, MovimentoAperto } from '../../core/models/database.types';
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
/** Una consegna arrivata dal fornitore (carico Definitivo o Evaso): articoli e pezzi arrivati, testo per la ricerca. */
interface Consegna { id: number; data: string; forn: string; bolla: string; arrivati: Map<string, number>; nAttesi: number; testo: string }
/** Riga inevasa (ordine già preparato di una filiale) di un articolo arrivato con la consegna scelta. */
interface RigaConsegna { rigaId: number; ordineId: number; prot: string; dataOrdine: string; codice: string; descrizione: string;
  arrivati: number; giacenza: number; residuo: number }
/** Le righe di una filiale, da spuntare per preparare il trasferimento. */
interface FilialeConsegna { id: string; nome: string; righe: RigaConsegna[]; pezzi: number }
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
  styleUrl: './dashboard.css',
  // l'elenco delle consegne si chiude cliccando da un'altra parte della pagina
  host: { '(document:click)': 'chiudiElencoFuori($event)' }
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

  /** Esamina consegna (solo Magazzino Centrale): carichi dai fornitori degli ultimi 6 mesi → articoli attesi dalle filiali negli inevasi */
  protected readonly conConsegne = computed(() => this.sede.sedeId() === 'magazzino-centrale');
  protected readonly consegne = signal<Consegna[]>([]);
  protected readonly consegnaCerca = signal('');
  protected readonly elencoAperto = signal(false);
  protected readonly consegnaScelta = signal<Consegna | null>(null);
  protected readonly filialiConsegna = signal<FilialeConsegna[] | null>(null);
  protected readonly spuntate = signal<Set<number>>(new Set());
  protected readonly consegnaErrore = signal<string | null>(null);
  protected readonly consegneTrovate = computed(() => {
    const parole = this.consegnaCerca().toLowerCase().split(/\s+/).filter(Boolean);
    return this.consegne().filter(c => parole.every(p => c.testo.includes(p)))
      .sort((a, b) => (!parole.length ? Number(b.nAttesi > 0) - Number(a.nAttesi > 0) : 0) || b.data.localeCompare(a.data) || b.id - a.id)
      .slice(0, 30);
  });
  protected readonly nConsegneConAttesi = computed(() => this.consegne().filter(c => c.nAttesi > 0).length);
  private evasiConsegna: InevasoDettaglio[] = [];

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
    if (!this.conConsegne()) return;
    const sede = this.sede.sedeId() ?? '';
    try {
      const d = new Date(Date.now() - 183 * 864e5);
      const seiMesiFa = d.toLocaleDateString('sv-SE');
      const [{ data, error }, evasi] = await Promise.all([
        this.supabase.client.from('movimenti')
          .select('id, protocollo, numero_documento, data_movimento, data_documento, fornitori(ragione_sociale), movimenti_righe(articolo_id, quantita, articoli(codice, descrizione))')
          .eq('tipo', 'carico_fornitore').eq('sede_id', sede).in('stato', ['Definitivo', 'Evaso']).gte('data_movimento', seiMesiFa)
          .order('data_movimento', { ascending: false }).order('id', { ascending: false }).limit(500),
        this.supabase.rpc('inevasi_dettaglio', { p_sede_fornitrice: sede, p_ordine: null, p_righe: null, p_richiedente: null, p_solo_evasi: true })
      ]);
      if (error) throw new ErroreDatabase(error);
      this.evasiConsegna = evasi.filter(r => toNumber(r.residuo) > 0);
      const attesi = new Set(this.evasiConsegna.map(r => r.articolo_id));
      this.consegne.set((data ?? []).map(c => {
        const arrivati = new Map<string, number>();
        c.movimenti_righe.forEach(r => arrivati.set(r.articolo_id, (arrivati.get(r.articolo_id) ?? 0) + toNumber(r.quantita)));
        const dataC = c.data_documento ?? c.data_movimento;
        const forn = c.fornitori?.ragione_sociale ?? 'senza fornitore';
        return { id: c.id, data: dataC, forn, bolla: c.numero_documento ?? c.protocollo ?? '', arrivati,
          nAttesi: [...arrivati.keys()].filter(a => attesi.has(a)).length,
          testo: [dataIt(dataC), dataC, forn, c.numero_documento, c.protocollo, '#' + c.id,
            ...c.movimenti_righe.map(r => r.articoli ? r.articoli.codice + ' ' + r.articoli.descrizione : '')].join(' ').toLowerCase() };
      }));
    } catch (e) {
      this.consegnaErrore.set(e instanceof Error ? e.message : String(e));
    }
  }

  /** Scrivendo si torna all'elenco delle consegne trovate. */
  protected cercaConsegna(testo: string): void {
    this.elencoAperto.set(true);
    this.consegnaCerca.set(testo);
    this.consegnaScelta.set(null);
    this.filialiConsegna.set(null);
  }
  protected togliConsegna(): void { this.cercaConsegna(''); this.elencoAperto.set(false); }
  protected chiudiElencoFuori(e: Event): void {
    if (this.elencoAperto() && !(e.target instanceof Element && e.target.closest('[data-consegna-cerca]'))) this.elencoAperto.set(false);
  }

  /** Consegna scelta: gli articoli arrivati che le filiali aspettano negli inevasi, divisi per filiale (giacenza dal database). */
  protected scegliConsegna(c: Consegna): void {
    this.elencoAperto.set(false);
    this.consegnaScelta.set(c);
    this.consegnaCerca.set(`${dataIt(c.data)} ${c.forn}`);
    this.spuntate.set(new Set());
    const m = new Map<string, FilialeConsegna>();
    this.evasiConsegna.filter(r => c.arrivati.has(r.articolo_id)).forEach(r => {
      const f = m.get(r.sede_richiedente) ?? { id: r.sede_richiedente, nome: r.nome_richiedente, righe: [], pezzi: 0 };
      const residuo = toNumber(r.residuo);
      f.righe.push({ rigaId: r.ordine_riga_id, ordineId: r.ordine_id, prot: r.protocollo ?? '#' + r.ordine_id, dataOrdine: r.data_ordine,
        codice: r.codice, descrizione: r.descrizione, arrivati: c.arrivati.get(r.articolo_id) ?? 0, giacenza: toNumber(r.giacenza), residuo });
      f.pezzi += residuo;
      m.set(r.sede_richiedente, f);
    });
    const filiali = [...m.values()].sort((a, b) => a.nome.localeCompare(b.nome));
    filiali.forEach(f => f.righe.sort((a, b) => a.codice.localeCompare(b.codice) || a.dataOrdine.localeCompare(b.dataOrdine)));
    this.filialiConsegna.set(filiali);
  }
  protected spunta(rigaId: number, si: boolean): void {
    const n = new Set(this.spuntate());
    if (si) n.add(rigaId); else n.delete(rigaId);
    this.spuntate.set(n);
  }
  protected spuntaTutti(f: FilialeConsegna, si: boolean): void {
    const n = new Set(this.spuntate());
    f.righe.filter(r => r.giacenza > 0).forEach(r => si ? n.add(r.rigaId) : n.delete(r.rigaId));
    this.spuntate.set(n);
  }
  protected tuttiSpuntati(f: FilialeConsegna): boolean {
    const possibili = f.righe.filter(r => r.giacenza > 0);
    return possibili.length > 0 && possibili.every(r => this.spuntate().has(r.rigaId));
  }
  protected preparaTrasferimento(f: FilialeConsegna): void {
    const scelte = f.righe.filter(r => this.spuntate().has(r.rigaId)).map(r => r.rigaId);
    if (!scelte.length) { this.consegnaErrore.set(`Spunta gli articoli da mandare a ${f.nome}`); return; }
    this.consegnaErrore.set(null);
    void this.router.navigate(['/trasferimento', 'nuovo'], { queryParams: { righe: scelte.join(',') } });
  }
  protected spuntato(e: Event): boolean { return (e.target as HTMLInputElement).checked; }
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
