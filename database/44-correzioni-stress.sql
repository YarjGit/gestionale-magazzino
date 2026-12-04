-- ============================================================================================================
-- 44 – Correzioni trovate dalla prova di stress (05/12/2026, tests/prove/stress*.test.js e anagrafiche-e-ordini.test.js)
-- ============================================================================================================
-- Tanti computer insieme sugli stessi articoli e ordini (database di prova, mai quello vero). Difetti trovati:
--  1. VENDITE E-COMMERCE: la regola "una giornata al giorno" non valeva per l'e-commerce. La seconda giornata si riconosce
--     dal trattino " – " prima della nota, ma la causale normale "E-COMMERCE – vendite online del …" ha già quel trattino:
--     due computer che aprivano insieme l'e-commerce del giorno creavano due giornate (si è visto con 10 computer: 5 giornate).
--  2. CARICO DOPPIO: due computer che caricavano insieme lo stesso ordine a fornitore (o gli stessi inevasi del fornitore)
--     facevano entrare la merce due volte e gli inevasi del fornitore andavano sotto zero. Ora il secondo riceve
--     ORDINE_GIA_CARICATO (come ORDINE_GIA_PREPARATO dei trasferimenti); se il fornitore ha mandato davvero di più,
--     la scheda chiede conferma e salva lo stesso (_oltre_ok).
--  3. Gli inevasi del fornitore non si mostrano mai negativi (merce arrivata in più = niente da aspettare).
-- Si può rieseguire. Da incollare nel SQL Editor di Supabase dopo il 43.
-- Se si riesegue il 28, il 34 o il 43, rieseguire anche questo file.

-- Giornata di vendite con la nota (seconda giornata dello stesso giorno): c'è un trattino " – " dopo la causale normale
create or replace function _giornata_con_nota(p_causale text) returns boolean
language sql immutable as $$
  select regexp_replace(coalesce(p_causale, ''), '^\s*E-?COMMERCE\s*–\s*', '', 'i') ~ ' – ';
$$;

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
    -- (44) la nota si riconosce dal trattino DOPO la causale normale: "E-COMMERCE – vendite online del …" ha già un trattino suo
    if v_altra is not null and (p_id is null or not _giornata_con_nota(v_vecchio.causale)) and not _giornata_con_nota(p_mov ->> 'causale') then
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

  -- (44) Carico da un ordine a fornitore (o dai suoi inevasi): non si carica più di quanto manca ancora.
  -- Due computer che caricano insieme la stessa consegna: il secondo riceve ORDINE_GIA_CARICATO invece di far entrare la merce due volte.
  -- Se il fornitore ha davvero mandato di più, la pagina chiede conferma e manda _oltre_ok.
  if v_tipo = 'carico_fornitore' and v_stato in ('Definitivo', 'Evaso') and coalesce((p_mov ->> '_oltre_ok')::boolean, false) = false then
    select string_agg(format('%s (mancavano %s)', a.codice, greatest(o.quantita - coalesce(c.arrivata, 0) - coalesce(n.annullata, 0) + r.quantita, 0)), '; ') into v_errore
    from movimenti_righe r
    join movimenti_righe o on o.id = r.ordine_riga_id
    join movimenti mo on mo.id = o.movimento_id and mo.tipo = 'ordine_fornitore'
    join articoli a on a.id = r.articolo_id
    left join (select x.ordine_riga_id, sum(x.quantita) as arrivata from movimenti_righe x join movimenti mx on mx.id = x.movimento_id
               where mx.tipo = 'carico_fornitore' and mx.stato in ('Definitivo', 'Evaso') and x.ordine_riga_id is not null group by x.ordine_riga_id) c
      on c.ordine_riga_id = o.id
    left join (select ordine_riga_id, sum(quantita) as annullata from inevasi_annullati group by ordine_riga_id) n on n.ordine_riga_id = o.id
    where r.movimento_id = v_id and r.ordine_riga_id is not null
      and o.quantita - coalesce(c.arrivata, 0) - coalesce(n.annullata, 0) < 0;
    if v_errore is not null then
      raise exception 'ORDINE_GIA_CARICATO|%', v_errore;
    end if;
  end if;

  return v_id;
end $$;

grant execute on function salva_movimento(bigint, jsonb, jsonb) to authenticated;

-- Inevasi del fornitore: residuo mai sotto zero
create or replace view inevasi_fornitori as
select r.id                                   as ordine_riga_id,
       m.id                                   as ordine_id,
       m.protocollo,
       m.data_movimento                       as data_ordine,
       m.stato                                as stato_ordine,
       m.sede_id                              as sede_richiedente,
       m.fornitore_id,
       f.ragione_sociale                      as fornitore,
       r.articolo_id,
       r.prezzo,
       r.quantita                             as ordinata,
       coalesce(c.arrivata, 0)                as arrivata,
       coalesce(a.annullata, 0)               as annullata,
       greatest(r.quantita - coalesce(c.arrivata, 0) - coalesce(a.annullata, 0), 0) as residuo
from movimenti_righe r
join movimenti m on m.id = r.movimento_id
left join fornitori f on f.id = m.fornitore_id
left join (
  select x.ordine_riga_id, sum(x.quantita) as arrivata
  from movimenti_righe x join movimenti mx on mx.id = x.movimento_id
  where mx.tipo = 'carico_fornitore' and mx.stato in ('Definitivo', 'Evaso') and x.ordine_riga_id is not null
  group by x.ordine_riga_id
) c on c.ordine_riga_id = r.id
left join (
  select ordine_riga_id, sum(quantita) as annullata from inevasi_annullati group by ordine_riga_id
) a on a.ordine_riga_id = r.id
where m.tipo = 'ordine_fornitore' and m.stato = 'Evaso'
  and (f.sede_collegata is null or f.sede_collegata = m.sede_id);
alter view inevasi_fornitori set (security_invoker = on);
grant select on inevasi_fornitori to authenticated;

-- Controllo: deve dare una riga con giornata_ok = true e nota_ok = true
select not _giornata_con_nota('E-COMMERCE – vendite online del 05/12/2026') and _giornata_con_nota('E-COMMERCE – vendite online del 05/12/2026 – pacco in ritardo') as giornata_ok,
       _giornata_con_nota('Riepilogo vendite giornaliere del 05/12/2026 – seconda cassa') and not _giornata_con_nota('Riepilogo vendite giornaliere del 05/12/2026') as nota_ok;
