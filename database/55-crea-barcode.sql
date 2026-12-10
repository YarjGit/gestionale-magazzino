-- ============================================================================================================
-- 55 – Creare il barcode di un articolo che non ce l'ha o che non funziona (09/12/2026, deciso dall'utente)
-- ============================================================================================================
-- Le vecchie etichette dei codici uniti col 54 NON vengono ricollegate al codice che resta: si ristampano.
-- Per qualsiasi articolo senza barcode o con un barcode che non va si può creare (o riassegnare) un barcode buono:
--   - crea_barcode(articolo)              → barcode nuovo della serie interna 200 (EAN-13 vero), mai doppio:
--                                           se è libero usa il numero interno dell'articolo (200 + numero + controllo),
--                                           altrimenti il primo numero libero (nuovo_barcode, stesso lucchetto dei salvataggi);
--   - crea_barcode(articolo, '…')          → mette quel barcode (es. quello di un codice disattivato, scelto a mano):
--                                           rifiutato se è di un altro articolo attivo, se è un barcode con l'anno
--                                           o se non si può stampare; se era di un articolo disattivato, lì viene tolto;
--   - un articolo che ha già un barcode buono si cambia solo scrivendo il motivo (le sue etichette smettono di funzionare).
--   Il barcode di prima resta scritto nelle annotazioni dell'articolo e in Attività Utenti.
-- articoli_barcode_da_sistemare(): elenco degli articoli attivi senza barcode o con barcode che non va, e perché.
-- Le etichette di oggi (serie 200 e vecchie, senza anno) e quelle con l'anno (dal 2027, dal numero interno) restano valide:
-- il numero interno non cambia mai, quindi le etichette con l'anno dell'articolo continuano a funzionare anche dopo.
-- Da eseguire dopo il 54 (e il 50). Rieseguirlo non fa danni. Non cambia giacenze né movimenti.

-- Che cosa non va nel barcode di un articolo (null = va bene)
create or replace function _barcode_problema(p_barcode text, p_articolo uuid) returns text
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
    when exists (select 1 from articoli o where o.barcode = p_barcode and o.id is distinct from p_articolo and o.attivo is not false)
      then 'uguale a quello di ' || (select string_agg(o.codice, ', ' order by o.codice) from articoli o
                                     where o.barcode = p_barcode and o.id is distinct from p_articolo and o.attivo is not false)
  end;
$$;

create or replace function articoli_barcode_da_sistemare(p_quanti int default 500)
returns table (id uuid, codice text, descrizione text, barcode text, problema text)
language sql stable security invoker set search_path = public as $$
  select a.id, a.codice, a.descrizione, a.barcode, p.problema
  from articoli a cross join lateral (select _barcode_problema(a.barcode, a.id) as problema) p
  where a.attivo is not false and p.problema is not null
  order by a.codice
  limit greatest(1, least(p_quanti, 5000));
$$;

create or replace function crea_barcode(p_articolo uuid, p_barcode text default null, p_motivo text default null) returns text
language plpgsql security definer set search_path = public as $$
declare a articoli; v_nuovo text; v_dodici text; v_problema text; v_somma int := 0; i int; v_tolto text;
begin
  if not e_autorizzato() then raise exception 'Utente non autorizzato'; end if;
  perform pg_advisory_xact_lock(hashtext('barcode:200'));   -- stesso lucchetto di nuovo_barcode e dei numeri interni
  select * into a from articoli where id = p_articolo for update;
  if not found then raise exception 'Articolo non trovato'; end if;
  if a.attivo is false then raise exception 'BARCODE_ARTICOLO_DISATTIVATO|L''articolo % è disattivato: il barcode si crea sull''articolo che si usa', a.codice; end if;
  -- un barcode che funziona si cambia solo con un motivo (le etichette già attaccate smettono di funzionare)
  if _barcode_problema(a.barcode, a.id) is null and coalesce(trim(p_motivo), '') = '' then
    raise exception 'BARCODE_GIA_VALIDO|% ha già il barcode % che funziona: per cambiarlo scrivi il motivo (le sue etichette non andranno più)', a.codice, a.barcode;
  end if;

  if coalesce(trim(p_barcode), '') = '' then
    -- serie 200 con il numero interno dell'articolo, se nessuno lo usa; altrimenti il primo libero
    v_dodici := '200' || lpad(a.numero_interno::text, 9, '0');
    for i in 1..12 loop v_somma := v_somma + substr(v_dodici, i, 1)::int * case when i % 2 = 0 then 3 else 1 end; end loop;
    v_nuovo := v_dodici || ((10 - v_somma % 10) % 10)::text;
    if a.numero_interno is null or a.numero_interno > 999999999 or v_nuovo = a.barcode or exists (select 1 from articoli o where o.barcode = v_nuovo and o.id <> a.id) then
      v_nuovo := nuovo_barcode();
    end if;
  else
    v_nuovo := trim(p_barcode);
    if v_nuovo ~ '^2(0[1-9]|[1-4]\d)\d{10}$' then
      raise exception 'BARCODE_CON_ANNO|% è un barcode con l''anno: non si può dare a un articolo', v_nuovo;
    end if;
    v_problema := _barcode_problema(v_nuovo, a.id);
    if v_problema is not null then raise exception 'BARCODE_NON_VALIDO|Il barcode % non va: %', v_nuovo, v_problema; end if;
    -- era di un articolo disattivato (es. codice unito col 54): passa a questo solo perché è stato scelto a mano
    select string_agg(codice, ', ') into v_tolto from articoli where barcode = v_nuovo and id <> a.id and attivo is false;
    if v_tolto is not null then
      update articoli set barcode = null, modificato_il = now(),
             annotazioni = concat_ws(E'\n', nullif(annotazioni, ''), format('Barcode %s passato a %s il %s', v_nuovo, a.codice, to_char(now() at time zone 'Europe/Rome', 'DD/MM/YYYY')))
      where barcode = v_nuovo and id <> a.id and attivo is false;
    end if;
  end if;
  if v_nuovo is not distinct from a.barcode then return v_nuovo; end if;

  update articoli set barcode = v_nuovo, modificato_il = now(),
         annotazioni = case when coalesce(a.barcode, '') = '' and v_tolto is null then annotazioni
           else concat_ws(E'\n', nullif(annotazioni, ''), format('Barcode %s il %s%s%s',
                  case when coalesce(a.barcode, '') = '' then 'creato' else 'cambiato (prima ' || a.barcode || ')' end,
                  to_char(now() at time zone 'Europe/Rome', 'DD/MM/YYYY'),
                  coalesce(' – preso da ' || v_tolto, ''), coalesce(' – ' || nullif(trim(p_motivo), ''), ''))) end
  where id = a.id;
  return v_nuovo;
end $$;

revoke execute on function _barcode_problema(text, uuid) from public, anon;
grant execute on function _barcode_problema(text, uuid), articoli_barcode_da_sistemare(int), crea_barcode(uuid, text, text) to authenticated;

-- Controllo: articoli attivi con il barcode da sistemare, per tipo di problema
select coalesce(regexp_replace(problema, ' di .*', ''), 'tutto a posto') as problema, count(*) as articoli
from articoli_barcode_da_sistemare(5000) group by 1 order by 2 desc;
