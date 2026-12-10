-- 64 – Inventario (10/12/2026, collaudo su CAL SMM Roma e Magazzino Centrale):
--   1) UN SOLO inventario in corso per sede: prima se ne potevano aprire due (riallineamento Provvisorio) nella stessa sede.
--      Trigger con messaggio chiaro INVENTARIO_GIA_APERTO|n|sede + indice unico (rete di sicurezza se due computer aprono insieme).
--   2) Etichette da ristampare: la conferma tiene nella riga dei contati il numero di etichette segnate durante il conteggio
--      (prima le metteva a 0), così si ristampano anche a fine inventario.
--   3) Non sparati: anche gli articoli DISATTIVATI con giacenza (la conferma li portava a zero senza che la pagina li mostrasse).
--      conferma_inventario dice quali disattivati ha azzerato.
--   4) barcode_problemi(articoli): cosa non va nel barcode degli articoli contati (mancante, doppio, cifra di controllo…), per la pagina.
-- Si può rieseguire. Da incollare nel SQL Editor di Supabase dopo il 63.
-- Se si riesegue il 34 (inventario_non_sparati), il 38 o il 46 (conferma_inventario), rieseguire anche questo.

-- ---------- 0) Se ci sono già due inventari in corso nella stessa sede ci si ferma (vanno annullati quelli in più) ----------
do $$
declare v text;
begin
  select string_agg(format('%s: n. %s', sede_id, ids), '; ') into v
  from (select sede_id, string_agg(id::text, ', ' order by id) as ids from movimenti
        where tipo = 'riallineamento' and stato = 'Provvisorio' group by sede_id having count(*) > 1) x;
  if v is not null then
    raise exception 'Ci sono già più inventari in corso nella stessa sede (%): annulla quelli in più dalla pagina Inventario e riesegui questo file', v;
  end if;
end $$;

-- ---------- 1) Un solo inventario in corso per sede ----------
create or replace function un_solo_inventario_aperto() returns trigger
language plpgsql as $$
declare v_altro bigint;
begin
  if new.tipo = 'riallineamento' and new.stato = 'Provvisorio' then
    -- due computer che aprono l'inventario insieme: il secondo aspetta il primo e poi vede il suo inventario
    perform pg_advisory_xact_lock(hashtext('inventario:' || coalesce(new.sede_id, '')));
    select id into v_altro from movimenti
    where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id = new.sede_id and id <> new.id
    order by id limit 1;
    if v_altro is not null then
      raise exception 'INVENTARIO_GIA_APERTO|%|%', v_altro, coalesce((select nome from sedi where id = new.sede_id), new.sede_id);
    end if;
  end if;
  return new;
end $$;

drop trigger if exists un_solo_inventario on movimenti;
create trigger un_solo_inventario before insert or update of tipo, stato, sede_id on movimenti
  for each row execute function un_solo_inventario_aperto();

create unique index if not exists movimenti_un_inventario_in_corso on movimenti (sede_id)
  where tipo = 'riallineamento' and stato = 'Provvisorio';

-- ---------- 2) e 3) Conferma: etichette da ristampare conservate, disattivati azzerati elencati (resto come il 46) ----------
create or replace function conferma_inventario(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m movimenti;
  v_tutto boolean;
  v_articoli uuid[];
  v_elimina uuid[];
  v_tenuti text[];
  v_contati int; v_azzerati int; v_lasciati int; v_dis text[]; v_etichette int;
begin
  if not (ha_ruolo('amministratore') or ha_ruolo('responsabile_magazzino')) then
    raise exception 'Solo l''amministratore o il responsabile magazzino possono confermare l''inventario';
  end if;
  select * into m from movimenti where id = p_id for update;
  if not found or m.tipo <> 'riallineamento' then raise exception 'Inventario % non trovato', p_id; end if;
  if m.stato <> 'Provvisorio' then raise exception 'L''inventario non è in corso (è %)', m.stato; end if;
  if not puo_scrivere_sede(m.sede_id) then raise exception 'Utente non autorizzato a scrivere in questa sede'; end if;
  v_tutto := coalesce(m.motivo, '') <> 'Solo una parte';

  -- righe salvate durante il conteggio (anche quelle con 0 pezzi contati: l'articolo va a zero)
  create temp table _inv_righe on commit drop as
    select articolo_id, coalesce(anno_acquisto, extract(year from current_date)::int) as anno,
           coalesce(quantita_contata, 0) as contati, azione, prezzo,
           case when quantita_contata is not null then coalesce(etichette, 0) else 0 end as etichette
    from movimenti_righe where movimento_id = p_id;
  create temp table _inv_articoli on commit drop as
    select distinct articolo_id from _inv_righe where azione is null or azione = 'elimina'
    union
    select g.articolo_id from giacenze g
    where v_tutto and g.sede_id = m.sede_id and g.quantita <> 0
      and g.articolo_id not in (select articolo_id from _inv_righe where azione = 'lascia');
  select array_agg(articolo_id) into v_articoli from _inv_articoli;
  perform blocca_articoli(m.sede_id, coalesce(v_articoli, '{}'));

  create temp table _inv_conti on commit drop as
    select a.articolo_id,
           coalesce((select g.quantita from giacenze g where g.sede_id = m.sede_id and g.articolo_id = a.articolo_id), 0) as giac,
           coalesce((select sum(r.contati) from _inv_righe r where r.articolo_id = a.articolo_id and r.azione is null), 0) as contati,
           exists (select 1 from _inv_righe r where r.articolo_id = a.articolo_id and r.azione = 'elimina') as elimina,
           exists (select 1 from _inv_righe r where r.articolo_id = a.articolo_id and r.azione is null) as sparato,
           coalesce((select max(r.prezzo) from _inv_righe r where r.articolo_id = a.articolo_id), (select costo_netto from articoli where id = a.articolo_id), 0) as prezzo
    from _inv_articoli a;

  -- anni di acquisto di adesso (lotti, anche negativi) di ogni articolo da toccare
  create temp table _inv_lotti on commit drop as
    select c.articolo_id, l.anno, l.finale as q
    from _inv_conti c cross join lateral articolo_lotti(c.articolo_id, m.sede_id) l
    where l.finale <> 0;

  delete from movimenti_righe where movimento_id = p_id;
  -- 1) via la giacenza di adesso, una riga per anno: un anno positivo si toglie, un anno negativo si riporta a zero
  insert into movimenti_righe (movimento_id, articolo_id, quantita, quantita_contata, anno_acquisto, azione, prezzo, etichette)
  select p_id, c.articolo_id, -l.q, null, l.anno,
         case when c.elimina and not c.sparato then 'elimina' when not c.sparato then 'azzera' end, c.prezzo, 0
  from _inv_conti c join _inv_lotti l on l.articolo_id = c.articolo_id;
  -- se gli anni non tornano con la giacenza (non dovrebbe succedere) la differenza si toglie senza anno, come prima
  insert into movimenti_righe (movimento_id, articolo_id, quantita, quantita_contata, azione, prezzo, etichette)
  select p_id, c.articolo_id, -(c.giac - coalesce((select sum(l.q) from _inv_lotti l where l.articolo_id = c.articolo_id), 0)), null,
         case when c.elimina and not c.sparato then 'elimina' when not c.sparato then 'azzera' end, c.prezzo, 0
  from _inv_conti c
  where abs(c.giac - coalesce((select sum(l.q) from _inv_lotti l where l.articolo_id = c.articolo_id), 0)) > 0.001
     or (not c.sparato and not exists (select 1 from _inv_lotti l where l.articolo_id = c.articolo_id));
  -- 2) i pezzi contati, una riga per anno di acquisto
  --    (64) etichette = pezzi da ristampare segnati durante il conteggio (barcode mancante, doppio, illeggibile o nuovo):
  --    restano nella riga, così la pagina li ritrova anche dopo la conferma
  insert into movimenti_righe (movimento_id, articolo_id, quantita, quantita_contata, anno_acquisto, prezzo, etichette)
  select p_id, r.articolo_id, sum(r.contati), sum(r.contati), r.anno, max(r.prezzo), least(sum(r.etichette), sum(r.contati))::int
  from _inv_righe r where r.azione is null group by r.articolo_id, r.anno having sum(r.contati) > 0;
  -- 3) promemoria dei non sparati lasciati come sono (non cambiano la giacenza)
  insert into movimenti_righe (movimento_id, articolo_id, quantita, azione, prezzo, etichette)
  select p_id, r.articolo_id, 0, 'lascia', max(r.prezzo), 0 from _inv_righe r where r.azione = 'lascia' group by r.articolo_id;

  update movimenti set stato = 'Definitivo', data_movimento = current_date, anno_acquisto = extract(year from current_date)::int,
         modificato_il = now(), modificato_da = auth.jwt() ->> 'email'
  where id = p_id;
  perform controlla_giacenza(m.sede_id, coalesce(v_articoli, '{}'));

  select array_agg(articolo_id) into v_elimina from _inv_conti where elimina and not sparato;
  select array_agg(a.codice order by a.codice) into v_tenuti
  from articoli a where a.id = any(coalesce(v_elimina, '{}'))
    and exists (select 1 from giacenze g where g.articolo_id = a.id and g.sede_id <> m.sede_id and g.quantita <> 0);
  update articoli set attivo = false, modificato_il = now()
  where id = any(coalesce(v_elimina, '{}'))
    and not exists (select 1 from giacenze g where g.articolo_id = articoli.id and g.sede_id <> m.sede_id and g.quantita <> 0);

  select count(*) into v_contati from _inv_conti where sparato;
  select count(*) into v_azzerati from _inv_conti where not sparato and not elimina;
  select count(distinct articolo_id) into v_lasciati from _inv_righe where azione = 'lascia';
  -- (64) articoli GIÀ disattivati prima dell'inventario, non sparati e portati a zero: la pagina li elenca nel messaggio
  select array_agg(a.codice order by a.codice) into v_dis
  from _inv_conti c join articoli a on a.id = c.articolo_id
  where not c.sparato and not c.elimina and a.attivo is false;
  select count(distinct articolo_id) into v_etichette from movimenti_righe where movimento_id = p_id and etichette > 0;
  return jsonb_build_object('contati', v_contati, 'azzerati', v_azzerati, 'lasciati', v_lasciati,
                            'eliminati', coalesce(array_length(v_elimina, 1), 0), 'non_disattivati', coalesce(to_jsonb(v_tenuti), '[]'::jsonb),
                            'disattivati_azzerati', coalesce(to_jsonb(v_dis), '[]'::jsonb), 'etichette', v_etichette);
end $$;
grant execute on function conferma_inventario(bigint) to authenticated;

-- ---------- 3) Non sparati (pagina Angular): anche i disattivati con giacenza, segnati ----------
drop function if exists inventario_non_sparati(text, uuid[], int, int);
create or replace function inventario_non_sparati(p_sede text, p_contati uuid[], p_da int default 0, p_quanti int default 50)
returns table (id uuid, codice text, descrizione text, barcode text, costo_netto numeric, giacenza numeric, attivo boolean, totale bigint, totale_disattivati bigint)
language sql stable security invoker set search_path = public as $$
  select a.id, a.codice, a.descrizione, a.barcode, a.costo_netto::numeric, g.quantita::numeric, a.attivo is not false,
         count(*) over (), count(*) filter (where a.attivo is false) over ()
  from giacenze g join articoli a on a.id = g.articolo_id
  where g.sede_id = p_sede and g.quantita <> 0
    and not (a.id = any(coalesce(p_contati, '{}')))
  order by a.codice
  limit greatest(1, least(p_quanti, 20000)) offset greatest(0, p_da);
$$;
grant execute on function inventario_non_sparati(text, uuid[], int, int) to authenticated;

-- ---------- 4) Cosa non va nel barcode di alcuni articoli (null = va bene: non restituiti) ----------
create or replace function barcode_problemi(p_articoli uuid[])
returns table (articolo_id uuid, problema text)
language sql stable security invoker set search_path = public as $$
  select a.id, p.problema
  from articoli a cross join lateral (select _barcode_problema(a.barcode, a.id) as problema) p
  where a.id = any(coalesce(p_articoli, '{}')) and p.problema is not null;
$$;
grant execute on function barcode_problemi(uuid[]) to authenticated;

-- Controllo: deve dare trigger_ok = 1, indice_ok = 1, inventari_doppi = 0
select
  (select count(*) from pg_trigger where tgname = 'un_solo_inventario') as trigger_ok,
  (select count(*) from pg_indexes where indexname = 'movimenti_un_inventario_in_corso') as indice_ok,
  (select count(*) from (select sede_id from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' group by sede_id having count(*) > 1) x) as inventari_doppi;
