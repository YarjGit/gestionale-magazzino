/**
 * FILE GENERATO DAL DATABASE SUPABASE VERO (schema public) — non modificare a mano.
 * Si rigenera quando cambia il database (generatore di tipi di Supabase).
 * Ultima generazione: 12/12/2026 (dopo il database/73).
 * I controlli in `controllo-tipi.ts` confrontano questo file con i tipi scritti a mano di `database.types.ts`.
 */
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      aliquote_iva: {
        Row: {
          aliquota: number
          applicazione: string | null
          codice: string
          descrizione: string
          id_vecchio: string | null
        }
        ComputedFields: never
        Insert: {
          aliquota?: number
          applicazione?: string | null
          codice: string
          descrizione: string
          id_vecchio?: string | null
        }
        Update: {
          aliquota?: number
          applicazione?: string | null
          codice?: string
          descrizione?: string
          id_vecchio?: string | null
        }
        Relationships: []
      }
      articoli: {
        Row: {
          aliquota_iva: string | null
          anno_listino: number | null
          annotazioni: string | null
          arrotondamento: number
          attivo: boolean
          barcode: string | null
          categoria: string | null
          codice: string
          componenti: NonNullable<Json>
          costo_lordo: number
          costo_netto: number
          creato_il: string
          descrizione: string
          fornitore_dedotto: boolean
          fornitore_id: string | null
          id: string
          id_vecchio: string | null
          materiali: NonNullable<Json>
          modificato_il: string
          numero_interno: number | null
          prezzo_vendita: number
          prezzo_vendita_ivato: number
          ricarico: number | null
          scaffale: string | null
          sconto: number
          scorta_minima: number
          sottocategoria: string | null
          spese_accessorie: number
          spese_confezione: number
          spese_imballaggio: number
          tipologia: string | null
          unita_misura: string | null
        }
        ComputedFields: never
        Insert: {
          aliquota_iva?: string | null
          anno_listino?: number | null
          annotazioni?: string | null
          arrotondamento?: number
          attivo?: boolean
          barcode?: string | null
          categoria?: string | null
          codice: string
          componenti?: NonNullable<Json>
          costo_lordo?: number
          costo_netto?: number
          creato_il?: string
          descrizione: string
          fornitore_dedotto?: boolean
          fornitore_id?: string | null
          id?: string
          id_vecchio?: string | null
          materiali?: NonNullable<Json>
          modificato_il?: string
          numero_interno?: number | null
          prezzo_vendita?: number
          prezzo_vendita_ivato?: number
          ricarico?: number | null
          scaffale?: string | null
          sconto?: number
          scorta_minima?: number
          sottocategoria?: string | null
          spese_accessorie?: number
          spese_confezione?: number
          spese_imballaggio?: number
          tipologia?: string | null
          unita_misura?: string | null
        }
        Update: {
          aliquota_iva?: string | null
          anno_listino?: number | null
          annotazioni?: string | null
          arrotondamento?: number
          attivo?: boolean
          barcode?: string | null
          categoria?: string | null
          codice?: string
          componenti?: NonNullable<Json>
          costo_lordo?: number
          costo_netto?: number
          creato_il?: string
          descrizione?: string
          fornitore_dedotto?: boolean
          fornitore_id?: string | null
          id?: string
          id_vecchio?: string | null
          materiali?: NonNullable<Json>
          modificato_il?: string
          numero_interno?: number | null
          prezzo_vendita?: number
          prezzo_vendita_ivato?: number
          ricarico?: number | null
          scaffale?: string | null
          sconto?: number
          scorta_minima?: number
          sottocategoria?: string | null
          spese_accessorie?: number
          spese_confezione?: number
          spese_imballaggio?: number
          tipologia?: string | null
          unita_misura?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "articoli_aliquota_iva_fkey"
            columns: ["aliquota_iva"]
            isOneToOne: false
            referencedRelation: "aliquote_iva"
            referencedColumns: ["codice"]
          },
          {
            foreignKeyName: "articoli_fornitore_id_fkey"
            columns: ["fornitore_id"]
            isOneToOne: false
            referencedRelation: "fornitori"
            referencedColumns: ["id"]
          },
        ]
      }
      articoli_sedi: {
        Row: {
          articolo_id: string
          creato_il: string
          sede_id: string
        }
        ComputedFields: never
        Insert: {
          articolo_id: string
          creato_il?: string
          sede_id: string
        }
        Update: {
          articolo_id?: string
          creato_il?: string
          sede_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "articoli_sedi_articolo_id_fkey"
            columns: ["articolo_id"]
            isOneToOne: false
            referencedRelation: "articoli"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "articoli_sedi_sede_id_fkey"
            columns: ["sede_id"]
            isOneToOne: false
            referencedRelation: "sedi"
            referencedColumns: ["id"]
          },
        ]
      }
      bak_articoli_fornitori_20261204: {
        Row: {
          codice: string | null
          fornitore_dedotto: boolean | null
          fornitore_id: string | null
          fornitore2_id: string | null
          id: string | null
        }
        ComputedFields: never
        Insert: {
          codice?: string | null
          fornitore_dedotto?: boolean | null
          fornitore_id?: string | null
          fornitore2_id?: string | null
          id?: string | null
        }
        Update: {
          codice?: string | null
          fornitore_dedotto?: boolean | null
          fornitore_id?: string | null
          fornitore2_id?: string | null
          id?: string | null
        }
        Relationships: []
      }
      barcode_per_sede: {
        Row: {
          articolo_id: string
          barcode: string
          creato_il: string
          id: number
          principale: boolean
          sede_id: string
        }
        ComputedFields: never
        Insert: {
          articolo_id: string
          barcode: string
          creato_il?: string
          id?: number
          principale?: boolean
          sede_id: string
        }
        Update: {
          articolo_id?: string
          barcode?: string
          creato_il?: string
          id?: number
          principale?: boolean
          sede_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "barcode_per_sede_articolo_id_fkey"
            columns: ["articolo_id"]
            isOneToOne: false
            referencedRelation: "articoli"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "barcode_per_sede_sede_id_fkey"
            columns: ["sede_id"]
            isOneToOne: false
            referencedRelation: "sedi"
            referencedColumns: ["id"]
          },
        ]
      }
      clienti: {
        Row: {
          cap: string | null
          citta: string | null
          codice: string
          codice_fiscale: string | null
          creato_il: string
          email: string | null
          id: string
          id_vecchio: string | null
          indirizzo: string | null
          nazione: string | null
          nome: string
          partita_iva: string | null
          provincia: string | null
          telefono: string | null
          tipo: string | null
        }
        ComputedFields: never
        Insert: {
          cap?: string | null
          citta?: string | null
          codice: string
          codice_fiscale?: string | null
          creato_il?: string
          email?: string | null
          id?: string
          id_vecchio?: string | null
          indirizzo?: string | null
          nazione?: string | null
          nome: string
          partita_iva?: string | null
          provincia?: string | null
          telefono?: string | null
          tipo?: string | null
        }
        Update: {
          cap?: string | null
          citta?: string | null
          codice?: string
          codice_fiscale?: string | null
          creato_il?: string
          email?: string | null
          id?: string
          id_vecchio?: string | null
          indirizzo?: string | null
          nazione?: string | null
          nome?: string
          partita_iva?: string | null
          provincia?: string | null
          telefono?: string | null
          tipo?: string | null
        }
        Relationships: []
      }
      copia_prezzi_20261125: {
        Row: {
          arrotondamento: number | null
          codice: string | null
          id: string | null
          prezzo_vendita_ivato: number | null
        }
        ComputedFields: never
        Insert: {
          arrotondamento?: number | null
          codice?: string | null
          id?: string | null
          prezzo_vendita_ivato?: number | null
        }
        Update: {
          arrotondamento?: number | null
          codice?: string | null
          id?: string | null
          prezzo_vendita_ivato?: number | null
        }
        Relationships: []
      }
      fornitori: {
        Row: {
          aliquota_iva: number | null
          cap: string | null
          cellulare: string | null
          citta: string | null
          codice: string
          codice_fiscale: string | null
          creato_il: string
          email: string | null
          id: string
          id_vecchio: string | null
          indirizzo: string | null
          modificato_il: string | null
          nazione: string | null
          note: string | null
          partita_iva: string | null
          provincia: string | null
          ragione_sociale: string
          sede_collegata: string | null
          telefono: string | null
        }
        ComputedFields: never
        Insert: {
          aliquota_iva?: number | null
          cap?: string | null
          cellulare?: string | null
          citta?: string | null
          codice: string
          codice_fiscale?: string | null
          creato_il?: string
          email?: string | null
          id?: string
          id_vecchio?: string | null
          indirizzo?: string | null
          modificato_il?: string | null
          nazione?: string | null
          note?: string | null
          partita_iva?: string | null
          provincia?: string | null
          ragione_sociale: string
          sede_collegata?: string | null
          telefono?: string | null
        }
        Update: {
          aliquota_iva?: number | null
          cap?: string | null
          cellulare?: string | null
          citta?: string | null
          codice?: string
          codice_fiscale?: string | null
          creato_il?: string
          email?: string | null
          id?: string
          id_vecchio?: string | null
          indirizzo?: string | null
          modificato_il?: string | null
          nazione?: string | null
          note?: string | null
          partita_iva?: string | null
          provincia?: string | null
          ragione_sociale?: string
          sede_collegata?: string | null
          telefono?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fornitori_sede_collegata_fkey"
            columns: ["sede_collegata"]
            isOneToOne: false
            referencedRelation: "sedi"
            referencedColumns: ["id"]
          },
        ]
      }
      fornitori_sedi: {
        Row: {
          creato_il: string
          fornitore_id: string
          sede_id: string
        }
        ComputedFields: never
        Insert: {
          creato_il?: string
          fornitore_id: string
          sede_id: string
        }
        Update: {
          creato_il?: string
          fornitore_id?: string
          sede_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fornitori_sedi_fornitore_id_fkey"
            columns: ["fornitore_id"]
            isOneToOne: false
            referencedRelation: "fornitori"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fornitori_sedi_sede_id_fkey"
            columns: ["sede_id"]
            isOneToOne: false
            referencedRelation: "sedi"
            referencedColumns: ["id"]
          },
        ]
      }
      inevasi_annullati: {
        Row: {
          annullato_da: string | null
          annullato_il: string
          id: number
          motivo: string | null
          ordine_riga_id: number
          quantita: number
        }
        ComputedFields: never
        Insert: {
          annullato_da?: string | null
          annullato_il?: string
          id?: never
          motivo?: string | null
          ordine_riga_id: number
          quantita: number
        }
        Update: {
          annullato_da?: string | null
          annullato_il?: string
          id?: never
          motivo?: string | null
          ordine_riga_id?: number
          quantita?: number
        }
        Relationships: [
          {
            foreignKeyName: "inevasi_annullati_ordine_riga_id_fkey"
            columns: ["ordine_riga_id"]
            isOneToOne: false
            referencedRelation: "inevasi"
            referencedColumns: ["ordine_riga_id"]
          },
          {
            foreignKeyName: "inevasi_annullati_ordine_riga_id_fkey"
            columns: ["ordine_riga_id"]
            isOneToOne: false
            referencedRelation: "inevasi_fornitori"
            referencedColumns: ["ordine_riga_id"]
          },
          {
            foreignKeyName: "inevasi_annullati_ordine_riga_id_fkey"
            columns: ["ordine_riga_id"]
            isOneToOne: false
            referencedRelation: "movimenti_righe"
            referencedColumns: ["id"]
          },
        ]
      }
      invii: {
        Row: {
          codice: string
          fatto_il: string
          funzione: string
          risultato: string
        }
        ComputedFields: never
        Insert: {
          codice: string
          fatto_il?: string
          funzione: string
          risultato: string
        }
        Update: {
          codice?: string
          fatto_il?: string
          funzione?: string
          risultato?: string
        }
        Relationships: []
      }
      movimenti: {
        Row: {
          anno_acquisto: number | null
          annotazioni: string | null
          causale: string | null
          cliente_id: string | null
          colli: number | null
          condizione_pagamento: string | null
          contenuto: string | null
          creato_da: string | null
          creato_il: string
          data_bolla: string | null
          data_documento: string | null
          data_movimento: string
          fornitore_id: string | null
          id: number
          modificato_da: string | null
          modificato_il: string
          motivo: string | null
          numero_documento: string | null
          ordine_collegato_id: number | null
          peso: number | null
          porto: string | null
          protocollo: string | null
          riaperto_da: string | null
          riaperto_il: string | null
          ricevuto_da: string | null
          ricevuto_il: string | null
          sede_altra_id: string | null
          sede_id: string
          spedizioniere: string | null
          spese: number
          stato: string
          tipo: string
          tracking: string | null
        }
        ComputedFields: never
        Insert: {
          anno_acquisto?: number | null
          annotazioni?: string | null
          causale?: string | null
          cliente_id?: string | null
          colli?: number | null
          condizione_pagamento?: string | null
          contenuto?: string | null
          creato_da?: string | null
          creato_il?: string
          data_bolla?: string | null
          data_documento?: string | null
          data_movimento?: string
          fornitore_id?: string | null
          id?: never
          modificato_da?: string | null
          modificato_il?: string
          motivo?: string | null
          numero_documento?: string | null
          ordine_collegato_id?: number | null
          peso?: number | null
          porto?: string | null
          protocollo?: string | null
          riaperto_da?: string | null
          riaperto_il?: string | null
          ricevuto_da?: string | null
          ricevuto_il?: string | null
          sede_altra_id?: string | null
          sede_id: string
          spedizioniere?: string | null
          spese?: number
          stato?: string
          tipo: string
          tracking?: string | null
        }
        Update: {
          anno_acquisto?: number | null
          annotazioni?: string | null
          causale?: string | null
          cliente_id?: string | null
          colli?: number | null
          condizione_pagamento?: string | null
          contenuto?: string | null
          creato_da?: string | null
          creato_il?: string
          data_bolla?: string | null
          data_documento?: string | null
          data_movimento?: string
          fornitore_id?: string | null
          id?: never
          modificato_da?: string | null
          modificato_il?: string
          motivo?: string | null
          numero_documento?: string | null
          ordine_collegato_id?: number | null
          peso?: number | null
          porto?: string | null
          protocollo?: string | null
          riaperto_da?: string | null
          riaperto_il?: string | null
          ricevuto_da?: string | null
          ricevuto_il?: string | null
          sede_altra_id?: string | null
          sede_id?: string
          spedizioniere?: string | null
          spese?: number
          stato?: string
          tipo?: string
          tracking?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "movimenti_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clienti"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_fornitore_id_fkey"
            columns: ["fornitore_id"]
            isOneToOne: false
            referencedRelation: "fornitori"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_ordine_collegato_id_fkey"
            columns: ["ordine_collegato_id"]
            isOneToOne: false
            referencedRelation: "inevasi"
            referencedColumns: ["ordine_id"]
          },
          {
            foreignKeyName: "movimenti_ordine_collegato_id_fkey"
            columns: ["ordine_collegato_id"]
            isOneToOne: false
            referencedRelation: "inevasi_fornitori"
            referencedColumns: ["ordine_id"]
          },
          {
            foreignKeyName: "movimenti_ordine_collegato_id_fkey"
            columns: ["ordine_collegato_id"]
            isOneToOne: false
            referencedRelation: "movimenti"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_sede_altra_id_fkey"
            columns: ["sede_altra_id"]
            isOneToOne: false
            referencedRelation: "sedi"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_sede_id_fkey"
            columns: ["sede_id"]
            isOneToOne: false
            referencedRelation: "sedi"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_tipo_fkey"
            columns: ["tipo"]
            isOneToOne: false
            referencedRelation: "tipi_movimento"
            referencedColumns: ["codice"]
          },
        ]
      }
      movimenti_righe: {
        Row: {
          aggiunto_il: string | null
          anno_acquisto: number | null
          articolo_id: string
          azione: string | null
          etichette: number
          id: number
          movimento_id: number
          ordine_riga_id: number | null
          prezzo: number
          quantita: number
          quantita_contata: number | null
          quantita_ordinata: number | null
          sconto: number
          totale: number | null
        }
        ComputedFields: never
        Insert: {
          aggiunto_il?: string | null
          anno_acquisto?: number | null
          articolo_id: string
          azione?: string | null
          etichette?: number
          id?: never
          movimento_id: number
          ordine_riga_id?: number | null
          prezzo?: number
          quantita?: number
          quantita_contata?: number | null
          quantita_ordinata?: number | null
          sconto?: number
          totale?: never
        }
        Update: {
          aggiunto_il?: string | null
          anno_acquisto?: number | null
          articolo_id?: string
          azione?: string | null
          etichette?: number
          id?: never
          movimento_id?: number
          ordine_riga_id?: number | null
          prezzo?: number
          quantita?: number
          quantita_contata?: number | null
          quantita_ordinata?: number | null
          sconto?: number
          totale?: never
        }
        Relationships: [
          {
            foreignKeyName: "movimenti_righe_articolo_id_fkey"
            columns: ["articolo_id"]
            isOneToOne: false
            referencedRelation: "articoli"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_righe_movimento_id_fkey"
            columns: ["movimento_id"]
            isOneToOne: false
            referencedRelation: "inevasi"
            referencedColumns: ["ordine_id"]
          },
          {
            foreignKeyName: "movimenti_righe_movimento_id_fkey"
            columns: ["movimento_id"]
            isOneToOne: false
            referencedRelation: "inevasi_fornitori"
            referencedColumns: ["ordine_id"]
          },
          {
            foreignKeyName: "movimenti_righe_movimento_id_fkey"
            columns: ["movimento_id"]
            isOneToOne: false
            referencedRelation: "movimenti"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_righe_ordine_riga_id_fkey"
            columns: ["ordine_riga_id"]
            isOneToOne: false
            referencedRelation: "inevasi"
            referencedColumns: ["ordine_riga_id"]
          },
          {
            foreignKeyName: "movimenti_righe_ordine_riga_id_fkey"
            columns: ["ordine_riga_id"]
            isOneToOne: false
            referencedRelation: "inevasi_fornitori"
            referencedColumns: ["ordine_riga_id"]
          },
          {
            foreignKeyName: "movimenti_righe_ordine_riga_id_fkey"
            columns: ["ordine_riga_id"]
            isOneToOne: false
            referencedRelation: "movimenti_righe"
            referencedColumns: ["id"]
          },
        ]
      }
      registro_attivita: {
        Row: {
          attivita: string
          dettagli: string | null
          dispositivo: string | null
          email: string | null
          id: number
          quando: string
          riferimento: string | null
          sede: string | null
          tabella: string | null
        }
        ComputedFields: never
        Insert: {
          attivita: string
          dettagli?: string | null
          dispositivo?: string | null
          email?: string | null
          id?: never
          quando?: string
          riferimento?: string | null
          sede?: string | null
          tabella?: string | null
        }
        Update: {
          attivita?: string
          dettagli?: string | null
          dispositivo?: string | null
          email?: string | null
          id?: never
          quando?: string
          riferimento?: string | null
          sede?: string | null
          tabella?: string | null
        }
        Relationships: []
      }
      sedi: {
        Row: {
          attiva: boolean
          citta: string | null
          codice: string | null
          colore: string | null
          email: string | null
          gruppo: string
          id: string
          indirizzo: string | null
          nome: string
        }
        ComputedFields: never
        Insert: {
          attiva?: boolean
          citta?: string | null
          codice?: string | null
          colore?: string | null
          email?: string | null
          gruppo: string
          id: string
          indirizzo?: string | null
          nome: string
        }
        Update: {
          attiva?: boolean
          citta?: string | null
          codice?: string | null
          colore?: string | null
          email?: string | null
          gruppo?: string
          id?: string
          indirizzo?: string | null
          nome?: string
        }
        Relationships: []
      }
      tipi_movimento: {
        Row: {
          codice: string
          nome: string
          segno: number
        }
        ComputedFields: never
        Insert: {
          codice: string
          nome: string
          segno: number
        }
        Update: {
          codice?: string
          nome?: string
          segno?: number
        }
        Relationships: []
      }
      utenti_autorizzati: {
        Row: {
          bloccato: boolean
          creato_il: string
          email: string
          nome: string | null
          ruoli: string[]
          ruolo: string
          sedi: string[]
          sedi_lettura: string[]
        }
        ComputedFields: never
        Insert: {
          bloccato?: boolean
          creato_il?: string
          email: string
          nome?: string | null
          ruoli?: string[]
          ruolo?: string
          sedi?: string[]
          sedi_lettura?: string[]
        }
        Update: {
          bloccato?: boolean
          creato_il?: string
          email?: string
          nome?: string | null
          ruoli?: string[]
          ruolo?: string
          sedi?: string[]
          sedi_lettura?: string[]
        }
        Relationships: []
      }
    }
    Views: {
      giacenze: {
        Row: {
          articolo_id: string | null
          quantita: number | null
          sede_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      inevasi: {
        Row: {
          annullata: number | null
          articolo_id: string | null
          data_ordine: string | null
          ordinata: number | null
          ordine_id: number | null
          ordine_riga_id: number | null
          protocollo: string | null
          residuo: number | null
          sede_fornitrice: string | null
          sede_richiedente: string | null
          stato_ordine: string | null
          trasferita: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "fornitori_sede_collegata_fkey"
            columns: ["sede_fornitrice"]
            isOneToOne: false
            referencedRelation: "sedi"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_righe_articolo_id_fkey"
            columns: ["articolo_id"]
            isOneToOne: false
            referencedRelation: "articoli"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_sede_id_fkey"
            columns: ["sede_richiedente"]
            isOneToOne: false
            referencedRelation: "sedi"
            referencedColumns: ["id"]
          },
        ]
      }
      inevasi_fornitori: {
        Row: {
          annullata: number | null
          arrivata: number | null
          articolo_id: string | null
          data_ordine: string | null
          fornitore: string | null
          fornitore_id: string | null
          ordinata: number | null
          ordine_id: number | null
          ordine_riga_id: number | null
          prezzo: number | null
          protocollo: string | null
          residuo: number | null
          sede_richiedente: string | null
          stato_ordine: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "movimenti_fornitore_id_fkey"
            columns: ["fornitore_id"]
            isOneToOne: false
            referencedRelation: "fornitori"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_righe_articolo_id_fkey"
            columns: ["articolo_id"]
            isOneToOne: false
            referencedRelation: "articoli"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimenti_sede_id_fkey"
            columns: ["sede_richiedente"]
            isOneToOne: false
            referencedRelation: "sedi"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      _articolo_fifo: {
        Args: { p_articolo: string; p_sede: string }
        Returns: {
          a_sede: boolean
          data: string
          dopo: number
          lotti: Json
          movimento_id: number
          n: number
          nome: string
          ordinati: number
          prenotati: number
          prima: number
          q: number
          stato: string
          tipo: string
        }[]
      }
      _barcode_problema: {
        Args: { p_articolo: string; p_barcode: string; p_sede?: string }
        Returns: string
      }
      _blocca_righe_ordine: { Args: { p_id: number }; Returns: undefined }
      _colonne_cambiate: {
        Args: { p_nuovo: Json; p_vecchio: Json }
        Returns: string[]
      }
      _da_controllare: { Args: Record<PropertyKey, never>; Returns: boolean }
      _giacenze_filtrate: {
        Args: {
          p_anno: number
          p_categoria: string
          p_cerca: string
          p_cod_a: string
          p_cod_da: string
          p_sede: string
          p_senza_costo: boolean
          p_tutti: boolean
        }
        Returns: {
          articolo_id: string
          barcode: string
          codice: string
          costo: number
          descrizione: string
          q: number
          scorta: number
        }[]
      }
      _giornata_con_nota: { Args: { p_causale: string }; Returns: boolean }
      _inventario_in_corso: { Args: { p_sedi: string[] }; Returns: number }
      _invio_cerca: { Args: { p_codice: string }; Returns: string }
      _invio_da: { Args: { p: Json }; Returns: string }
      _invio_segna: {
        Args: { p_codice: string; p_funzione: string; p_risultato: string }
        Returns: undefined
      }
      _merce_collegata: { Args: { p_id: number }; Returns: number }
      _motivo_non_eliminabile: { Args: { p_id: number }; Returns: string }
      _movimenti_filtrati: {
        Args: {
          p_al: string
          p_anno: number
          p_articolo: string
          p_canale: string
          p_cerca: string
          p_controparte: string
          p_dal: string
          p_in_arrivo: boolean
          p_sede: string
          p_tipo: string
        }
        Returns: {
          causale: string
          colore: string
          controparte: string
          data: string
          data_bolla: string
          data_documento: string
          etichetta: string
          id: number
          in_arrivo: boolean
          numero_documento: string
          pezzi: number
          protocollo: string
          ricevuti: number
          segno: number
          stato: string
          stato_db: string
          tipo: string
          tipo_nome: string
          tot_art: number
          totale: number
        }[]
      }
      _movimento_dopo_inventario: { Args: { p_id: number }; Returns: number }
      _ordini_di_origine: { Args: { p_id: number }; Returns: number[] }
      _prossimo_numero_interno: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      _riaperto_solo_admin: { Args: { p_id: number }; Returns: undefined }
      _riapri_ordini: { Args: { p_ordini: number[] }; Returns: undefined }
      _salva_articolo_base: {
        Args: { p_dati: Json; p_id: string; p_versione?: string }
        Returns: string
      }
      _salva_carico_base: {
        Args: { p_id: number; p_mov: Json; p_ordini: number[]; p_righe: Json }
        Returns: number
      }
      _salva_fornitore_base: {
        Args: { p_dati: Json; p_id: string; p_sedi?: string[] }
        Returns: string
      }
      _salva_movimento_base: {
        Args: { p_id: number; p_mov: Json; p_righe: Json }
        Returns: number
      }
      _salva_movimento_ed_evadi_base: {
        Args: { p_evadi: number[]; p_id: number; p_mov: Json; p_righe: Json }
        Returns: number
      }
      _scrivi_anagrafica: {
        Args: {
          p_dati: Json
          p_escludi: string[]
          p_id: string
          p_tabella: string
        }
        Returns: string
      }
      _sedi_toccate: {
        Args: {
          p_altra: string
          p_ricevuto: string
          p_sede: string
          p_stato: string
          p_tipo: string
        }
        Returns: string[]
      }
      _unisci_barcode: {
        Args: { p_barcode_200: string; p_bcs: string[] }
        Returns: string[]
      }
      aggiorna_documento_movimento: {
        Args: { p_dati: Json; p_id: number }
        Returns: undefined
      }
      aggiungi_fornitore_sede: {
        Args: { p_fornitore: string; p_sede: string }
        Returns: undefined
      }
      annulla_inevaso: {
        Args: { p_motivo: string; p_quantita: number; p_riga: number }
        Returns: undefined
      }
      annulla_movimento: { Args: { p_id: number }; Returns: undefined }
      annulla_ordine: { Args: { p_id: number }; Returns: undefined }
      articoli_barcode_da_sistemare: {
        Args: { p_quanti?: number; p_sede?: string }
        Returns: {
          barcode: string
          codice: string
          descrizione: string
          id: string
          problema: string
        }[]
      }
      articoli_conteggi: {
        Args: { p_anche_altre?: boolean; p_sede: string }
        Returns: {
          disponibili: number
          esauriti: number
          negativi: number
          tutti: number
        }[]
      }
      articoli_elenco: {
        Args: {
          p_anche_altre?: boolean
          p_anno?: number
          p_cerca?: string
          p_cod_a?: string
          p_cod_da?: string
          p_crescente?: boolean
          p_da?: number
          p_fornitore?: string
          p_iva?: number
          p_ordina?: string
          p_prezzo_max?: number
          p_prezzo_min?: number
          p_quanti?: number
          p_scheda?: string
          p_sede: string
          p_solo_giacenza?: boolean
        }
        Returns: {
          anno_listino: number
          barcode: string
          codice: string
          costo_netto: number
          descrizione: string
          fornitore_id: string
          id: string
          iva: number
          prezzo_vendita_ivato: number
          quantita: number
          totale: number
        }[]
      }
      articoli_non_inventariati: {
        Args: {
          p_cerca?: string
          p_cod_a?: string
          p_cod_da?: string
          p_contati?: string[]
          p_da?: number
          p_quanti?: number
          p_sede: string
        }
        Returns: {
          barcode: string
          codice: string
          costo_netto: number
          descrizione: string
          giacenza: number
          id: string
          totale: number
        }[]
      }
      articoli_per_barcode: {
        Args: { p_barcode: string; p_sede: string }
        Returns: string[]
      }
      articoli_simili: {
        Args: { p_barcode: string; p_codice: string; p_escludi?: string }
        Returns: {
          codice: string
          descrizione: string
          motivo: string
        }[]
      }
      articolo_in_sede: {
        Args: { p_articolo: string; p_sede: string }
        Returns: undefined
      }
      articolo_lotti: {
        Args: { p_articolo: string; p_sede: string }
        Returns: {
          altre_uscite: number
          anno: number
          caricata: number
          finale: number
          iniziale: number
          venduta: number
        }[]
      }
      articolo_movimenti: {
        Args: {
          p_articolo: string
          p_da?: number
          p_quanti?: number
          p_sede: string
        }
        Returns: {
          data: string
          dopo: number
          lotti: Json
          movimento_id: number
          nome: string
          ordinati: number
          prenotati: number
          prima: number
          q: number
          stato: string
          tipo: string
          totale: number
        }[]
      }
      articolo_previsto: {
        Args: { p_articolo: string }
        Returns: {
          giacenza: number
          in_arrivo: number
          prenotati: number
          previsto: number
          sede_id: string
          sede_nome: string
        }[]
      }
      barcode_articoli: {
        Args: { p_articoli: string[]; p_sede: string }
        Returns: {
          altri: string[]
          articolo_id: string
          barcode: string
        }[]
      }
      barcode_con_anno: {
        Args: { p_anno: number; p_articolo: string }
        Returns: string
      }
      barcode_problemi: {
        Args: { p_articoli: string[]; p_sede?: string }
        Returns: {
          articolo_id: string
          problema: string
        }[]
      }
      barcode_sede: {
        Args: { p_articolo: string; p_sede: string }
        Returns: string
      }
      barcodes_sede: {
        Args: { p_articolo: string; p_sede: string }
        Returns: string[]
      }
      blocca_articoli: {
        Args: { p_articoli: string[]; p_sede: string }
        Returns: undefined
      }
      cerca_articoli: {
        Args: {
          p_fornitore?: string
          p_quanti?: number
          p_sede: string
          p_sede_altra?: string
          p_solo_fornitore?: boolean
          p_testo: string
        }
        Returns: {
          altro_fornitore: boolean
          anno_listino: number
          barcode: string
          codice: string
          costo_netto: number
          descrizione: string
          esatto: boolean
          fornitore_id: string
          giacenza: number
          giacenza_altra: number
          id: string
          iva: number
          prezzo_vendita_ivato: number
          unita_misura: string
        }[]
      }
      conferma_inventario: { Args: { p_id: number }; Returns: Json }
      conferma_ricezione: { Args: { p_id: number }; Returns: undefined }
      controlla_giacenza: {
        Args: { p_articoli: string[]; p_sede: string }
        Returns: undefined
      }
      crea_barcode: {
        Args: {
          p_articolo: string
          p_barcode?: string
          p_motivo?: string
          p_sede?: string
        }
        Returns: string
      }
      dashboard_sede: { Args: { p_sede: string }; Returns: Json }
      e_amministratore: { Args: Record<PropertyKey, never>; Returns: boolean }
      e_autorizzato: { Args: Record<PropertyKey, never>; Returns: boolean }
      elimina_movimento: { Args: { p_id: number }; Returns: undefined }
      esito_invio: { Args: { p_codice: string }; Returns: string }
      evadi_ordini_senza_trasferimento: {
        Args: { p_ordini: number[] }
        Returns: undefined
      }
      fornitori_doppi: {
        Args: { p_escludi?: string; p_nome: string; p_piva: string }
        Returns: {
          codice: string
          id: string
          ragione_sociale: string
        }[]
      }
      giacenza_per_anno: {
        Args: { p_sede: string }
        Returns: {
          anno: number
          articolo_id: string
          codice: string
          costo: number
          descrizione: string
          quantita: number
        }[]
      }
      giacenze_articoli: {
        Args: { p_articoli: string[]; p_sede: string }
        Returns: {
          articolo_id: string
          quantita: number
        }[]
      }
      giacenze_elenco: {
        Args: {
          p_anno: number
          p_categoria: string
          p_cerca: string
          p_cod_a: string
          p_cod_da: string
          p_crescente: boolean
          p_da: number
          p_ordina: string
          p_quanti: number
          p_scheda: string
          p_sede: string
          p_senza_costo: boolean
          p_tutti: boolean
        }
        Returns: {
          anni: Json
          articolo_id: string
          barcode: string
          cli: number
          codice: string
          costo: number
          descrizione: string
          forn: number
          q_attuale: number
          q_iniziale: number
          righe_totali: number
          scorta: number
        }[]
      }
      giacenze_riepilogo: {
        Args: {
          p_anno: number
          p_categoria: string
          p_cerca: string
          p_cod_a: string
          p_cod_da: string
          p_sede: string
          p_senza_costo: boolean
          p_tutti: boolean
        }
        Returns: {
          disp: number
          neg: number
          pezzi: number
          scorta: number
          tutti: number
          valore: number
          zero: number
        }[]
      }
      giacenze_sede: {
        Args: {
          p_cerca?: string
          p_da?: number
          p_quanti?: number
          p_sede: string
          p_solo_presenti?: boolean
          p_sotto_scorta?: boolean
        }
        Returns: {
          articolo_id: string
          barcode: string
          codice: string
          costo_netto: number
          descrizione: string
          prezzo_vendita_ivato: number
          quantita: number
          scorta_minima: number
          totale: number
        }[]
      }
      ha_ruolo: { Args: { p_ruolo: string }; Returns: boolean }
      inevasi_annullati_sede: {
        Args: { p_sede: string }
        Returns: {
          annullato_da: string
          annullato_il: string
          codice: string
          descrizione: string
          filiale: string
          id: number
          motivo: string
          ordine_id: number
          quantita: number
        }[]
      }
      inevasi_dettaglio: {
        Args: {
          p_ordine?: number
          p_richiedente?: string
          p_righe?: number[]
          p_sede_fornitrice: string
          p_solo_evasi?: boolean
        }
        Returns: {
          anno_listino: number
          annullata: number
          articolo_id: string
          barcode: string
          codice: string
          costo_netto: number
          data_ordine: string
          descrizione: string
          giacenza: number
          iva: number
          nome_richiedente: string
          ordinata: number
          ordine_id: number
          ordine_riga_id: number
          prezzo_vendita_ivato: number
          protocollo: string
          residuo: number
          sede_richiedente: string
          stato_ordine: string
          trasferita: number
          unita_misura: string
        }[]
      }
      inevasi_in_attesa: {
        Args: { p_sede: string }
        Returns: {
          articolo_id: string
          codice: string
          data_ordine: string
          descrizione: string
          ordinata: number
          ordine_id: number
          ordine_riga_id: number
          residuo: number
          sede: string
          stato_ordine: string
          trasferita: number
        }[]
      }
      inventari_parte_righe: {
        Args: { p_al?: string; p_dal?: string; p_sede: string }
        Returns: {
          anno: number
          codice: string
          costo: number
          data: string
          descrizione: string
          fornitore: string
          inventario: number
          note: string
          quantita: number
        }[]
      }
      inventario_non_sparati: {
        Args: {
          p_contati: string[]
          p_da?: number
          p_quanti?: number
          p_sede: string
        }
        Returns: {
          attivo: boolean
          barcode: string
          codice: string
          costo_netto: number
          descrizione: string
          giacenza: number
          id: string
          totale: number
          totale_disattivati: number
        }[]
      }
      leggi_barcode: {
        Args: { p_codice: string }
        Returns: {
          anno: number
          articolo_id: string
        }[]
      }
      motivo_non_eliminabile: { Args: { p_id: number }; Returns: string }
      movimenti_elenco: {
        Args: {
          p_al: string
          p_anno: number
          p_articolo: string
          p_canale: string
          p_cerca: string
          p_controparte: string
          p_crescente: boolean
          p_da: number
          p_dal: string
          p_in_arrivo: boolean
          p_ordina: string
          p_quanti: number
          p_sede: string
          p_stato: string
          p_tipo: string
        }
        Returns: {
          causale: string
          colore: string
          controparte: string
          data: string
          data_bolla: string
          data_documento: string
          etichetta: string
          id: number
          in_arrivo: boolean
          numero_documento: string
          pezzi: number
          protocollo: string
          ricevuti: number
          righe_totali: number
          segno: number
          stato: string
          stato_db: string
          tipo: string
          tipo_nome: string
          tot_art: number
          totale: number
        }[]
      }
      movimenti_riepilogo: {
        Args: {
          p_al: string
          p_anno: number
          p_articolo: string
          p_canale: string
          p_cerca: string
          p_controparte: string
          p_dal: string
          p_in_arrivo: boolean
          p_sede: string
          p_tipo: string
        }
        Returns: {
          movimenti: number
          pezzi: number
          stato: string
          totale: number
        }[]
      }
      nuovo_barcode: { Args: Record<PropertyKey, never>; Returns: string }
      ordine_da_caricare_righe: {
        Args: { p_ordine: number }
        Returns: {
          arrivata: number
          articolo_id: string
          ordinata: number
          ordine_riga_id: number
          prezzo: number
          residuo: number
        }[]
      }
      ordini_alle_sedi: {
        Args: { p_sede: string }
        Returns: {
          data: string
          id: number
          pezzi: number
          prot: string
          righe: number
          sede: string
          stato: string
          trasferimento_da_ricevere: number
        }[]
      }
      ordini_alle_sedi_in_attesa: {
        Args: { p_sede: string }
        Returns: {
          data: string
          id: number
          pezzi: number
          prot: string
          righe: number
          sede: string
          stato: string
          trasferimento_da_ricevere: number
        }[]
      }
      ordini_da_caricare: {
        Args: { p_sede: string }
        Returns: {
          data: string
          fornitore: string
          fornitore_id: string
          id: number
          pezzi: number
          prot: string
          righe: number
          stato: string
        }[]
      }
      ordini_da_preparare: {
        Args: { p_sede: string }
        Returns: {
          da: string
          data: string
          disponibili: number
          id: number
          pezzi: number
          righe: number
        }[]
      }
      puo_scrivere_sede: { Args: { p_sede: string }; Returns: boolean }
      registra_evento: {
        Args: {
          p_attivita: string
          p_dettagli: string
          p_dispositivo?: string
          p_sede: string
        }
        Returns: undefined
      }
      riapri_inventario: { Args: { p_id: number }; Returns: Json }
      ricevi_con_mancanti: {
        Args: { p_id: number; p_mancanti: Json }
        Returns: undefined
      }
      salva_articolo: {
        Args: { p_dati: Json; p_id: string; p_versione?: string }
        Returns: string
      }
      salva_carico: {
        Args: { p_id: number; p_mov: Json; p_ordini: number[]; p_righe: Json }
        Returns: number
      }
      salva_cliente: { Args: { p_dati: Json; p_id: string }; Returns: string }
      salva_fornitore: {
        Args: { p_dati: Json; p_id: string; p_sedi?: string[] }
        Returns: string
      }
      salva_movimento: {
        Args: { p_id: number; p_mov: Json; p_righe: Json }
        Returns: number
      }
      salva_movimento_ed_evadi: {
        Args: { p_evadi: number[]; p_id: number; p_mov: Json; p_righe: Json }
        Returns: number
      }
      salva_utente: {
        Args: { p_dati: Json; p_email: string; p_nuovo: boolean }
        Returns: undefined
      }
      scala_ordine_cliente: { Args: { p_ordine: number }; Returns: number }
      scarico_di_ordine: { Args: { p_ordine: number }; Returns: number }
      show_limit: { Args: Record<PropertyKey, never>; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
      spazio_database: {
        Args: Record<PropertyKey, never>
        Returns: {
          mb: number
          righe: number
          tabella: string
        }[]
      }
      togli_articolo_da_sede: {
        Args: { p_articolo: string; p_sede: string }
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

/** Nomi delle tabelle e viste del database (per le letture con `pagina()` e `conta()`). */
export type NomeTabellaOVista = keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
/** Funzioni del database come le vede Supabase. */
export type FunzioniDb = DefaultSchema["Functions"]
