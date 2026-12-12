-- 73 – Inventario "Solo una parte" riaperto dall'amministratore (database/69): si riconosce e lo tocca solo l'amministratore (12/12/2026).
-- Problema: dopo "Riapri per modificare" l'inventario torna Provvisorio; premendo "Salva" restava Provvisorio (in corso), con la sede
-- bloccata (niente carichi, vendite, trasferimenti) e la giacenza tornata a quella di prima, finché qualcuno non premeva "Conferma inventario".
-- In più, una volta riaperto, chiunque lavorasse nella sede poteva cambiarne le righe e il responsabile magazzino confermarlo.
-- Qui:
--   1) movimenti.riaperto_il / riaperto_da: la riapertura lascia un segno (la pagina allora fa "Salva e conferma di nuovo");
--   2) finché un inventario riaperto è in corso, SOLO un amministratore può cambiarne righe e dati, confermarlo, annullarlo o eliminarlo
--      (il database rifiuta anche scrivendo direttamente nelle tabelle);
--   3) gli inventari già riaperti prima di questo file (es. #207 del 12/12) ricevono il segno dal registro delle attività.
-- Da eseguire dopo il 72. Rieseguibile. Se si riesegue il 69, rieseguire anche questo.

alter table movimenti add column if not exists riaperto_il timestamptz;
alter table movimenti add column if not exists riaperto_da text;

-- 1) riapertura: come nel 69, in più il segno riaperto_il / riaperto_da
create or replace function riapri_inventario(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m movimenti;
  v_art uuid[];
  v_altro bigint;
  v_inv bigint;
  v_n int;
begin
  if not ha_ruolo('amministratore') then raise exception 'Solo l''amministratore può riaprire un inventario confermato'; end if;
  select * into m from movimenti where id = p_id for update;
  if not found or m.tipo <> 'riallineamento' then raise exception 'Inventario % non trovato', p_id; end if;
  if m.stato <> 'Definitivo' then raise exception 'L''inventario non è confermato (è %)', m.stato; end if;
  if coalesce(m.motivo, '') <> 'Solo una parte' then raise exception 'Si può riaprire solo un inventario fatto "Solo una parte"'; end if;
  if not puo_scrivere_sede(m.sede_id) then raise exception 'Utente non autorizzato a scrivere in questa sede'; end if;
  if exists (select 1 from movimenti_righe where movimento_id = p_id and azione is not null) then
    raise exception 'Questo inventario contiene articoli eliminati, azzerati o lasciati: non si può riaprire';
  end if;
  select id into v_inv from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id = m.sede_id order by id limit 1;
  if v_inv is not null then
    raise exception 'C''è già un inventario in corso in questa sede (n. %): confermalo o annullalo prima di riaprire questo', v_inv;
  end if;
  v_altro := _movimento_dopo_inventario(p_id);
  if v_altro is not null then
    raise exception 'Non si può riaprire: dopo questo inventario ci sono altri movimenti dei suoi articoli (movimento #%)', v_altro;
  end if;

  select array_agg(distinct articolo_id) into v_art from movimenti_righe where movimento_id = p_id;
  perform blocca_articoli(m.sede_id, coalesce(v_art, '{}'));

  create temp table _riap on commit drop as
    select r.articolo_id, r.anno_acquisto as anno, r.quantita_contata as contati, r.prezzo, coalesce(r.etichette, 0) as etichette
    from movimenti_righe r where r.movimento_id = p_id and r.quantita_contata is not null
    union all
    select r.articolo_id, extract(year from current_date)::int, 0, max(r.prezzo), 0
    from movimenti_righe r where r.movimento_id = p_id and r.quantita_contata is null
    group by r.articolo_id
    having not exists (select 1 from movimenti_righe x where x.movimento_id = p_id and x.articolo_id = r.articolo_id and x.quantita_contata is not null);

  update movimenti set stato = 'Provvisorio', modificato_il = now(), modificato_da = auth.jwt() ->> 'email',
                       riaperto_il = now(), riaperto_da = auth.jwt() ->> 'email'
  where id = p_id;
  delete from movimenti_righe where movimento_id = p_id;
  insert into movimenti_righe (movimento_id, articolo_id, quantita, quantita_contata, anno_acquisto, prezzo, etichette)
  select p_id, articolo_id, 0, contati, anno, coalesce(prezzo, 0), etichette from _riap;
  select count(distinct articolo_id) into v_n from _riap;
  perform controlla_giacenza(m.sede_id, coalesce(v_art, '{}'));
  return jsonb_build_object('inventario', p_id, 'articoli', v_n);
end $$;
grant execute on function riapri_inventario(bigint) to authenticated;

-- 2) inventario riaperto e ancora in corso: lo tocca solo un amministratore (dati, righe, conferma, annullo, eliminazione)
create or replace function _riaperto_solo_admin(p_id bigint) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if _da_controllare() and not ha_ruolo('amministratore') and exists (
       select 1 from movimenti where id = p_id and tipo = 'riallineamento' and stato = 'Provvisorio' and riaperto_il is not null) then
    raise exception 'SOLO_AMMINISTRATORE|Questo inventario è stato riaperto dall''amministratore: solo un amministratore può modificarlo, confermarlo o annullarlo';
  end if;
end $$;
revoke execute on function _riaperto_solo_admin(bigint) from public, anon, authenticated;

create or replace function inventario_riaperto_movimenti() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' then perform _riaperto_solo_admin(old.id); end if;
  return coalesce(new, old);
end $$;
drop trigger if exists inventario_riaperto on movimenti;
create trigger inventario_riaperto before update or delete on movimenti for each row execute function inventario_riaperto_movimenti();

create or replace function inventario_riaperto_righe() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform _riaperto_solo_admin(coalesce(new.movimento_id, old.movimento_id));
  if tg_op = 'UPDATE' and new.movimento_id is distinct from old.movimento_id then perform _riaperto_solo_admin(old.movimento_id); end if;
  return coalesce(new, old);
end $$;
drop trigger if exists inventario_riaperto on movimenti_righe;
create trigger inventario_riaperto before insert or update or delete on movimenti_righe for each row execute function inventario_riaperto_righe();

-- 3) inventari già riaperti (dal 69) e ancora in corso: il segno dal registro "Definitivo → Provvisorio"
update movimenti m set riaperto_il = x.quando, riaperto_da = x.email
from (select distinct on (mm.id) mm.id, ra.quando, ra.email
      from movimenti mm join registro_attivita ra on ra.dettagli = 'riallineamento #' || mm.id || ': Definitivo → Provvisorio'
      where mm.tipo = 'riallineamento' and mm.stato = 'Provvisorio' and mm.riaperto_il is null
      order by mm.id, ra.quando desc) x
where m.id = x.id;

-- Controllo: elenco degli inventari riaperti ancora in corso (da confermare di nuovo dall'amministratore)
select id, sede_id, motivo, riaperto_il, riaperto_da from movimenti
where tipo = 'riallineamento' and stato = 'Provvisorio' and riaperto_il is not null order by id;
