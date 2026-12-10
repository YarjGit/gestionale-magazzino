  -- ============================================================================================================
  -- 63 – Ordine annullato mentre l'altra sede lo sta preparando (10/12/2026, trovato con la prova di più computer insieme:
  --      tests/prove/ordini-smm-centrale-piu-pc.test.js)
  -- ============================================================================================================
  -- Il difetto: CAL SMM annulla un ordine al Magazzino Centrale nello stesso istante in cui il Centrale salva il trasferimento.
  -- Il controllo "una parte dell'ordine è già arrivata" non vedeva il trasferimento non ancora finito di salvare: alla fine
  -- l'ordine risultava Annullato ma la merce era partita (nella prova: 19 volte su 20). Lo stesso con "Annulla" ed "Elimina"
  -- dei movimenti e con le pagine del prototipo, che annullano scrivendo direttamente nella tabella.
  -- La correzione:
  --   1. chi annulla, elimina o cambia un ordine prende gli stessi lucchetti delle righe d'ordine che usa chi prepara il
  --      trasferimento (o il carico): uno aspetta l'altro, e il secondo vede quello che ha fatto il primo. Sempre nello stesso
  --      ordine (prima l'ordine, poi le sue righe), anche in salva_movimento_ed_evadi: così due PC non si bloccano a vicenda
  --      ("deadlock detected", visto nella prova quando SMM cambiava l'ordine mentre il Centrale lo mandava);
  --   2. il database rifiuta una riga collegata a un ordine annullato (ORDINE_ANNULLATO) o a una riga d'ordine appena cambiata
  --      (ORDINE_CAMBIATO), e l'annullamento, la cancellazione o la modifica di un ordine con merce collegata, anche scrivendo
  --      direttamente nelle tabelle. Prima, se SMM cambiava l'ordine mentre il Centrale lo mandava, il trasferimento poteva
  --      restare scollegato dall'ordine (l'ordine tornava "da preparare" e si poteva mandare due volte).
  -- Si può rieseguire. Da incollare dopo il 62. Se si riesegue il 33, il 34, il 39 o il 41, rieseguire il 63.
  
  -- Lucchetti delle righe di un ordine (stessa chiave 'ordriga:<id>' di salva_movimento, nello stesso ordine: niente blocchi incrociati)
  create or replace function _blocca_righe_ordine(p_id bigint) returns void
  language plpgsql security definer set search_path = public as $$
  declare k text;
  begin
    for k in select 'ordriga:' || r.id from movimenti_righe r join movimenti m on m.id = r.movimento_id
             where r.movimento_id = p_id and m.tipo like 'ordine%' order by 1
    loop
      perform pg_advisory_xact_lock(hashtext(k));
    end loop;
  end $$;
  revoke execute on function _blocca_righe_ordine(bigint) from public, anon, authenticated;
  
  -- Primo movimento non annullato collegato alle righe di un ordine (null = nessuno)
  create or replace function _merce_collegata(p_id bigint) returns bigint
  language sql stable security definer set search_path = public as $$
    select mx.id from movimenti_righe x join movimenti mx on mx.id = x.movimento_id
    where x.ordine_riga_id in (select r.id from movimenti_righe r where r.movimento_id = p_id)
      and mx.id <> p_id and mx.stato <> 'Annullato' limit 1;
  $$;
  revoke execute on function _merce_collegata(bigint) from public, anon, authenticated;
  
  -- ---------- Le funzioni che annullano o eliminano: prima i lucchetti delle righe, poi come prima (34 e 41) ----------
  create or replace function annulla_ordine(p_id bigint) returns void
  language plpgsql security definer set search_path = public as $$
  declare m movimenti; v_altro bigint;
  begin
    select * into m from movimenti where id = p_id for update;
    if not found or m.tipo <> 'ordine_fornitore' then raise exception 'Ordine % non trovato', p_id; end if;
    perform _blocca_righe_ordine(p_id);                                   -- (63) aspetta chi sta preparando questo ordine
    if not puo_scrivere_sede(m.sede_id) then raise exception 'Utente non autorizzato a scrivere in questa sede'; end if;
    if m.stato = 'Annullato' then return; end if;
    if m.stato not in ('Provvisorio', 'Definitivo') then raise exception 'L''ordine è %: non si può più annullare', lower(m.stato); end if;
    v_altro := _merce_collegata(p_id);
    if v_altro is not null then
      raise exception 'Non si può annullare: una parte dell''ordine è già arrivata (movimento #%). Gli articoli che mancano si tolgono dagli inevasi.', v_altro;
    end if;
    update movimenti set stato = 'Annullato', modificato_il = now(), modificato_da = auth.jwt() ->> 'email' where id = p_id;
  end $$;
  grant execute on function annulla_ordine(bigint) to authenticated;
  
  create or replace function elimina_movimento(p_id bigint) returns void
  language plpgsql security definer set search_path = public as $$
  declare m movimenti; v_motivo text; v_ordini bigint[]; v_articoli uuid[];
  begin
    select * into m from movimenti where id = p_id for update;
    if not found then raise exception 'Movimento % non trovato (forse già eliminato da qualcun altro)', p_id; end if;
    perform _blocca_righe_ordine(p_id);                                   -- (63)
    if not puo_scrivere_sede(m.sede_id) then raise exception 'Utente non autorizzato a scrivere in questa sede'; end if;
    select array_agg(distinct articolo_id) into v_articoli from movimenti_righe where movimento_id = p_id;
    perform blocca_articoli(m.sede_id, coalesce(v_articoli, '{}'));
    v_motivo := _motivo_non_eliminabile(p_id);
    if v_motivo is not null then raise exception 'Non si può eliminare: %', v_motivo; end if;
    v_ordini := _ordini_di_origine(p_id);
    update movimenti set ordine_collegato_id = null where ordine_collegato_id = p_id;   -- solo movimenti già annullati (controllo qui sopra)
    delete from movimenti where id = p_id;                                             -- righe e inevasi cancellati con lui
    perform _riapri_ordini(v_ordini);
  end $$;
  
  create or replace function annulla_movimento(p_id bigint) returns void
  language plpgsql security definer set search_path = public as $$
  declare m movimenti; v_motivo text; v_ordini bigint[]; v_articoli uuid[];
  begin
    select * into m from movimenti where id = p_id for update;
    if not found then raise exception 'Movimento % non trovato', p_id; end if;
    perform _blocca_righe_ordine(p_id);                                   -- (63)
    if not puo_scrivere_sede(m.sede_id) then raise exception 'Utente non autorizzato a scrivere in questa sede'; end if;
    if m.stato = 'Annullato' then return; end if;
    select array_agg(distinct articolo_id) into v_articoli from movimenti_righe where movimento_id = p_id;
    perform blocca_articoli(m.sede_id, coalesce(v_articoli, '{}'));
    v_motivo := _motivo_non_eliminabile(p_id);
    if v_motivo is not null then raise exception 'Non si può annullare: %', v_motivo; end if;
    v_ordini := _ordini_di_origine(p_id);
    update movimenti set stato = 'Annullato', modificato_il = now(), modificato_da = auth.jwt() ->> 'email' where id = p_id;
    perform controlla_giacenza(m.sede_id, coalesce(v_articoli, '{}'));
    perform _riapri_ordini(v_ordini);
  end $$;
  grant execute on function elimina_movimento(bigint), annulla_movimento(bigint) to authenticated;
  
  -- Trasferimento (o carico) che prepara un ordine: prima si prende l'ordine, poi le righe (come sopra). Come nel 33, più la riga (63).
  create or replace function salva_movimento_ed_evadi(p_id bigint, p_mov jsonb, p_righe jsonb, p_evadi bigint[])
  returns bigint
  language plpgsql security definer set search_path = public as $$
  declare v_id bigint;
  begin
    if not puo_scrivere_sede(coalesce(p_mov ->> 'sede_id', (select sede_id from movimenti where id = p_id))) then
      raise exception 'Utente non autorizzato a scrivere in questa sede';
    end if;
    perform 1 from movimenti where id = any(coalesce(p_evadi, '{}')) order by id for update;   -- (63) prima l'ordine
    v_id := salva_movimento(p_id, p_mov, p_righe);
    if coalesce(p_mov ->> 'stato', '') in ('Definitivo', 'Evaso') and coalesce(array_length(p_evadi, 1), 0) > 0 then
      update movimenti set stato = 'Evaso', modificato_il = now(), modificato_da = auth.jwt() ->> 'email'
      where id = any(p_evadi) and stato = 'Definitivo' and tipo in ('ordine_fornitore', 'ordine_cliente');
    end if;
    return v_id;
  end $$;
  grant execute on function salva_movimento_ed_evadi(bigint, jsonb, jsonb, bigint[]) to authenticated;
  
  -- Lo stesso per il carico da un ordine a fornitore (come nel 34/39, più la riga (63)).
  create or replace function salva_carico(p_id bigint, p_mov jsonb, p_righe jsonb, p_ordini bigint[])
  returns bigint
  language plpgsql security invoker set search_path = public as $$
  declare v_id bigint;
  begin
    perform 1 from movimenti where id = any(coalesce(p_ordini, '{}')) order by id for update;   -- (63) prima l'ordine
    v_id := salva_movimento(p_id, p_mov, p_righe);
    if coalesce(p_mov ->> 'stato', '') = 'Definitivo' and coalesce(array_length(p_ordini, 1), 0) > 0 then
      update movimenti m set stato = 'Evaso', modificato_il = now(), modificato_da = auth.jwt() ->> 'email'
      -- (database/39, 27/11/2026) l'ordine diventa Evaso anche se arrivato in parte: quello che manca resta negli inevasi del fornitore
      where m.id = any(p_ordini) and m.tipo = 'ordine_fornitore' and m.stato in ('Provvisorio', 'Definitivo');
    end if;
    return v_id;
  end $$;
  grant execute on function salva_carico(bigint, jsonb, jsonb, bigint[]) to authenticated;
  
  -- ---------- Controlli nelle tabelle (valgono anche per le pagine del prototipo, che scrivono direttamente) ----------
  -- Un ordine con merce collegata non si annulla e non si cancella.
  -- Per le pulizie dei dati fatte apposta (es. giacenze a zero di una sede): prima `select set_config('gestionale.pulizia', '1', false);`
  create or replace function _ordine_non_annullabile() returns trigger
  language plpgsql security definer set search_path = public as $$
  declare v_altro bigint;
  begin
    if current_setting('gestionale.pulizia', true) = '1' or old.tipo not like 'ordine%' then
      return case when tg_op = 'DELETE' then old else new end;
    end if;
    if tg_op = 'UPDATE' and not (new.stato = 'Annullato' and old.stato is distinct from 'Annullato') then return new; end if;
    perform _blocca_righe_ordine(old.id);
    v_altro := _merce_collegata(old.id);
    if v_altro is not null then
      raise exception 'Non si può %: una parte di questo ordine è già partita o arrivata (movimento #%). Ricarica la pagina.',
        case when tg_op = 'DELETE' then 'eliminare' else 'annullare' end, v_altro;
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end $$;
  drop trigger if exists ordine_non_annullabile on movimenti;
  create trigger ordine_non_annullabile before update of stato or delete on movimenti
    for each row execute function _ordine_non_annullabile();
  
  -- Una riga (trasferimento, carico, scarico) non si collega a un ordine annullato
  create or replace function _riga_di_ordine_annullato() returns trigger
  language plpgsql security definer set search_path = public as $$
  declare v_ordine movimenti; v_stato text;
  begin
    if new.ordine_riga_id is null or current_setting('gestionale.pulizia', true) = '1' then return new; end if;
    if tg_op = 'UPDATE' and new.ordine_riga_id is not distinct from old.ordine_riga_id then return new; end if;
    perform pg_advisory_xact_lock(hashtext('ordriga:' || new.ordine_riga_id));
    select m.* into v_ordine from movimenti_righe o join movimenti m on m.id = o.movimento_id where o.id = new.ordine_riga_id;
    if not found then
      raise exception 'ORDINE_CAMBIATO|L''ordine è stato appena cambiato da chi lo aveva fatto: ricarica la pagina e preparalo di nuovo.';
    end if;
    select stato into v_stato from movimenti where id = new.movimento_id;
    if v_ordine.stato = 'Annullato' and v_stato is distinct from 'Annullato' then
      raise exception 'ORDINE_ANNULLATO|L''ordine #% è stato annullato da chi lo aveva fatto: ricarica la pagina, non c''è più niente da mandare.', v_ordine.id;
    end if;
    return new;
  end $$;
  drop trigger if exists riga_di_ordine_annullato on movimenti_righe;
  create trigger riga_di_ordine_annullato before insert or update of ordine_riga_id on movimenti_righe
    for each row execute function _riga_di_ordine_annullato();
  
  -- Una riga d'ordine con merce collegata non si cancella (es. l'ordine riscritto mentre l'altra sede lo sta mandando):
  -- si aspetta chi sta preparando, poi si controlla
  create or replace function _riga_ordine_non_cancellabile() returns trigger
  language plpgsql security definer set search_path = public as $$
  declare v_altro bigint;
  begin
    if current_setting('gestionale.pulizia', true) = '1' then return old; end if;
    perform pg_advisory_xact_lock(hashtext('ordriga:' || old.id));
    select mx.id into v_altro from movimenti_righe x join movimenti mx on mx.id = x.movimento_id
    where x.ordine_riga_id = old.id and mx.id <> old.movimento_id and mx.stato <> 'Annullato' limit 1;
    if v_altro is not null then
      raise exception 'Questo ordine ha già merce collegata (movimento #%): articoli e quantità non si possono più cambiare. Ricarica la pagina.', v_altro;
    end if;
    return old;
  end $$;
  drop trigger if exists riga_ordine_non_cancellabile on movimenti_righe;
  create trigger riga_ordine_non_cancellabile before delete on movimenti_righe
    for each row execute function _riga_ordine_non_cancellabile();
  
  -- Controllo: deve dare 3
  select count(*) as trigger_ok from pg_trigger where tgname in ('ordine_non_annullabile', 'riga_di_ordine_annullato', 'riga_ordine_non_cancellabile') and not tgisinternal;
