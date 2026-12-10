-- 62 – Pagina Articoli di Angular: solo l'elenco della sede (come il prototipo, database/56; deciso dall'utente il 10/12/2026).
-- articoli_elenco e articoli_conteggi hanno in più p_anche_altre (default false = solo gli articoli dell'elenco della sede di lavoro;
-- true = interruttore "Anche articoli di altre sedi"). Anche Tutti / Disponibili / Esauriti / Negativi contano solo l'elenco della sede.
-- Da eseguire dopo il 56. Se si riesegue il 33 o il 43, rieseguire il 62 (tolgono la versione vecchia).

drop function if exists articoli_elenco(text, text, uuid, text, text, int, numeric, numeric, numeric, text, boolean, text, boolean, int, int);
drop function if exists articoli_conteggi(text);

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
  with base as (
    select a.id, a.codice, a.descrizione, a.barcode, a.costo_netto, a.prezzo_vendita_ivato, coalesce(i.aliquota, 22) as iva,
           a.fornitore_id, a.anno_listino, g.quantita
    from articoli a
    left join aliquote_iva i on i.codice = a.aliquota_iva
    left join giacenze g on g.articolo_id = a.id and g.sede_id = p_sede
    where a.attivo
      -- solo l'elenco della sede (database/56), salvo "Anche articoli di altre sedi"
      and (p_anche_altre or exists (select 1 from articoli_sedi s where s.articolo_id = a.id and s.sede_id = p_sede))
      and (cardinality(v_parole) = 0 or not exists (select 1 from unnest(v_parole) w
             where position(w in (lower(a.codice) || ' ' || lower(a.descrizione) || ' ' || coalesce(a.barcode, ''))) = 0))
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

create or replace function articoli_conteggi(p_sede text, p_anche_altre boolean default false)
returns table (tutti bigint, disponibili bigint, esauriti bigint, negativi bigint)
language sql stable security invoker set search_path = public as $$
  select count(*), count(*) filter (where coalesce(g.quantita, 0) > 0), count(*) filter (where coalesce(g.quantita, 0) = 0),
         count(*) filter (where coalesce(g.quantita, 0) < 0)
  from articoli a left join giacenze g on g.articolo_id = a.id and g.sede_id = p_sede
  where a.attivo
    and (p_anche_altre or exists (select 1 from articoli_sedi s where s.articolo_id = a.id and s.sede_id = p_sede));
$$;

grant execute on function articoli_elenco(text, text, uuid, text, text, int, numeric, numeric, numeric, text, boolean, text, boolean, int, int, boolean),
  articoli_conteggi(text, boolean) to authenticated;
