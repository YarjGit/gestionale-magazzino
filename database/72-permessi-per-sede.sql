-- ============================================================================================================
-- 72 – Permessi per sede (12/12/2026, chiesto dall'utente): in "Utenti Sito" l'amministratore sceglie per ogni utente e per ogni
--      sede: ✏️ Lavora (colonna sedi) / 👁 Solo lettura (colonna nuova sedi_lettura) / Nessuno (la sede non compare nel suo tasto sede).
--      Si SALVA solo nelle sedi "Lavora". Gli amministratori lavorano ovunque. Utenti Sito: solo gli amministratori.
--      Primo caso: info.online@… lavora solo al Magazzino Centrale e a CAL SMM può solo guardare (il file, la prima volta,
--      mette a ogni utente tutte le altre sedi in "Solo lettura": poi l'amministratore toglie quelle che non servono).
--      Se si riesegue il 33, rieseguire il 72 (salva_utente).
--      Aggiorna il vecchio 36 (mai eseguito) ai file arrivati dopo (inventario, articoli e fornitori per sede, barcode per sede, 63, 70).
--
-- ⚠ PRIMA DI ESEGUIRLO: la domanda qui sotto elenca chi non è amministratore e non ha nessuna sede spuntata.
--   Deve dare 0 righe: chi non ha sede (e non è amministratore) da quel momento non può più salvare niente.
-- select email, nome from utenti_autorizzati where not coalesce(bloccato, false) and not ('amministratore' = any(coalesce(ruoli, '{}'))) and coalesce(array_length(sedi, 1), 0) = 0;
--
-- Vale sia per il prototipo sia per Angular, perché il controllo è nel database (sulle tabelle), non nella pagina.
-- Restano permessi, perché servono al lavoro tra sedi:
--   • chi RICEVE un trasferimento conferma l'arrivo (solo "ricevuto il / da") anche se il movimento è dell'altra sede;
--   • la sede che PREPARA l'ordine di una filiale (es. il Magazzino Centrale per CAL SMM) lo mette "Evaso",
--     e lo rimette "Definitivo" se annulla o elimina il trasferimento fatto da quell'ordine (solo lo stato);
--   • le anagrafiche comuni (articoli, fornitori, clienti) restano modificabili da tutti gli utenti autorizzati,
--     ma l'ELENCO della sede (articoli_sedi, fornitori_sedi) e i barcode della sede (barcode_per_sede) solo dalla sede stessa.
-- Non controllati: SQL Editor e script (non sono "utenti collegati") e le funzioni sicure che controllano da sole
-- (impostano gestionale.funzione_sicura, es. ricevi_con_mancanti).
-- Per tornare come prima: parte "PER TORNARE INDIETRO" in fondo.
-- ============================================================================================================

-- ---------- Sedi di ogni utente: "Lavora" (sedi) e "Solo lettura" (sedi_lettura), da Utenti Sito ----------
-- sedi          = sedi in cui l'utente LAVORA (salva movimenti, articoli della sede, barcode…)
-- sedi_lettura  = sedi in cui l'utente può solo GUARDARE (le sceglie dal tasto sede, ma non salva)
-- Le sedi in nessuna delle due non compaiono nel suo tasto sede. Gli amministratori vedono e lavorano ovunque.
-- La prima volta (colonna nuova) ogni utente riceve in "Solo lettura" tutte le altre sedi: così nessuno perde quello che vede oggi.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'utenti_autorizzati' and column_name = 'sedi_lettura') then
    alter table utenti_autorizzati add column sedi_lettura text[] not null default '{}';
    update utenti_autorizzati u set sedi_lettura = coalesce((select array_agg(s.id order by s.id) from sedi s where not s.id = any(coalesce(u.sedi, '{}'))), '{}')
    where not ('amministratore' = any(coalesce(u.ruoli, '{}')));
  end if;
end $$;
-- una sede non può essere insieme "Lavora" e "Solo lettura": vince "Lavora"
create or replace function _sedi_utente_pulite() returns trigger language plpgsql set search_path = public as $$
begin
  new.sedi := coalesce(new.sedi, '{}');
  new.sedi_lettura := coalesce((select array_agg(x order by x) from unnest(coalesce(new.sedi_lettura, '{}')) x where not x = any(new.sedi)), '{}');
  return new;
end $$;
drop trigger if exists sedi_utente_pulite on utenti_autorizzati;
create trigger sedi_utente_pulite before insert or update on utenti_autorizzati for each row execute function _sedi_utente_pulite();

-- Utenti Sito solo per gli amministratori (12/12/2026, chiesto dall'utente): chi non è amministratore legge solo la SUA riga
-- (serve al tasto sede per sapere dove lavora); l'elenco di tutti gli utenti lo vedono solo gli amministratori
-- (la regola "cambiano_amministratori" del 25 vale già per tutto, lettura compresa).
drop policy if exists leggono_autorizzati on utenti_autorizzati;
drop policy if exists leggono_se_stessi on utenti_autorizzati;
create policy leggono_se_stessi on utenti_autorizzati for select to authenticated
  using (lower(email) = lower(auth.jwt() ->> 'email') and e_autorizzato());

-- salva_utente (Angular, prima nel 33) ora salva anche "Solo lettura" (sedi_lettura). Se si riesegue il 33, rieseguire il 72.
create or replace function salva_utente(p_email text, p_dati jsonb, p_nuovo boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(trim(p_email)); v_io text := lower(auth.jwt() ->> 'email');
begin
  if not e_amministratore() then raise exception 'Solo gli amministratori possono gestire gli utenti'; end if;
  if v_email = v_io and (coalesce((p_dati ->> 'bloccato')::boolean, false)
     or (p_dati ? 'ruoli' and not (p_dati -> 'ruoli') ? 'amministratore')) then
    raise exception 'Non puoi bloccare te stesso o toglierti il ruolo di amministratore';
  end if;
  if p_nuovo then
    insert into utenti_autorizzati (email, nome, ruoli, bloccato, sedi, sedi_lettura)
    values (v_email, p_dati ->> 'nome', coalesce(array(select jsonb_array_elements_text(p_dati -> 'ruoli')), '{operatore}'),
            coalesce((p_dati ->> 'bloccato')::boolean, false), coalesce(array(select jsonb_array_elements_text(p_dati -> 'sedi')), '{}'),
            coalesce(array(select jsonb_array_elements_text(p_dati -> 'sedi_lettura')), '{}'));
  else
    update utenti_autorizzati set
      nome = coalesce(p_dati ->> 'nome', nome),
      ruoli = case when p_dati ? 'ruoli' then array(select jsonb_array_elements_text(p_dati -> 'ruoli')) else ruoli end,
      bloccato = coalesce((p_dati ->> 'bloccato')::boolean, bloccato),
      sedi = case when p_dati ? 'sedi' then array(select jsonb_array_elements_text(p_dati -> 'sedi')) else sedi end,
      sedi_lettura = case when p_dati ? 'sedi_lettura' then array(select jsonb_array_elements_text(p_dati -> 'sedi_lettura')) else sedi_lettura end
    where lower(email) = v_email;
    if not found then raise exception 'Utente % non trovato', v_email; end if;
  end if;
end $$;

-- ---------- Regola: può salvare in questa sede? ----------
create or replace function puo_scrivere_sede(p_sede text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from utenti_autorizzati u
    where lower(u.email) = lower(auth.jwt() ->> 'email') and not coalesce(u.bloccato, false)
      and ('amministratore' = any(coalesce(u.ruoli, '{}')) or p_sede = any(coalesce(u.sedi, '{}'))));
$$;

-- solo le richieste fatte da una persona collegata (pagine) vengono controllate
create or replace function _da_controllare() returns boolean
language sql stable set search_path = public as $$
  select coalesce(current_setting('gestionale.funzione_sicura', true), '') <> '1'
     and coalesce(auth.jwt() ->> 'role', '') = 'authenticated';
$$;

-- colonne cambiate tra due versioni della stessa riga (senza le date e l'autore della modifica)
create or replace function _colonne_cambiate(p_vecchio jsonb, p_nuovo jsonb) returns text[]
language sql immutable as $$
  select coalesce(array_agg(k), '{}') from jsonb_object_keys(p_nuovo) k
  where k not in ('modificato_il', 'modificato_da') and p_nuovo -> k is distinct from p_vecchio -> k;
$$;

-- ---------- Movimenti ----------
create or replace function controlla_sede_movimenti() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_cambiate text[];
begin
  if not _da_controllare() then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    if puo_scrivere_sede(new.sede_id) then return new; end if;
    raise exception 'SEDE_NON_TUA|Puoi guardare i dati di questa sede, ma non salvare: il tuo utente lavora solo nella sua sede (%)', new.sede_id;
  elsif tg_op = 'DELETE' then
    if puo_scrivere_sede(old.sede_id) then return old; end if;
    raise exception 'SEDE_NON_TUA|Puoi guardare i dati di questa sede, ma non eliminare: il tuo utente lavora solo nella sua sede (%)', old.sede_id;
  end if;
  -- UPDATE
  if puo_scrivere_sede(old.sede_id) and puo_scrivere_sede(new.sede_id) then return new; end if;
  v_cambiate := _colonne_cambiate(to_jsonb(old), to_jsonb(new));
  -- chi riceve conferma l'arrivo del trasferimento
  if old.tipo = 'trasferimento_a_filiale' and new.sede_id = old.sede_id and puo_scrivere_sede(old.sede_altra_id)
     and v_cambiate <@ array['ricevuto_il', 'ricevuto_da'] then return new; end if;
  -- la sede che prepara l'ordine di una filiale lo mette "Evaso" (o lo riapre "Definitivo" se il trasferimento si annulla)
  if old.tipo = 'ordine_fornitore' and v_cambiate <@ array['stato'] and new.stato in ('Evaso', 'Definitivo') and old.stato in ('Evaso', 'Definitivo')
     and exists (select 1 from fornitori f where f.id = old.fornitore_id and f.sede_collegata is not null and puo_scrivere_sede(f.sede_collegata)) then return new; end if;
  raise exception 'SEDE_NON_TUA|Puoi guardare i dati di questa sede, ma non modificarli: il tuo utente lavora solo nella sua sede (%)', old.sede_id;
end $$;
drop trigger if exists controlla_sede on movimenti;
create trigger controlla_sede before insert or update or delete on movimenti for each row execute function controlla_sede_movimenti();

-- ---------- Righe dei movimenti: come il movimento a cui appartengono ----------
create or replace function controlla_sede_righe() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sede text;
begin
  if not _da_controllare() then return coalesce(new, old); end if;
  select sede_id into v_sede from movimenti where id = coalesce(new.movimento_id, old.movimento_id);
  if v_sede is null or puo_scrivere_sede(v_sede) then return coalesce(new, old); end if;
  raise exception 'SEDE_NON_TUA|Puoi guardare i dati di questa sede, ma non modificarli: il tuo utente lavora solo nella sua sede (%)', v_sede;
end $$;
drop trigger if exists controlla_sede on movimenti_righe;
create trigger controlla_sede before insert or update or delete on movimenti_righe for each row execute function controlla_sede_righe();

-- ---------- Inevasi cancellati: solo la sede che deve mandare la merce ----------
create or replace function controlla_sede_annullati() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sede text;
begin
  if not _da_controllare() then return coalesce(new, old); end if;
  select sede_fornitrice into v_sede from inevasi where ordine_riga_id = coalesce(new.ordine_riga_id, old.ordine_riga_id);
  if v_sede is null or puo_scrivere_sede(v_sede) then return coalesce(new, old); end if;
  raise exception 'SEDE_NON_TUA|Solo la sede che deve mandare la merce può cancellare l''inevaso';
end $$;
drop trigger if exists controlla_sede on inevasi_annullati;
create trigger controlla_sede before insert or update or delete on inevasi_annullati for each row execute function controlla_sede_annullati();

-- ---------- Elenco articoli e fornitori della sede, barcode della sede: solo la sede stessa ----------
create or replace function controlla_sede_elenco() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not _da_controllare() then return coalesce(new, old); end if;
  if (tg_op = 'INSERT' or puo_scrivere_sede(old.sede_id)) and (tg_op = 'DELETE' or puo_scrivere_sede(new.sede_id)) then return coalesce(new, old); end if;
  raise exception 'SEDE_NON_TUA|Puoi guardare i dati di questa sede, ma non modificarli: il tuo utente lavora solo nella sua sede (%)', coalesce(new.sede_id, old.sede_id);
end $$;
drop trigger if exists controlla_sede on articoli_sedi;
create trigger controlla_sede before insert or update or delete on articoli_sedi for each row execute function controlla_sede_elenco();
drop trigger if exists controlla_sede on fornitori_sedi;
create trigger controlla_sede before insert or update or delete on fornitori_sedi for each row execute function controlla_sede_elenco();
drop trigger if exists controlla_sede on barcode_per_sede;
create trigger controlla_sede before insert or update or delete on barcode_per_sede for each row execute function controlla_sede_elenco();

revoke execute on function controlla_sede_movimenti(), controlla_sede_righe(), controlla_sede_annullati(), controlla_sede_elenco() from public, anon, authenticated;

-- Controllo: deve dare 6 (movimenti, righe, inevasi cancellati, elenco articoli, elenco fornitori, barcode della sede)
select count(*) as trigger_ok from pg_trigger where tgname = 'controlla_sede' and not tgisinternal;

-- ---------- PER TORNARE INDIETRO (tutti possono di nuovo salvare in tutte le sedi) ----------
-- drop trigger if exists controlla_sede on movimenti;
-- drop trigger if exists controlla_sede on movimenti_righe;
-- drop trigger if exists controlla_sede on inevasi_annullati;
-- drop trigger if exists controlla_sede on articoli_sedi;
-- drop trigger if exists controlla_sede on fornitori_sedi;
-- drop trigger if exists controlla_sede on barcode_per_sede;
-- create or replace function puo_scrivere_sede(p_sede text) returns boolean language sql stable security definer set search_path = public as $f$ select e_autorizzato(); $f$;
