import { avviaDatabaseDiProva } from './db.js';
let db;
export async function setup(project) {
  db = await avviaDatabaseDiProva(Number(process.env.PORTA_PROVA ?? 54330));   // PORTA_PROVA: se la 54330 è occupata
  if (db.errori.length) throw new Error('Script SQL non caricati: ' + db.errori.join(' | '));
  // utenti inventati (nessuna mail vera)
  await db.admin.query(`insert into utenti_autorizzati (email, nome, ruolo, ruoli, sedi) values
    ('admin@prova.test', 'Amministratore Prova', 'amministratore', '{amministratore}', '{}'),
    ('resp@prova.test', 'Responsabile Prova', 'operatore', '{responsabile_magazzino}', '{}'),
    ('oper@prova.test', 'Operatore Prova', 'operatore', '{operatore}', '{}')`);
  await db.admin.query(`insert into utenti_autorizzati (email, nome, ruolo, ruoli, sedi, bloccato) values ('bloccato@prova.test', 'Bloccato', 'operatore', '{operatore}', '{}', true)`);
  project.provide('dbUrl', db.url);
}
export async function teardown() { if (db) await db.chiudi(); }
