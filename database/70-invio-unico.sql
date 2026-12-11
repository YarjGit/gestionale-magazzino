-- 70 – Codice di invio unico (niente doppioni) e salvataggio in un solo passaggio di articoli e fornitori del prototipo.
-- Da eseguire dopo il 69. Prove: tests/prove/atomicita.test.js e tests/prove/fermo-database.test.js (Supabase locale).
--
-- PERCHÉ: se il database si blocca mentre si salva, la pagina non riceve risposta ma il salvataggio può finire lo stesso
-- appena il database si sblocca; ripremendo Salva si registrava un secondo carico (provato l'11/12/2026), e la vendita
-- veniva aggiunta due volte alla giornata.
-- COME: ogni scheda manda nel movimento "_invio" = un codice unico (uuid) che resta lo stesso finché il salvataggio non è
-- confermato. Il database annota il codice nella tabella invii insieme al movimento salvato, nella stessa transazione:
-- se lo stesso codice arriva di nuovo (blocco, doppio clic, pagina ricaricata) restituisce il movimento già salvato
-- invece di crearne un altro. Senza "_invio" tutto funziona come prima.
-- Le funzioni di salvataggio NON vengono riscritte: quella di oggi prende il nome _<nome>_base e al suo posto c'è un
-- "involucro" con lo stesso nome e gli stessi parametri che controlla il codice e poi chiama quella di prima.
--
-- Articoli (prototipo): salva_articolo accetta anche "_sede" (l'articolo nuovo entra nell'elenco di quella sede),
-- "_crea_barcode" (sede: crea/cambia il barcode della sede) e "_barcode_se_manca": tutto nello stesso salvataggio
-- (prima erano due o tre richieste e, se la seconda falliva, l'articolo restava fuori dall'elenco della sede).
-- Fornitori: il prototipo usa salva_fornitore (fornitore + sedi insieme) come già Angular.
--
-- ATTENZIONE: se si riesegue un file che ridefinisce salva_movimento, salva_carico, salva_movimento_ed_evadi,
-- salva_articolo o salva_fornitore (27, 28, 33, 34, 39, 43, 44, 46, 51, 63, 64 …), RIESEGUIRE ANCHE QUESTO FILE
-- (si può rieseguire quante volte si vuole: rimette l'involucro sopra la funzione nuova).
-- Non cambia nessun dato esistente.

-- ---------- tabella dei codici di invio (letta e scritta solo dalle funzioni qui sotto) ----------
create table if not exists invii (
  codice uuid primary key,
  funzione text not null,
  risultato text not null,          -- id del movimento / articolo / fornitore salvato
  fatto_il timestamptz not null default now()
);
alter table invii enable row level security;
revoke all on invii from anon, authenticated;

create or replace function _invio_da(p jsonb) returns uuid language sql immutable as $$
  select case when coalesce(p ->> '_invio', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (p ->> '_invio')::uuid end
$$;
create or replace function _invio_cerca(p_codice uuid) returns text language sql stable security definer set search_path = public as $$
  select risultato from invii where codice = p_codice
$$;
create or replace function _invio_segna(p_codice uuid, p_funzione text, p_risultato text) returns void language sql security definer set search_path = public as $$
  insert into invii (codice, funzione, risultato) values (p_codice, p_funzione, p_risultato)
  on conflict (codice) do update set risultato = excluded.risultato, funzione = excluded.funzione, fatto_il = now()
$$;
-- La pagina, dopo un salvataggio senza risposta, chiede se era arrivato: restituisce l'id salvato o null
create or replace function esito_invio(p_codice uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare v invii;
begin
  if not e_autorizzato() then raise exception 'Utente non autorizzato'; end if;
  select * into v from invii where codice = p_codice;
  if not found then return null; end if;
  -- movimento eliminato nel frattempo: come se non fosse mai arrivato
  if v.funzione in ('salva_movimento', 'salva_carico', 'salva_movimento_ed_evadi') and not exists (select 1 from movimenti where id = v.risultato::bigint) then return null; end if;
  return v.risultato;
end $$;

-- ---------- la funzione di oggi diventa _<nome>_base (solo se non c'è già l'involucro) ----------
do $$
declare f record; v_oid regprocedure;
begin
  for f in select * from (values ('salva_movimento', 'bigint, jsonb, jsonb'), ('salva_carico', 'bigint, jsonb, jsonb, bigint[]'),
      ('salva_movimento_ed_evadi', 'bigint, jsonb, jsonb, bigint[]'), ('salva_articolo', 'uuid, jsonb, timestamptz'),
      ('salva_fornitore', 'uuid, jsonb, text[]')) as x(nome, arg) loop
    v_oid := to_regprocedure(format('public.%s(%s)', f.nome, f.arg));
    if v_oid is null then raise exception 'Manca la funzione %(%): eseguire prima i file precedenti', f.nome, f.arg; end if;
    if (select prosrc from pg_proc where oid = v_oid) not like '%INVIO_UNICO%' then
      execute format('drop function if exists public._%s_base(%s)', f.nome, f.arg);
      execute format('alter function public.%s(%s) rename to _%s_base', f.nome, f.arg, f.nome);
    end if;
  end loop;
end $$;

-- ---------- involucri (stessa sicurezza della funzione di prima: salva_movimento e salva_carico "invoker") ----------
create or replace function salva_movimento(p_id bigint, p_mov jsonb, p_righe jsonb) returns bigint
language plpgsql set search_path = public as $$
-- INVIO_UNICO (database/70)
declare v_invio uuid := _invio_da(p_mov); v_r text; v_id bigint;
begin
  if v_invio is null then return _salva_movimento_base(p_id, p_mov - '_invio', p_righe); end if;
  perform pg_advisory_xact_lock(hashtextextended('invio:' || v_invio::text, 0));   -- doppio clic: il secondo aspetta il primo
  v_r := _invio_cerca(v_invio);
  if v_r is not null and exists (select 1 from movimenti where id = v_r::bigint) then return v_r::bigint; end if;
  v_id := _salva_movimento_base(p_id, p_mov - '_invio', p_righe);
  perform _invio_segna(v_invio, 'salva_movimento', v_id::text);
  return v_id;
end $$;

create or replace function salva_carico(p_id bigint, p_mov jsonb, p_righe jsonb, p_ordini bigint[]) returns bigint
language plpgsql set search_path = public as $$
-- INVIO_UNICO (database/70)
declare v_invio uuid := _invio_da(p_mov); v_r text; v_id bigint;
begin
  if v_invio is null then return _salva_carico_base(p_id, p_mov - '_invio', p_righe, p_ordini); end if;
  perform pg_advisory_xact_lock(hashtextextended('invio:' || v_invio::text, 0));
  v_r := _invio_cerca(v_invio);
  if v_r is not null and exists (select 1 from movimenti where id = v_r::bigint) then return v_r::bigint; end if;
  v_id := _salva_carico_base(p_id, p_mov - '_invio', p_righe, p_ordini);
  perform _invio_segna(v_invio, 'salva_carico', v_id::text);
  return v_id;
end $$;

create or replace function salva_movimento_ed_evadi(p_id bigint, p_mov jsonb, p_righe jsonb, p_evadi bigint[]) returns bigint
language plpgsql security definer set search_path = public as $$
-- INVIO_UNICO (database/70)
declare v_invio uuid := _invio_da(p_mov); v_r text; v_id bigint;
begin
  if v_invio is null then return _salva_movimento_ed_evadi_base(p_id, p_mov - '_invio', p_righe, p_evadi); end if;
  perform pg_advisory_xact_lock(hashtextextended('invio:' || v_invio::text, 0));
  v_r := _invio_cerca(v_invio);
  if v_r is not null and exists (select 1 from movimenti where id = v_r::bigint) then return v_r::bigint; end if;
  v_id := _salva_movimento_ed_evadi_base(p_id, p_mov - '_invio', p_righe, p_evadi);
  perform _invio_segna(v_invio, 'salva_movimento_ed_evadi', v_id::text);
  return v_id;
end $$;

create or replace function salva_articolo(p_id uuid, p_dati jsonb, p_versione timestamptz default null) returns uuid
language plpgsql security definer set search_path = public as $$
-- INVIO_UNICO (database/70)
declare v_invio uuid := _invio_da(p_dati); v_r text; v_id uuid;
  v_sede text := nullif(p_dati ->> '_sede', ''); v_crea text := nullif(p_dati ->> '_crea_barcode', ''); v_bc text := nullif(p_dati ->> '_barcode_se_manca', '');
begin
  if v_invio is not null then
    perform pg_advisory_xact_lock(hashtextextended('invio:' || v_invio::text, 0));
    v_r := _invio_cerca(v_invio);
    if v_r is not null and exists (select 1 from articoli where id = v_r::uuid) then return v_r::uuid; end if;
  end if;
  v_id := _salva_articolo_base(p_id, p_dati - '_invio' - '_sede' - '_crea_barcode' - '_barcode_se_manca', p_versione);
  if v_bc is not null then update articoli set barcode = v_bc where id = v_id and barcode is null; end if;
  if v_sede is not null then perform articolo_in_sede(v_id, v_sede); end if;
  if v_crea is not null then perform crea_barcode(v_id, null, null, v_crea); end if;
  if v_invio is not null then perform _invio_segna(v_invio, 'salva_articolo', v_id::text); end if;
  return v_id;
end $$;

create or replace function salva_fornitore(p_id uuid, p_dati jsonb, p_sedi text[] default null) returns uuid
language plpgsql security definer set search_path = public as $$
-- INVIO_UNICO (database/70)
declare v_invio uuid := _invio_da(p_dati); v_r text; v_id uuid;
begin
  if v_invio is not null then
    perform pg_advisory_xact_lock(hashtextextended('invio:' || v_invio::text, 0));
    v_r := _invio_cerca(v_invio);
    if v_r is not null and exists (select 1 from fornitori where id = v_r::uuid) then return v_r::uuid; end if;
  end if;
  v_id := _salva_fornitore_base(p_id, p_dati - '_invio', p_sedi);
  if v_invio is not null then perform _invio_segna(v_invio, 'salva_fornitore', v_id::text); end if;
  return v_id;
end $$;

grant execute on function salva_movimento(bigint, jsonb, jsonb), salva_carico(bigint, jsonb, jsonb, bigint[]),
  salva_movimento_ed_evadi(bigint, jsonb, jsonb, bigint[]), salva_articolo(uuid, jsonb, timestamptz), salva_fornitore(uuid, jsonb, text[]),
  esito_invio(uuid), _invio_cerca(uuid), _invio_segna(uuid, text, text), _invio_da(jsonb) to authenticated;

notify pgrst, 'reload schema';

-- controllo: deve dare 5 (involucri al loro posto)
select count(*) as involucri from pg_proc where proname in ('salva_movimento', 'salva_carico', 'salva_movimento_ed_evadi', 'salva_articolo', 'salva_fornitore')
  and prosrc like '%INVIO_UNICO%';
