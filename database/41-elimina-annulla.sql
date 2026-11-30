-- ============================================================================================================
-- 41 – Eliminare o annullare un movimento, con i controlli (30/11/2026, per la versione Angular)
-- ============================================================================================================
-- Il prototipo (js/movimenti-db.js: motivoNonEliminabileDb, eliminaMovimentoDb, annullaMovimentoDb, riapriOrdiniDb) fa questi
-- controlli dalla pagina; la versione Angular scrive solo tramite funzioni del database: eccole, con le stesse regole.
--  Non si elimina né si annulla se:
--   - altri movimenti (non annullati) sono collegati alle sue righe (ordine già arrivato in tutto o in parte) o al movimento
--     stesso (es. un montaggio nato da questo carico);
--   - è un trasferimento già ricevuto;
--   - è merce entrata (carico, aumento, inventario, montaggio…) e togliendola la giacenza andrebbe sotto zero.
--  Dopo: gli ordini Evasi da cui veniva tornano Definitivi se non è arrivato nient'altro (di nuovo da caricare / da preparare).
-- Si può rieseguire. Da incollare dopo il 40.

-- Motivo per cui un movimento non si può togliere (null = si può)
create or replace function _motivo_non_eliminabile(p_id bigint) returns text
language plpgsql stable security definer set search_path = public as $$
declare m movimenti; v_altro bigint; v_segno int; v_sotto text;
begin
  select * into m from movimenti where id = p_id;
  if not found then return 'movimento non trovato'; end if;
  select mx.id into v_altro from movimenti_righe x join movimenti mx on mx.id = x.movimento_id
  where x.ordine_riga_id in (select r.id from movimenti_righe r where r.movimento_id = p_id)
    and mx.id <> p_id and mx.stato <> 'Annullato' limit 1;
  if v_altro is null then
    select id into v_altro from movimenti where ordine_collegato_id = p_id and id <> p_id and stato <> 'Annullato' limit 1;
  end if;
  if v_altro is not null then
    return case when m.tipo like 'ordine%' then format('una parte di questo ordine è già arrivata (movimento #%s). Prima va annullato o eliminato quel movimento.', v_altro)
                else format('è collegato al movimento #%s: prima va annullato o eliminato quello.', v_altro) end;
  end if;
  if m.tipo = 'trasferimento_a_filiale' and m.ricevuto_il is not null and m.stato <> 'Annullato' then
    return 'la sede che lo riceve lo ha già confermato come ricevuto: la merce è già nella sua giacenza.';
  end if;
  select segno into v_segno from tipi_movimento where codice = m.tipo;
  if m.stato in ('Definitivo', 'Evaso') and coalesce(v_segno, 0) > 0 then
    select string_agg(format('%s: in giacenza %s, nel movimento %s', a.codice, coalesce(g.quantita, 0), p.q), '; ') into v_sotto
    from (select articolo_id, sum(quantita) as q from movimenti_righe where movimento_id = p_id group by articolo_id) p
    join articoli a on a.id = p.articolo_id
    left join giacenze g on g.sede_id = m.sede_id and g.articolo_id = p.articolo_id
    where coalesce(g.quantita, 0) - p.q < -0.001;
    if v_sotto is not null then
      return 'alcuni pezzi sono già stati venduti o mandati via e la giacenza andrebbe sotto zero (' || v_sotto || ').';
    end if;
  end if;
  return null;
end $$;

-- Ordini Evasi da cui veniva il movimento che, senza di lui, non hanno più niente di arrivato: tornano Definitivi
create or replace function _riapri_ordini(p_ordini bigint[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  update movimenti o set stato = 'Definitivo', modificato_il = now(), modificato_da = auth.jwt() ->> 'email'
  where o.id = any(coalesce(p_ordini, '{}')) and o.stato = 'Evaso'
    and not exists (select 1 from movimenti_righe x join movimenti mx on mx.id = x.movimento_id
                    where x.ordine_riga_id in (select r.id from movimenti_righe r where r.movimento_id = o.id) and mx.stato <> 'Annullato');
end $$;

-- Ordini da cui viene un movimento (righe con ordine_riga_id)
create or replace function _ordini_di_origine(p_id bigint) returns bigint[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct o.movimento_id), '{}') from movimenti_righe r join movimenti_righe o on o.id = r.ordine_riga_id
  where r.movimento_id = p_id and o.movimento_id <> p_id;
$$;

-- 🗑️ Elimina: il movimento sparisce del tutto (resta "Movimento eliminato" in Attività Utenti, dal trigger del 24)
create or replace function elimina_movimento(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m movimenti; v_motivo text; v_ordini bigint[]; v_articoli uuid[];
begin
  select * into m from movimenti where id = p_id for update;
  if not found then raise exception 'Movimento % non trovato (forse già eliminato da qualcun altro)', p_id; end if;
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

-- ✕ Annulla (resta nell'elenco barrato): stessi controlli; sostituisce quella del 33
create or replace function annulla_movimento(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m movimenti; v_motivo text; v_ordini bigint[]; v_articoli uuid[];
begin
  select * into m from movimenti where id = p_id for update;
  if not found then raise exception 'Movimento % non trovato', p_id; end if;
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

-- Motivo leggibile prima di chiedere conferma (la pagina lo mostra senza provare a eliminare)
create or replace function motivo_non_eliminabile(p_id bigint) returns text
language sql stable security invoker set search_path = public as $$ select _motivo_non_eliminabile(p_id); $$;

grant execute on function elimina_movimento(bigint), annulla_movimento(bigint), motivo_non_eliminabile(bigint) to authenticated;

-- Controllo: deve dare 3
select count(*) as funzioni_ok from information_schema.routines
where routine_schema = 'public' and routine_name in ('elimina_movimento', 'annulla_movimento', 'motivo_non_eliminabile');
