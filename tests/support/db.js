// Database di prova: un vero PostgreSQL 17 temporaneo (cartella nel temp di Windows), con dati inventati, buttato a fine prova.
// MAI collegato a Supabase: non ha nessuna chiave né indirizzo del database vero.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const qui = path.dirname(fileURLToPath(import.meta.url));
const cartellaSql = path.resolve(qui, '../../database');
// gli script del progetto che creano tabelle e funzioni, nell'ordine giusto (esclusi 02-13: sistemano i dati veri importati; 37: chiude le scritture dirette)
export const SCRIPT = ['01-tabelle', '14-inevasi', '15-ricezione-trasferimenti', '16-aumento-giacenza', '18-anagrafica-articoli', '19-indirizzi-fornitori',
  '20-sede-roma-per-estero', '21-ordini-clienti-ddt', '22-scheda-fornitori', '23-fornitori-per-sede', '24-registro-attivita', '25-utenti-sito', '26-ora-righe',
  '27-funzioni-movimenti', '28-lavoro-in-contemporanea', '29-prezzi-ai-10-centesimi', '30-materiali-articoli', '31-inventario', '33-funzioni-sicure',
  '35-indici-e-controlli', '38-inventario-per-anno', '39-inevasi-fornitori', '34-funzioni-angular', '40-montaggio',
  '41-elimina-annulla', '42-tutte-le-sedi-attive', '43-correzioni-collaudo', '44-correzioni-stress', '45-ora-italiana',
  '46-correzioni-inventario', '47-totale-elenco-inventari', '48-togli-fornitore2-provenienza', '50-barcode-con-anno', '51-quantita-intere', '52-cerca-articoli-barcode-anno', '53-ordini-a-sede-tutti-gli-articoli', '55-crea-barcode', '56-articoli-per-sede', '61-togli-articolo-da-sede', '62-articoli-elenco-per-sede', '63-ordine-annullato-mentre-si-prepara', '64-inventario-etichette-e-un-solo-inventario', '65-barcode-per-sede', '67-articoli-non-inventariati', '68-excel-inventari-una-parte', '69-riapri-inventario', '70-invio-unico', '71-permessi-funzioni-interne', '72-permessi-per-sede', '73-inventario-riaperto-solo-amministratore'];

export async function avviaDatabaseDiProva(porta = 54330) {
  const cartella = fs.mkdtempSync(path.join(os.tmpdir(), 'gestionale-prova-'));
  const server = new EmbeddedPostgres({ databaseDir: path.join(cartella, 'dati'), user: 'postgres', password: 'prova', port: porta, persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
  await server.initialise();
  await server.start();
  await server.createDatabase('prova');
  const url = `postgres://postgres:prova@127.0.0.1:${porta}/prova`;
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query(fs.readFileSync(path.join(qui, 'supabase-finto.sql'), 'utf8'));
  const errori = [];
  // SENZA_CORREZIONI=1: prova com'era prima del file 43 (serve a vedere che le prove trovano davvero i difetti)
  // SENZA=53-: prova com'era prima di un file (serve a vedere il difetto che il file corregge)
  for (const nome of SCRIPT.filter(n => !(process.env.SENZA_CORREZIONI && (n.startsWith('43-') || n.startsWith('44-'))) && !(process.env.SENZA && n.startsWith(process.env.SENZA)))) {
    if (nome === '14-inevasi') await admin.query(fs.readFileSync(path.join(qui, 'schema-come-in-produzione.sql'), 'utf8'));
    try { await admin.query(fs.readFileSync(path.join(cartellaSql, nome + '.sql'), 'utf8')); }
    catch (e) { errori.push(`${nome}: ${e.message}`); }
  }
  return { server, admin, url, cartella, errori,
    async chiudi() { await admin.end(); await server.stop(); fs.rmSync(cartella, { recursive: true, force: true }); } };
}
