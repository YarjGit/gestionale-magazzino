-- ============================================================================================================
-- 47 – Totale dell'elenco degli inventari nella versione Angular (08/12/2026; previsto il 05/12/2026)
-- ============================================================================================================
-- Nell'elenco "Riallineamenti giacenza" (inventari) di Angular la colonna del valore sommava le righe della conferma:
-- quelle che tolgono la giacenza di prima (negative) e quelle che mettono i contati (positive). Il risultato non voleva
-- dire niente (es. −25.531,54 invece di 237.675,19). Ora, come nel prototipo dal 05/12/2026 (js/movimenti-db.js),
-- per gli inventari il valore è "pezzi contati × costo" (righe senza azione), anche mentre si conta.
-- Per tutti gli altri movimenti non cambia niente. Ridefinisce solo _movimenti_filtrati del 34 (movimenti_elenco la usa).
-- Si può rieseguire. Da incollare nel SQL Editor di Supabase dopo il 46.
-- ATTENZIONE: se si riesegue il 34, rieseguire anche questo (il 34 rimette il calcolo vecchio).

create or replace function _movimenti_filtrati(p_sede text, p_tipo text, p_in_arrivo boolean, p_canale text, p_cerca text,
  p_dal date, p_al date, p_anno int, p_controparte text, p_articolo text)
returns table (id bigint, tipo text, tipo_nome text, segno int, stato text, stato_db text, protocollo text, numero_documento text,
  data_documento date, data date, data_bolla date, causale text, controparte text, colore text, tot_art numeric, totale numeric,
  pezzi numeric, ricevuti numeric, etichetta text, in_arrivo boolean)
language sql stable security invoker set search_path = public as $$
  with base as (
    select m.*, (m.sede_altra_id = p_sede and m.sede_id <> p_sede) as arrivo
    from movimenti m
    where case
      when p_in_arrivo then m.tipo = 'trasferimento_a_filiale' and m.sede_altra_id = p_sede
      when p_tipo is null then m.sede_id = p_sede or (m.tipo = 'trasferimento_a_filiale' and m.sede_altra_id = p_sede)
      else m.tipo = p_tipo and m.sede_id = p_sede end
      and (p_dal is null or m.data_movimento >= p_dal)
      and (p_al is null or m.data_movimento <= p_al)
      and (p_anno is null or (m.data_movimento >= make_date(p_anno, 1, 1) and m.data_movimento < make_date(p_anno + 1, 1, 1)))
      and (p_canale is null or (p_canale = 'ecommerce') = coalesce(m.causale ~* '^E-?COMMERCE', false))
      and (coalesce(p_articolo, '') = '' or exists (
        select 1 from movimenti_righe r join articoli a on a.id = r.articolo_id
        where r.movimento_id = m.id and (a.codice ilike '%' || p_articolo || '%' or a.descrizione ilike '%' || p_articolo || '%' or a.barcode = p_articolo)))
  ), x as (
    select b.id, case when b.arrivo then 'trasferimento_ricevuto' else b.tipo end as tipo,
      case when b.arrivo then 'Trasferimento da Filiale' else t.nome end as tipo_nome,
      (case when b.arrivo then 1 else t.segno end)::int as segno,
      case when b.arrivo and b.stato in ('Definitivo', 'Evaso') then case when b.ricevuto_il is null then 'Da ricevere' else 'Ricevuto' end
           else b.stato end as stato,
      b.stato as stato_db, b.protocollo, b.numero_documento, b.data_documento, b.data_movimento as data, b.data_bolla, b.causale,
      case when b.arrivo then sa.nome when b.sede_altra_id is not null then so.nome
           else coalesce(c.nome, f.ragione_sociale, '') end as controparte,
      case when b.arrivo then sa.colore when b.sede_altra_id is not null then so.colore end as colore,
      coalesce(rr.tot, 0)::numeric as tot_art, (coalesce(rr.tot, 0) + b.spese)::numeric as totale, coalesce(rr.pezzi, 0)::numeric as pezzi,
      -- "Arrivato": un ordine evaso è stato preparato; se a una sede restano inevasi, quei pezzi non sono arrivati (26/11/2026)
      -- (02/12/2026) contano anche gli inevasi dei fornitori esterni (inevasi_fornitori, database/39)
      (case when b.stato = 'Evaso' then coalesce(rr.pezzi, 0) - coalesce((select sum(i.residuo) from inevasi i
         where i.ordine_id = b.id and i.residuo > 0 and i.sede_fornitrice <> i.sede_richiedente), 0)
         - coalesce((select sum(i.residuo) from inevasi_fornitori i where i.ordine_id = b.id and i.residuo > 0), 0) else 0 end)::numeric as ricevuti,
      case when b.tipo = 'trasferimento_a_filiale' and not b.arrivo and b.stato in ('Definitivo', 'Evaso')
           then case when b.ricevuto_il is null then 'da confermare' else 'ricevuto' end end as etichetta,
      b.arrivo as in_arrivo
    from base b
    join tipi_movimento t on t.codice = b.tipo
    left join sedi sa on sa.id = b.sede_id
    left join sedi so on so.id = b.sede_altra_id
    left join clienti c on c.id = b.cliente_id
    left join fornitori f on f.id = b.fornitore_id
    -- (08/12/2026, 47) inventario: valore = pezzi contati × costo, come nel prototipo
    left join lateral (select
        case when b.tipo = 'riallineamento' then sum(case when r.azione is null then round(coalesce(r.quantita_contata, 0) * r.prezzo, 2) else 0 end)
             else sum(r.totale) end as tot,
        sum(r.quantita) as pezzi
      from movimenti_righe r where r.movimento_id = b.id) rr on true
  ), y as (
    -- (02/12/2026) ordine a fornitore segnato Evaso ma con pezzi ancora da ricevere: "Inevaso" se non è arrivato niente,
    -- "Parzialmente evaso" se è arrivato solo qualcosa (nel database resta Evaso: stato_db)
    select x.id, x.tipo, x.tipo_nome, x.segno,
      case when x.tipo = 'ordine_fornitore' and x.stato_db = 'Evaso' and x.ricevuti < x.pezzi
           then case when x.ricevuti <= 0 then 'Inevaso' else 'Parzialmente evaso' end
           else x.stato end as stato,
      x.stato_db, x.protocollo, x.numero_documento, x.data_documento, x.data, x.data_bolla, x.causale, x.controparte, x.colore,
      x.tot_art, x.totale, x.pezzi, x.ricevuti, x.etichetta, x.in_arrivo
    from x
  )
  select * from y x
  where (coalesce(p_controparte, '') = '' or x.controparte ilike '%' || p_controparte || '%')
    and (coalesce(trim(p_cerca), '') = '' or not exists (
      select 1 from regexp_split_to_table(lower(trim(p_cerca)), '\s+') parola
      where position(parola in lower(concat_ws(' ', '#' || x.id, x.protocollo, x.numero_documento, x.controparte, x.causale, x.stato, x.etichetta))) = 0));
$$;

-- Controllo: deve dare true
select exists (select 1 from pg_proc where proname = '_movimenti_filtrati' and prosrc like '%quantita_contata%') as totale_inventari_ok;
