import { ChangeDetectionStrategy, Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { Articolo, LottoArticolo, MaterialeArticolo, MovimentoArticolo, PrevistoSede, RegistroAttivita } from '../../core/models/database.types';
import { toNumber } from '../../core/models/database.types';
import { ModificheService } from '../../core/services/modifiche.service';
import { SedeService } from '../../core/services/sede.service';
import { AvvisiService } from '../../shared/avvisi.service';
import { MontaggioService } from '../../shared/montaggio';
import { barcodeSvg } from '../../shared/barcode';
import { CercaFornitore } from '../../shared/cerca-fornitore';
import { cent, dataIt, euro, leggiNumero, numero } from '../../shared/formato';
import { Paginatore } from '../../shared/paginatore';
import { percorsoMovimento } from '../../shared/percorsi-movimenti';
import { aiDieciCentesimi, ALIQUOTE_ARTICOLO, arrotondamentoDieci, arrotondamentoEuro, calcola, percIva } from '../../shared/prezzi';
import { FornitoriSedeService, type FornitoreBreve } from '../fornitori/fornitori-sede.service';
import { SchedaArticoloService, type ArticoloScheda } from './scheda-articolo.service';

type Tab = 'dettagli' | 'materiali' | 'componenti' | 'giacenza' | 'altre' | 'movimenti' | 'storico';

/** Valori della scheda mentre si guarda o si modifica (i prezzi si ricalcolano, il database li ricontrolla al salvataggio). */
interface Modulo {
  codice: string;
  descrizione: string;
  barcode: string;
  attivo: boolean;
  unita: string;
  iva: string;
  scorta: number;
  annoListino: string;
  scaffale: string;
  annotazioni: string;
  fornitore: string | null;
  fornitoreDedotto: boolean;
  costoLordo: number;
  sconto: number;
  ricarico: number;
  arrotondamento: number;
  confezione: number;
  imballaggio: number;
  accessorie: number;
  materiali: MaterialeArticolo[];
  /** pezzi da montare (articoli.componenti, database/40): codice, descrizione e costo letti dagli articoli */
  componenti: PezzoScheda[];
}

/** Un pezzo dell'articolo montato nella scheda "Composto da". */
interface PezzoScheda { articolo_id: string; codice: string; descrizione: string; costo: number; quantita: number }
/** Articolo trovato cercando un pezzo. */
interface PezzoTrovato { id: string; codice: string; descrizione: string; costo: number; esatto: boolean }

const UNITA = ['Numero', 'Metri', 'Litri', 'Chili', 'Paia', 'Conf.', 'Dozz.'];
const VUOTO: Modulo = {
  codice: '', descrizione: '', barcode: '', attivo: true, unita: 'Numero', iva: '22', scorta: 0,
  annoListino: String(new Date().getFullYear()), scaffale: '', annotazioni: '', fornitore: null, fornitoreDedotto: false,
  costoLordo: 0, sconto: 0, ricarico: 100, arrotondamento: 0, confezione: 0, imballaggio: 0, accessorie: 0, materiali: [], componenti: []
};

/**
 * Scheda articolo (prototipo/articolo.html): Dettagli con il calcolo del prezzo, Materiali, Composto da (montaggio), Giacenza per anno di acquisto,
 * Giacenza altre sedi, Movimenti, Storico. Si apre in sola lettura; /articoli/nuovo apre un articolo nuovo già in modifica.
 * Prezzo: (costo netto + spese) × (1 + ricarico) = prezzo senza IVA; + IVA; + arrotondamento = prezzo in etichetta (ai 10 centesimi).
 */
@Component({
  selector: 'app-scheda-articolo',
  imports: [CercaFornitore, Paginatore, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './scheda-articolo.html',
  styleUrl: './scheda-articolo.css'
})
export class SchedaArticolo implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dati = inject(SchedaArticoloService);
  private readonly fornitoriSede = inject(FornitoriSedeService);
  private readonly avvisi = inject(AvvisiService);
  private readonly modifiche = inject(ModificheService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly montaggio = inject(MontaggioService);
  protected readonly sede = inject(SedeService);

  protected readonly UNITA = UNITA;
  protected readonly ALIQUOTE = ALIQUOTE_ARTICOLO;
  protected readonly numero = numero;
  protected readonly euro = euro;
  protected readonly dataIt = dataIt;
  protected readonly toNumber = toNumber;
  protected readonly annoCorrente = new Date().getFullYear();

  private readonly codiceRotta = this.route.snapshot.paramMap.get('codice') ?? '';
  protected readonly nuovo = this.route.snapshot.routeConfig?.path === 'articoli/nuovo';

  protected readonly articolo = signal<ArticoloScheda | null>(null);
  protected readonly modulo = signal<Modulo>({ ...VUOTO, materiali: [], componenti: [] });
  private prima: Modulo | null = null;
  protected readonly inModifica = signal(this.nuovo);
  /** Problema del barcode (null = va bene; undefined = non si sa: articolo nuovo o disattivato, o database/55 non eseguito). */
  protected readonly problemaBarcode = signal<string | null | undefined>(undefined);
  protected readonly salvataggio = signal(false);
  protected readonly caricamento = signal(!this.nuovo);
  protected readonly errore = signal<string | null>(null);
  protected readonly tab = signal<Tab>('dettagli');
  protected readonly fornitori = signal<FornitoreBreve[]>([]);

  protected readonly lotti = signal<LottoArticolo[] | null>(null);
  protected readonly previsto = signal<PrevistoSede[] | null>(null);
  protected readonly movimenti = signal<MovimentoArticolo[] | null>(null);
  protected readonly movPagina = signal(0);
  protected readonly movPerPagina = signal(50);
  protected readonly movTotale = signal(0);
  protected readonly storico = signal<RegistroAttivita[] | null>(null);
  protected readonly erroreGiacenza = signal<string | null>(null);

  protected readonly calcolo = computed(() => {
    const m = this.modulo();
    return calcola({ costoLordo: m.costoLordo, sconto: m.sconto, ricarico: m.ricarico, iva: percIva(m.iva), confezione: m.confezione,
      imballaggio: m.imballaggio, accessorie: m.accessorie, arrotondamento: m.arrotondamento });
  });
  protected readonly percIvaScelta = computed(() => percIva(this.modulo().iva));
  protected readonly barcode = computed<SafeHtml>(() => {
    const b = this.modulo().barcode.trim();
    // SVG creato da noi (solo numeri e lettere fisse): sicuro da inserire
    return this.sanitizer.bypassSecurityTrustHtml(b ? barcodeSvg(b, 38) : '');
  });
  protected readonly magazzinoCentrale = computed(() => this.sede.sedeId() === 'magazzino-centrale');
  protected readonly totaleComponenti = computed(() => cent(this.modulo().componenti.reduce((t, c) => t + c.costo * c.quantita, 0)));
  /** ricerca del pezzo (Composto da) */
  protected readonly pezziTrovati = signal<PezzoTrovato[]>([]);
  protected readonly pezzoAttivo = signal(-1);
  private timerPezzo: ReturnType<typeof setTimeout> | undefined;
  private giroPezzo = 0;
  protected readonly totaleMateriali = computed(() => cent(this.modulo().materiali.reduce((t, m) => t + (Number(m.costo) || 0), 0)));
  protected readonly giacenzaSede = computed(() => toNumber(this.previsto()?.find(p => p.sede_id === this.sede.sedeId())?.giacenza));
  protected readonly previstoSede = computed(() => this.previsto()?.find(p => p.sede_id === this.sede.sedeId()) ?? null);
  protected readonly altreSedi = computed(() => (this.previsto() ?? []).filter(p => p.sede_id !== this.sede.sedeId()));
  protected readonly conAltreUscite = computed(() => (this.lotti() ?? []).some(l => toNumber(l.altre_uscite) !== 0));
  protected readonly totaleLotti = computed(() => {
    const l = this.lotti() ?? [];
    const s = (k: keyof LottoArticolo): number => l.reduce((t, x) => t + toNumber(x[k]), 0);
    return { iniziale: s('iniziale'), caricata: s('caricata'), venduta: s('venduta'), altre: s('altre_uscite'), finale: s('finale') };
  });

  constructor() {
    void this.avvia();
  }

  ngOnDestroy(): void {
    this.modifiche.imposta(false);
  }

  private async avvia(): Promise<void> {
    const sede = this.sede.sedeId() ?? '';
    try {
      if (this.nuovo) {
        this.fornitori.set(await this.fornitoriSede.elenco(sede));
        this.modifiche.imposta(true);
        return;
      }
      const a = await this.dati.leggi(this.codiceRotta, this.sede.sedeId());
      if (!a) { this.errore.set(`L'articolo ${this.codiceRotta} non esiste`); return; }
      this.articolo.set(a);
      this.modulo.set(this.daArticolo(a));
      void this.controllaBarcode(a);
      await this.leggiPezzi(a);
      this.fornitori.set(await this.fornitoriSede.elenco(sede, [a.fornitore_id]));
      void this.caricaGiacenze(a.id);
    } catch (e) {
      this.errore.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.caricamento.set(false);
    }
  }

  /** Valori della scheda dall'articolo del database; l'arrotondamento è quello che porta al prezzo in etichetta salvato. */
  private daArticolo(a: ArticoloScheda): Modulo {
    const perc = a.aliquote_iva ? toNumber(a.aliquote_iva.aliquota) : percIva(a.aliquota_iva);
    const codiceIva = ALIQUOTE_ARTICOLO.find(x => x.perc === perc)?.codice ?? '22';
    const m: Modulo = {
      codice: a.codice, descrizione: a.descrizione, barcode: a.barcode ?? '', attivo: a.attivo !== false,
      unita: a.unita_misura ?? 'Numero', iva: codiceIva,
      scorta: a.scorta_minima ?? 0, annoListino: a.anno_listino ? String(a.anno_listino) : '', scaffale: a.scaffale ?? '',
      annotazioni: a.annotazioni ?? '', fornitore: a.fornitore_id, fornitoreDedotto: !!a.fornitore_dedotto,
      costoLordo: cent(toNumber(a.costo_lordo) || toNumber(a.costo_netto)), sconto: toNumber(a.sconto),
      ricarico: a.ricarico == null ? 100 : toNumber(a.ricarico), arrotondamento: 0,
      confezione: toNumber(a.spese_confezione), imballaggio: toNumber(a.spese_imballaggio), accessorie: toNumber(a.spese_accessorie),
      materiali: Array.isArray(a.materiali) ? a.materiali.map(x => ({ ...x })) : [],
      componenti: []   // si completano con leggiPezzi (codice, descrizione e costo dei pezzi)
    };
    const c = calcola({ ...m, iva: perc });
    m.arrotondamento = cent(toNumber(a.prezzo_vendita_ivato) - c.conIva);
    return m;
  }

  /** Pezzi da montare dell'articolo, con codice, descrizione e costo letti dagli articoli. */
  private async leggiPezzi(a: ArticoloScheda): Promise<void> {
    const comp = Array.isArray(a.componenti) ? a.componenti : [];
    const pezzi = await this.dati.pezzi(comp.map(c => c.articolo_id));
    this.imposta('componenti', comp.map(c => {
      const x = pezzi.get(c.articolo_id);
      return { articolo_id: c.articolo_id, quantita: toNumber(c.quantita) || 1, codice: x?.codice ?? c.articolo_id, descrizione: x?.descrizione ?? '', costo: x?.costo ?? 0 };
    }));
  }

  private async caricaGiacenze(id: string): Promise<void> {
    const sede = this.sede.sedeId() ?? '';
    this.erroreGiacenza.set(null);
    try {
      const [lotti, previsto] = await Promise.all([this.dati.lotti(id, sede), this.dati.previsto(id)]);
      this.lotti.set(lotti);
      this.previsto.set(previsto);
      await this.caricaMovimenti();
    } catch (e) {
      this.erroreGiacenza.set(e instanceof Error ? e.message : String(e));
    }
  }

  protected async caricaMovimenti(): Promise<void> {
    const a = this.articolo();
    if (!a) return;
    try {
      const righe = await this.dati.movimenti(a.id, this.sede.sedeId() ?? '', this.movPagina() * this.movPerPagina(), this.movPerPagina());
      this.movimenti.set(righe);
      this.movTotale.set(righe.length ? toNumber(righe[0].totale) : 0);
    } catch (e) {
      this.erroreGiacenza.set(e instanceof Error ? e.message : String(e));
    }
  }

  protected apriTab(t: Tab): void {
    this.tab.set(t);
    const a = this.articolo();
    if (t === 'storico' && a && this.storico() === null) {
      this.dati.storico(a.codice).then(s => this.storico.set(s), (e: unknown) => { this.storico.set([]); this.avvisi.errore(e); });
    }
  }

  protected cambiaPaginaMov(p: number): void { this.movPagina.set(p); void this.caricaMovimenti(); }
  protected cambiaPerPaginaMov(n: number): void { this.movPerPagina.set(n); this.movPagina.set(0); void this.caricaMovimenti(); }

  // ---------- Campi ----------
  protected testo(e: Event): string { return (e.target as HTMLInputElement).value; }
  protected spuntato(e: Event): boolean { return (e.target as HTMLInputElement).checked; }
  protected imposta<K extends keyof Modulo>(k: K, v: Modulo[K]): void { this.modulo.update(m => ({ ...m, [k]: v })); }

  protected scegliFornitore(id: string | null): void {
    this.modulo.update(m => ({ ...m, fornitore: id, fornitoreDedotto: id === m.fornitore ? m.fornitoreDedotto : false }));
  }

  /** Percentuali (sconto, ricarico) come numero semplice: 10, 12,5. */
  protected percento(v: number): string { return (Number(v) || 0).toLocaleString('it-IT', { maximumFractionDigits: 2 }); }

  /**
   * Costo, sconto o ricarico cambiati: il ricarico resta quello (di solito 100) e il prezzo si ricalcola ai 10 centesimi.
   * Il ricarico cambia solo se lo si scrive a mano (deciso con l'utente).
   */
  protected cambiaPrezzo(k: 'costoLordo' | 'sconto' | 'ricarico', e: Event): void {
    const el = e.target as HTMLInputElement;
    let v = k === 'costoLordo' ? cent(leggiNumero(el.value)) : cent(Number(el.value.replace('%', '').replace(',', '.').trim()) || 0);
    if (k === 'sconto') v = Math.min(100, Math.max(0, Number.isFinite(v) ? v : 100));
    // collaudo 06/12/2026: ricarico sotto −100% dava un prezzo negativo; valori "infiniti" (es. 1e400) non hanno senso
    if (k === 'ricarico') v = Number.isFinite(v) ? Math.max(-100, v) : 100;
    if (k === 'costoLordo') v = Number.isFinite(v) ? Math.max(0, v) : 0;
    this.modulo.update(m => ({ ...m, [k]: v }));
    this.arrotondaDieci();
    el.value = k === 'costoLordo' ? numero(v) : this.percento(v);
  }

  protected cambiaIva(codice: string): void {
    this.imposta('iva', codice);
    this.arrotondaDieci();
  }

  private arrotondaDieci(): void {
    this.modulo.update(m => ({ ...m, arrotondamento: 0 }));
    this.imposta('arrotondamento', arrotondamentoDieci(this.calcolo().conIva));
  }

  /** Prezzo finale scritto a mano: anche così va ai 10 centesimi (10,03 → 10,00); la differenza è l'arrotondamento. */
  protected cambiaFinale(e: Event): void {
    const el = e.target as HTMLInputElement;
    const scritto = aiDieciCentesimi(leggiNumero(el.value));
    this.imposta('arrotondamento', cent(scritto - this.calcolo().conIva));
    el.value = numero(this.calcolo().etichetta);
  }

  /** ↑ € : arrotonda all'euro superiore. */
  protected arrotondaEuro(): void {
    this.imposta('arrotondamento', cent(this.modulo().arrotondamento + arrotondamentoEuro(this.calcolo().etichetta)));
  }

  /** 🧮 : ricalcola il ricarico perché il prezzo finale venga senza arrotondamento. */
  protected ricalcolaRicarico(): void {
    const c = this.calcolo(), base = c.costoNetto + c.spese;
    if (base <= 0) { this.avvisi.mostra('Serve il costo per calcolare il ricarico'); return; }
    const ricarico = Math.round((c.etichetta / (1 + this.percIvaScelta() / 100) / base - 1) * 10000) / 100;
    this.imposta('ricarico', ricarico);
    this.imposta('arrotondamento', 0);
    this.imposta('arrotondamento', cent(c.etichetta - this.calcolo().conIva));
  }

  // ---------- Materiali ----------
  protected aggiungiMateriale(): void {
    this.imposta('materiali', [...this.modulo().materiali, { materiale: '', fornitore: '', quantita: 1, info: '', costo: 0 }]);
    setTimeout(() => {
      const campi = document.querySelectorAll<HTMLInputElement>('.in-mat[data-k="materiale"]');
      campi[campi.length - 1]?.focus();
    });
  }

  protected cambiaMateriale(i: number, k: keyof MaterialeArticolo, e: Event): void {
    const el = e.target as HTMLInputElement;
    const lista = this.modulo().materiali.map(x => ({ ...x }));
    const m = lista[i];
    if (k === 'quantita') { m.quantita = Math.max(0, leggiNumero(el.value)); el.value = m.quantita ? this.percento(m.quantita) : ''; }
    else if (k === 'costo') { m.costo = Math.max(0, cent(leggiNumero(el.value))); el.value = m.costo ? numero(m.costo) : ''; }
    else m[k] = el.value.trim();
    this.imposta('materiali', lista);
  }

  protected togliMateriale(i: number): void {
    this.imposta('materiali', this.modulo().materiali.filter((_, j) => j !== i));
  }

  // ---------- Composto da: pezzi da montare (es. calice = nodo in alabastro + coppa) ----------
  protected cambiaQuantitaPezzo(i: number, e: Event): void {
    const el = e.target as HTMLInputElement;
    const q = Math.max(1, Math.round(leggiNumero(el.value)) || 1);   // pezzi per montato sempre interi (database/51)
    this.imposta('componenti', this.modulo().componenti.map((c, j) => (j === i ? { ...c, quantita: q } : c)));
    el.value = this.percento(q);
  }
  protected togliPezzo(i: number): void { this.imposta('componenti', this.modulo().componenti.filter((_, j) => j !== i)); }
  private aggiungiPezzo(p: PezzoTrovato, campo: HTMLInputElement): void {
    if (p.id === this.articolo()?.id) { this.avvisi.mostra('Un articolo non può essere un pezzo di se stesso', true); return; }
    const lista = this.modulo().componenti;
    this.imposta('componenti', lista.some(c => c.articolo_id === p.id)
      ? lista.map(c => (c.articolo_id === p.id ? { ...c, quantita: c.quantita + 1 } : c))
      : [...lista, { articolo_id: p.id, codice: p.codice, descrizione: p.descrizione, costo: p.costo, quantita: 1 }]);
    campo.value = '';
    this.pezziTrovati.set([]); this.pezzoAttivo.set(-1);
  }
  private async cercaPezzi(t: string): Promise<PezzoTrovato[]> {
    const giro = ++this.giroPezzo;
    const l = await this.dati.cercaPezzi(t, this.sede.sedeId() ?? '');
    if (giro === this.giroPezzo) this.pezziTrovati.set(l);
    return l;
  }
  /** Mentre si scrive: suggerimenti con una parte del codice o della descrizione. */
  protected scriviPezzo(e: Event): void {
    const t = this.testo(e).trim();
    clearTimeout(this.timerPezzo);
    this.pezzoAttivo.set(-1);
    if (t.length < 2) { this.pezziTrovati.set([]); return; }
    this.timerPezzo = setTimeout(() => void this.cercaPezzi(t).catch(() => undefined), 200);
  }
  /** Frecce + Invio per scegliere; Invio senza scegliere = codice o barcode esatto (pistola), o l'unico suggerimento. */
  protected async tastoPezzo(e: KeyboardEvent): Promise<void> {
    const campo = e.target as HTMLInputElement;
    const l = this.pezziTrovati();
    if (e.key === 'ArrowDown') { e.preventDefault(); this.pezzoAttivo.set(Math.min(this.pezzoAttivo() + 1, l.length - 1)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); this.pezzoAttivo.set(Math.max(this.pezzoAttivo() - 1, 0)); return; }
    if (e.key === 'Escape') { this.pezziTrovati.set([]); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    clearTimeout(this.timerPezzo);
    if (l[this.pezzoAttivo()]) { this.aggiungiPezzo(l[this.pezzoAttivo()], campo); return; }
    const t = campo.value.trim();
    if (!t) return;
    try {
      const trovati = await this.cercaPezzi(t);
      const esatto = trovati.find(x => x.esatto);
      if (esatto) { this.aggiungiPezzo(esatto, campo); return; }
      if (trovati.length === 1) { this.aggiungiPezzo(trovati[0], campo); return; }
      this.avvisi.mostra(trovati.length ? 'Scegli il pezzo dalla lista (frecce e Invio, o clic)' : `Nessun articolo con codice o barcode "${t}"`, !trovati.length);
    } catch (err) { this.avvisi.errore(err); }
  }
  protected scegliPezzo(p: PezzoTrovato, campo: HTMLInputElement): void { this.aggiungiPezzo(p, campo); }

  /** Monta adesso con i pezzi già in giacenza (es. calici montati "a mente" nel vecchio gestionale): stessa finestra del carico. */
  protected async montaAdesso(): Promise<void> {
    const a = this.articolo();
    if (!a || this.salvataggio()) return;
    this.salvataggio.set(true);
    try {
      const etichette = await this.montaggio.proponi(this.sede.sedeId() ?? '', [], null, 'articolo', a.id);
      if (!etichette) void this.caricaGiacenze(a.id);   // si rilegge la giacenza
    } finally {
      this.salvataggio.set(false);
    }
  }

  // ---------- Modifica / Annulla / Salva ----------
  protected modifica(): void {
    this.prima = { ...this.modulo(), materiali: this.modulo().materiali.map(x => ({ ...x })), componenti: this.modulo().componenti.map(x => ({ ...x })) };
    this.inModifica.set(true);
    this.modifiche.imposta(true);
  }

  protected annulla(): void {
    if (this.nuovo) { this.modifiche.imposta(false); void this.router.navigate(['/articoli']); return; }
    if (this.prima) this.modulo.set(this.prima);
    this.inModifica.set(false);
    this.modifiche.imposta(false);
  }

  protected chiudi(): void { void this.router.navigate(['/articoli']); }
  protected etichetta(): void { void this.router.navigate(['/etichette'], { queryParams: { cod: this.modulo().codice } }); }

  async salva(chiudi: boolean): Promise<void> {
    if (this.salvataggio()) return;   // doppio clic
    const m = this.modulo();
    if (!m.codice.trim()) { this.avvisi.mostra('Il codice è obbligatorio', true); return; }
    if (!m.descrizione.trim()) { this.avvisi.mostra('La descrizione è obbligatoria', true); return; }
    // codice nuovo: niente spazi doppi (nel gestionale attuale "F05/1-4        142" e "F051-4  142" creavano confusione)
    const codice = this.nuovo ? m.codice.trim().replace(/\s+/g, ' ') : m.codice;
    const a = this.articolo();
    const c = this.calcolo();
    const dati: Partial<Articolo> = {
      codice, descrizione: m.descrizione.trim(), attivo: m.attivo, aliquota_iva: m.iva, fornitore_id: m.fornitore,
      costo_lordo: m.costoLordo, sconto: m.sconto, costo_netto: c.costoNetto, prezzo_vendita: c.prezzoVendita, prezzo_vendita_ivato: c.etichetta,
      scorta_minima: Math.max(0, Math.round(m.scorta || 0)), anno_listino: Number(m.annoListino) || null,
      unita_misura: m.unita, scaffale: m.scaffale.trim() || null, annotazioni: m.annotazioni.trim() || null,
      ricarico: m.ricarico, spese_confezione: m.confezione, spese_imballaggio: m.imballaggio, spese_accessorie: m.accessorie,
      arrotondamento: m.arrotondamento, materiali: m.materiali.filter(x => x.materiale || x.fornitore || x.info || x.costo),
      componenti: m.componenti.map(c => ({ articolo_id: c.articolo_id, quantita: c.quantita }))
    };
    // il fornitore scelto a mano non è più "dedotto dal codice"
    if (!a || m.fornitore !== a.fornitore_id) dati.fornitore_dedotto = false;
    this.salvataggio.set(true);
    try {
      // codici quasi uguali e barcode già usati: si chiede prima di salvare (controllo nel database)
      try {
        const simili = await this.dati.simili(this.nuovo ? codice : null, m.barcode || null, a?.id ?? null);
        const avvisi = [
          ...simili.filter(s => s.motivo === 'barcode').map(s => `il barcode ${m.barcode} è già dell'articolo ${s.codice}: con la pistola non si saprebbe quale scegliere`),
          ...(simili.some(s => s.motivo === 'codice') ? [`esiste già un codice quasi uguale: ${simili.filter(s => s.motivo === 'codice').map(s => `"${s.codice}" (${s.descrizione})`).join(', ')}`] : [])
        ];
        if (avvisi.length && !confirm('Attenzione:\n• ' + avvisi.join('\n• ') + '\n\nSalvare lo stesso?')) return;
      } catch {
        /* il controllo non deve bloccare il salvataggio */
      }
      await this.dati.salva(a?.id ?? null, dati, a?.modificato_il ?? null);
      // articolo già salvato senza barcode: lo crea il database (mai doppio); se il file 55 non c'è, resta senza come prima
      if (a && !a.barcode) await this.dati.creaBarcode(a.id, null, null, this.sede.sedeId()).catch(() => null);
      this.avvisi.mostra(`Articolo ${codice} salvato: prezzo in etichetta ${euro(c.etichetta)}`);
      this.modifiche.imposta(false);
      this.inModifica.set(false);
      if (chiudi) void this.router.navigate(['/articoli']);
      else if (this.nuovo || codice !== this.codiceRotta) void this.router.navigate(['/articoli', codice], { replaceUrl: true });
      else {
        const nuovoArt = await this.dati.leggi(codice, this.sede.sedeId());
        if (nuovoArt) await this.mostraArticolo(nuovoArt);
      }
    } catch (e) {
      const t = e instanceof Error ? e.message : String(e);
      this.avvisi.mostra(/duplicate key|23505/.test(t) ? `Esiste già un articolo con il codice ${codice}` : 'Articolo non salvato: ' + t, true);
    } finally {
      this.salvataggio.set(false);
    }
  }

  private async mostraArticolo(a: ArticoloScheda): Promise<void> {
    this.articolo.set(a); this.modulo.set(this.daArticolo(a)); void this.controllaBarcode(a);
    await this.leggiPezzi(a); this.storico.set(null); void this.caricaGiacenze(a.id);
  }

  // ---------- Barcode mancante o che non funziona (database/55-crea-barcode.sql, 09/12/2026) ----------
  // Il database dice cosa non va (manca, spazi, caratteri non stampabili, cifra di controllo, uguale a un altro articolo)
  // e crea un barcode nuovo della serie 200, mai doppio. Le vecchie etichette dei codici uniti non si ricollegano da sole.
  private async controllaBarcode(a: ArticoloScheda): Promise<void> {
    if (a.attivo === false) { this.problemaBarcode.set(undefined); return; }
    try { this.problemaBarcode.set(await this.dati.problemaBarcode(a.barcode ?? null, a.id, this.sede.sedeId())); }
    catch { this.problemaBarcode.set(undefined); }   // funzione non ancora nel database: niente tasti
  }

  protected async creaBarcode(scritto?: string): Promise<void> {
    const a = this.articolo();
    if (!a) return;
    let motivo: string | null = null;
    if (!this.problemaBarcode()) {
      motivo = prompt(`Il barcode ${a.barcode} funziona: se lo cambi, le etichette già attaccate di ${a.codice} non andranno più e vanno ristampate.

Scrivi il motivo:`);
      if (!motivo?.trim()) return;
    } else if (!scritto && !confirm(`Creare un barcode nuovo per ${a.codice}?

Poi ristampa le etichette dei pezzi che ci sono.`)) return;
    try {
      const b = await this.dati.creaBarcode(a.id, scritto ?? null, motivo, this.sede.sedeId());
      this.avvisi.mostra(`Barcode ${b} dato a ${a.codice}: ricordati di ristampare le etichette`);
      const nuovoArt = await this.dati.leggi(a.codice, this.sede.sedeId());
      if (nuovoArt) await this.mostraArticolo(nuovoArt);
    } catch (e) {
      this.avvisi.mostra((e instanceof Error ? e.message : String(e)).replace(/^[A-Z_]+|/, ''), true);
    }
  }

  /** "❌ Elimina da <sede>" (database/61, 10/12/2026): l'articolo esce solo dall'elenco della sede di lavoro; se non è di nessun'altra
   *  sede, senza movimenti e non pezzo di un montato sparisce del tutto. Il database blocca con giacenza o trasferimento in arrivo. */
  protected async eliminaDaSede(): Promise<void> {
    const a = this.articolo(), s = this.sede.sede();
    if (!a || !s) return;
    if (!confirm(`Eliminare ${a.codice} dall'elenco di ${s.nome}?

Le altre sedi che lo hanno lo tengono. Se non è di nessun'altra sede e non ha movimenti, viene cancellato del tutto.`)) return;
    try {
      const esito = await this.dati.eliminaDaSede(a.id, s.id);
      this.avvisi.mostra(esito === 'cancellato' ? `${a.codice} cancellato: non era di nessun'altra sede` : `${a.codice} eliminato dall'elenco di ${s.nome}`);
      void this.router.navigate(['/articoli']);
    } catch (e) {
      this.avvisi.mostra(e instanceof Error ? e.message : String(e), true);
    }
  }

  protected scriviBarcode(): void {
    const b = prompt(`Barcode da dare a ${this.articolo()?.codice ?? ''} (EAN-13 o lettere e numeri senza spazi):`);
    if (b?.trim()) void this.creaBarcode(b.trim());
  }

  // ---------- Movimenti ----------
  protected link(r: MovimentoArticolo): (string | number)[] | null { return percorsoMovimento(r.tipo, r.movimento_id); }
  protected anniLotti(r: MovimentoArticolo): string { return Object.keys(r.lotti ?? {}).join(', '); }
  protected q2(v: number): string { return (Math.round(v * 100) / 100).toLocaleString('it-IT', { maximumFractionDigits: 2 }); }
  protected segnato(v: number): string { return v > 0 ? '+' + this.q2(v) : v < 0 ? '−' + this.q2(-v) : ''; }
  protected oraIt(iso: string): string {
    const d = new Date(iso);
    return `${d.toLocaleDateString('it-IT')} · ${d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
  }
}
