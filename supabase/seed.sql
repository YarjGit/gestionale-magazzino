-- DATI FINTI per il Supabase LOCALE su Docker (http://127.0.0.1:54321). MAI sul database vero (REGOLA ZERO in CLAUDE.md).
-- Lo carica  node tests/support/prepara-locale.mjs  dopo tabelle e funzioni (database/*.sql). Si può ricaricare: cancella e rimette tutto.
-- Nessun dato reale: nomi, mail (@prova.test), codici e barcode sono inventati.
-- Password di prova di tutti gli utenti (solo per il database locale): Prova-2026!

do $$ begin
  if current_setting('gestionale.seed_ok', true) is null and exists (select 1 from movimenti where creato_da not like '%@prova.test' and creato_da is not null) then
    raise exception 'REGOLA ZERO: questo database contiene movimenti di utenti veri. Seed fermato.';
  end if;
end $$;

-- ---------- Pulizia (solo dati, le tabelle restano) ----------
alter table movimenti disable trigger user;
alter table articoli disable trigger user;
alter table fornitori disable trigger user;
alter table fornitori_sedi disable trigger user;
alter table utenti_autorizzati disable trigger user;
alter table clienti disable trigger user;
truncate registro_attivita, inevasi_annullati, movimenti_righe, movimenti, fornitori_sedi, articoli, clienti, fornitori, utenti_autorizzati restart identity cascade;

-- ---------- Utenti (login con mail e password, solo in locale) ----------
create extension if not exists pgcrypto with schema extensions;
delete from auth.identities where user_id in (select id from auth.users where email like '%@prova.test');
delete from auth.users where email like '%@prova.test';
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, extensions.crypt('Prova-2026!', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', '', '', '', ''
from (values
  ('a0000000-0000-4000-a000-000000000001'::uuid, 'admin@prova.test'),
  ('a0000000-0000-4000-a000-000000000002'::uuid, 'resp.mc@prova.test'),
  ('a0000000-0000-4000-a000-000000000003'::uuid, 'oper.smm@prova.test'),
  ('a0000000-0000-4000-a000-000000000004'::uuid, 'oper.smm2@prova.test'),
  ('a0000000-0000-4000-a000-000000000005'::uuid, 'oper.fi@prova.test'),
  ('a0000000-0000-4000-a000-000000000006'::uuid, 'bloccato@prova.test'),
  ('a0000000-0000-4000-a000-000000000007'::uuid, 'estraneo@prova.test')   -- ha un account ma NON è tra gli utenti autorizzati
) as u(id, email);
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select id::text, id, jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), 'email', now(), now(), now()
from auth.users where email like '%@prova.test';

insert into utenti_autorizzati (email, nome, ruolo, ruoli, sedi, bloccato) values
  ('admin@prova.test',     'Amministratore Prova',   'amministratore', '{amministratore}',          '{}',                    false),
  ('resp.mc@prova.test',   'Responsabile MC Prova',  'operatore',      '{responsabile_magazzino}',  '{magazzino-centrale}',  false),
  ('oper.smm@prova.test',  'Operatore SMM Prova',    'operatore',      '{operatore}',               '{cal-smm-roma}',        false),
  ('oper.smm2@prova.test', 'Secondo Operatore SMM',  'operatore',      '{operatore}',               '{cal-smm-roma}',        false),
  ('oper.fi@prova.test',   'Operatore Firenze Prova','operatore',      '{operatore}',               '{cal-firenze}',         false),
  ('bloccato@prova.test',  'Utente Bloccato Prova',  'operatore',      '{operatore}',               '{cal-smm-roma}',        true);

-- ---------- Fornitori ----------
insert into fornitori (id, codice, ragione_sociale, partita_iva, citta, sede_collegata) values
  ('f0000000-0000-4000-a000-000000000001', 'P00001', 'Ceramiche Prova Srl',        '00000000001', 'Faenza',  null),
  ('f0000000-0000-4000-a000-000000000002', 'P00002', 'Editrice Prova',             '00000000002', 'Milano',  null),
  ('f0000000-0000-4000-a000-000000000003', 'P00003', 'Arredi Sacri Prova & Figli', '00000000003', 'Napoli',  null),
  ('f0000000-0000-4000-a000-000000000004', 'P00004', 'Ostie Prova',                '00000000004', 'Roma',    null),
  ('f0000000-0000-4000-a000-000000000009', '900009', 'MAGAZZINO CENTRALE',         '00000000009', 'Roma',    'magazzino-centrale');
insert into fornitori_sedi (fornitore_id, sede_id)
select f.id, s.id from fornitori f cross join (values ('cal-smm-roma'), ('magazzino-centrale'), ('cal-firenze')) s(id)
where f.sede_collegata is distinct from s.id;

-- ---------- Clienti ----------
insert into clienti (id, codice, nome, tipo, citta) values
  ('c0000000-0000-4000-a000-000000000001', 'CL0001', 'Libreria Prova Snc', 'libreria', 'Torino'),
  ('c0000000-0000-4000-a000-000000000002', 'CL0002', 'Parrocchia Prova',   'parrocchia', 'Bologna');

-- ---------- Articoli (codici con spazi, slash, punti, % e _ apposta per provare le ricerche) ----------
insert into articoli (id, codice, descrizione, barcode, aliquota_iva, fornitore_id, costo_lordo, sconto, costo_netto, ricarico,
  prezzo_vendita, prezzo_vendita_ivato, arrotondamento, scorta_minima, categoria, unita_misura, componenti) values
  ('b0000000-0000-4000-a000-000000000001', 'CER/001',   'Nodo in alabastro per calice',      '2009900000019', '22', 'f0000000-0000-4000-a000-000000000001', 20.00, 0,  20.00, 100, 40.00, 48.80, 0,    2, 'C', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000002', 'CER/002',   'Coppa dorata per calice',           '2009900000026', '22', 'f0000000-0000-4000-a000-000000000001', 30.00, 10, 27.00, 100, 54.00, 65.90, 0.02, 2, 'C', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000003', 'CAL-CALICE','Calice montato (nodo + coppa)',     '2009900000033', '22', 'f0000000-0000-4000-a000-000000000009', 47.00, 0,  47.00, 100, 94.00, 114.70, 0.02, 1, 'C', 'Numero',
     '[{"articolo_id":"b0000000-0000-4000-a000-000000000001","quantita":1},{"articolo_id":"b0000000-0000-4000-a000-000000000002","quantita":1}]'),
  ('b0000000-0000-4000-a000-000000000004', 'Q11/03',    'Libro: Messale festivo',            '2009900000040', '0',  'f0000000-0000-4000-a000-000000000002', 15.00, 30, 10.50, 100, 21.00, 21.00, 0,    0, 'Q', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000005', 'Q1103',     'Libro: Breviario tascabile',        '2009900000057', '0',  'f0000000-0000-4000-a000-000000000002', 12.00, 0,  12.00, 100, 24.00, 24.00, 0,    0, 'Q', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000006', 'F06P1 AV',  'Candela votiva avorio',             '2009900000064', '22', 'f0000000-0000-4000-a000-000000000003', 2.00, 0, 2.00, 100, 4.00, 4.90, 0.02, 10, 'F', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000007', 'F06 P1 AV', 'Candela votiva avorio grande',      '2009900000071', '22', 'f0000000-0000-4000-a000-000000000003', 3.00, 0,  3.00, 100, 6.00, 7.30, 0.02, 10, 'F', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000008', 'OST/100',   'Ostie magne (conf. 100)',           '2009900000088', '04', 'f0000000-0000-4000-a000-000000000004', 5.00, 0,  5.00, 100, 10.00, 10.40, 0,   5, 'O', 'Conf.', '[]'),
  ('b0000000-0000-4000-a000-000000000009', 'A.B-C_1',   'Rosario in legno d''ulivo',         '2009900000095', '22', 'f0000000-0000-4000-a000-000000000003', 4.00, 0,  4.00, 100, 8.00, 9.80, 0.04,  3, 'A', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000010', 'LIB%50',    'Segnalibro 50% cotone',             '2009900000101', '22', 'f0000000-0000-4000-a000-000000000002', 1.00, 0,  1.00, 100, 2.00, 2.40, -0.04, 0, 'L', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000011', 'TOV/001',   'Tovaglia d''altare in lino (metri)','2009900000118', '22', 'f0000000-0000-4000-a000-000000000003', 18.00, 0, 18.00, 100, 36.00, 43.90, 0.02, 0, 'T', 'Metri', '[]'),
  ('b0000000-0000-4000-a000-000000000012', 'CAN/002',   'Candeliere in ottone',              '2009900000125', '22', 'f0000000-0000-4000-a000-000000000003', 25.00, 20, 20.00, 150, 50.00, 61.00, 0,   1, 'C', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000013', 'CAN/SET',   'Set due candele + candeliere',      '2009900000132', '22', 'f0000000-0000-4000-a000-000000000009', 24.00, 0, 24.00, 100, 48.00, 58.60, 0.04, 0, 'C', 'Numero',
     '[{"articolo_id":"b0000000-0000-4000-a000-000000000006","quantita":2},{"articolo_id":"b0000000-0000-4000-a000-000000000012","quantita":1}]'),
  ('b0000000-0000-4000-a000-000000000014', 'MED/010',   'Medaglia San Benedetto',            '2009900000149', '22', 'f0000000-0000-4000-a000-000000000003', 1.50, 0,  1.50, 100, 3.00, 3.70, 0.04,  5, 'M', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000015', 'MED/011',   'medaglia MIRACOLOSA argento',       '2009900000156', '22', 'f0000000-0000-4000-a000-000000000003', 6.00, 0,  6.00, 100, 12.00, 14.60, -0.04, 5, 'M', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000016', 'ICO/001',   'Icona bizantina su tavola',         '2009900000163', '22', 'f0000000-0000-4000-a000-000000000001', 40.00, 0, 40.00, 100, 80.00, 97.60, 0,   0, 'I', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000017', 'ICO/002',   'Icona della Madonna (vecchia)',     null,            '22', 'f0000000-0000-4000-a000-000000000001', 35.00, 0, 35.00, 100, 70.00, 85.40, 0,   0, 'I', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000018', 'CRO/001',   'Croce pettorale',                   '2009900000187', '22', 'f0000000-0000-4000-a000-000000000003', 22.00, 0, 22.00, 100, 44.00, 53.70, 0.02, 1, 'C', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000019', 'CRO/002',   'Crocifisso da parete',              '2009900000194', '22', 'f0000000-0000-4000-a000-000000000003', 16.00, 0, 16.00, 100, 32.00, 39.00, -0.04, 1, 'C', 'Numero', '[]'),
  ('b0000000-0000-4000-a000-000000000020', 'ZZZ/OFF',   'Articolo disattivato di prova',     '2009900000200', '22', null, 1.00, 0, 1.00, 100, 2.00, 2.40, -0.04, 0, 'Z', 'Numero', '[]');
update articoli set attivo = false where codice = 'ZZZ/OFF';

-- ---------- Giacenze di partenza (movimenti "esistenza", come la migrazione dal vecchio gestionale) ----------
insert into movimenti (id, tipo, stato, sede_id, data_movimento, causale, creato_da) overriding system value values
  (1, 'esistenza', 'Definitivo', 'magazzino-centrale', current_date - 30, 'Giacenza iniziale di prova', 'admin@prova.test'),
  (2, 'esistenza', 'Definitivo', 'cal-smm-roma',       current_date - 30, 'Giacenza iniziale di prova', 'admin@prova.test'),
  (3, 'esistenza', 'Definitivo', 'cal-firenze',        current_date - 30, 'Giacenza iniziale di prova', 'admin@prova.test');
insert into movimenti_righe (movimento_id, articolo_id, quantita, prezzo, anno_acquisto)
select m, ('b0000000-0000-4000-a000-0000000000' || lpad(a::text, 2, '0'))::uuid, q, p, y from (values
  -- Magazzino Centrale
  (1, 1, 10, 20.00, 2025), (1, 1, 5, 20.00, 2026), (1, 2, 8, 27.00, 2026), (1, 4, 20, 10.50, 2024), (1, 5, 12, 12.00, 2026),
  (1, 6, 100, 2.00, 2026), (1, 7, 50, 3.00, 2026), (1, 8, 30, 5.00, 2026), (1, 12, 6, 20.00, 2025), (1, 14, 40, 1.50, 2026), (1, 16, 3, 40.00, 2023),
  -- CAL SMM Roma
  (2, 4, 3, 10.50, 2025), (2, 6, 12, 2.00, 2026), (2, 8, 4, 5.00, 2026), (2, 9, 2, 4.00, 2026), (2, 10, 25, 1.00, 2026), (2, 11, 8, 18.00, 2026),
  (2, 14, 1, 1.50, 2026), (2, 15, 6, 6.00, 2025), (2, 18, 2, 22.00, 2026), (2, 19, 1, 16.00, 2024),
  -- CAL Firenze
  (3, 6, 5, 2.00, 2026), (3, 9, 4, 4.00, 2026), (3, 14, 10, 1.50, 2026)
) as v(m, a, q, p, y);

-- ---------- Ordini aperti ----------
-- MC ordina a Ceramiche Prova (nodi e coppe per i calici): Definitivo, non ancora arrivato
insert into movimenti (id, tipo, stato, sede_id, fornitore_id, data_movimento, protocollo, creato_da)
overriding system value values (10, 'ordine_fornitore', 'Definitivo', 'magazzino-centrale', 'f0000000-0000-4000-a000-000000000001', current_date - 5, '1/' || extract(year from current_date), 'resp.mc@prova.test');
insert into movimenti_righe (id, movimento_id, articolo_id, quantita, quantita_ordinata, prezzo) overriding system value values
  (1001, 10, 'b0000000-0000-4000-a000-000000000001', 10, 10, 20.00),
  (1002, 10, 'b0000000-0000-4000-a000-000000000002', 10, 10, 27.00);
-- SMM ordina al Magazzino Centrale (fornitore-sede): da preparare
insert into movimenti (id, tipo, stato, sede_id, fornitore_id, data_movimento, protocollo, creato_da)
overriding system value values (11, 'ordine_fornitore', 'Definitivo', 'cal-smm-roma', 'f0000000-0000-4000-a000-000000000009', current_date - 3, '1/' || extract(year from current_date), 'oper.smm@prova.test');
insert into movimenti_righe (id, movimento_id, articolo_id, quantita, quantita_ordinata, prezzo) overriding system value values
  (1101, 11, 'b0000000-0000-4000-a000-000000000004', 5, 5, 10.50),
  (1102, 11, 'b0000000-0000-4000-a000-000000000006', 20, 20, 2.00),
  (1103, 11, 'b0000000-0000-4000-a000-000000000016', 1, 1, 40.00);

select setval(pg_get_serial_sequence('movimenti', 'id'), 100);
select setval(pg_get_serial_sequence('movimenti_righe', 'id'), 5000);

alter table movimenti enable trigger user;
alter table articoli enable trigger user;
-- numero interno come sul database vero (file 50): serie 200 = numero del barcode, gli altri i numeri successivi
update articoli set numero_interno = substr(barcode, 4, 9)::bigint where numero_interno is null and barcode ~ '^200\d{10}$';
update articoli a set numero_interno = m.massimo + x.rn
from (select id, row_number() over (order by codice, id) rn from articoli where numero_interno is null) x,
     (select coalesce(max(numero_interno), 0) massimo from articoli) m
where a.id = x.id;
alter table fornitori enable trigger user;
alter table fornitori_sedi enable trigger user;
alter table utenti_autorizzati enable trigger user;
alter table clienti enable trigger user;

-- ---------- Articoli per sede (database/56): elenco di partenza come nel file 56 (i trigger erano spenti durante il seed) ----------
insert into articoli_sedi (articolo_id, sede_id)
select distinct r.articolo_id, m.sede_id from movimenti_righe r join movimenti m on m.id = r.movimento_id left join fornitori f on f.id = m.fornitore_id
where not (m.tipo = 'ordine_fornitore' and f.sede_collegata is not null) on conflict do nothing;
insert into articoli_sedi (articolo_id, sede_id)
select distinct r.articolo_id, m.sede_altra_id from movimenti_righe r join movimenti m on m.id = r.movimento_id
where m.tipo = 'trasferimento_a_filiale' and m.ricevuto_il is not null and m.sede_altra_id is not null on conflict do nothing;
insert into articoli_sedi (articolo_id, sede_id) select a.id, fs.sede_id from articoli a join fornitori_sedi fs on fs.fornitore_id = a.fornitore_id on conflict do nothing;
insert into articoli_sedi (articolo_id, sede_id) select a.id, f.sede_collegata from articoli a join fornitori f on f.id = a.fornitore_id
where f.sede_collegata is not null on conflict do nothing;
