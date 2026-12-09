-- 52 – La ricerca degli articoli (cerca_articoli, usata dalla versione Angular in tutte le schede e dalla pistola)
-- riconosce anche i barcode con l'anno (database/50): 2 + AA + numero interno + controllo → l'articolo con quel numero interno.
-- Da eseguire dopo il 51. Se si riesegue il 34 o il 48 (che ricreano cerca_articoli), rieseguire anche questo.
-- Identica a quella del 48, con in più il riconoscimento del barcode con l'anno.

create or replace function cerca_articoli(p_testo text, p_sede text, p_fornitore uuid default null, p_solo_fornitore boolean default false,
  p_sede_altra text default null, p_quanti int default 50)
returns table (id uuid, codice text, descrizione text, barcode text, fornitore_id uuid, costo_netto numeric, prezzo_vendita_ivato numeric,
  iva numeric, anno_listino int, unita_misura text, giacenza numeric, giacenza_altra numeric, altro_fornitore boolean, esatto boolean)
language sql stable security invoker set search_path = public as $$
  with t as (select lower(trim(coalesce(p_testo, ''))) as testo,
                    -- etichetta con l'anno (dal 2027): l'articolo è quello del numero interno, l'anno qui non conta
                    (select l.articolo_id from leggi_barcode(p_testo) l where l.anno is not null limit 1) as da_barcode),
  parole as (select array_remove(regexp_split_to_array((select testo from t), '\s+'), '') as p),
  trovati as (
    select a.*,
      (a.id = (select da_barcode from t) or lower(coalesce(a.barcode, '')) = (select testo from t) or lower(a.codice) = (select testo from t)) is true as e_esatto,
      case when lower(a.codice) like (select testo from t) || '%' then 1 when lower(a.codice) like '%' || (select testo from t) || '%' then 2 else 3 end as posto
    from articoli a
    where a.attivo is not false
      and (a.id = (select da_barcode from t)
        or ((select da_barcode from t) is null
          and (select testo from t) <> ''
          and not exists (select 1 from unnest((select p from parole)) w
                          where position(w in lower(a.codice || ' ' || coalesce(a.descrizione, '') || ' ' || coalesce(a.barcode, ''))) = 0)
          and (not p_solo_fornitore or p_fornitore is null or a.fornitore_id = p_fornitore
               or lower(coalesce(a.barcode, '')) = (select testo from t) or lower(a.codice) = (select testo from t))))
  )
  select x.id, x.codice, x.descrizione, x.barcode, x.fornitore_id, x.costo_netto::numeric, x.prezzo_vendita_ivato::numeric,
    coalesce(ai.aliquota, 22)::numeric, x.anno_listino::int, x.unita_misura,
    g.quantita::numeric, ga.quantita::numeric,
    (p_fornitore is not null and x.fornitore_id is distinct from p_fornitore),
    x.e_esatto
  from trovati x
  left join aliquote_iva ai on ai.codice = x.aliquota_iva
  left join giacenze g on g.sede_id = p_sede and g.articolo_id = x.id
  left join giacenze ga on p_sede_altra is not null and ga.sede_id = p_sede_altra and ga.articolo_id = x.id
  order by x.e_esatto desc,
    (p_fornitore is not null and x.fornitore_id is distinct from p_fornitore),
    x.posto, x.codice
  limit greatest(1, least(p_quanti, 100));
$$;
grant execute on function cerca_articoli(text, text, uuid, boolean, text, int) to authenticated;

-- Controllo: deve dare trovato = true (un articolo qualsiasi cercato col suo barcode 2027)
select exists (
  select 1 from (select id, barcode_con_anno(id, 2027) as b from articoli where attivo is not false and numero_interno is not null limit 1) x
  where (select c.id from cerca_articoli(x.b, 'cal-smm-roma') c limit 1) = x.id
) as trovato;
