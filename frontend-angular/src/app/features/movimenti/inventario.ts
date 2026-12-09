import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MovimentoDaSalvare, RigaDaSalvare } from '../../core/models/database.types';
import { toNumber } from '../../core/models/database.types';
import { SupabaseService } from '../../core/services/supabase.service';
import { leggiBarcodeAnno } from '../../shared/barcode';
import { dataIt, leggiNumero } from '../../shared/formato';
import { tabellaExcel, type Cella } from '../../shared/excel';
import { salvaPerStampa } from '../../shared/intestazioni';
import { articoloDaRicerca, type ArticoloRiga } from '../../shared/righe-movimento';
import { SchedaBase } from '../../shared/scheda-movimento';
import { MovimentiService } from './movimenti.service';

/** Pezzi contati di un articolo in un anno di acquisto. */
interface Contato { articolo: ArticoloRiga; anno: number; contati: number; pos: number }
type NonSparato = { id: string; codice: string; descrizione: string; barcode: string | null; costo_netto: number | string; giacenza: number | string };
/** Non sparati (tutto il magazzino): a zero (predefinito), lasciati come sono, o "modifica" = si scrivono i pezzi. */
type Scelta = 'azzera' | 'lascia' | 'modifica';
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
  protected readonly nsPagina = signal(0);
  private pos = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly confermato = computed(() => this.statoSalvato() === 'Definitivo');
  protected readonly annullato = computed(() => this.statoSalvato() === 'Annullato');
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
    void this.avvia();
  }

  protected toNum = toNumber;
  protected chiave(c: { articolo: ArticoloRiga; anno: number }): string { return `${c.articolo.id}|${c.anno}`; }
  protected nsPagine(): number { return Math.max(1, Math.ceil(this.nsTotale() / 50)); }
  protected q2(v: number): string { return (Math.round(v * 100) / 100).toLocaleString('it-IT', { maximumFractionDigits: 2 }); }
  /** giacenza nel gestionale di un articolo: quella di oggi (in corso) o quella di prima della conferma */
  private prima(a: ArticoloRiga): number { return this.confermato() ? this.prime.get(a.id) ?? 0 : a.giacenza ?? 0; }

  private async avvia(): Promise<void> {
    try {
      if (this.nuovo) { this.statoSalvato.set(null); this.modifiche.imposta(true); return; }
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
      const lista: Contato[] = [], scelte = new Map<string, Scelta>(), fatti: { codice: string; descrizione: string; azione: string; prima: number }[] = [];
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
      this.fatti.set(fatti);
      if (this.inCorso()) this.modifiche.imposta(true);   // il menu chiede prima di lasciare un inventario in corso
    } catch (e) {
      this.errore.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.caricamento.set(false);
    }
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
    clearTimeout(this.timer);
    if (t.length < 2 || CARTELLINO.test(t)) { this.trovati.set([]); return; }
    this.timer = setTimeout(() => void this.leggi(t), 200);
  }
  private async leggi(t: string): Promise<ArticoloRiga[]> {
    const l = (await this.supabase.rpc('cerca_articoli', { p_testo: t, p_sede: this.sedeId, p_fornitore: null, p_solo_fornitore: false, p_sede_altra: null, p_quanti: 30 })).map(articoloDaRicerca);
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
    const m = t.match(CARTELLINO);
    if (m) { this.sparaCartellino(+m[1]); campo.value = ''; this.trovati.set([]); return; }
    const l = await this.leggi(t);
    const a = l[this.attivo()] ?? l[0];
    if (!a) { this.avvisi.mostra(`Nessun articolo con codice o barcode "${t}"`, true); return; }
    // etichetta con l'anno nel barcode: il pezzo va subito sul suo anno (database/50)
    const conAnno = leggiBarcodeAnno(t);
    this.prendi(a, conAnno && conAnno.anno <= this.annoOggi ? conAnno.anno : this.annoOggi);
    campo.value = '';
  }
  protected prendi(a: ArticoloRiga, anno = this.annoOggi): void {
    if (!this.ambito()) { this.avvisi.mostra('Scegli prima cosa si conta: tutto il magazzino o solo una parte', true); return; }
    this.sparaArticolo(a, Math.max(1, Math.round(this.quanti()) || 1), anno);
    this.quanti.set(1);
    this.trovati.set([]);
  }

  // ---------- Non sparati (solo tutto il magazzino) ----------
  protected async caricaNonSparati(pagina = 0): Promise<void> {
    this.nsPagina.set(pagina);
    try {
      const r = await this.supabase.rpc('inventario_non_sparati', { p_sede: this.sedeId, p_contati: [...new Set(this.contati().map(c => c.articolo.id))], p_da: pagina * 50, p_quanti: 50 });
      this.ns.set(r);
      this.nsTotale.set(r.length ? toNumber(r[0].totale) : 0);
    } catch (e) { this.avvisi.errore(e); }
  }
  protected apriTab(t: string): void { this.tab.set(t); if (t === 'nonsparati' && this.inCorso()) void this.caricaNonSparati(0); }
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
    return this.contati().map((c): RigaDaSalvare => ({ articolo_id: c.articolo.id, quantita: 0, quantita_contata: c.contati, anno_acquisto: c.anno, prezzo: c.articolo.costo || 0, etichette: 0 }))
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
  protected conferma(): void {
    if (!this.controlla()) return;
    const lasc = this.lasciati().length;
    if (!confirm(`Confermare l'inventario di ${this.nomeSede}?\n\n• ${this.nArticoli()} articoli contati (${this.q2(this.pezzi())} pezzi): la giacenza diventa esattamente quella contata, anno per anno` +
      (this.ambito() === 'tutto' ? `\n• gli articoli con giacenza NON sparati vanno A ZERO (${lasc} restano come sono perché segnati "Lascia")` : '\n• gli articoli non sparati restano come sono') +
      '\n\nDopo la conferma la giacenza cambia davvero.')) return;
    void this.conSalvataggio(async () => {
      const id = await this.mov.salva(this.id(), this.datiMov(), this.righeInCorso(), this.versione);
      const r = await this.mov.confermaInventario(id);
      this.avvisi.mostra(`Inventario confermato: ${r.contati} articoli contati${r.azzerati ? `, ${r.azzerati} non sparati a zero` : ''}${r.lasciati ? `, ${r.lasciati} lasciati` : ''}`);
      this.dopoSalvataggio('/inventario', id, false, '/inventario');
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
