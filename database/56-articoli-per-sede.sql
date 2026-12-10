-- 56 – Articoli per sede (deciso dall'utente il 10/12/2026): come nel vecchio gestionale ogni sede ha il SUO elenco di articoli.
-- L'anagrafica resta una sola (stesso articolo, stesso codice, stesso barcode in tutte le sedi): ogni riga di articoli_sedi dice
-- "questo articolo è nell'elenco di questa sede". Il fornitore dell'articolo NON decide la sede (un fornitore può essere di più sedi).
--  - pagina Articoli: ogni sede vede solo il suo elenco (Tutti / Disponibili / Esauriti / Negativi solo di quella sede);
--  - ordinando a una sede (es. CAL SMM → Magazzino Centrale) si vedono TUTTI gli articoli dell'elenco di quella sede, qualunque fornitore;
--  - un articolo entra da solo nell'elenco della sede quando la sede lo carica, lo aumenta, lo conta all'inventario, lo vende …
--    e quando riceve un trasferimento (alla conferma del ricevuto); ordinarlo a un'altra sede NON lo mette ancora nell'elenco.
-- Elenco di partenza (poi l'elenco del Magazzino Centrale si sostituisce con la lista aggiornata dell'utente):
--  articoli movimentati dalla sede (o ricevuti), articoli dei fornitori della sede, articoli del fornitore-sede (es. 900009 → Magazzino Centrale).
-- Da eseguire dopo il 55. Si può rieseguire (non toglie niente). Se si riesegue il 34, il 48, il 52 o il 53, rieseguire anche questo.

create table if not exists articoli_sedi (
  articolo_id uuid not null references articoli(id) on delete cascade,
  sede_id     text not null references sedi(id) on delete cascade,
  creato_il   timestamptz not null default now(),
  primary key (articolo_id, sede_id)
);
create index if not exists articoli_sedi_sede on articoli_sedi (sede_id);

alter table articoli_sedi enable row level security;
drop policy if exists solo_autorizzati on articoli_sedi;
create policy solo_autorizzati on articoli_sedi for all to authenticated using (e_autorizzato()) with check (e_autorizzato());

-- ---------- Elenco di partenza ----------
insert into articoli_sedi (articolo_id, sede_id)
select distinct r.articolo_id, m.sede_id
from movimenti_righe r join movimenti m on m.id = r.movimento_id
left join fornitori f on f.id = m.fornitore_id
where r.articolo_id is not null and m.sede_id is not null
  and not (m.tipo = 'ordine_fornitore' and f.sede_collegata is not null)      -- un ordine a un'altra sede non basta
on conflict do nothing;

insert into articoli_sedi (articolo_id, sede_id)
select distinct r.articolo_id, m.sede_altra_id
from movimenti_righe r join movimenti m on m.id = r.movimento_id
where m.tipo = 'trasferimento_a_filiale' and m.ricevuto_il is not null and m.sede_altra_id is not null and r.articolo_id is not null
on conflict do nothing;

insert into articoli_sedi (articolo_id, sede_id)
select a.id, fs.sede_id from articoli a join fornitori_sedi fs on fs.fornitore_id = a.fornitore_id
on conflict do nothing;

insert into articoli_sedi (articolo_id, sede_id)
select a.id, f.sede_collegata from articoli a join fornitori f on f.id = a.fornitore_id
where f.sede_collegata is not null and exists (select 1 from sedi s where s.id = f.sede_collegata)
on conflict do nothing;

-- ---------- Aggiunta automatica ----------
-- riga di un movimento della sede (tranne l'ordine a un'altra sede)
create or replace function _articolo_in_sede_da_riga() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.articolo_id is null then return new; end if;
  insert into articoli_sedi (articolo_id, sede_id)
  select new.articolo_id, m.sede_id from movimenti m left join fornitori f on f.id = m.fornitore_id
  where m.id = new.movimento_id and m.sede_id is not null
    and not (m.tipo = 'ordine_fornitore' and f.sede_collegata is not null)
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists articolo_in_sede on movimenti_righe;
create trigger articolo_in_sede after insert or update of articolo_id on movimenti_righe
  for each row execute function _articolo_in_sede_da_riga();

-- trasferimento ricevuto: gli articoli entrano nell'elenco di chi riceve
create or replace function _articoli_in_sede_da_ricezione() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo = 'trasferimento_a_filiale' and new.ricevuto_il is not null and old.ricevuto_il is null and new.sede_altra_id is not null then
    insert into articoli_sedi (articolo_id, sede_id)
    select distinct r.articolo_id, new.sede_altra_id from movimenti_righe r where r.movimento_id = new.id and r.articolo_id is not null
    on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists articoli_in_sede_ricevuti on movimenti;
create trigger articoli_in_sede_ricevuti after update of ricevuto_il on movimenti
  for each row execute function _articoli_in_sede_da_ricezione();

-- articolo nuovo creato da una sede (scheda articolo): entra nel suo elenco
create or replace function articolo_in_sede(p_articolo uuid, p_sede text) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not e_autorizzato() then raise exception 'NON_AUTORIZZATO'; end if;
  insert into articoli_sedi (articolo_id, sede_id) values (p_articolo, p_sede) on conflict do nothing;
end $$;
grant execute on function articolo_in_sede(uuid, text) to authenticated;

-- ---------- Ricerca: ordinando a una sede si vedono gli articoli del suo elenco ----------
-- (come il 53, ma "articoli della sede" = articoli_sedi invece di "li ha o li ha avuti in giacenza")
create or replace function cerca_articoli(p_testo text, p_sede text, p_fornitore uuid default null, p_solo_fornitore boolean default false,
  p_sede_altra text default null, p_quanti int default 50)
returns table (id uuid, codice text, descrizione text, barcode text, fornitore_id uuid, costo_netto numeric, prezzo_vendita_ivato numeric,
  iva numeric, anno_listino int, unita_misura text, giacenza numeric, giacenza_altra numeric, altro_fornitore boolean, esatto boolean)
language sql stable security invoker set search_path = public as $$
  with t as (select lower(trim(coalesce(p_testo, ''))) as testo,
                    -- etichetta con l'anno (dal 2027): l'articolo è quello del numero interno, l'anno qui non conta
                    (select l.articolo_id from leggi_barcode(p_testo) l where l.anno is not null limit 1) as da_barcode),
  -- articoli dell'elenco della sede a cui si ordina (fornitore = una sede), qualunque sia il loro fornitore
  della_sede as (select s.articolo_id from articoli_sedi s where p_sede_altra is not null and s.sede_id = p_sede_altra),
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

-- Controllo: quanti articoli nell'elenco di ogni sede
select sede_id, count(*) as articoli from articoli_sedi group by sede_id order by sede_id;
