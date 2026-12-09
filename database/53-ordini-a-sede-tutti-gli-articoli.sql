-- 53 – Ordini a una sede (es. CAL SMM → Magazzino Centrale): si vedono subito tutti gli articoli di quella sede,
-- senza spuntare "anche articoli di altri fornitori" (richiesta dell'utente del 09/12/2026).
-- Articoli "della sede" = quelli del fornitore-sede (es. MAGAZZINO CENTRALE 900009) + quelli che la sede ha o ha avuto in magazzino
-- (una riga nella vista giacenze), anche se in anagrafica hanno un fornitore esterno. Vale per tutte le sedi che ordinano e per ogni
-- fornitore che è una sede (p_sede_altra = la sede a cui si ordina, la passa solo la scheda ordine). Ordini a fornitori esterni: come prima.
-- Cambia solo la ricerca: fornitore dell'articolo, giacenze e inevasi non si toccano.
-- Da eseguire dopo il 52. Se si riesegue il 34, il 48 o il 52, rieseguire anche questo.

create or replace function cerca_articoli(p_testo text, p_sede text, p_fornitore uuid default null, p_solo_fornitore boolean default false,
  p_sede_altra text default null, p_quanti int default 50)
returns table (id uuid, codice text, descrizione text, barcode text, fornitore_id uuid, costo_netto numeric, prezzo_vendita_ivato numeric,
  iva numeric, anno_listino int, unita_misura text, giacenza numeric, giacenza_altra numeric, altro_fornitore boolean, esatto boolean)
language sql stable security invoker set search_path = public as $$
  with t as (select lower(trim(coalesce(p_testo, ''))) as testo,
                    -- etichetta con l'anno (dal 2027): l'articolo è quello del numero interno, l'anno qui non conta
                    (select l.articolo_id from leggi_barcode(p_testo) l where l.anno is not null limit 1) as da_barcode),
  -- articoli della sede a cui si ordina (fornitore = una sede): quelli che ha o ha avuto in magazzino
  della_sede as (select gs.articolo_id from giacenze gs where p_sede_altra is not null and gs.sede_id = p_sede_altra),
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
               or lower(coalesce(a.barcode, '')) = (select testo from t) or lower(a.codice) = (select testo from t)
               -- ordinando a una sede (es. Magazzino Centrale) valgono anche gli articoli che quella sede ha o ha avuto in magazzino
               or a.id in (select articolo_id from della_sede))))
  )
  select x.id, x.codice, x.descrizione, x.barcode, x.fornitore_id, x.costo_netto::numeric, x.prezzo_vendita_ivato::numeric,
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

-- Controllo: deve dare funzione_ok = true
select exists (select 1 from pg_proc where proname = 'cerca_articoli' and prosrc like '%della_sede%') as funzione_ok;
