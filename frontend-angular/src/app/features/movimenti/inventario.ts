import { ChangeDetectionStrategy, Component, HostListener, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MovimentoDaSalvare, RigaDaSalvare } from '../../core/models/database.types';
import { toNumber } from '../../core/models/database.types';
import { AuthService } from '../../core/services/auth.service';
import { ErroreDatabase, ErroreServer, SupabaseService } from '../../core/services/supabase.service';
import { leggiBarcodeAnno } from '../../shared/barcode';
import { messaggioSparoFallito, suonoErrore, TEMPO_RICERCA } from '../../shared/sparo-fallito';
import { dataIt, leggiNumero } from '../../shared/formato';
import { tabellaExcel, type Cella } from '../../shared/excel';
import { salvaPerStampa } from '../../shared/intestazioni';
import { articoloDaRicerca, type ArticoloRiga } from '../../shared/righe-movimento';
import { campoBozza, type ConfigBozza } from '../../core/services/bozza.service';
import { SchedaBase } from '../../shared/scheda-movimento';
import { MovimentiService } from './movimenti.service';

/** Pezzi contati di un articolo in un anno di acquisto. */
interface Contato { articolo: ArticoloRiga; anno: number; contati: number; pos: number }
type NonSparato = { id: string; codice: string; descrizione: string; barcode: string | null; costo_netto: number | string; giacenza: number | string; attivo: boolean };
/** Non sparati (tutto il magazzino): a zero (predefinito), lasciati come sono, o "modifica" = si scrivono i pezzi. */
type Scelta = 'azzera' | 'lascia' | 'modifica';
/** Finestra "Etichetta da rifare" (11/12/2026, come il prototipo): articolo con barcode mancante, doppio, sbagliato o già rigenerato,
 *  oppure cercato a mano. `motivo` = perché ristampare (si salva), `intro` = frase davanti al motivo nella finestra. */
interface FinestraEtichetta { articolo: ArticoloRiga; motivo: string; intro: string; anno: number; pezzi: number }
/** Barcode dei cartellini degli anni (pagina /inventario/cartellini-anni): "ANNO" + quattro cifre. */
const CARTELLINO = /^ANNO(\d{4})$/i;

/**
 * Inventario per anno (come prototipo/riallineamento.html; database/31 e 38, 27/11/2026).
 * Il primo inventario SOSTITUISCE le quantità venute dal vecchio gestionale:
 *  - si spara l'articolo = un pezzo dell'anno in corso; se l'etichetta è di un anno vecchio, subito dopo il cartellino dell'anno
 *    (ANNO2022): i pezzi dell'ultimo sparo passano a quell'anno;
 *  - si conta per articolo E anno; in corso = Provvisorio (quantita 0, quantita_contata, anno_acquisto della riga): la giacenza non cambia;
 *  - "Tutto il magazzino": i non sparati vanno a zero alla conferma (restano attivi), salvo quelli lasciati;
 *  - la conferma la fa il database (conferma_inventario): giacenza di ogni articolo = contati anno per anno; solo amministratore
 *    o responsabile magazzino. La pagina non calcola giacenze: mostra solo un'anteprima dei conteggi.
 */
@Component({
  selector: 'app-inventario',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './inventario.html',
  styleUrl: './inventario.css'
})
export class Inventario extends SchedaBase {
  private readonly mov = inject(MovimentiService);
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(AuthService);
  protected readonly dataIt = dataIt;
  protected readonly annoOggi = new Date().getFullYear();

  protected readonly statoSalvato = signal<string | null>(null);
  protected readonly dataInv = signal(this.oggi);
  protected readonly ambito = signal<'' | 'tutto' | 'parte'>('');
  /** regole dell'inventario (tasto "Come si fa l'inventario" sopra Tutto il magazzino / Solo una parte): chiuse all'apertura */
  protected readonly regoleAperte = signal(false);
  protected readonly note = signal('');
  protected readonly contati = signal<Contato[]>([]);
  protected readonly scelte = signal<Map<string, Scelta>>(new Map());
  /** inventario confermato: cosa è successo ai non sparati e giacenza di prima per articolo */
  protected readonly fatti = signal<{ codice: string; descrizione: string; azione: string; prima: number }[]>([]);
  private readonly prime = new Map<string, number>();
  /** ultimo sparo: chiave "articolo|anno" e pezzi (il cartellino dell'anno vale per questi) */
  protected readonly ultimo = signal<string | null>(null);
  protected readonly ultimoN = signal(0);
  protected readonly ultimoTesto = signal('');
  protected readonly quanti = signal(1);
  protected readonly trovati = signal<ArticoloRiga[]>([]);
  protected readonly attivo = signal(0);
  protected readonly ns = signal<NonSparato[]>([]);
  protected readonly nsTotale = signal(0);
  // ---------- Articoli non inventariati finora (database/67, 11/12/2026) ----------
  protected readonly ni = signal<NonSparato[]>([]);
  protected readonly niTotale = signal<number | null>(null);
  protected readonly niPagina = signal(0);
  protected readonly niCerca = signal('');
  protected readonly niDa = signal('');
  protected readonly niA = signal('');
  protected niPagine(): number { return Math.max(1, Math.ceil((this.niTotale() ?? 0) / 50)); }
  protected readonly nsPagina = signal(0);
  /** (10/12/2026) non sparati disattivati con giacenza (alla conferma vanno a zero come gli altri: si devono vedere) */
  protected readonly nsDisattivati = signal(0);
  /** (10/12/2026) etichette da ristampare: articolo id → motivo. Salvate nella colonna "etichette" delle righe contate,
   *  restano anche dopo la conferma (database/64): si ristampano durante il conteggio o a fine inventario. */
  protected readonly ristampa = signal<Map<string, string>>(new Map());
  /** cosa non va nel barcode degli articoli contati (barcode_problemi, database/64) */
  protected readonly problemi = signal<Map<string, string>>(new Map());
  /** nuovo inventario con un altro già in corso nella sede: si continua quello (database/64, un solo inventario per sede) */
  protected readonly giaAperto = signal<{ id: number; data: string; motivo: string } | null>(null);
  /** finestra "Etichetta da rifare": anno e quantità si scelgono qui (non si aggiunge più 1 pezzo in silenzio all'anno in corso) */
  protected readonly finestra = signal<FinestraEtichetta | null>(null);
  protected readonly anniScelta = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i);
  /** pezzi già contati in questo inventario dell'articolo della finestra, uno per anno */
  protected readonly giaContati = computed(() => {
    const f = this.finestra();
    return f ? this.contati().filter(c => c.articolo.id === f.articolo.id).sort((x, y) => y.anno - x.anno) : [];
  });
  protected readonly daRistampare = computed(() => [...new Set(this.contati().map(c => c.articolo.id))].filter(id => this.ristampa().has(id)));
  /** barcode letto dalla pistola che è su più articoli: al primo Invio non si conta, si sceglie dalla lista */
  private sceltaDoppio = '';
  private pos = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly confermato = computed(() => this.statoSalvato() === 'Definitivo');
  protected readonly annullato = computed(() => this.statoSalvato() === 'Annullato');
  /** (11/12/2026, database/69) solo gli amministratori riaprono un inventario "Solo una parte" confermato, per modificarlo */
  protected readonly riapribile = computed(() => this.confermato() && this.ambito() === 'parte' && this.auth.amministratore());
  protected readonly inCorso = computed(() => !this.confermato() && !this.annullato());
  protected readonly ordinati = computed(() => this.contati().slice().sort((a, b) => b.pos - a.pos));
  protected readonly pezzi = computed(() => this.contati().reduce((t, c) => t + c.contati, 0));
  protected readonly nArticoli = computed(() => new Set(this.contati().map(c => c.articolo.id)).size);
  protected readonly perAnno = computed(() => {
    const m = new Map<number, number>();
    this.contati().forEach(c => m.set(c.anno, (m.get(c.anno) ?? 0) + c.contati));
    return [...m].sort((x, y) => y[0] - x[0]);
  });
  protected readonly ultimoContato = computed(() => this.contati().find(c => this.chiave(c) === this.ultimo()) ?? null);
  protected readonly lasciati = computed(() => [...this.scelte().entries()].filter(([, s]) => s === 'lascia').map(([id]) => id));
  protected readonly statoMostrato = computed(() => (this.confermato() ? 'Confermato' : this.annullato() ? 'Annullato' : 'In corso'));

  constructor() {
    super();
    this.modifiche.imposta(false);
    void this.avvia().then(() => this.partiBozza());
  }

  protected toNum = toNumber;
  protected chiave(c: { articolo: ArticoloRiga; anno: number }): string { return `${c.articolo.id}|${c.anno}`; }
  protected nsPagine(): number { return Math.max(1, Math.ceil(this.nsTotale() / 50)); }
  protected q2(v: number): string { return (Math.round(v * 100) / 100).toLocaleString('it-IT', { maximumFractionDigits: 2 }); }
  /** giacenza nel gestionale di un articolo: quella di oggi (in corso) o quella di prima della conferma */
  private prima(a: ArticoloRiga): number { return this.confermato() ? this.prime.get(a.id) ?? 0 : a.giacenza ?? 0; }

  /** Copia di sicurezza sul computer dei pezzi sparati e non ancora salvati (BozzaService, 11/12/2026). */
  protected override configBozza(): ConfigBozza {
    return {
      campi: {
        dataInv: campoBozza(this.dataInv), ambito: campoBozza(this.ambito), note: campoBozza(this.note), contati: campoBozza(this.contati),
        // le Map non passano da JSON: si copiano come elenco di coppie
        scelte: { leggi: () => [...this.scelte()], scrivi: v => this.scelte.set(new Map(Array.isArray(v) ? v as [string, Scelta][] : [])) },
        ristampa: { leggi: () => [...this.ristampa()], scrivi: v => this.ristampa.set(new Map(Array.isArray(v) ? v as [string, string][] : [])) }
      },
      attiva: () => this.inCorso() && !this.giaAperto() && (this.nuovo ? !!this.ambito() : true),
      descrivi: d => `${Array.isArray(d['contati']) ? d['contati'].length : 0} righe contate`,
      dopoRipristino: () => { this.pos = Math.max(this.pos, ...this.contati().map(c => c.pos)); this.modifiche.imposta(true); },
      versione: () => this.versione
    };
  }

  private async avvia(): Promise<void> {
    try {
      if (this.nuovo) {
        this.statoSalvato.set(null);
        this.caricamento.set(true);   // finché non si sa se c'è già un inventario in corso
        // un solo inventario in corso per sede (database/64): se c'è già si continua quello
        const { data, error } = await this.supabase.client.from('movimenti').select('id, data_movimento, motivo')
          .eq('tipo', 'riallineamento').eq('stato', 'Provvisorio').eq('sede_id', this.sedeId).order('id').limit(1);
        if (error) throw new ErroreDatabase(error);
        const x = data?.[0];
        if (x) { this.giaAperto.set({ id: x.id, data: x.data_movimento, motivo: x.motivo ?? 'Tutto il magazzino' }); return; }
        this.modifiche.imposta(true);
        return;
      }
      const letto = await this.mov.leggi(this.id()!, this.sedeId);
      if (!letto || letto.mov.tipo !== 'riallineamento') { this.errore.set(`Inventario #${this.id()} non trovato`); return; }
      const m = letto.mov;
      this.versione = m.modificato_il;
      this.statoSalvato.set(m.stato);
      this.dataInv.set(m.data_movimento);
      this.ambito.set(m.motivo === 'Solo una parte' ? 'parte' : 'tutto');
      this.note.set(m.causale ?? '');
      const annoMov = m.anno_acquisto ?? +m.data_movimento.slice(0, 4);
      const confermato = m.stato === 'Definitivo';
      const lista: Contato[] = [], scelte = new Map<string, Scelta>(), ristampa = new Map<string, string>(), fatti: { codice: string; descrizione: string; azione: string; prima: number }[] = [];
      const aggiungi = (a: ArticoloRiga, anno: number, n: number): void => {
        const c = lista.find(x => x.articolo.id === a.id && x.anno === anno);
        if (c) c.contati = Math.round((c.contati + n) * 100) / 100; else lista.push({ articolo: a, anno, contati: n, pos: ++this.pos });
      };
      letto.righe.forEach(r => {
        const a = r.articolo;
        if (!a) return;
        // confermato: le righe senza "contati" tolgono la giacenza di prima (dal 08/12/2026 una per anno, anche positive per
        // riportare a zero un anno negativo); le righe con i contati li mettono con il loro anno
        if (confermato && r.quantitaContata == null) this.prime.set(a.id, (this.prime.get(a.id) ?? 0) - r.sped);
        if (r.quantitaContata != null && r.etichette > 0) ristampa.set(a.id, 'segnato durante il conteggio');
        if (r.azione) {
          if (r.azione === 'lascia') scelte.set(a.id, 'lascia');
          if (confermato && !fatti.some(f => f.codice === a.codice)) fatti.push({ codice: a.codice, descrizione: a.descrizione, azione: r.azione, prima: 0 });
          return;
        }
        // in corso: quantita_contata con l'anno della riga
        if (confermato) { if (r.quantitaContata != null && r.quantitaContata > 0) aggiungi(a, r.annoRiga ?? annoMov, r.quantitaContata); return; }
        if (r.quantitaContata != null) aggiungi(a, r.annoRiga ?? this.annoOggi, r.quantitaContata);
      });
      fatti.forEach(f => { const id = letto.righe.find(r => r.articolo?.codice === f.codice)?.articolo?.id; f.prima = id ? this.prime.get(id) ?? 0 : 0; });
      this.contati.set(lista);
      this.scelte.set(scelte);
      this.ristampa.set(ristampa);
      this.fatti.set(fatti);
      void this.leggiProblemi([...new Set(lista.map(c => c.articolo.id))]);
      if (this.inCorso()) this.modifiche.imposta(true);   // il menu chiede prima di lasciare un inventario in corso
      // dal menu ⋮ → Modifica (?modifica=1) di un inventario confermato: la riapertura si propone subito
      if (this.query.get('modifica') === '1' && this.confermato()) {
        if (this.riapribile()) setTimeout(() => void this.riapri(), 300);
        else this.avvisi.mostra(this.ambito() === 'tutto' ? 'Un inventario "Tutto il magazzino" confermato non si modifica: se serve, annullalo (se dopo non ci sono altri movimenti) e rifallo.' : 'Solo gli amministratori possono riaprire un inventario confermato.', true);
      }
    } catch (e) {
      this.errore.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.caricamento.set(false);
    }
  }

  /** apre l'inventario già in corso (passando dalla pagina di caricamento: la scheda si rilegge da capo, come dopo il salvataggio) */
  protected apriInCorso(id: number): void {
    void this.router.navigateByUrl('/caricamento', { skipLocationChange: true }).then(() => this.router.navigate(['/inventario', id]));
  }
  protected scegliAmbito(a: 'tutto' | 'parte'): void { if (this.inCorso() && !this.salvataggio()) this.ambito.set(a); }

  // ---------- Conteggio per articolo e anno ----------
  // tieni = true (− / + e numero scritto a mano): a 0 pezzi la riga resta, l'articolo è contato e alla conferma va a zero (08/12/2026)
  private aggiungi(a: ArticoloRiga, anno: number, n: number, tieni = false): string {
    const k = `${a.id}|${anno}`;
    this.contati.update(l => {
      const c = l.find(x => this.chiave(x) === k);
      const resto = l.filter(x => x !== c);
      const tot = Math.max(0, Math.round(((c?.contati ?? 0) + n) * 100) / 100);
      return tot || (tieni && c) ? [...resto, { articolo: c?.articolo ?? a, anno, contati: tot, pos: c?.pos ?? ++this.pos }] : resto;
    });
    return k;
  }
  /** sparo di un articolo: n pezzi sull'anno in corso, o sull'anno scritto nel barcode dell'etichetta (etichette dal 2027) */
  private sparaArticolo(a: ArticoloRiga, n: number, anno = this.annoOggi): void {
    const k = this.aggiungi(a, anno, n);
    this.scelte.update(s => { const m = new Map(s); m.delete(a.id); return m; });
    this.ultimo.set(k); this.ultimoN.set(n);
    this.ultimoTesto.set(anno === this.annoOggi
      ? `Anno in corso. Se l'etichetta è di un altro anno, spara adesso il cartellino dell'anno.`
      : `Sul ${anno}: anno scritto nel barcode dell'etichetta (niente cartellino).`);
  }
  /** cartellino dell'anno: i pezzi dell'ultimo sparo passano a quell'anno */
  private sparaCartellino(anno: number): void {
    if (anno < 2000 || anno > this.annoOggi) { this.avvisi.mostra(`Cartellino non valido: ${anno}`, true); return; }
    const c = this.ultimoContato();
    if (!c || !this.ultimoN()) { this.avvisi.mostra("Prima spara l'articolo, poi il cartellino del suo anno", true); return; }
    if (c.anno === anno) { this.ultimoTesto.set(`È già sul ${anno}.`); return; }
    const n = Math.min(this.ultimoN(), c.contati), da = c.anno;
    this.aggiungi(c.articolo, da, -n);
    this.ultimo.set(this.aggiungi(c.articolo, anno, n));
    this.ultimoTesto.set(`Spostato dal ${da} al ${anno} con il cartellino.`);
    this.avvisi.mostra(`${c.articolo.codice}: ${this.q2(n)} ${n === 1 ? 'pezzo' : 'pezzi'} sul ${anno}`);
  }
  protected passo(c: Contato, d: number): void { this.aggiungi(c.articolo, c.anno, d, true); this.ultimo.set(this.chiave(c)); this.ultimoN.set(0); }
  protected scrivi(c: Contato, e: Event): void { this.aggiungi(c.articolo, c.anno, Math.round(leggiNumero(this.testo(e))) - c.contati, true); this.ultimoN.set(0); }   // pezzi interi (51)
  /** anno cambiato a mano nella riga */
  protected cambiaAnno(c: Contato, e: Event): void {
    const anno = Math.floor(+this.testo(e));
    if (!anno || anno < 2000 || anno > this.annoOggi) { this.avvisi.mostra(`Anno non valido: ${this.testo(e)}`, true); (e.target as HTMLInputElement).value = String(c.anno); return; }
    if (anno === c.anno) return;
    this.aggiungi(c.articolo, c.anno, -c.contati);
    this.ultimo.set(this.aggiungi(c.articolo, anno, c.contati)); this.ultimoN.set(0);
  }
  protected togli(c: Contato): void { this.contati.update(l => l.filter(x => x !== c)); if (this.ultimo() === this.chiave(c)) { this.ultimo.set(null); this.ultimoN.set(0); } }

  protected cerca(e: Event): void {
    const t = this.testo(e).trim();
    this.attivo.set(0);
    this.sceltaDoppio = '';
    clearTimeout(this.timer);
    if (t.length < 2 || CARTELLINO.test(t)) { this.trovati.set([]); return; }
    this.timer = setTimeout(() => void this.leggi(t).catch(() => this.trovati.set([])), 200);
  }
  private async leggi(t: string): Promise<ArticoloRiga[]> {
    const l = (await this.supabase.rpc('cerca_articoli', { p_testo: t, p_sede: this.sedeId, p_fornitore: null, p_solo_fornitore: false, p_sede_altra: null, p_quanti: 30 },
      { ms: TEMPO_RICERCA, cosa: 'la ricerca' })).map(articoloDaRicerca);
    this.trovati.set(l);
    return l;
  }
  protected async tasto(e: KeyboardEvent): Promise<void> {
    const campo = e.target as HTMLInputElement;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.attivo.set(Math.min(this.attivo() + 1, this.trovati().length - 1)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); this.attivo.set(Math.max(this.attivo() - 1, 0)); return; }
    if (e.key === 'Escape') { this.trovati.set([]); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    clearTimeout(this.timer);
    const t = campo.value.trim();
    if (!t) return;
    const pezzi = Math.max(1, Math.round(this.quanti()) || 1);   // "Quanti" al momento dello sparo (lo sparo dopo può già averlo cambiato)
    const m = t.match(CARTELLINO);
    if (m) { this.sparaCartellino(+m[1]); campo.value = ''; this.trovati.set([]); return; }
    let l: ArticoloRiga[];
    try { l = await this.leggi(t); }
    catch (err) { this.sparoFallito(campo, t, err); return; }
    // (10/12/2026) barcode stampato su più articoli: la pistola preme Invio da sola, ma il pezzo NON va al primo della lista:
    // si sceglie quello giusto (frecce + Invio, o clic)
    const stesso = l.filter(x => x.barcode === t);
    if (stesso.length > 1 && this.sceltaDoppio !== t) {
      this.sceltaDoppio = t;
      this.avvisi.mostra(`Il barcode ${t} è su ${stesso.length} articoli (${stesso.map(x => x.codice).join(', ')}): scegli quello giusto con le frecce e Invio, o con un clic`, true);
      return;
    }
    this.sceltaDoppio = '';
    const a = l[this.attivo()] ?? l[0];
    if (!a) { this.avvisi.mostra(await this.nessunArticolo(t), true); return; }
    // etichetta con l'anno nel barcode: il pezzo va subito sul suo anno (database/50)
    const conAnno = leggiBarcodeAnno(t);
    const doppio = stesso.length > 1 ? `barcode doppio (anche ${stesso.filter(x => x.id !== a.id).map(x => x.codice).join(', ')})` : '';
    void this.prendi(a, conAnno && conAnno.anno <= this.annoOggi ? conAnno.anno : this.annoOggi, t, doppio, pezzi);
    campo.value = '';
  }
  /** (12/12/2026) Sparo non riuscito (rete giù, server che non risponde): il pezzo NON è contato. Avviso rosso, suono,
   *  casella vuota (lo sparo dopo non si attacca a questo codice); i pezzi già contati e la copia sul computer restano. */
  private sparoFallito(campo: HTMLInputElement | null, letto: string, e: unknown): void {
    if (campo) campo.value = '';
    else { const c = document.getElementById('spara'); if (c instanceof HTMLInputElement) c.value = ''; }
    this.trovati.set([]);
    this.sceltaDoppio = '';
    this.avvisi.mostra(messaggioSparoFallito(letto, e, 'contato'), true);
    suonoErrore();
  }
  /** Niente trovato: se è un articolo disattivato lo si dice (si conta dalla scheda Non sparati), altrimenti si spiega come cercarlo. */
  private async nessunArticolo(t: string): Promise<string> {
    try {
      const [b, c] = await Promise.all([
        this.supabase.client.from('articoli').select('codice').eq('attivo', false).eq('barcode', t).limit(1),
        this.supabase.client.from('articoli').select('codice').eq('attivo', false).eq('codice', t).limit(1)]);
      const dis = b.data?.[0] ?? c.data?.[0];
      if (dis) return `${dis.codice} è DISATTIVATO: se ha giacenza lo trovi nella scheda "Non sparati", con Modifica scrivi i pezzi contati`;
    } catch { /* si dà il messaggio normale */ }
    return `Nessun articolo con barcode o codice "${t}": cercalo scrivendo codice o descrizione; trovato l'articolo, la spunta 🏷️ ristampa l'etichetta`;
  }
  /** clic su un articolo della lista (dopo un barcode doppio il motivo resta "barcode doppio") */
  protected scegliDaLista(a: ArticoloRiga): void {
    const t = this.sceltaDoppio;
    this.sceltaDoppio = '';
    void this.prendi(a, this.annoOggi, '', t ? `barcode doppio (${t})` : '');
  }
  /** letto = testo sparato o scritto (vuoto = scelto col clic); motivo = perché ristampare l'etichetta (es. barcode doppio).
   *  Articolo da rifare (barcode mancante / doppio / cifra sbagliata, già in ristampa, o cercato a mano): si apre la finestra con anno e quantità. */
  protected async prendi(a: ArticoloRiga, anno = this.annoOggi, letto = '', motivo = '', pezzi = 0): Promise<void> {
    if (!this.ambito()) { this.avvisi.mostra('Scegli prima cosa si conta: tutto il magazzino o solo una parte', true); return; }
    // i pezzi si leggono SUBITO (prima di aspettare il database): lo sparo dopo può già aver cambiato "Quanti"
    const n = pezzi || Math.max(1, Math.round(this.quanti()) || 1);
    this.quanti.set(1);
    this.trovati.set([]);
    const annoNelBarcode = !!letto && leggiBarcodeAnno(letto) !== null;
    // letto con la pistola = uno dei barcode DELLA SEDE dell'articolo (il principale, un altro barcode o quello con l'anno), non il codice scritto a mano
    let conPistola = !!letto && (a.barcode === letto || annoNelBarcode);
    if (letto && !conPistola && letto.toLowerCase() !== a.codice.toLowerCase()) {
      try { conPistola = (await this.supabase.rpc('articoli_per_barcode', { p_barcode: letto, p_sede: this.sedeId }, { ms: TEMPO_RICERCA, cosa: 'la ricerca' })).includes(a.id); }
      catch (err) {
        // senza rete non si sa se è un barcode della sede: il pezzo non si conta (prima diventava "scritto a mano")
        if (err instanceof ErroreServer) { this.sparoFallito(null, letto, err); return; }
        /* altro errore: resta "scritto a mano" */
      }
    }
    // cosa non va nel barcode lo dice il database (barcode_problemi): si legge prima di decidere
    if (!(await this.leggiProblemi([a.id]))) { this.sparoFallito(null, letto || a.codice, this.ultimoErroreProblemi); return; }
    const prob = this.problema(a);
    const anomalia = prob ? (prob === 'manca' ? 'barcode mancante' : prob) : '';
    const giaInRistampa = this.ristampa().has(a.id);
    if ((motivo || anomalia || !conPistola || giaInRistampa) && !(annoNelBarcode && !motivo && !anomalia)) {
      const motivoRistampa = motivo || anomalia || this.ristampa().get(a.id) || 'cercato a mano (etichetta illeggibile?)';
      const barcodeAttuale = a.barcode && !anomalia && !motivo ? `\nBarcode attuale (quello delle etichette nuove): ${a.barcode}` : '';
      this.finestra.set({ articolo: a, motivo: motivoRistampa, anno,
        intro: (giaInRistampa && !anomalia && !motivo ? "Questo articolo è già tra le etichette da ristampare: " : '') + motivoRistampa + barcodeAttuale,
        pezzi: n });
      setTimeout(() => { const q = document.getElementById('mdlQta'); if (q instanceof HTMLInputElement) { q.focus(); q.select(); } });
      return;
    }
    this.sparaArticolo(a, n, anno);
  }

  // ---------- Finestra "Etichetta da rifare" ----------
  protected pezziScelti(f: FinestraEtichetta): number { return Math.max(0, Math.round(f.pezzi) || 0); }   // pezzi interi (51)
  protected finestraAnno(anno: number): void { this.finestra.update(f => (f && anno ? { ...f, anno: Math.round(anno) } : f)); }
  protected finestraPezzi(n: number): void { this.finestra.update(f => (f ? { ...f, pezzi: n } : f)); }
  protected finestraPasso(d: number): void { this.finestra.update(f => (f ? { ...f, pezzi: Math.max(1, this.pezziScelti(f) + d) } : f)); }
  protected finestraChiudi(): void {
    this.finestra.set(null);
    setTimeout(() => document.getElementById('spara')?.focus());
  }
  protected finestraOk(): void {
    const f = this.finestra();
    if (!f) return;
    const pezzi = this.pezziScelti(f);
    if (!(f.anno >= 2000 && f.anno <= this.annoOggi)) { this.avvisi.mostra(`Anno non valido: scrivi un anno da 2000 a ${this.annoOggi}`, true); return; }
    if (pezzi < 1) { this.avvisi.mostra('Scrivi almeno 1 pezzo', true); return; }
    this.segnaRistampa(f.articolo.id, f.motivo, false);
    this.sparaArticolo(f.articolo, pezzi, f.anno);
    this.avvisi.mostra(`${f.articolo.codice}: ${this.q2(pezzi)} ${pezzi === 1 ? 'pezzo' : 'pezzi'} sul ${f.anno} (etichette da ristampare)`);
    this.finestraChiudi();
    if (this.tab() === 'noninv') void this.caricaNonInventariati(this.niPagina());
  }
  /** Invio conferma e Esc annulla, finché la finestra è aperta (il campo della pistola intanto non riceve niente) */
  @HostListener('document:keydown', ['$event'])
  protected tastoFinestra(e: KeyboardEvent): void {
    if (!this.finestra()) return;
    if (e.key === 'Escape') { e.preventDefault(); this.finestraChiudi(); }
    if (e.key === 'Enter') { e.preventDefault(); this.finestraOk(); }
  }

  // ---------- Barcode da sistemare ed etichette da ristampare (10/12/2026) ----------
  /** Rilegge dal database cosa non va nel barcode di questi articoli (quelli senza problemi escono dalla lista). */
  private ultimoErroreProblemi: unknown = null;
  /** false = non riuscito per la rete (il chiamante decide cosa dire); gli altri errori si mostrano come prima. */
  private async leggiProblemi(ids: string[]): Promise<boolean> {
    try {
      for (let i = 0; i < ids.length; i += 500) {
        const parte = ids.slice(i, i + 500);
        const r = await this.supabase.rpc('barcode_problemi', { p_articoli: parte, p_sede: this.sedeId }, { ms: TEMPO_RICERCA, cosa: 'la ricerca' });
        this.problemi.update(m => { const n = new Map(m); parte.forEach(id => n.delete(id)); r.forEach(x => n.set(x.articolo_id, x.problema)); return n; });
      }
      return true;
    } catch (e) {
      if (e instanceof ErroreServer) { this.ultimoErroreProblemi = e; return false; }
      this.avvisi.errore(e);
      return true;
    }
  }
  protected problema(a: ArticoloRiga): string | null { return this.problemi().get(a.id) ?? (a.barcode ? null : 'manca'); }
  /** barcode che non si stampa o che la pistola confonde: prima di ristampare va creato quello nuovo (la cifra sbagliata si stampa in Code 128) */
  private daCreare(a: ArticoloRiga): boolean { const p = this.problema(a); return !!p && !p.startsWith('cifra'); }
  /** spunta 🏷️ (sovrascrivi = false: non cambia il motivo se l'articolo è già spuntato) */
  private segnaRistampa(id: string, motivo: string, sovrascrivi = true): void {
    this.ristampa.update(m => { if (!sovrascrivi && m.has(id)) return m; const n = new Map(m); n.set(id, motivo); return n; });
  }
  protected spuntaRistampa(id: string, e: Event): void {
    if ((e.target as HTMLInputElement).checked) this.segnaRistampa(id, 'scelto a mano');
    else this.ristampa.update(m => { const n = new Map(m); n.delete(id); return n; });
  }
  /** 🔧 Crea / Cambia barcode (crea_barcode, database/55: serie 200, mai doppio), poi l'etichetta va ristampata */
  protected async creaBarcode(c: Contato): Promise<void> {
    const a = c.articolo, prob = this.problema(a) ?? 'barcode da sistemare', vecchio = a.barcode;
    if (!confirm(`${a.codice}: ${prob === 'manca' ? 'barcode mancante' : prob}.\n\nCreo un barcode nuovo (serie 200)?${vecchio ? `\nLe etichette con il vecchio barcode ${vecchio} non andranno più: vanno ristampate.` : ''}`)) return;
    try {
      const nuovo = await this.supabase.rpc('crea_barcode', { p_articolo: a.id, p_barcode: null, p_motivo: `Inventario${this.id() ? ' #' + this.id() : ''} di ${this.nomeSede}: ${prob}`, p_sede: this.sedeId });
      this.contati.update(l => l.map(x => (x.articolo.id === a.id ? { ...x, articolo: { ...x.articolo, barcode: nuovo } } : x)));
      this.segnaRistampa(a.id, `barcode nuovo ${nuovo}`);
      // anche gli altri articoli contati che avevano lo stesso vecchio barcode possono essere a posto adesso
      await this.leggiProblemi(this.contati().filter(x => x.articolo.id === a.id || (!!vecchio && x.articolo.barcode === vecchio)).map(x => x.articolo.id));
      this.avvisi.mostra(`${a.codice}: barcode nuovo ${nuovo}. Spuntato 🏷️ per ristampare l'etichetta.`);
    } catch (e) { this.avvisi.errore(e); }
  }
  /** 🏷️ Ristampa etichette degli articoli spuntati: una per pezzo contato, con l'anno della riga. In un'altra scheda del browser,
   *  così l'inventario resta aperto (le spunte si salvano con "Salva" o "Conferma"; dopo la conferma restano nel database). */
  protected ristampaEtichette(): void {
    const ids = new Set(this.daRistampare());
    const righe = this.contati().filter(c => ids.has(c.articolo.id) && c.contati > 0)
      .sort((x, y) => x.articolo.codice.localeCompare(y.articolo.codice) || y.anno - x.anno);
    if (!righe.length) { this.avvisi.mostra('Spunta 🏷️ accanto agli articoli contati di cui vuoi ristampare le etichette (una per pezzo contato)'); return; }
    const senza = [...new Map(righe.filter(c => this.daCreare(c.articolo)).map(c => [c.articolo.id, c.articolo])).values()];
    if (senza.length) { this.avvisi.mostra(`Prima crea il barcode nuovo (🔧) di: ${senza.map(a => `${a.codice} – ${this.problema(a)}`).join('; ')}`, true); return; }
    salvaPerStampa('etichette', {
      titolo: this.id() ? `Inventario #${this.id()}` : 'Nuovo inventario', ritorno: this.router.url,
      righe: righe.map(c => ({ art: { codice: c.articolo.codice, descr: c.articolo.descrizione, barcode: c.articolo.barcode ?? '', costo: c.articolo.costo, prezzo: c.articolo.prezzo },
        n: Math.max(1, Math.round(c.contati)), anno: c.anno }))
    });
    window.open(this.router.serializeUrl(this.router.createUrlTree(['/etichette'], { queryParams: { da: 'sessione' } })), '_blank');
  }

  // ---------- Non sparati (solo tutto il magazzino) ----------
  protected async caricaNonSparati(pagina = 0): Promise<void> {
    this.nsPagina.set(pagina);
    try {
      const r = await this.supabase.rpc('inventario_non_sparati', { p_sede: this.sedeId, p_contati: [...new Set(this.contati().map(c => c.articolo.id))], p_da: pagina * 50, p_quanti: 50 });
      this.ns.set(r);
      this.nsTotale.set(r.length ? toNumber(r[0].totale) : 0);
      this.nsDisattivati.set(r.length ? toNumber(r[0].totale_disattivati) : 0);
    } catch (e) { this.avvisi.errore(e); }
  }
  protected apriTab(t: string): void {
    this.tab.set(t);
    if (t === 'nonsparati' && this.inCorso()) void this.caricaNonSparati(0);
    if (t === 'noninv') void this.caricaNonInventariati(0);
  }
  /** Articoli dell'elenco della sede che nessun inventario confermato ha contato e che non sono tra i contati di questa pagina. */
  protected async caricaNonInventariati(pagina = 0): Promise<void> {
    this.niPagina.set(pagina);
    try {
      const r = await this.supabase.rpc('articoli_non_inventariati', { p_sede: this.sedeId, p_contati: [...new Set(this.contati().map(c => c.articolo.id))],
        p_cerca: this.niCerca().trim() || null, p_cod_da: this.niDa().trim() || null, p_cod_a: this.niA().trim() || null, p_da: pagina * 50, p_quanti: 50 });
      this.ni.set(r.map(x => ({ ...x, attivo: true })));
      this.niTotale.set(r.length ? toNumber(r[0].totale) : 0);
    } catch (e) { this.avvisi.errore(e); }
  }
  protected cercaNi(e: Event, campo: 'cerca' | 'da' | 'a'): void {
    const v = this.testo(e);
    (campo === 'cerca' ? this.niCerca : campo === 'da' ? this.niDa : this.niA).set(v);
    clearTimeout(this.timerNi);
    this.timerNi = setTimeout(() => void this.caricaNonInventariati(0), 350);
  }
  private timerNi: ReturnType<typeof setTimeout> | undefined;
  /** "Conta" su una riga: si apre la finestra con anno e quantità, come per un articolo cercato a mano. */
  protected contaNi(n: NonSparato): void {
    const a: ArticoloRiga = { id: n.id, codice: n.codice, descrizione: n.descrizione, barcode: n.barcode, fornitore_id: null, costo: toNumber(n.costo_netto), prezzo: 0, iva: 22,
      anno: null, unita: null, giacenza: toNumber(n.giacenza), giacenzaAltra: null, altroFornitore: false };
    void this.prendi(a, this.annoOggi, '', '', 1);
  }
  protected async excelNonInventariati(): Promise<void> {
    this.avvisi.mostra("Preparo l'Excel degli articoli non inventariati…");
    try {
      const r = await this.supabase.rpc('articoli_non_inventariati', { p_sede: this.sedeId, p_contati: [...new Set(this.contati().map(c => c.articolo.id))],
        p_cerca: this.niCerca().trim() || null, p_cod_da: this.niDa().trim() || null, p_cod_a: this.niA().trim() || null, p_da: 0, p_quanti: 20000 });
      const righe: Cella[][] = r.map(x => [x.codice, x.descrizione, x.barcode ?? '', toNumber(x.giacenza), toNumber(x.costo_netto)]);
      tabellaExcel(this.nomeFile(`NonInventariati_${this.oggi}`), 'Non inventariati', [['Codice art.', 'Descrizione', 'Barcode', 'Giacenza', 'Costo'] as Cella[]].concat(righe));
    } catch (e) { this.avvisi.errore(e); }
  }
  protected scelta(id: string): Scelta { return this.scelte().get(id) ?? 'azzera'; }
  protected scegli(n: NonSparato, s: Scelta): void { this.scelte.update(m => { const x = new Map(m); if (s === 'azzera') x.delete(n.id); else x.set(n.id, s); return x; }); }
  protected modificaNs(n: NonSparato, e: Event): void {
    const pezzi = Math.round(leggiNumero(this.testo(e)));   // pezzi interi (51)
    if (!pezzi) return;
    const a: ArticoloRiga = { id: n.id, codice: n.codice, descrizione: n.descrizione, barcode: n.barcode, fornitore_id: null, costo: toNumber(n.costo_netto), prezzo: 0, iva: 22,
      anno: null, unita: null, giacenza: toNumber(n.giacenza), giacenzaAltra: null, altroFornitore: false };
    this.sparaArticolo(a, pezzi);
    this.avvisi.mostra(`${a.codice}: ${this.q2(pezzi)} contati sul ${this.annoOggi} (aggiunto tra i contati)`);
    void this.caricaNonSparati(this.nsPagina());
  }
  /** A zero / Lascia tutti i non sparati (anche quelli delle altre pagine). */
  protected async tutti(s: 'azzera' | 'lascia'): Promise<void> {
    if (s === 'azzera') { this.scelte.update(m => new Map([...m].filter(([, v]) => v !== 'lascia' && v !== 'modifica'))); return; }
    const r = await this.supabase.rpc('inventario_non_sparati', { p_sede: this.sedeId, p_contati: [...new Set(this.contati().map(c => c.articolo.id))], p_da: 0, p_quanti: 20000 });
    this.scelte.update(m => { const n = new Map(m); r.forEach(x => n.set(x.id, 'lascia')); return n; });
  }

  // ---------- Salvataggio e conferma ----------
  private datiMov(): MovimentoDaSalvare {
    return { tipo: 'riallineamento', stato: 'Provvisorio', sede_id: this.sedeId, data_movimento: this.oggi, anno_acquisto: this.annoOggi,
      motivo: this.ambito() === 'parte' ? 'Solo una parte' : 'Tutto il magazzino',
      causale: this.note().trim() || `Inventario ${this.ambito() === 'parte' ? 'di una parte' : 'di tutto il magazzino'} di ${this.nomeSede}`, spese: 0 };
  }
  /** righe in corso: pezzi contati per articolo e anno (la giacenza non cambia) e i non sparati da lasciare */
  private righeInCorso(): RigaDaSalvare[] {
    const contatiId = new Set(this.contati().map(c => c.articolo.id));
    return this.contati().map((c): RigaDaSalvare => ({ articolo_id: c.articolo.id, quantita: 0, quantita_contata: c.contati, anno_acquisto: c.anno, prezzo: c.articolo.costo || 0,
      etichette: this.ristampa().has(c.articolo.id) ? Math.max(1, Math.round(c.contati)) : 0 }))   // etichette da ristampare (database/64)
      .concat(this.lasciati().filter(id => !contatiId.has(id)).map(id => ({ articolo_id: id, quantita: 0, azione: 'lascia' as const, prezzo: 0, etichette: 0 })));
  }
  private controlla(): boolean {
    if (!this.ambito()) { this.avvisi.mostra('Scegli prima cosa si conta: tutto il magazzino o solo una parte', true); return false; }
    if (!this.contati().length) { this.avvisi.mostra('Non hai ancora contato nessun articolo', true); return false; }
    return true;
  }
  protected salvaInCorso(): void {
    if (!this.controlla()) return;
    void this.conSalvataggio(async () => {
      const id = await this.mov.salva(this.id(), this.datiMov(), this.righeInCorso(), this.versione);
      this.avvisi.mostra('Inventario salvato: puoi continuare a contare quando vuoi');
      this.dopoSalvataggio('/inventario', id, false, '/inventario');
    });
  }
  /** Conferma: prima si salvano i conteggi, poi il database sostituisce la giacenza con i contati anno per anno. */
  protected async conferma(): Promise<void> {
    if (!this.controlla()) return;
    // quanti non sparati e quanti disattivati (database/64): la finestra dice esattamente cosa va a zero
    let ns = '';
    if (this.ambito() === 'tutto') {
      try {
        const contatiId = new Set(this.contati().map(c => c.articolo.id));
        const r = await this.supabase.rpc('inventario_non_sparati', { p_sede: this.sedeId, p_contati: [...contatiId], p_da: 0, p_quanti: 1 });
        const tot = r.length ? toNumber(r[0].totale) : 0, dis = r.length ? toNumber(r[0].totale_disattivati) : 0;
        const lasc = this.lasciati().filter(id => !contatiId.has(id)).length;
        ns = `\n• ${Math.max(0, tot - lasc)} articoli non sparati vanno A ZERO` + (dis ? ` (tra i non sparati ${dis} sono DISATTIVATI: guardali nella scheda "Non sparati")` : '') +
          `\n• ${lasc} ${lasc === 1 ? "non sparato resta com'è" : 'non sparati restano come sono'}`;
      } catch (e) { this.avvisi.errore(e); return; }
    }
    const nRist = this.daRistampare().length;
    if (!confirm(`Confermare l'inventario di ${this.nomeSede}?\n\n• ${this.nArticoli()} articoli contati (${this.q2(this.pezzi())} pezzi): la giacenza diventa esattamente quella contata, anno per anno` +
      (this.ambito() === 'tutto' ? ns : '\n• gli articoli non sparati restano come sono') +
      (nRist ? `\n• ${nRist} articoli con le etichette da ristampare (🏷️ Ristampa etichette, anche dopo la conferma)` : '') +
      '\n\nDopo la conferma la giacenza cambia davvero.')) return;
    void this.conSalvataggio(async () => {
      const id = await this.mov.salva(this.id(), this.datiMov(), this.righeInCorso(), this.versione);
      const r = await this.mov.confermaInventario(id);
      const dis = r.disattivati_azzerati ?? [];
      this.avvisi.mostra(`Inventario confermato: ${r.contati} articoli contati${r.azzerati ? `, ${r.azzerati} non sparati a zero` : ''}${dis.length ? ` (di cui ${dis.length} disattivati: ${dis.slice(0, 5).join(', ')}${dis.length > 5 ? '…' : ''})` : ''}${r.lasciati ? `, ${r.lasciati} lasciati` : ''}`);
      this.dopoSalvataggio('/inventario', id, false, '/inventario');
    });
  }
  /** Riapre l'inventario (database/69): torna in corso con i suoi pezzi contati e la giacenza torna a quella di PRIMA finché non lo si riconferma. */
  protected riapri(): void {
    if (!confirm(`Riaprire l'inventario #${this.id()} di ${this.nomeSede} per modificarlo?\n\n• I pezzi contati restano, puoi cambiare quantità, anni e articoli.\n• La giacenza degli articoli di questo inventario TORNA a quella di prima, finché non lo riconfermi.\n• Finché è aperto, ${this.nomeSede} non può fare carichi, trasferimenti e vendite.\n• Se dopo ci sono già altri movimenti di questi articoli, il database non lo permette.`)) return;
    void this.conSalvataggio(async () => {
      await this.supabase.rpc('riapri_inventario', { p_id: this.id()! });
      this.avvisi.mostra('Inventario riaperto: ora puoi modificarlo');
      this.apriInCorso(this.id()!);
    });
  }
  protected annullaInventario(): void {
    if (!confirm('Annullare questo inventario? I conteggi restano registrati ma la giacenza non cambia.')) return;
    void this.conSalvataggio(async () => {
      await this.mov.annulla(this.id()!);
      this.avvisi.mostra('Inventario annullato');
      this.dopoSalvataggio('/inventario', this.id()!, false, '/inventario');
    });
  }
  protected chiudi(): void { this.esciDaModifica(); void this.router.navigateByUrl('/inventario'); }

  // ---------- Excel (colonne chieste dall'utente: Codice art., Descrizione, Quantità, Costo, Totale, Anno di acquisto) ----------
  private static readonly INTESTAZIONE_EXCEL: Cella[] = ['Codice art.', 'Descrizione', 'Quantità', 'Costo', 'Totale', 'Anno'];
  private rigaExcel(codice: string, descrizione: string, q: number, costo: number, anno: number): Cella[] {
    return [codice, descrizione, q, costo, Math.round(q * costo * 100) / 100, anno];
  }
  private nomeFile(parte: string): string { return `${this.nomeSede.replace(/\s+/g, '_')}_${parte}`; }

  /** Giacenza attuale della sede (com'è adesso nel gestionale), per anno di acquisto (giacenza_per_anno nel database). */
  protected async excelGiacenza(): Promise<void> {
    this.avvisi.mostra("Preparo l'Excel della giacenza…");
    try {
      const r = await this.supabase.rpcTutte('giacenza_per_anno', { p_sede: this.sedeId });
      if (!r.length) { this.avvisi.mostra('In questa sede non ci sono articoli con giacenza'); return; }
      tabellaExcel(this.nomeFile(`Giacenza_${this.oggi}`), 'Giacenza', [Inventario.INTESTAZIONE_EXCEL]
        .concat(r.map(x => this.rigaExcel(x.codice, x.descrizione, toNumber(x.quantita), toNumber(x.costo), x.anno))));
    } catch (e) { this.avvisi.errore(e); }
  }
  /** Il nuovo inventario: i contati con il loro anno e, per "tutto il magazzino" in corso, i non sparati lasciati (con i loro anni). */
  protected async excelInventario(): Promise<void> {
    const contati = this.contati().filter(c => c.contati);
    const lasciati = this.ambito() === 'tutto' && this.inCorso() ? new Set(this.lasciati()) : new Set<string>();
    if (!contati.length && !lasciati.size) { this.avvisi.mostra('Non ci sono ancora articoli contati'); return; }
    this.avvisi.mostra("Preparo l'Excel dell'inventario…");
    try {
      const righe = contati.map(c => this.rigaExcel(c.articolo.codice, c.articolo.descrizione, c.contati, c.articolo.costo || 0, c.anno));
      if (lasciati.size) {
        (await this.supabase.rpcTutte('giacenza_per_anno', { p_sede: this.sedeId }))
          .filter(x => lasciati.has(x.articolo_id))
          .forEach(x => righe.push(this.rigaExcel(x.codice, x.descrizione, toNumber(x.quantita), toNumber(x.costo), x.anno)));
      }
      righe.sort((x, y) => String(x[0]).localeCompare(String(y[0])) || +x[5] - +y[5]);
      tabellaExcel(this.nomeFile(`Inventario_${this.id() ? '#' + this.id() : 'nuovo'}`), 'Inventario', [Inventario.INTESTAZIONE_EXCEL].concat(righe));
    } catch (e) { this.avvisi.errore(e); }
  }

  /** Stampa delle differenze: una riga per articolo con gli anni contati, la giacenza nel gestionale e la differenza. */
  protected stampa(): void {
    const perArt = new Map<string, { a: ArticoloRiga; anni: Contato[]; tot: number }>();
    this.contati().forEach(c => { const x = perArt.get(c.articolo.id) ?? { a: c.articolo, anni: [], tot: 0 }; x.anni.push(c); x.tot += c.contati; perArt.set(c.articolo.id, x); });
    const lista = [...perArt.values()].sort((x, y) => x.a.codice.localeCompare(y.a.codice));
    if (!lista.length) { this.avvisi.mostra('Non ci sono articoli contati da stampare'); return; }
    salvaPerStampa('stampa', {
      titolo: 'Inventario – differenze', sede: this.nomeSede,
      info: ([['Data', dataIt(this.dataInv())], ['Stato', this.statoMostrato()], ['Ambito', this.ambito() === 'parte' ? 'Solo una parte' : 'Tutto il magazzino']] as [string, string][])
        .concat(this.id() ? [['Numero', String(this.id())]] : []),
      destinatario: [],
      colonne: [{ k: 'cod', t: 'Codice', cod: true }, { k: 'descr', t: 'Descrizione' }, { k: 'anni', t: 'Anni' }, { k: 'prima', t: 'Gestionale', num: true }, { k: 'contati', t: 'Contati', num: true }, { k: 'diff', t: 'Differenza', num: true }],
      righe: lista.map(x => { const d = x.tot - this.prima(x.a); return { cod: x.a.codice, descr: x.a.descrizione, anni: x.anni.sort((p, q) => q.anno - p.anno).map(c => `${c.anno}: ${this.q2(c.contati)}`).join(' · '), prima: this.q2(this.prima(x.a)), contati: this.q2(x.tot), diff: (d > 0 ? '+' : '') + this.q2(d) }; }),
      totali: [['Articoli contati', String(lista.length)], ['Pezzi contati', this.q2(this.pezzi())]],
      ritorno: this.router.url
    });
    void this.router.navigate(['/stampa']);
  }
}
