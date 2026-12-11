-- ============================================================================================================
-- 65 – Barcode per sede (deciso dall'utente l'11/12/2026): ogni sede ha i SUOI barcode, indipendenti dalle altre.
-- ============================================================================================================
-- Perché: nel vecchio gestionale ogni sede dava i propri barcode agli articoli. Nel nuovo, con un solo barcode per articolo,
-- il Magazzino Centrale leggeva i numeri di CAL SMM (una casula risultava un colorante). Adesso:
--   - tabella barcode_per_sede: per ogni sede e articolo uno o più barcode (uno "principale", quello che si stampa; gli altri
--     sono "extra", letti dalla pistola ma non stampati). Lo stesso numero in due sedi diverse non è più un problema.
--   - in una sede la pistola e la ricerca riconoscono SOLO i barcode di quella sede; il barcode della serie interna 200 dell'articolo
--     (creato dal gestionale, mai doppio) vale in ogni sede che non ha ancora i suoi barcode per quell'articolo, e quelli con
--     l'anno (dal 2027, dal numero interno) valgono sempre.
--   - "Crea barcode" e "Cambia barcode" valgono solo per la sede di lavoro.
-- Compatibilità: le funzioni hanno un parametro p_sede facoltativo; senza sede (null) si comportano come prima (articoli.barcode).
-- articoli.barcode resta: è il barcode della serie 200 (o il vecchio barcode senza sede); le sedi non lo leggono più, tranne il 200.
--
-- Dati di partenza: ogni sede che ha un elenco di articoli (articoli_sedi), TRANNE il Magazzino Centrale, riceve una copia dei
-- barcode che l'articolo ha oggi (così CAL SMM, CAL Bari ecc. non perdono nulla). Il Magazzino Centrale parte senza barcode vecchi
-- e li riceve dal file 66 (barcode del vecchio gestionale del Centrale, esportazione dell'11/12/2026).
-- Da eseguire dopo il 64. Rieseguibile. Se si riesegue il 34, 50, 55, 56, 62 o 64, rieseguire anche questo.
-- ============================================================================================================

-- 1) Tabella dei barcode per sede
create table if not exists barcode_per_sede (
  id          bigserial primary key,
  articolo_id uuid not null references articoli(id) on delete cascade,
  sede_id     text not null references sedi(id) on delete cascade,
  barcode     text not null check (btrim(barcode) <> '' and barcode !~ '^2(0[1-9]|[1-4]\d)\d{10}$'),
  principale  boolean not null default false,
  creato_il   timestamptz not null default now(),
  unique (articolo_id, sede_id, barcode)
);
create index if not exists barcode_per_sede_barcode on barcode_per_sede (sede_id, lower(barcode));
create index if not exists barcode_per_sede_articolo on barcode_per_sede (sede_id, articolo_id);
create unique index if not exists barcode_per_sede_un_principale on barcode_per_sede (articolo_id, sede_id) where principale;

alter table barcode_per_sede enable row level security;
drop policy if exists solo_autorizzati on barcode_per_sede;
-- (select …) = il controllo si fa una volta per ricerca, non per ogni riga: con migliaia di barcode fa la differenza
create policy solo_autorizzati on barcode_per_sede for all to authenticated using ((select e_autorizzato())) with check ((select e_autorizzato()));

-- un articolo tolto dall'elenco di una sede perde i barcode di quella sede
create or replace function _togli_barcode_sede() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from barcode_per_sede where articolo_id = old.articolo_id and sede_id = old.sede_id;
  return old;
end $$;
drop trigger if exists articoli_sedi_togli_barcode on articoli_sedi;
create trigger articoli_sedi_togli_barcode after delete on articoli_sedi
  for each row execute function _togli_barcode_sede();

-- 2) Barcode di un articolo in una sede
--    senza sede (null): come prima, il barcode dell'articolo; con la sede: quelli della sede (principale per primo)
--    oppure, se la sede non ha barcode suoi per l'articolo, il barcode della serie 200 dell'articolo (creato dal gestionale)
create or replace function barcodes_sede(p_articolo uuid, p_sede text) returns text[]
language sql stable set search_path = public as $$
  select case when p_sede is null then
      coalesce((select array[a.barcode] from articoli a where a.id = p_articolo and coalesce(a.barcode, '') <> ''), '{}')
    else
      coalesce((select array_agg(d.barcode order by d.o, d.i) from (
          select distinct on (t.barcode) t.barcode, t.o, t.i from (
            select b.barcode, case when b.principale then 0 else 1 end as o, b.id as i
              from barcode_per_sede b where b.articolo_id = p_articolo and b.sede_id = p_sede
            union all
            select a.barcode, 2, 0 from articoli a where a.id = p_articolo and a.barcode ~ '^200\d{10}$'
               and not exists (select 1 from barcode_per_sede b where b.articolo_id = p_articolo and b.sede_id = p_sede)
          ) t order by t.barcode, t.o, t.i) d), '{}')
    end;
$$;

create or replace function barcode_sede(p_articolo uuid, p_sede text) returns text
language sql stable set search_path = public as $$
  select (barcodes_sede(p_articolo, p_sede))[1];
$$;

-- articoli che in quella sede hanno quel barcode (maiuscole e minuscole uguali)
create or replace function articoli_per_barcode(p_barcode text, p_sede text) returns setof uuid
language sql stable set search_path = public as $$
  select a.id from articoli a
   where coalesce(trim(p_barcode), '') <> '' and p_sede is null and lower(a.barcode) = lower(trim(p_barcode))
  union
  select b.articolo_id from barcode_per_sede b
   where coalesce(trim(p_barcode), '') <> '' and p_sede is not null and b.sede_id = p_sede and lower(b.barcode) = lower(trim(p_barcode))
  union
  select a.id from articoli a
   where coalesce(trim(p_barcode), '') <> '' and p_sede is not null and a.barcode ~ '^200\d{10}$' and a.barcode = trim(p_barcode)
     and not exists (select 1 from barcode_per_sede b where b.articolo_id = a.id and b.sede_id = p_sede);
$$;

-- unisce i barcode letti per la sede con quello della serie 200 dell'articolo (usato dalle ricerche e dagli elenchi: una lettura sola per sede)
create or replace function _unisci_barcode(p_bcs text[], p_barcode_200 text) returns text[]
language sql immutable as $$
  select case when coalesce(cardinality(p_bcs), 0) = 0 and p_barcode_200 ~ '^200\d{10}$' then array[p_barcode_200]
              else coalesce(p_bcs, '{}') end;
$$;

-- barcode di tanti articoli in una volta, per le pagine che li leggono dalla tabella articoli (schede, etichette)
create or replace function barcode_articoli(p_articoli uuid[], p_sede text)
returns table (articolo_id uuid, barcode text, altri text[])
language sql stable set search_path = public as $$
  select x.id, b[1], b[2:]
  from unnest(coalesce(p_articoli, '{}')) x(id) cross join lateral (select barcodes_sede(x.id, p_sede) as b) y;
$$;

-- 3) Numeri della serie 200: unico contatore, ora anche sui barcode 200 scritti nelle sedi
create or replace function _prossimo_numero_interno() returns bigint
language plpgsql volatile security definer set search_path = public as $$
declare v_n bigint;
begin
  perform pg_advisory_xact_lock(hashtext('barcode:200'));
  select greatest(coalesce((select max(numero_interno) from articoli), 0),
                  coalesce((select max(substr(barcode, 4, 9)::bigint) from articoli where barcode ~ '^200\d{10}$'), 0),
                  coalesce((select max(substr(barcode, 4, 9)::bigint) from barcode_per_sede where barcode ~ '^200\d{10}$'), 0)) + 1 into v_n;
  return v_n;
end $$;

create or replace function nuovo_barcode() returns text
language plpgsql volatile security definer set search_path = public as $$
declare v_n bigint; v_dodici text; v_somma int; i int; v_codice text;
begin
  v_n := _prossimo_numero_interno();   -- prende anche il lucchetto
  loop
    v_dodici := '200' || lpad(v_n::text, 9, '0');
    v_somma := 0;
    for i in 1..12 loop v_somma := v_somma + substr(v_dodici, i, 1)::int * case when i % 2 = 0 then 3 else 1 end; end loop;
    v_codice := v_dodici || ((10 - v_somma % 10) % 10)::text;
    exit when not exists (select 1 from articoli where barcode = v_codice or numero_interno = v_n)
          and not exists (select 1 from barcode_per_sede where barcode = v_codice);
    v_n := v_n + 1;
  end loop;
  return v_codice;
end $$;

-- 4) Cosa non va nel barcode di un articolo (null = va bene). Con la sede: il "doppio" vale solo dentro la sede.
drop function if exists _barcode_problema(text, uuid);
create or replace function _barcode_problema(p_barcode text, p_articolo uuid, p_sede text default null) returns text
language sql stable security definer set search_path = public as $$
  select case
    when coalesce(trim(p_barcode), '') = '' then 'manca'
    when p_barcode <> trim(p_barcode) or p_barcode ~ '\s' then 'contiene spazi'
    when p_barcode !~ '^[!-~]+$' then 'contiene caratteri che la stampante delle etichette non sa scrivere'
    when length(p_barcode) > 30 then 'troppo lungo per l''etichetta'
    when p_barcode ~ '^\d{13}$' and right(p_barcode, 1) <> ((10 - (
           (substr(p_barcode, 1, 1)::int + substr(p_barcode, 3, 1)::int + substr(p_barcode, 5, 1)::int + substr(p_barcode, 7, 1)::int
          + substr(p_barcode, 9, 1)::int + substr(p_barcode, 11, 1)::int)
          + 3 * (substr(p_barcode, 2, 1)::int + substr(p_barcode, 4, 1)::int + substr(p_barcode, 6, 1)::int + substr(p_barcode, 8, 1)::int
          + substr(p_barcode, 10, 1)::int + substr(p_barcode, 12, 1)::int)) % 10) % 10)::text
      then 'cifra di controllo sbagliata'
    when exists (select 1 from articoli_per_barcode(p_barcode, p_sede) i
                  join articoli o on o.id = i and o.id is distinct from p_articolo and o.attivo is not false)
      then 'uguale a quello di ' || (select string_agg(o.codice, ', ' order by o.codice)
                                      from articoli_per_barcode(p_barcode, p_sede) i
                                      join articoli o on o.id = i and o.id is distinct from p_articolo and o.attivo is not false)
  end;
$$;
revoke execute on function _barcode_problema(text, uuid, text) from public, anon;
grant execute on function _barcode_problema(text, uuid, text) to authenticated;

drop function if exists articoli_barcode_da_sistemare(int);
create or replace function articoli_barcode_da_sistemare(p_quanti int default 500, p_sede text default null)
returns table (id uuid, codice text, descrizione text, barcode text, problema text)
language sql stable security invoker set search_path = public as $$
  select a.id, a.codice, a.descrizione, b.barcode, p.problema
  from articoli a
  cross join lateral (select barcode_sede(a.id, p_sede) as barcode) b
  cross join lateral (select _barcode_problema(b.barcode, a.id, p_sede) as problema) p
  where a.attivo is not false and p.problema is not null
    and (p_sede is null or exists (select 1 from articoli_sedi s where s.articolo_id = a.id and s.sede_id = p_sede))
  order by a.codice
  limit greatest(1, least(p_quanti, 5000));
$$;
grant execute on function articoli_barcode_da_sistemare(int, text) to authenticated;

drop function if exists barcode_problemi(uuid[]);
create or replace function barcode_problemi(p_articoli uuid[], p_sede text default null)
returns table (articolo_id uuid, problema text)
language sql stable security invoker set search_path = public as $$
  select a.id, p.problema
  from articoli a cross join lateral (select _barcode_problema(barcode_sede(a.id, p_sede), a.id, p_sede) as problema) p
  where a.id = any(coalesce(p_articoli, '{}')) and p.problema is not null;
$$;
grant execute on function barcode_problemi(uuid[], text) to authenticated;

-- 5) Crea / cambia il barcode di un articolo NELLA SEDE (le altre sedi non cambiano)
drop function if exists crea_barcode(uuid, text, text);
create or replace function crea_barcode(p_articolo uuid, p_barcode text default null, p_motivo text default null, p_sede text default null) returns text
language plpgsql security definer set search_path = public as $$
declare a articoli; v_nuovo text; v_dodici text; v_problema text; v_somma int := 0; i int; v_tolto text; v_attuale text; v_sede text;
begin
  if not e_autorizzato() then raise exception 'Utente non autorizzato'; end if;
  perform pg_advisory_xact_lock(hashtext('barcode:200'));   -- stesso lucchetto di nuovo_barcode e dei numeri interni
  select * into a from articoli where id = p_articolo for update;
  if not found then raise exception 'Articolo non trovato'; end if;
  if a.attivo is false then raise exception 'BARCODE_ARTICOLO_DISATTIVATO|L''articolo % è disattivato: il barcode si crea sull''articolo che si usa', a.codice; end if;
  if p_sede is not null then
    select nome into v_sede from sedi where id = p_sede;
    if v_sede is null then raise exception 'Sede non trovata'; end if;
  end if;
  v_attuale := barcode_sede(a.id, p_sede);
  -- un barcode che funziona si cambia solo con un motivo (le etichette già attaccate smettono di funzionare)
  if _barcode_problema(v_attuale, a.id, p_sede) is null and coalesce(trim(p_motivo), '') = '' then
    raise exception 'BARCODE_GIA_VALIDO|% ha già il barcode % che funziona: per cambiarlo scrivi il motivo (le sue etichette non andranno più)', a.codice, v_attuale;
  end if;

  if coalesce(trim(p_barcode), '') = '' then
    -- serie 200 con il numero interno dell'articolo, se nessuno lo usa; altrimenti il primo libero
    v_dodici := '200' || lpad(a.numero_interno::text, 9, '0');
    for i in 1..12 loop v_somma := v_somma + substr(v_dodici, i, 1)::int * case when i % 2 = 0 then 3 else 1 end; end loop;
    v_nuovo := v_dodici || ((10 - v_somma % 10) % 10)::text;
    if a.numero_interno is null or a.numero_interno > 999999999 or v_nuovo = v_attuale
       or exists (select 1 from articoli o where o.barcode = v_nuovo and o.id <> a.id)
       or exists (select 1 from barcode_per_sede b where b.barcode = v_nuovo and b.articolo_id <> a.id) then
      v_nuovo := nuovo_barcode();
    end if;
  else
    v_nuovo := trim(p_barcode);
    if v_nuovo ~ '^2(0[1-9]|[1-4]\d)\d{10}$' then
      raise exception 'BARCODE_CON_ANNO|% è un barcode con l''anno: non si può dare a un articolo', v_nuovo;
    end if;
    v_problema := _barcode_problema(v_nuovo, a.id, p_sede);
    if v_problema is not null then raise exception 'BARCODE_NON_VALIDO|Il barcode % non va: %', v_nuovo, v_problema; end if;
    -- era di un articolo disattivato (es. codice unito col 54): passa a questo solo perché è stato scelto a mano
    select string_agg(o.codice, ', ') into v_tolto from articoli o
      where o.id <> a.id and o.attivo is false and o.id in (select articoli_per_barcode(v_nuovo, p_sede));
  end if;
  if v_nuovo is not distinct from v_attuale then return v_nuovo; end if;

  if p_sede is null then
    -- senza sede: come prima, barcode dell'articolo
    if v_tolto is not null then
      update articoli set barcode = null, modificato_il = now(),
             annotazioni = concat_ws(E'\n', nullif(annotazioni, ''), format('Barcode %s passato a %s il %s', v_nuovo, a.codice, to_char(now() at time zone 'Europe/Rome', 'DD/MM/YYYY')))
      where barcode = v_nuovo and id <> a.id and attivo is false;
    end if;
    update articoli set barcode = v_nuovo, modificato_il = now(),
           annotazioni = case when coalesce(a.barcode, '') = '' and v_tolto is null then annotazioni
             else concat_ws(E'\n', nullif(annotazioni, ''), format('Barcode %s il %s%s%s',
                    case when coalesce(a.barcode, '') = '' then 'creato' else 'cambiato (prima ' || a.barcode || ')' end,
                    to_char(now() at time zone 'Europe/Rome', 'DD/MM/YYYY'),
                    coalesce(' – preso da ' || v_tolto, ''), coalesce(' – ' || nullif(trim(p_motivo), ''), ''))) end
    where id = a.id;
    return v_nuovo;
  end if;

  -- con la sede: solo la tabella dei barcode di quella sede
  if v_tolto is not null then
    delete from barcode_per_sede where sede_id = p_sede and lower(barcode) = lower(v_nuovo) and articolo_id <> a.id
      and articolo_id in (select id from articoli where attivo is false);
  end if;
  delete from barcode_per_sede where articolo_id = a.id and sede_id = p_sede and principale;   -- quello di prima non vale più in questa sede
  insert into barcode_per_sede (articolo_id, sede_id, barcode, principale)
  values (a.id, p_sede, v_nuovo, true)
  on conflict (articolo_id, sede_id, barcode) do update set principale = true;
  update articoli set modificato_il = now(),
         annotazioni = concat_ws(E'\n', nullif(annotazioni, ''), format('Barcode %s in %s il %s%s%s%s',
                case when coalesce(v_attuale, '') = '' then 'creato' else 'cambiato (prima ' || v_attuale || ')' end,
                v_sede, to_char(now() at time zone 'Europe/Rome', 'DD/MM/YYYY'),
                coalesce(' – preso da ' || v_tolto, ''), coalesce(' – ' || nullif(trim(p_motivo), ''), ''), ''))
  where id = a.id;
  return v_nuovo;
end $$;
grant execute on function crea_barcode(uuid, text, text, text) to authenticated;

-- 6) Ricerca articoli (pistola e campi "aggiungi articolo"): con p_sede legge solo i barcode di quella sede
create or replace function cerca_articoli(p_testo text, p_sede text, p_fornitore uuid default null, p_solo_fornitore boolean default false,
  p_sede_altra text default null, p_quanti int default 50)
returns table (id uuid, codice text, descrizione text, barcode text, fornitore_id uuid, costo_netto numeric, prezzo_vendita_ivato numeric,
  iva numeric, anno_listino int, unita_misura text, giacenza numeric, giacenza_altra numeric, altro_fornitore boolean, esatto boolean)
language sql stable security invoker set search_path = public as $$
  with t as (select lower(trim(coalesce(p_testo, ''))) as testo,
                    -- etichetta con l'anno (dal 2027): l'articolo è quello del numero interno, l'anno qui non conta
                    (select l.articolo_id from leggi_barcode(p_testo) l where l.anno is not null limit 1) as da_barcode),
  esatti as (select articoli_per_barcode(p_testo, p_sede) as articolo_id),
  sb as materialized (select b.articolo_id, array_agg(b.barcode order by (not b.principale), b.id) as bcs from barcode_per_sede b where b.sede_id = p_sede group by b.articolo_id),
  -- articoli dell'elenco della sede a cui si ordina (fornitore = una sede), qualunque sia il loro fornitore
  della_sede as (select s.articolo_id from articoli_sedi s where p_sede_altra is not null and s.sede_id = p_sede_altra),
  parole as (select array_remove(regexp_split_to_array((select testo from t), '\s+'), '') as p),
  trovati as (
    select a.*, bs.codici as barcodes_sede,
      (a.id = (select da_barcode from t) or a.id in (select articolo_id from esatti) or lower(a.codice) = (select testo from t)) is true as e_esatto,
      case when lower(a.codice) like (select testo from t) || '%' then 1 when lower(a.codice) like '%' || (select testo from t) || '%' then 2 else 3 end as posto
    from articoli a
    left join sb on sb.articolo_id = a.id
    cross join lateral (select _unisci_barcode(sb.bcs, a.barcode) as codici) bs
    where a.attivo is not false
      and (a.id = (select da_barcode from t)
        or ((select da_barcode from t) is null
          and (select testo from t) <> ''
          and (a.id in (select articolo_id from esatti)
            or not exists (select 1 from unnest((select p from parole)) w
                            where position(w in lower(a.codice || ' ' || coalesce(a.descrizione, '') || ' ' || array_to_string(bs.codici, ' '))) = 0))
          and (not p_solo_fornitore or p_fornitore is null or a.fornitore_id = p_fornitore
               or a.id in (select articolo_id from esatti) or lower(a.codice) = (select testo from t)
               or a.id in (select articolo_id from della_sede))))
  )
  select x.id, x.codice, x.descrizione, x.barcodes_sede[1], x.fornitore_id, x.costo_netto::numeric, x.prezzo_vendita_ivato::numeric,
    coalesce(ai.aliquota, 22)::numeric, x.anno_listino::int, x.unita_misura,
    g.quantita::numeric, ga.quantita::numeric,
    (p_fornitore is not null and x.fornitore_id is distinct from p_fornitore and x.id not in (select articolo_id from della_sede)),
    x.e_esatto
  from trovati x
  left join aliquote_iva ai on ai.codice = x.aliquota_iva
  left join giacenze g on g.sede_id = p_sede and g.articolo_id = x.id
  left join giacenze ga on p_sede_altra is not null and ga.sede_id = p_sede_altra and ga.articolo_id = x.id
  order by x.e_esatto desc,
    (p_fornitore is not null and x.fornitore_id is distinct from p_fornitore and x.id not in (select articolo_id from della_sede)),
    x.posto, x.codice
  limit greatest(1, least(p_quanti, 100));
$$;
grant execute on function cerca_articoli(text, text, uuid, boolean, text, int) to authenticated;

-- 7) Pagina Articoli: il barcode mostrato e cercato è quello della sede
create or replace function articoli_elenco(
  p_sede text, p_cerca text default null, p_fornitore uuid default null, p_cod_da text default null, p_cod_a text default null,
  p_anno int default null, p_prezzo_min numeric default null, p_prezzo_max numeric default null, p_iva numeric default null,
  p_scheda text default '', p_solo_giacenza boolean default false, p_ordina text default 'codice', p_crescente boolean default true,
  p_da int default 0, p_quanti int default 25, p_anche_altre boolean default false)
returns table (id uuid, codice text, descrizione text, barcode text, costo_netto numeric, prezzo_vendita_ivato numeric, iva numeric,
               fornitore_id uuid, anno_listino int, quantita numeric, totale bigint)
language plpgsql stable security invoker set search_path = public as $$
declare v_parole text[] := array(select p from unnest(string_to_array(lower(coalesce(trim(p_cerca), '')), ' ')) p where p <> '');
begin
  return query
  with sb as materialized (select b.articolo_id, array_agg(b.barcode order by (not b.principale), b.id) as bcs from barcode_per_sede b where b.sede_id = p_sede group by b.articolo_id),
  base as (
    select a.id, a.codice, a.descrizione, bs.codici[1] as barcode, a.costo_netto, a.prezzo_vendita_ivato, coalesce(i.aliquota, 22) as iva,
           a.fornitore_id, a.anno_listino, g.quantita
    from articoli a
    left join sb on sb.articolo_id = a.id
    cross join lateral (select _unisci_barcode(sb.bcs, a.barcode) as codici) bs
    left join aliquote_iva i on i.codice = a.aliquota_iva
    left join giacenze g on g.articolo_id = a.id and g.sede_id = p_sede
    where a.attivo
      -- solo l'elenco della sede (database/56), salvo "Anche articoli di altre sedi"
      and (p_anche_altre or exists (select 1 from articoli_sedi s where s.articolo_id = a.id and s.sede_id = p_sede))
      and (cardinality(v_parole) = 0 or not exists (select 1 from unnest(v_parole) w
             where position(w in (lower(a.codice) || ' ' || lower(a.descrizione) || ' ' || lower(array_to_string(bs.codici, ' ')))) = 0))
      and (p_fornitore is null or a.fornitore_id = p_fornitore)
      and (p_cod_da is null or p_cod_da = '' or lower(a.codice) >= lower(p_cod_da))
      and (p_cod_a is null or p_cod_a = '' or lower(a.codice) <= lower(p_cod_a) || chr(65535))
      and (p_anno is null or a.anno_listino = p_anno)
      and (p_prezzo_min is null or a.prezzo_vendita_ivato >= p_prezzo_min)
      and (p_prezzo_max is null or a.prezzo_vendita_ivato <= p_prezzo_max)
      and (p_iva is null or coalesce(i.aliquota, 22) = p_iva)
      and (not p_solo_giacenza or coalesce(g.quantita, 0) > 0)
      and (p_scheda = '' or (p_scheda = 'disp' and coalesce(g.quantita, 0) > 0) or (p_scheda = 'esauriti' and coalesce(g.quantita, 0) = 0)
           or (p_scheda = 'neg' and coalesce(g.quantita, 0) < 0))
  )
  select b.id, b.codice, b.descrizione, b.barcode, b.costo_netto, b.prezzo_vendita_ivato, b.iva, b.fornitore_id, b.anno_listino, b.quantita,
         count(*) over () as totale
  from base b
  order by
    case when p_ordina = 'codice' and p_crescente then b.codice end asc, case when p_ordina = 'codice' and not p_crescente then b.codice end desc,
    case when p_ordina = 'descrizione' and p_crescente then b.descrizione end asc, case when p_ordina = 'descrizione' and not p_crescente then b.descrizione end desc,
    case when p_ordina = 'giacenza' and p_crescente then coalesce(b.quantita, -999999) end asc, case when p_ordina = 'giacenza' and not p_crescente then coalesce(b.quantita, -999999) end desc,
    case when p_ordina = 'prezzo' and p_crescente then b.prezzo_vendita_ivato end asc, case when p_ordina = 'prezzo' and not p_crescente then b.prezzo_vendita_ivato end desc,
    case when p_ordina = 'barcode' and p_crescente then b.barcode end asc, case when p_ordina = 'barcode' and not p_crescente then b.barcode end desc,
    case when p_ordina = 'iva' and p_crescente then b.iva end asc, case when p_ordina = 'iva' and not p_crescente then b.iva end desc,
    b.codice
  limit greatest(1, least(p_quanti, 500)) offset greatest(0, p_da);
end $$;
grant execute on function articoli_elenco(text, text, uuid, text, text, int, numeric, numeric, numeric, text, boolean, text, boolean, int, int, boolean) to authenticated;

-- 8) Pagina Giacenze
create or replace function _giacenze_filtrate(p_sede text, p_cerca text, p_tutti boolean, p_senza_costo boolean,
  p_categoria text, p_cod_da text, p_cod_a text, p_anno int)
returns table (articolo_id uuid, codice text, descrizione text, barcode text, costo numeric, scorta int, q numeric)
language sql stable security invoker set search_path = public as $$
  with sb as materialized (select b.articolo_id, array_agg(b.barcode order by (not b.principale), b.id) as bcs from barcode_per_sede b where b.sede_id = p_sede group by b.articolo_id)
  select a.id, a.codice, a.descrizione, bs.codici[1], coalesce(a.costo_netto, 0)::numeric, coalesce(a.scorta_minima, 0), coalesce(g.quantita, 0)::numeric
  from articoli a
  left join sb on sb.articolo_id = a.id
  cross join lateral (select _unisci_barcode(sb.bcs, a.barcode) as codici) bs
  left join giacenze g on g.articolo_id = a.id and g.sede_id = p_sede
  where a.attivo is not false
    and (p_tutti or g.articolo_id is not null)
    and (not coalesce(p_senza_costo, false) or coalesce(a.costo_netto, 0) = 0)
    and (coalesce(p_categoria, '') = '' or a.codice ilike p_categoria || '%')
    and (coalesce(p_cod_da, '') = '' or lower(a.codice) >= lower(p_cod_da))
    and (coalesce(p_cod_a, '') = '' or left(lower(a.codice), length(p_cod_a)) <= lower(p_cod_a))   -- "a" compreso (es. fino ad A01 = anche A01/P)
    and (coalesce(trim(p_cerca), '') = '' or not exists (
      select 1 from regexp_split_to_table(lower(trim(p_cerca)), '\s+') parola
      where position(parola in lower(concat_ws(' ', a.codice, a.descrizione, array_to_string(bs.codici, ' ')))) = 0))
    and (p_anno is null or exists (select 1 from articolo_lotti(a.id, p_sede) l where l.anno = p_anno and l.finale <> 0));
$$;

-- 9) Inventario: articoli non sparati
create or replace function inventario_non_sparati(p_sede text, p_contati uuid[], p_da int default 0, p_quanti int default 50)
returns table (id uuid, codice text, descrizione text, barcode text, costo_netto numeric, giacenza numeric, attivo boolean, totale bigint, totale_disattivati bigint)
language sql stable security invoker set search_path = public as $$
  select a.id, a.codice, a.descrizione, barcode_sede(a.id, p_sede), a.costo_netto::numeric, g.quantita::numeric, a.attivo is not false,
         count(*) over (), count(*) filter (where a.attivo is false) over ()
  from giacenze g join articoli a on a.id = g.articolo_id
  where g.sede_id = p_sede and g.quantita <> 0
    and not (a.id = any(coalesce(p_contati, '{}')))
  order by a.codice
  limit greatest(1, least(p_quanti, 20000)) offset greatest(0, p_da);
$$;

grant execute on function barcodes_sede(uuid, text), barcode_sede(uuid, text), articoli_per_barcode(text, text), barcode_articoli(uuid[], text) to authenticated;

-- 10) Dati di partenza: ogni sede con un elenco (tranne il Magazzino Centrale, che riceve i suoi dal file 66) riceve una copia
--     dei barcode che l'articolo ha oggi, così non perde nulla. I barcode della serie 200 non si copiano (valgono già ovunque).
insert into barcode_per_sede (articolo_id, sede_id, barcode, principale)
select s.articolo_id, s.sede_id, a.barcode, true
from articoli_sedi s join articoli a on a.id = s.articolo_id
where s.sede_id <> 'magazzino-centrale'
  and coalesce(a.barcode, '') <> '' and a.barcode !~ '^200\d{10}$' and a.barcode !~ '^2(0[1-9]|[1-4]\d)\d{10}$'
on conflict (articolo_id, sede_id, barcode) do nothing;

-- Controllo: barcode per sede (CAL SMM Roma deve avere tutti quelli che aveva)
select sede_id, count(*) as barcode, count(distinct articolo_id) as articoli from barcode_per_sede group by sede_id order by sede_id;
