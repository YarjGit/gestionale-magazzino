-- 48 - Via il secondo fornitore e la provenienza degli articoli (deciso dall'utente il 09/12/2026).
-- Da eseguire su Supabase DOPO il backup e SOLO DOPO aver messo online le pagine nuove (prototipo e Angular senza questi campi).
-- 1) i 76 articoli montati che avevano un secondo fornitore passano al fornitore MAGAZZINO CENTRALE (900009)
-- 2) la ricerca articoli (cerca_articoli) non guarda piu' il secondo fornitore
-- 3) si cancellano l'indice e le colonne articoli.fornitore2_id e articoli.provenienza
-- Rieseguibile. Se si riesegue il 34, non serve rieseguire questo file (il 34 e' gia' senza secondo fornitore).
begin;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'articoli' and column_name = 'fornitore2_id') then
    execute $q$
      update articoli set fornitore_id = (select id from fornitori where codice = '900009')
      where fornitore2_id is not null and exists (select 1 from fornitori where codice = '900009')
    $q$;
  end if;
end $$;

create or replace function cerca_articoli(p_testo text, p_sede text, p_fornitore uuid default null, p_solo_fornitore boolean default false,
  p_sede_altra text default null, p_quanti int default 50)
returns table (id uuid, codice text, descrizione text, barcode text, fornitore_id uuid, costo_netto numeric, prezzo_vendita_ivato numeric,
  iva numeric, anno_listino int, unita_misura text, giacenza numeric, giacenza_altra numeric, altro_fornitore boolean, esatto boolean)
language sql stable security invoker set search_path = public as $$
  with t as (select lower(trim(coalesce(p_testo, ''))) as testo),
  parole as (select array_remove(regexp_split_to_array((select testo from t), '\s+'), '') as p),
  trovati as (
    select a.*,
      (lower(coalesce(a.barcode, '')) = (select testo from t) or lower(a.codice) = (select testo from t)) as e_esatto,
      case when lower(a.codice) like (select testo from t) || '%' then 1 when lower(a.codice) like '%' || (select testo from t) || '%' then 2 else 3 end as posto
    from articoli a
    where a.attivo is not false
      and (select testo from t) <> ''
      and not exists (select 1 from unnest((select p from parole)) w
                      where position(w in lower(a.codice || ' ' || coalesce(a.descrizione, '') || ' ' || coalesce(a.barcode, ''))) = 0)
      and (not p_solo_fornitore or p_fornitore is null or a.fornitore_id = p_fornitore
           or lower(coalesce(a.barcode, '')) = (select testo from t) or lower(a.codice) = (select testo from t))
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

drop index if exists articoli_fornitore2;
alter table articoli drop column if exists fornitore2_id;
alter table articoli drop column if exists provenienza;

-- Controllo: deve dare colonne_rimaste = 0
select (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'articoli'
        and column_name in ('fornitore2_id', 'provenienza')) as colonne_rimaste,
       (select count(*) from articoli a join fornitori f on f.id = a.fornitore_id where f.codice = '900009') as articoli_magazzino_centrale;

commit;
