-- 68 – Un unico Excel con tutti gli inventari "Solo una parte" confermati di una sede (richiesta dell'utente l'11/12/2026).
-- SOLA LETTURA: non cambia dati e non blocca niente. Una riga per inventario, articolo e anno di acquisto (pezzi contati).
-- p_dal / p_al (date dell'inventario, estremi compresi) sono facoltativi. Da eseguire dopo il 64. Rieseguibile.
create or replace function inventari_parte_righe(p_sede text, p_dal date default null, p_al date default null)
returns table (inventario bigint, data date, note text, codice text, descrizione text, fornitore text, quantita numeric, costo numeric, anno int)
language sql stable security invoker set search_path = public as $$
  select m.id, m.data_movimento, m.causale, a.codice, a.descrizione, f.ragione_sociale, r.quantita_contata::numeric,
         coalesce(a.costo_netto, 0)::numeric, coalesce(r.anno_acquisto, extract(year from m.data_movimento)::int)
  from movimenti m
  join movimenti_righe r on r.movimento_id = m.id and r.quantita_contata is not null and r.quantita_contata > 0
  join articoli a on a.id = r.articolo_id
  left join fornitori f on f.id = a.fornitore_id
  where m.tipo = 'riallineamento' and m.stato = 'Definitivo' and m.motivo = 'Solo una parte' and m.sede_id = p_sede
    and (p_dal is null or m.data_movimento >= p_dal) and (p_al is null or m.data_movimento <= p_al)
  order by m.data_movimento, m.id, a.codice, 9;
$$;
grant execute on function inventari_parte_righe(text, date, date) to authenticated;

-- Controllo: righe di inventari "Solo una parte" del Magazzino Centrale
select count(*) as righe from inventari_parte_righe('magazzino-centrale');
