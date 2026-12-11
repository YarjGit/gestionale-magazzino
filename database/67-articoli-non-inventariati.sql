-- 67 – "Articoli non inventariati finora" (richiesta dell'utente l'11/12/2026): nella pagina dell'inventario un elenco degli articoli
-- dell'elenco della sede che NESSUN inventario ha ancora contato, per non dimenticare cosa resta da fare quando si lavora a parti.
-- Conta come "inventariato": articolo contato (quantita_contata) in un inventario CONFERMATO della sede, oppure in un inventario
-- "Tutto il magazzino" confermato (dopo che l'articolo era nell'elenco), oppure già tra i contati della pagina aperta (p_contati,
-- anche se non ancora salvati). Gli inventari annullati o ancora provvisori non contano.
-- SOLA LETTURA: non cambia dati e non blocca niente. Da eseguire dopo il 65. Rieseguibile.
create or replace function articoli_non_inventariati(p_sede text, p_contati uuid[] default '{}', p_cerca text default null,
  p_cod_da text default null, p_cod_a text default null, p_da int default 0, p_quanti int default 50)
returns table (id uuid, codice text, descrizione text, barcode text, costo_netto numeric, giacenza numeric, totale bigint)
language plpgsql stable security invoker set search_path = public as $$
declare v_parole text[] := array(select p from unnest(string_to_array(lower(coalesce(trim(p_cerca), '')), ' ')) p where p <> '');
begin
  return query
  with sb as materialized (
    select b.articolo_id, array_agg(b.barcode order by (not b.principale), b.id) as bcs
    from barcode_per_sede b where b.sede_id = p_sede group by b.articolo_id),
  contati as materialized (
    select distinct r.articolo_id
    from movimenti m join movimenti_righe r on r.movimento_id = m.id
    where m.sede_id = p_sede and m.tipo = 'riallineamento' and m.stato = 'Definitivo' and r.quantita_contata is not null),
  tutto as materialized (
    select max(m.modificato_il) as quando
    from movimenti m where m.sede_id = p_sede and m.tipo = 'riallineamento' and m.stato = 'Definitivo' and m.motivo = 'Tutto il magazzino'),
  base as (
    select a.id, a.codice, a.descrizione, bs.codici[1] as barcode, a.costo_netto::numeric as costo, coalesce(g.quantita, 0)::numeric as gi
    from articoli_sedi s
    join articoli a on a.id = s.articolo_id and a.attivo
    left join sb on sb.articolo_id = a.id
    cross join lateral (select _unisci_barcode(sb.bcs, a.barcode) as codici) bs
    left join giacenze g on g.articolo_id = a.id and g.sede_id = p_sede
    where s.sede_id = p_sede
      and not exists (select 1 from contati c where c.articolo_id = a.id)
      and not (a.id = any(coalesce(p_contati, '{}')))
      and not exists (select 1 from tutto t where t.quando is not null and s.creato_il <= t.quando)
      and (cardinality(v_parole) = 0 or not exists (select 1 from unnest(v_parole) w
             where position(w in (lower(a.codice) || ' ' || lower(a.descrizione) || ' ' || lower(array_to_string(bs.codici, ' ')))) = 0))
      and (p_cod_da is null or p_cod_da = '' or lower(a.codice) >= lower(p_cod_da))
      and (p_cod_a is null or p_cod_a = '' or lower(a.codice) <= lower(p_cod_a) || chr(65535))
  )
  select b.id, b.codice, b.descrizione, b.barcode, b.costo, b.gi, count(*) over ()
  from base b order by b.codice
  limit greatest(1, least(p_quanti, 20000)) offset greatest(0, p_da);
end $$;
grant execute on function articoli_non_inventariati(text, uuid[], text, text, text, int, int) to authenticated;

-- Controllo: articoli del Magazzino Centrale non ancora inventariati
select count(*) as non_inventariati from articoli_non_inventariati('magazzino-centrale', '{}', null, null, null, 0, 1);
