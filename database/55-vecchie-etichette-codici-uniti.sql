-- ============================================================================================================
-- 55 – Vecchie etichette dei codici uniti col file 54: la pistola le legge ancora (09/12/2026, prova massiva)
-- ============================================================================================================
-- Dopo il 54 il codice tolto (es. F06T11AV di CAL SMM) è disattivato: le sue etichette ancora attaccate ai pezzi
-- (barcode e codice di prima) non trovavano più niente, né con la pistola né scrivendo il codice, e la vendita si fermava.
-- Ora ogni codice unito ricorda in quale codice è stato unito (colonna articoli.unito_in) e:
--   - leggi_barcode: il barcode del codice tolto porta al codice che resta (es. F06T11 AV del Magazzino Centrale);
--   - cerca_articoli (Angular e "ordini a una sede"): barcode o codice del codice tolto trovano il codice che resta;
--   - il prototipo fa lo stesso (js/dati-articoli.js, unisciVecchieEtichette).
-- Le etichette vecchie si possono quindi ristampare con calma. Non cambia giacenze né movimenti.
-- Da eseguire dopo il 54 (anche se il 54 è già stato eseguito). Rieseguirlo non fa danni.
-- Se si riesegue il 34, 48, 52 o 53 (cerca_articoli) o il 50 (leggi_barcode), rieseguire anche questo.

alter table articoli add column if not exists unito_in uuid references articoli(id) on delete set null;

-- i codici già uniti dal 54: il codice che resta è scritto nelle annotazioni ("Unito in F06T11 AV il 09/12/2026 (database 54)")
update articoli a set unito_in = k.id
from articoli k
where a.unito_in is null and a.attivo is false
  and a.annotazioni ~ 'Unito in .+ il \d\d/\d\d/\d{4} \(database \d+\)'
  and k.codice = substring(a.annotazioni from 'Unito in (.+?) il \d\d/\d\d/\d{4} \(database \d+\)')
  and k.id <> a.id and k.attivo is not false;

-- lettura della pistola (come il 50) + vecchie etichette dei codici uniti
create or replace function leggi_barcode(p_codice text) returns table (articolo_id uuid, anno int)
language plpgsql stable set search_path = public as $$
declare v text := trim(coalesce(p_codice, '')); v_aa int; v_somma int := 0; i int;
begin
  if v ~ '^2\d{12}$' then
    v_aa := substr(v, 2, 2)::int;
    if v_aa between 1 and 49 then
      for i in 1..12 loop v_somma := v_somma + substr(v, i, 1)::int * case when i % 2 = 0 then 3 else 1 end; end loop;
      if ((10 - v_somma % 10) % 10)::text = substr(v, 13, 1) then
        return query select a.id, 2000 + v_aa from articoli a where a.numero_interno = substr(v, 4, 9)::bigint;
        return;
      end if;
    end if;
  end if;
  if v <> '' then
    -- un codice unito porta al codice che resta (le etichette di prima restano buone finché non si ristampano)
    return query select distinct case when a.attivo is false and a.unito_in is not null then a.unito_in else a.id end, null::int
                 from articoli a where a.barcode = v;
  end if;
end $$;

-- ricerca degli articoli (come il 53) + barcode e codice dei codici uniti
create or replace function cerca_articoli(p_testo text, p_sede text, p_fornitore uuid default null, p_solo_fornitore boolean default false,
  p_sede_altra text default null, p_quanti int default 50)
returns table (id uuid, codice text, descrizione text, barcode text, fornitore_id uuid, costo_netto numeric, prezzo_vendita_ivato numeric,
  iva numeric, anno_listino int, unita_misura text, giacenza numeric, giacenza_altra numeric, altro_fornitore boolean, esatto boolean)
language sql stable security invoker set search_path = public as $$
  with t as (select lower(trim(coalesce(p_testo, ''))) as testo,
                    coalesce(
                      -- etichetta con l'anno (dal 2027): l'articolo è quello del numero interno, l'anno qui non conta
                      (select l.articolo_id from leggi_barcode(p_testo) l where l.anno is not null limit 1),
                      -- vecchia etichetta (barcode o codice) di un codice unito: il codice che resta, se nessun articolo attivo li ha
                      (select v.unito_in from articoli v
                       where v.attivo is false and v.unito_in is not null
                         and (v.barcode = trim(coalesce(p_testo, '')) or lower(v.codice) = lower(trim(coalesce(p_testo, ''))))
                         and not exists (select 1 from articoli z where z.attivo is not false
                                         and (z.barcode = trim(coalesce(p_testo, '')) or lower(z.codice) = lower(trim(coalesce(p_testo, '')))))
                       limit 1)) as da_barcode),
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
grant execute on function cerca_articoli(text, text, uuid, boolean, text, int), leggi_barcode(text) to authenticated;

-- Controllo: quanti codici uniti ricordano il codice che resta (sul database vero dopo il 54: 17) e quanti no (deve essere 0)
select count(*) filter (where unito_in is not null) as codici_uniti_collegati,
       count(*) filter (where unito_in is null and annotazioni ~ 'Unito in .+ \(database \d+\)') as uniti_senza_collegamento
from articoli;
