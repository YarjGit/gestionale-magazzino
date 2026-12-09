-- ============================================================================================================
-- 54 – Unione dei codici doppi tra CAL SMM e Magazzino Centrale (09/12/2026, deciso dall'utente)
-- ============================================================================================================
-- Lo stesso prodotto era registrato due (o tre) volte con il codice scritto in modo diverso (spazi, barre, punti):
-- SMM ordinava un codice e il Magazzino Centrale aveva la merce sotto l'altro, con barcode diversi sulle etichette.
-- Regola: resta il codice del Magazzino Centrale (o quello scritto bene, se il Centrale non li ha); l'altro viene unito:
--   - tutte le sue righe (carichi, vendite, ordini, trasferimenti, inventari, inevasi) passano al codice che resta,
--     con le loro date e anni di acquisto: la giacenza di ogni sede è la somma dei due, gli anni restano quelli veri;
--   - il codice tolto viene disattivato (non compare più nelle ricerche né con la pistola) e nelle annotazioni
--     resta scritto in quale codice è stato unito. Le etichette con il barcode del codice tolto vanno ristampate.
-- Non si toccano: "F052 ... 148" / F052 148 e F02/44/1 RS / F0244/1 RS (forse prodotti diversi: restano separati),
-- e i codici simili ma di articoli diversi (F07/1 105, F07/3 110, F07/3 115, A06-0,062 / A06/0,062, R0330… / R03300…).
-- Controllo di sicurezza: la giacenza totale di ogni sede (somma di tutti gli articoli) deve restare identica,
-- altrimenti il file si ferma con un errore e non cambia niente. Non va eseguito con un inventario aperto
-- a CAL SMM o al Magazzino Centrale (il database lo blocca).
-- Da eseguire una volta sola nel SQL Editor di Supabase, dopo il 53. Rieseguirlo non fa danni (non trova più niente da unire).

create or replace function _unisci_articolo(p_tiene text, p_togli text, p_spazi boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare v_tiene articoli; v_togli articoli; v_righe int; v_esito text := '';
begin
  select * into v_tiene from articoli where codice = p_tiene;
  if not found then return format('%s: codice da tenere non trovato, saltato', p_tiene); end if;
  for v_togli in
    select * from articoli
    where id <> v_tiene.id and attivo
      and (codice = p_togli or (p_spazi and regexp_replace(codice, '\s+', ' ', 'g') = p_togli and codice <> p_tiene))
  loop
    update movimenti_righe set articolo_id = v_tiene.id where articolo_id = v_togli.id;
    get diagnostics v_righe = row_count;
    -- articoli montati che usavano il codice tolto come pezzo
    update articoli set componenti = replace(componenti::text, v_togli.id::text, v_tiene.id::text)::jsonb
    where componenti::text like '%' || v_togli.id::text || '%';
    update articoli set attivo = false, modificato_il = now(),
           annotazioni = concat_ws(E'\n', nullif(annotazioni, ''),
             format('Unito in %s il 09/12/2026 (database 54): righe e giacenza spostate su quel codice.', v_tiene.codice))
    where id = v_togli.id;
    v_esito := v_esito || format('[%s] → [%s]: %s righe spostate. ', v_togli.codice, v_tiene.codice, v_righe);
  end loop;
  return coalesce(nullif(v_esito, ''), format('%s: niente da unire', p_tiene));
end $$;

do $$
declare
  v_prima jsonb; v_dopo jsonb; v_esito text := ''; v_balsamo uuid; v_barcode text;
begin
  select jsonb_object_agg(sede_id, q) into v_prima from (select sede_id, sum(quantita) q from giacenze group by sede_id) x;

  -- 1-4) camici: resta il codice del Magazzino Centrale
  v_esito := v_esito || _unisci_articolo('F05/3-3 C.SP. 140', 'F05/3-3CSP.140') || E'\n';
  v_esito := v_esito || _unisci_articolo('F05/3-3 C.SP. 142', 'F05/3-3CSP.142') || E'\n';
  v_esito := v_esito || _unisci_articolo('F05/3-3 C.SP. 155', 'F05/3-3CSP.155') || E'\n';
  v_esito := v_esito || _unisci_articolo('F05/3-3 C.SP. 158', 'F05/3-3CSP.158') || E'\n';
  -- 5) stola foglie di acanto verde: tre codici → F06T13 VR
  v_esito := v_esito || _unisci_articolo('F06T13 VR', 'F06T13VR') || E'\n';
  v_esito := v_esito || _unisci_articolo('F06T13 VR', 'F06 T13 VR') || E'\n';
  -- 6-8) cotte gigliuccio: resta il codice con uno spazio, si unisce quello con tanti spazi in mezzo
  v_esito := v_esito || _unisci_articolo('F071 105', 'F071 105', true) || E'\n';
  v_esito := v_esito || _unisci_articolo('F073 110', 'F073 110', true) || E'\n';
  v_esito := v_esito || _unisci_articolo('F073 115', 'F073 115', true) || E'\n';
  -- 9) stola Agorà: resta F06 AGO (quello ordinato da SMM)
  v_esito := v_esito || _unisci_articolo('F06 AGO', 'F06AGO') || E'\n';
  -- 10-11) stole Chiesa di Santi: resta il codice del Magazzino Centrale
  v_esito := v_esito || _unisci_articolo('F06T11 AV', 'F06T11AV') || E'\n';
  v_esito := v_esito || _unisci_articolo('F06T11 RS', 'F06T11RS') || E'\n';
  -- 12) piviale oro 1 avorio: resta F03ORO-1 AV, che prende barcode e fornitore di F03/ORO 1 AV (non li aveva)
  select barcode, fornitore_id into v_barcode, v_balsamo from articoli where codice = 'F03/ORO 1 AV' and attivo;
  v_esito := v_esito || _unisci_articolo('F03ORO-1 AV', 'F03/ORO 1 AV') || E'\n';
  v_esito := v_esito || _unisci_articolo('F03ORO-1 AV', 'F03 ORO-1 AV') || E'\n';
  if v_barcode is not null then
    update articoli set barcode = null where codice = 'F03/ORO 1 AV';            -- il barcode passa al codice che resta
    update articoli set barcode = coalesce(barcode, v_barcode), fornitore_id = coalesce(fornitore_id, v_balsamo), modificato_il = now()
    where codice = 'F03ORO-1 AV';
  end if;
  -- 13) piviale oro 1 morello: resta F03ORO-1 MR, con il prezzo 575,00 (aveva 0)
  v_esito := v_esito || _unisci_articolo('F03ORO-1 MR', 'F03/ORO 1 MR') || E'\n';
  v_esito := v_esito || _unisci_articolo('F03ORO-1 MR', 'F03 ORO-1 MR') || E'\n';
  update articoli set prezzo_vendita_ivato = 575.00, modificato_il = now() where codice = 'F03ORO-1 MR' and coalesce(prezzo_vendita_ivato, 0) = 0;
  -- 14) statuetta Regina degli Apostoli: resta R010208P
  v_esito := v_esito || _unisci_articolo('R010208P', 'R010208/P') || E'\n';

  -- controllo: giacenza totale di ogni sede identica a prima
  select jsonb_object_agg(sede_id, q) into v_dopo from (select sede_id, sum(quantita) q from giacenze group by sede_id) x;
  if (select bool_or(coalesce((v_prima ->> k)::numeric, 0) <> coalesce((v_dopo ->> k)::numeric, 0))
      from (select jsonb_object_keys(v_prima) k union select jsonb_object_keys(v_dopo)) s) then
    raise exception 'Le giacenze totali delle sedi sono cambiate: niente è stato modificato. Prima %, dopo %', v_prima, v_dopo;
  end if;
  raise notice E'Unione fatta:\n%', v_esito;
end $$;

drop function _unisci_articolo(text, text, boolean);

-- Controllo: i codici che restano, con la giacenza di CAL SMM e del Magazzino Centrale (i codici tolti non devono comparire)
select a.codice, a.descrizione, a.barcode, a.prezzo_vendita_ivato,
  coalesce((select quantita from giacenze g where g.articolo_id = a.id and g.sede_id = 'cal-smm-roma'), 0) as giac_smm,
  coalesce((select quantita from giacenze g where g.articolo_id = a.id and g.sede_id = 'magazzino-centrale'), 0) as giac_centrale
from articoli a
where a.attivo and upper(regexp_replace(a.codice, '[\s/.\-]', '', 'g')) in
  ('F0533CSP140','F0533CSP142','F0533CSP155','F0533CSP158','F06T13VR','F06AGO','F06T11AV','F06T11RS','F03ORO1AV','F03ORO1MR','R010208P')
   or a.codice in ('F071 105', 'F073 110', 'F073 115')
order by a.codice;
