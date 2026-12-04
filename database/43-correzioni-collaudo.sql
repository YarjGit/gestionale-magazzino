-- ============================================================================================================
-- 43 – Correzioni trovate dal collaudo automatico (03/12/2026, cartella tests/)
-- ============================================================================================================
-- Il collaudo fa migliaia di operazioni su un database di prova (mai su quello vero). Ha trovato questi difetti:
--
--  1. Togliendo una riga da un movimento già salvato (o cambiandone l'articolo o la sede, o svuotandolo) la giacenza poteva
--     scendere sotto zero senza errore: il controllo guardava solo gli articoli rimasti nella scheda.
--     Esempio: carico di 10, vendita di 10, poi si toglie la riga dal carico → giacenza −10.
--  2. Quantità NEGATIVE accettate in carichi, vendite, trasferimenti, scarichi, aumenti, diminuzioni (una vendita "negativa"
--     creava merce dal nulla). Restano ammesse solo dove servono: inventario, giacenza iniziale e montaggio.
--  3. Un trasferimento già RICEVUTO si poteva modificare dal mittente: la merce già entrata nella giacenza di chi ha ricevuto
--     (e magari già venduta) cambiava, e chi ha ricevuto finiva sotto zero.
--  4. Un movimento ANNULLATO si poteva riportare in vita modificandolo.
--  5. Un trasferimento Definitivo SENZA sede di arrivo toglieva la merce a chi manda e non la dava a nessuno.
--  6. Due articoli con lo stesso codice scritto con maiuscole diverse (la pistola cerca senza badare alle maiuscole).
--  7. Prezzi, costi, scorta minima negativi e sconto fuori da 0–100 negli articoli.
--  8. Nella ricerca articoli i simboli % e _ erano jolly (cercando "_" usciva tutto il catalogo).
--  9. Un inevaso si poteva cancellare senza scrivere il motivo (dovrebbe restare registrato perché).
--  10. Risalvando un ordine che ha già un carico, un trasferimento o uno scarico collegato, le righe venivano riscritte e il
--     collegamento si perdeva (l'ordine tornava da evadere: un secondo scarico toglieva la merce due volte).
--  11. Il database non controllava il montaggio: una riga di soli articoli montati (senza pezzi che escono), o con pezzi diversi
--     da quelli della composizione, creava merce dal nulla. Ora i pezzi che escono devono essere quelli della composizione.
--  12. Un articolo si poteva comporre da se stesso (le schede lo impedivano, il database no): ora c'è anche la regola nel database.
--  13. Vendite giornaliere bloccate (nuove, modifiche, annulli, eliminazioni) mentre la sede ha un inventario in corso.
--
-- Controllato sui dati veri (sola lettura): nessun codice doppio, nessun valore negativo negli articoli, nessuna riga negativa
-- fuori da esistenza e montaggio, nessun trasferimento senza destinazione: le regole nuove valgono da adesso, i movimenti
-- vecchi restano come sono.
-- Si può rieseguire. Da incollare nel SQL Editor di Supabase dopo il 42.
-- Se si riesegue il 28 o il 34 (o si cambia salva_movimento), rieseguire anche questo file.
-- ============================================================================================================

-- ---------- 6 e 7. Articoli: codice unico senza badare alle maiuscole, valori non negativi ----------
create unique index if not exists articoli_codice_unico_lower on articoli (lower(codice));

-- 12. Un articolo non può essere composto da se stesso (le schede già lo impediscono, ora anche il database)
alter table articoli drop constraint if exists articoli_non_composto_da_se_stesso;
alter table articoli add constraint articoli_non_composto_da_se_stesso check (
  not jsonb_path_exists(componenti, '$[*] ? (@.articolo_id == $id)', jsonb_build_object('id', id::text))) not valid;

alter table articoli drop constraint if exists articoli_valori_ammessi;
alter table articoli add constraint articoli_valori_ammessi check (
  costo_lordo >= 0 and costo_netto >= 0 and prezzo_vendita >= 0 and prezzo_vendita_ivato >= 0
  and scorta_minima >= 0 and sconto >= 0 and sconto <= 100) not valid;   -- "not valid": non ricontrolla gli articoli vecchi

-- ---------- 5. Trasferimento Definitivo: la sede di arrivo è obbligatoria ----------
alter table movimenti drop constraint if exists trasferimento_con_destinazione;
alter table movimenti add constraint trasferimento_con_destinazione check (
  tipo <> 'trasferimento_a_filiale' or stato not in ('Definitivo', 'Evaso') or sede_altra_id is not null) not valid;

-- ---------- 8. Ricerca articoli: % e _ letti come testo (si cerca con position, non con like) ----------
create or replace function articoli_elenco(
  p_sede text, p_cerca text default null, p_fornitore uuid default null, p_cod_da text default null, p_cod_a text default null,
  p_anno int default null, p_prezzo_min numeric default null, p_prezzo_max numeric default null, p_iva numeric default null,
  p_scheda text default '', p_solo_giacenza boolean default false, p_ordina text default 'codice', p_crescente boolean default true,
  p_da int default 0, p_quanti int default 25)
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

-- ---------- 9. Inevaso cancellato: il motivo è obbligatorio (come per gli articoli non arrivati alla ricezione) ----------
create or replace function annulla_inevaso(p_riga bigint, p_quantita numeric, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare v_residuo numeric; v_sede text;
begin
  perform pg_advisory_xact_lock(hashtext('ordriga:' || p_riga));
  -- inevaso di un ordine a una sede: lo cancella la sede che deve mandare la merce
  select residuo, sede_fornitrice into v_residuo, v_sede from inevasi where ordine_riga_id = p_riga;
  if not found then
    -- inevaso di un fornitore esterno: lo cancella la sede che ha fatto l'ordine (la merce non arriverà più)
    select residuo, sede_richiedente into v_residuo, v_sede from inevasi_fornitori where ordine_riga_id = p_riga;
    if not found then raise exception 'Inevaso non trovato'; end if;
  end if;
  if not puo_scrivere_sede(v_sede) then raise exception 'Utente non autorizzato a cancellare questo inevaso'; end if;
  if p_quantita is null or p_quantita <= 0 then raise exception 'Quantità da cancellare non valida'; end if;
  if p_quantita > v_residuo then raise exception 'Si possono cancellare al massimo % pezzi', v_residuo; end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Scrivi il motivo: resta registrato'; end if;
  insert into inevasi_annullati (ordine_riga_id, quantita, motivo, annullato_da)
  values (p_riga, p_quantita, trim(p_motivo), auth.jwt() ->> 'email');
end $$;
grant execute on function annulla_inevaso(bigint, numeric, text) to authenticated;

-- ---------- 1, 2, 3, 4, 5. Salvataggio dei movimenti (sostituisce quello del 28) ----------
create or replace function salva_movimento(p_id bigint, p_mov jsonb, p_righe jsonb)
returns bigint
language plpgsql security invoker set search_path = public as $$
declare
  v_id       bigint := p_id;
  v_vecchio  movimenti;
  v_sede     text;
  v_tipo     text;
  v_stato    text;
  v_data     date;
  v_anno     text;
  v_cols     text;
  v_rcols    text;
  v_prima    jsonb;
  v_chiavi   text[];
  v_errore   text;
  v_toccate  int;
  v_altra    bigint;
  v_ecom     boolean;
  v_chiave   text;
  v_legate   boolean := false;
  v_email    text := auth.jwt() ->> 'email';
begin
  if not e_autorizzato() then
    raise exception 'Utente non autorizzato a salvare';
  end if;
  if p_righe is null or jsonb_typeof(p_righe) <> 'array' then p_righe := '[]'::jsonb; end if;

  -- Movimento esistente: lo si "chiude a chiave" e si controlla che nessuno l'abbia cambiato dopo che la pagina l'ha aperto
  if p_id is not null then
    select * into v_vecchio from movimenti where id = p_id for update;
    if not found then raise exception 'Movimento % non trovato', p_id; end if;
    if p_mov ? '_versione' and p_mov ->> '_versione' is not null
       and date_trunc('milliseconds', (p_mov ->> '_versione')::timestamptz) <> date_trunc('milliseconds', v_vecchio.modificato_il) then
      raise exception 'CONFLITTO|%|%', coalesce(v_vecchio.modificato_da, v_vecchio.creato_da, 'un altro computer'),
        to_char(v_vecchio.modificato_il at time zone 'Europe/Rome', 'DD/MM HH24:MI');
    end if;
  end if;

  v_sede  := coalesce(p_mov ->> 'sede_id', v_vecchio.sede_id);
  v_tipo  := coalesce(p_mov ->> 'tipo', v_vecchio.tipo);
  v_stato := coalesce(p_mov ->> 'stato', v_vecchio.stato);
  v_data  := coalesce((p_mov ->> 'data_movimento')::date, v_vecchio.data_movimento, current_date);

  -- (4) Un movimento annullato non si riapre: si rifà da capo
  if p_id is not null and v_vecchio.stato = 'Annullato' and v_stato <> 'Annullato' then
    raise exception 'Un movimento annullato non si può riaprire: va rifatto da capo';
  end if;

  -- (3) Un trasferimento già ricevuto non si modifica (la merce è già nella giacenza di chi l'ha ricevuta): solo i dati del documento
  if p_id is not null and v_vecchio.tipo = 'trasferimento_a_filiale' and v_vecchio.ricevuto_il is not null and v_vecchio.stato <> 'Annullato' then
    if v_stato is distinct from v_vecchio.stato
       or v_sede is distinct from v_vecchio.sede_id
       or coalesce(p_mov ->> 'sede_altra_id', v_vecchio.sede_altra_id) is distinct from v_vecchio.sede_altra_id
       or exists ((select articolo_id, round(sum(quantita), 2) from movimenti_righe where movimento_id = p_id group by articolo_id)
                  except (select t.articolo_id, round(sum(t.quantita), 2) from jsonb_to_recordset(p_righe) as t(articolo_id uuid, quantita numeric) group by t.articolo_id))
       or exists ((select t.articolo_id, round(sum(t.quantita), 2) from jsonb_to_recordset(p_righe) as t(articolo_id uuid, quantita numeric) group by t.articolo_id)
                  except (select articolo_id, round(sum(quantita), 2) from movimenti_righe where movimento_id = p_id group by articolo_id)) then
      raise exception 'Il trasferimento è già stato ricevuto: non si può più modificare';
    end if;
  end if;

  -- (10) Un ordine che ha già merce collegata (carichi, trasferimenti, scarichi non annullati) non si modifica più nella merce:
  --      riscrivendo le righe si perderebbe il collegamento (e l'ordine si potrebbe evadere due volte). Restano modificabili i dati
  --      del documento (note, date, numero). Righe identiche (articolo, quantità, prezzo, sconto) = si lasciano com'erano.
  if p_id is not null then
    select exists (select 1 from movimenti_righe c join movimenti m on m.id = c.movimento_id and m.stato <> 'Annullato'
                   where c.ordine_riga_id in (select id from movimenti_righe where movimento_id = p_id)) into v_legate;
    if v_legate then
      if exists ((select articolo_id, round(quantita, 2), round(coalesce(prezzo, 0), 2), round(coalesce(sconto, 0), 2) from movimenti_righe where movimento_id = p_id)
                 except (select t.articolo_id, round(t.quantita, 2), round(coalesce(t.prezzo, 0), 2), round(coalesce(t.sconto, 0), 2)
                         from jsonb_to_recordset(p_righe) as t(articolo_id uuid, quantita numeric, prezzo numeric, sconto numeric)))
         or exists ((select t.articolo_id, round(t.quantita, 2), round(coalesce(t.prezzo, 0), 2), round(coalesce(t.sconto, 0), 2)
                     from jsonb_to_recordset(p_righe) as t(articolo_id uuid, quantita numeric, prezzo numeric, sconto numeric))
                    except (select articolo_id, round(quantita, 2), round(coalesce(prezzo, 0), 2), round(coalesce(sconto, 0), 2) from movimenti_righe where movimento_id = p_id))
         or v_sede is distinct from v_vecchio.sede_id
         or coalesce(p_mov ->> 'fornitore_id', v_vecchio.fornitore_id::text) is distinct from v_vecchio.fornitore_id::text
         or (v_stato in ('Annullato', 'Provvisorio') and v_stato is distinct from v_vecchio.stato) then
        raise exception 'Questo ordine ha già merce collegata (carico, trasferimento o scarico): articoli, quantità, prezzi, sede e fornitore non si possono più cambiare';
      end if;
    end if;
  end if;

  -- (11) Un montaggio deve rispettare la composizione dell'articolo (scheda "Composto da"): i pezzi che escono sono quelli
  --      della composizione moltiplicati per i montati. Prima la pagina faceva il conto e il database si fidava: una riga di soli
  --      montati creava merce dal nulla. Se le righe non sono cambiate (es. solo una nota) non si ricontrolla: la composizione
  --      può essere stata modificata dopo il montaggio.
  if v_tipo = 'montaggio' and v_stato in ('Definitivo', 'Evaso')
     and not (p_id is not null
              and not exists ((select articolo_id, round(sum(quantita), 2) from movimenti_righe where movimento_id = p_id group by articolo_id)
                              except (select t.articolo_id, round(sum(t.quantita), 2) from jsonb_to_recordset(p_righe) as t(articolo_id uuid, quantita numeric) group by t.articolo_id))
              and not exists ((select t.articolo_id, round(sum(t.quantita), 2) from jsonb_to_recordset(p_righe) as t(articolo_id uuid, quantita numeric) group by t.articolo_id)
                              except (select articolo_id, round(sum(quantita), 2) from movimenti_righe where movimento_id = p_id group by articolo_id))) then
    select string_agg(coalesce(a.codice, t.articolo_id::text), ', ') into v_errore
    from jsonb_to_recordset(p_righe) as t(articolo_id uuid, quantita numeric)
    left join articoli a on a.id = t.articolo_id
    where t.quantita > 0 and (a.id is null or jsonb_typeof(a.componenti) is distinct from 'array' or jsonb_array_length(a.componenti) = 0);
    if v_errore is not null then
      raise exception 'Montaggio non valido: manca la composizione (scheda "Composto da") di %', v_errore;
    end if;
    with righe_m as (select t.articolo_id, t.quantita from jsonb_to_recordset(p_righe) as t(articolo_id uuid, quantita numeric)),
    montati as (select articolo_id, sum(quantita) as n from righe_m where quantita > 0 group by articolo_id),
    attesi as (
      select (c ->> 'articolo_id')::uuid as articolo_id, sum(m.n * coalesce(nullif((c ->> 'quantita')::numeric, 0), 1)) as q
      from montati m join articoli a on a.id = m.articolo_id
      cross join lateral jsonb_array_elements(a.componenti) c
      group by 1),
    usati as (select articolo_id, -sum(quantita) as q from righe_m where quantita < 0 group by articolo_id)
    select string_agg(coalesce(a.codice, x.articolo_id::text), ', ') into v_errore
    from (select coalesce(at.articolo_id, us.articolo_id) as articolo_id from attesi at full join usati us on us.articolo_id = at.articolo_id
          where abs(coalesce(at.q, 0) - coalesce(us.q, 0)) > 0.011) x
    left join articoli a on a.id = x.articolo_id;
    if v_errore is not null then
      raise exception 'Montaggio non valido: i pezzi che escono non corrispondono alla composizione (%)', v_errore;
    end if;
  end if;

  -- (2) Quantità negative: solo dove servono (inventario, giacenza iniziale, montaggio con i pezzi che escono)
  if v_tipo not in ('riallineamento', 'esistenza', 'montaggio') and v_stato <> 'Annullato' then
    select string_agg(coalesce(a.codice, x ->> 'articolo_id'), ', ') into v_errore
    from jsonb_array_elements(p_righe) x left join articoli a on a.id::text = x ->> 'articolo_id'
    where (x ->> 'quantita') is not null and (x ->> 'quantita')::numeric < 0;
    if v_errore is not null then
      raise exception 'Quantità non valida (negativa): %', v_errore;
    end if;
  end if;

  -- (5) Un trasferimento spedito deve avere la sede di arrivo
  if v_tipo = 'trasferimento_a_filiale' and v_stato in ('Definitivo', 'Evaso')
     and coalesce(p_mov ->> 'sede_altra_id', v_vecchio.sede_altra_id) is null then
    raise exception 'Scegli la sede che riceve il trasferimento';
  end if;

  -- Una giornata di vendite per giorno, per il negozio e per l'e-commerce (salvo seconda giornata con la nota: _doppia_ok)
  if v_tipo = 'vendite_giornaliere' and v_stato <> 'Annullato' and coalesce((p_mov ->> '_doppia_ok')::boolean, false) = false then
    v_ecom := coalesce(p_mov ->> 'causale', v_vecchio.causale, '') ~* '^E-?COMMERCE';
    perform pg_advisory_xact_lock(hashtext('giornata:' || v_sede || ':' || v_data || ':' || v_ecom));
    select id into v_altra from movimenti
    where tipo = 'vendite_giornaliere' and sede_id = v_sede and data_movimento = v_data and stato <> 'Annullato'
      and (coalesce(causale, '') ~* '^E-?COMMERCE') = v_ecom and id is distinct from p_id
    order by id limit 1;
    -- conta come doppione solo se questa giornata non ha già la sua nota che la distingue (causale diversa da quella normale)
    if v_altra is not null and (p_id is null or coalesce(v_vecchio.causale, '') !~ ' – ') and coalesce(p_mov ->> 'causale', '') !~ ' – ' then
      raise exception 'GIORNATA_ESISTE|%', v_altra;
    end if;
  end if;

  -- Numero di bolla automatico "N/anno" per ordini e scarichi a clienti (una numerazione per sede e anno), senza doppioni
  if v_tipo in ('ordine_cliente', 'scarico_cliente') and coalesce(trim(coalesce(p_mov ->> 'numero_documento', v_vecchio.numero_documento)), '') = '' then
    v_anno := left(coalesce(p_mov ->> 'data_bolla', p_mov ->> 'data_movimento', current_date::text), 4);
    perform pg_advisory_xact_lock(hashtext('bolla:' || v_sede || ':' || v_anno));
    p_mov := p_mov || jsonb_build_object('numero_documento',
      (select coalesce(max((regexp_match(numero_documento, '^(\d+)/'))[1]::int), 0) + 1
       from movimenti
       where tipo in ('ordine_cliente', 'scarico_cliente') and sede_id = v_sede and numero_documento like '%/' || v_anno)::text || '/' || v_anno);
  end if;

  -- Articoli toccati, ognuno con la sua sede: quelli della scheda nuova nella sede nuova, quelli della scheda vecchia nella sede nuova
  -- E nella sede vecchia (se la sede è cambiata, o se una riga è stata tolta, la giacenza cambia anche lì)  (1)
  select array_agg(distinct k) into v_chiavi from (
    select v_sede || '|' || (x ->> 'articolo_id') as k from jsonb_array_elements(p_righe) x
    union select v_sede || '|' || articolo_id::text from movimenti_righe where movimento_id = p_id
    union select v_vecchio.sede_id || '|' || articolo_id::text from movimenti_righe where movimento_id = p_id and v_vecchio.sede_id is not null
  ) t;

  -- Lucchetti per sede e articolo (sempre nello stesso ordine, così due salvataggi non si bloccano a vicenda),
  -- e per le righe d'ordine che si stanno preparando
  for v_chiave in
    select distinct k from (
      select 'art:' || replace(c, '|', ':') as k from unnest(coalesce(v_chiavi, '{}')) c
      union select 'ordriga:' || (x ->> 'ordine_riga_id') from jsonb_array_elements(p_righe) x where x ->> 'ordine_riga_id' is not null
    ) t order by k
  loop
    perform pg_advisory_xact_lock(hashtext(v_chiave));
  end loop;

  -- Giacenza PRIMA del salvataggio degli articoli toccati (letta dopo i lucchetti: è quella vera)
  select coalesce(jsonb_object_agg(c, coalesce(g.quantita, 0)), '{}'::jsonb) into v_prima
  from unnest(coalesce(v_chiavi, '{}')) c
  left join giacenze g on g.sede_id = split_part(c, '|', 1) and g.articolo_id::text = split_part(c, '|', 2);

  -- Movimento: solo le colonne che esistono (le altre, come _versione, si ignorano)
  select string_agg(quote_ident(k), ', ') into v_cols
  from jsonb_object_keys(p_mov) k
  where k in (select column_name from information_schema.columns where table_schema = 'public' and table_name = 'movimenti')
    and k not in ('id', 'creato_il', 'creato_da', 'modificato_il', 'modificato_da');

  if v_id is null then
    execute format('insert into movimenti (%1$s, creato_da, modificato_da) select %1$s, $2, $2 from jsonb_populate_record(null::movimenti, $1) returning id', v_cols)
      into v_id using p_mov, v_email;
  else
    execute format('update movimenti set (%1$s, modificato_il, modificato_da) = (select %1$s, now(), $3 from jsonb_populate_record(null::movimenti, $1)) where id = $2', v_cols)
      using p_mov, v_id, v_email;
    get diagnostics v_toccate = row_count;
    if v_toccate = 0 then raise exception 'Movimento % non trovato (o non modificabile)', v_id; end if;
    if not v_legate then delete from movimenti_righe where movimento_id = v_id; end if;
  end if;

  -- Righe
  select string_agg(distinct quote_ident(k), ', ') into v_rcols
  from jsonb_array_elements(p_righe) e, jsonb_object_keys(e) k
  where k in (select column_name from information_schema.columns where table_schema = 'public' and table_name = 'movimenti_righe')
    and k not in ('id', 'movimento_id', 'totale');
  if v_rcols is not null and not v_legate then
    execute format('insert into movimenti_righe (%1$s, movimento_id) select %1$s, $2 from jsonb_populate_recordset(null::movimenti_righe, $1)', v_rcols)
      using p_righe, v_id;
  end if;

  -- Giacenza DOPO: non si può andare sotto zero (o più sotto di prima), per TUTTI gli articoli toccati (anche quelli tolti dalla scheda),
  -- nella sede nuova e in quella vecchia.
  -- (Le giacenze già negative per errori del passato non bloccano i movimenti che non le peggiorano.)
  select string_agg(format('%s in %s (in giacenza %s, ne mancano %s)', a.codice, g.sede_id,
           greatest(coalesce((v_prima ->> (g.sede_id || '|' || g.articolo_id::text))::numeric, 0), 0), -g.quantita), '; ')
  into v_errore
  from giacenze g join articoli a on a.id = g.articolo_id
  where (g.sede_id || '|' || g.articolo_id::text) = any(coalesce(v_chiavi, '{}'))
    and g.quantita < 0
    and g.quantita < coalesce((v_prima ->> (g.sede_id || '|' || g.articolo_id::text))::numeric, 0);
  if v_errore is not null then
    raise exception 'Giacenza insufficiente: %', v_errore;   -- tutto quello che è stato fatto qui sopra viene annullato
  end if;

  -- Ordine di una filiale: con questo trasferimento non si manda più di quanto resta da mandare
  -- (se chi prepara ha confermato di mandare di più, la pagina manda _oltre_ok)
  if v_tipo = 'trasferimento_a_filiale' and v_stato in ('Definitivo', 'Evaso') and coalesce((p_mov ->> '_oltre_ok')::boolean, false) = false then
    select string_agg(format('%s (mancavano %s)', a.codice, i.residuo + r.quantita), '; ') into v_errore
    from movimenti_righe r
    join inevasi i on i.ordine_riga_id = r.ordine_riga_id
    join articoli a on a.id = r.articolo_id
    where r.movimento_id = v_id and r.ordine_riga_id is not null and i.residuo < 0;
    if v_errore is not null then
      raise exception 'ORDINE_GIA_PREPARATO|%', v_errore;
    end if;
  end if;

  return v_id;
end $$;

grant execute on function salva_movimento(bigint, jsonb, jsonb) to authenticated;

-- ---------- 13. Vendite giornaliere bloccate mentre la sede ha un inventario in corso (deciso il 03/12/2026) ----------
-- Inventario in corso = movimento "riallineamento" Provvisorio della stessa sede (tutto il magazzino o una parte). Finché non è
-- confermato o annullato non si salvano, modificano, annullano o eliminano vendite Definitive di quella sede (negozio ed e-commerce).
-- Le altre sedi non sono toccate. Una vendita Provvisoria (bozza) si può salvare: non cambia la giacenza.
create or replace function blocca_vendite_durante_inventario() returns trigger
language plpgsql as $$
declare
  v_sede text;
  v_inv  bigint;
begin
  if tg_op = 'DELETE' then
    if old.tipo = 'vendite_giornaliere' and old.stato in ('Definitivo', 'Evaso') then v_sede := old.sede_id; end if;
  elsif new.tipo = 'vendite_giornaliere' then
    if new.stato in ('Definitivo', 'Evaso') then v_sede := new.sede_id; end if;
    if tg_op = 'UPDATE' and old.stato in ('Definitivo', 'Evaso') then
      select id into v_inv from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id = old.sede_id limit 1;
      if v_inv is not null then v_sede := old.sede_id; end if;
    end if;
  end if;
  if v_sede is not null then
    select id into v_inv from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id = v_sede limit 1;
    if v_inv is not null then
      raise exception 'Inventario in corso in questa sede (n. %): le vendite sono bloccate finché l''inventario non è confermato o annullato', v_inv;
    end if;
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists blocca_vendite_inventario on movimenti;
create trigger blocca_vendite_inventario before insert or update or delete on movimenti
  for each row
  execute function blocca_vendite_durante_inventario();

-- Controllo: deve dare vincoli_ok = 5 (3 regole + salva_movimento + il blocco vendite) e indice_ok = true
select
  (select count(*) from pg_constraint where conname in ('articoli_valori_ammessi', 'trasferimento_con_destinazione', 'articoli_non_composto_da_se_stesso')) +
  (select count(*) from pg_trigger where tgname = 'blocca_vendite_inventario') +
  (select count(*) from pg_proc where proname = 'salva_movimento' and prosrc like '%non si può riaprire%') as vincoli_ok,
  exists (select 1 from pg_indexes where indexname = 'articoli_codice_unico_lower') as indice_ok;
