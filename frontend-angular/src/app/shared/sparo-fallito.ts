import { ErroreServer } from '../core/services/supabase.service';

/**
 * Pistola senza collegamento (12/12/2026): in Angular ogni sparo cerca l'articolo nel database (cerca_articoli),
 * quindi se la rete cade lo sparo NON entra. Va detto subito e forte (avviso rosso + suono), e la casella si svuota,
 * così lo sparo dopo non si attacca al codice vecchio ("codice1codice2").
 */

/** Tempo massimo di una ricerca della pistola: oltre si considera la rete giù (i salvataggi aspettano di più, 30 s). */
export const TEMPO_RICERCA = 10000;

/** Messaggio per lo sparo non riuscito: senza rete uno chiaro, altrimenti l'errore del database. */
export function messaggioSparoFallito(letto: string, e: unknown, verbo: 'contato' | 'aggiunto'): string {
  const codice = letto ? `il codice "${letto}"` : 'questo codice';
  if (e instanceof ErroreServer) return `Senza collegamento: ${codice} non è stato ${verbo}, rispara quando torna la rete`;
  return `Ricerca non riuscita: ${codice} non è stato ${verbo} (${e instanceof Error ? e.message : String(e)})`;
}

// Suono d'errore come quello dell'inventario del prototipo: tre "bzz" bassi, al volume più alto che il browser permette.
let audio: AudioContext | null = null;
let uscita: DynamicsCompressorNode | null = null;
export function suonoErrore(): void {
  // conta i suoni (le prove automatiche controllano che sia suonato anche dove l'audio non c'è)
  const g = globalThis as { __suoniErrore?: number };
  g.__suoniErrore = (g.__suoniErrore ?? 0) + 1;
  try {
    if (!audio) {
      audio = new AudioContext();
      uscita = audio.createDynamicsCompressor();
      uscita.threshold.value = -30; uscita.knee.value = 0; uscita.ratio.value = 12;
      uscita.attack.value = 0.001; uscita.release.value = 0.1;
      const finale = audio.createGain();
      finale.gain.value = 2.5;
      uscita.connect(finale).connect(audio.destination);
    }
    if (audio.state === 'suspended') void audio.resume();
    for (const [freq, inizio, durata] of [[300, 0, 0.28], [300, 0.36, 0.28], [220, 0.72, 0.5]]) {
      const osc = audio.createOscillator(), vol = audio.createGain();
      const t = audio.currentTime + inizio;
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      vol.gain.setValueAtTime(0.9, t);
      vol.gain.exponentialRampToValueAtTime(0.01, t + durata);
      if (uscita) osc.connect(vol).connect(uscita);
      osc.start(t);
      osc.stop(t + durata);
    }
  } catch { /* niente audio (browser senza Web Audio): resta l'avviso rosso */ }
}
