-- ============================================================================================================
-- 46 – Correzioni dell'inventario (08/12/2026, trovate con la prova completa dell'inventario sul database di prova)
-- ============================================================================================================
-- 1) Mentre una sede ha un inventario in corso (riallineamento Provvisorio) il database blocca TUTTO quello che cambia la sua
--    giacenza, non solo le vendite: carichi, aumenti, diminuzioni, montaggi, scarichi a cliente, trasferimenti in partenza e
--    ricezioni dei trasferimenti in arrivo. Prima un carico fatto durante il conteggio veniva cancellato dalla conferma e un
--    trasferimento in partenza duplicava i pezzi. Il blocco vale anche per chi scrive direttamente nel database, non solo per la
--    pagina. Le bozze (Provvisorio) si possono salvare: non cambiano la giacenza. Le altre sedi non sono toccate.
-- 2) La conferma toglie la giacenza ANNO PER ANNO (una riga per ogni anno di acquisto), poi mette i contati con il loro anno.
--    Prima toglieva tutto con una riga sola: il totale tornava, ma gli anni vecchi negativi (es. 2018: −51) restavano e gli
--    anni positivi venivano svuotati al loro posto. Ora dopo la conferma restano solo gli anni contati.
-- 3) Un inventario confermato non si può annullare né eliminare se dopo ci sono altri movimenti (vendite, carichi,
--    trasferimenti…) degli stessi articoli in quella sede: la giacenza tornerebbe sbagliata. Vale anche per il prototipo, che
--    annulla scrivendo direttamente nella tabella (controllo nel trigger).
-- Si può rieseguire. Da incollare nel SQL Editor di Supabase dopo il 45.
-- Se si riesegue il 38 (conferma_inventario) o il 41 (_motivo_non_eliminabile), rieseguire anche questo.

-- ---------- Sedi la cui giacenza cambia con questo movimento (vuoto = nessuna) ----------
create or replace function _sedi_toccate(p_tipo text, p_stato text, p_sede text, p_altra text, p_ricevuto timestamptz)
returns text[]
language sql stable security definer set search_path = public as $$
  select case
    when p_stato not in ('Definitivo', 'Evaso') or p_tipo = 'riallineamento'
         or coalesce((select segno from tipi_movimento where codice = p_tipo), 0) = 0 then '{}'::text[]
    when p_tipo = 'trasferimento_a_filiale' and p_ricevuto is not null and p_altra is not null then array[p_sede, p_altra]
    else array[p_sede] end;
$$;

-- Inventario in corso in una di queste sedi (id) oppure null
create or replace function _inventario_in_corso(p_sedi text[]) returns bigint
language sql stable security definer set search_path = public as $$
  select id from movimenti where tipo = 'riallineamento' and stato = 'Provvisorio' and sede_id = any(coalesce(p_sedi, '{}')) order by id limit 1;
$$;

-- Movimento successivo a un inventario confermato che tocca i suoi articoli nella sua sede (id) oppure null
create or replace function _movimento_dopo_inventario(p_id bigint) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare m movimenti; v_altro bigint;
begin
  select * into m from movimenti where id = p_id;
  if not found or m.tipo <> 'riallineamento' or m.stato not in ('Definitivo', 'Evaso') then return null; end if;
  select x.id into v_altro
  from movimenti x join tipi_movimento t on t.codice = x.tipo
  where x.id <> p_id and x.stato in ('Definitivo', 'Evaso') and t.segno <> 0
    and exists (select 1 from movimenti_righe rx where rx.movimento_id = x.id
                and rx.articolo_id in (select r.articolo_id from movimenti_righe r where r.movimento_id = p_id))
    and (
      -- movimenti della sede: dopo l'inventario nell'ordine dei lotti (data, poi numero) o registrati dopo la conferma
      (x.sede_id = m.sede_id and (x.data_movimento > m.data_movimento
                                  or (x.data_movimento = m.data_movimento and x.id > m.id)
                                  or x.creato_il > m.modificato_il))
      -- trasferimenti ricevuti dalla sede dopo l'inventario
      or (x.tipo = 'trasferimento_a_filiale' and x.sede_altra_id = m.sede_id and x.ricevuto_il is not null
          and (x.ricevuto_il::date > m.data_movimento or (x.ricevuto_il::date = m.data_movimento and x.id > m.id)
               or x.ricevuto_il > m.modificato_il)))
  order by x.data_movimento, x.id limit 1;
  return v_altro;
end $$;

-- ---------- 1) e 3) Il trigger sui movimenti (sostituisce quello delle sole vendite del 43, stesso nome) ----------
create or replace function blocca_vendite_durante_inventario() returns trigger
language plpgsql as $$
declare
  v_sede   text;
  v_inv    bigint;
  v_sedi   text[] := '{}';
  v_altro  bigint;
begin
  -- a) vendite giornaliere: come nel 43 (anche modificare o annullare una vendita Definitiva è bloccato)
  if tg_op = 'DELETE' then
    if old.tipo = 'vendite_giornaliere' and old.stato in ('Definitivo', 'Evaso') then v_sede := old.sede_id; end if;
  elsif new.tipo = 'vendite_giornaliere' then
    if new.stato in ('Definitivo', 'Evaso') then v_sede := new.sede_id; end if;
    if tg_op = 'UPDATE' and old.stato in ('Definitivo', 'Evaso') then
      if _inventario_in_corso(array[old.sede_id]) is not null then v_sede := old.sede_id; end if;
    end if;
  end if;
  if v_sede is not null then
    v_inv := _inventario_in_corso(array[v_sede]);
    if v_inv is not null then
      raise exception 'Inventario in corso in questa sede (n. %): le vendite sono bloccate finché l''inventario non è confermato o annullato', v_inv;
    end if;
  end if;

  -- b) tutti gli altri movimenti che cambiano la giacenza (carichi, aumenti, diminuzioni, montaggi, trasferimenti, ricezioni…)
  if tg_op = 'INSERT' then
    v_sedi := _sedi_toccate(new.tipo, new.stato, new.sede_id, new.sede_altra_id, new.ricevuto_il);
  elsif tg_op = 'DELETE' then
    v_sedi := _sedi_toccate(old.tipo, old.stato, old.sede_id, old.sede_altra_id, old.ricevuto_il);
  elsif (old.tipo, old.stato, old.sede_id, old.sede_altra_id, old.ricevuto_il is null, old.data_movimento, old.anno_acquisto)
        is distinct from (new.tipo, new.stato, new.sede_id, new.sede_altra_id, new.ricevuto_il is null, new.data_movimento, new.anno_acquisto) then
    -- cambia qualcosa che sposta la giacenza (stato, sedi, ricezione, data o anno): contano le sedi di prima e di dopo
    v_sedi := _sedi_toccate(old.tipo, old.stato, old.sede_id, old.sede_altra_id, old.ricevuto_il)
           || _sedi_toccate(new.tipo, new.stato, new.sede_id, new.sede_altra_id, new.ricevuto_il);
  end if;
  if coalesce(array_length(v_sedi, 1), 0) > 0 then
    v_inv := _inventario_in_corso(v_sedi);
    if v_inv is not null then
      raise exception 'Inventario in corso in % (n. %): carichi, scarichi, trasferimenti e ricezioni sono bloccati finché l''inventario non è confermato o annullato',
        (select nome from sedi where id = (select sede_id from movimenti where id = v_inv)), v_inv;
    end if;
  end if;

  -- c) inventario confermato: non si annulla, non si riapre e non si elimina se dopo ci sono altri movimenti dei suoi articoli
  if tg_op <> 'INSERT' and old.tipo = 'riallineamento' and old.stato in ('Definitivo', 'Evaso')
     and (tg_op = 'DELETE' or new.stato not in ('Definitivo', 'Evaso') or new.sede_id <> old.sede_id) then
    v_altro := _movimento_dopo_inventario(old.id);
    if v_altro is not null then
      raise exception 'Inventario confermato: non si può annullare né eliminare perché dopo ci sono altri movimenti dei suoi articoli (movimento #%)', v_altro;
    end if;
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists blocca_vendite_inventario on movimenti;
create trigger blocca_vendite_inventario before insert or update or delete on movimenti
  for each row execute function blocca_vendite_durante_inventario();

-- ---------- 1) Righe aggiunte, cambiate o tolte da un movimento che conta per la giacenza ----------
create or replace function blocca_righe_durante_inventario() returns trigger
language plpgsql as $$
declare m movimenti; v_inv bigint; v_mov bigint;
begin
  v_mov := case when tg_op = 'DELETE' then old.movimento_id else new.movimento_id end;
  select * into m from movimenti where id = v_mov;
  if found then
    v_inv := _inventario_in_corso(_sedi_toccate(m.tipo, m.stato, m.sede_id, m.sede_altra_id, m.ricevuto_il));
    if v_inv is not null then
      raise exception 'Inventario in corso (n. %): carichi, scarichi, vendite e trasferimenti di questa sede sono bloccati finché l''inventario non è confermato o annullato', v_inv;
    end if;
  end if;
  if tg_op = 'UPDATE' and new.movimento_id <> old.movimento_id then
    select * into m from movimenti where id = old.movimento_id;
    if found then
      v_inv := _inventario_in_corso(_sedi_toccate(m.tipo, m.stato, m.sede_id, m.sede_altra_id, m.ricevuto_il));
      if v_inv is not null then raise exception 'Inventario in corso (n. %): movimento bloccato', v_inv; end if;
    end if;
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists blocca_righe_inventario on movimenti_righe;
create trigger blocca_righe_inventario before insert or update or delete on movimenti_righe
  for each row execute function blocca_righe_durante_inventario();

-- ---------- 3) Annulla / Elimina con i controlli (sostituisce quella del 41: in più il controllo dell'inventario) ----------
create or replace function _motivo_non_eliminabile(p_id bigint) returns text
language plpgsql stable security definer set search_path = public as $$
declare m movimenti; v_altro bigint; v_segno int; v_sotto text;
begin
  select * into m from movimenti where id = p_id;
  if not found then return 'movimento non trovato'; end if;
  if m.tipo = 'riallineamento' then
    v_altro := _movimento_dopo_inventario(p_id);
    if v_altro is not null then
      return format('dopo questo inventario ci sono altri movimenti dei suoi articoli in questa sede (movimento #%s): togliendolo la giacenza tornerebbe sbagliata.', v_altro);
    end if;
  end if;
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

-- ---------- 2) Conferma dell'inventario (sostituisce quella del 38): la giacenza si toglie anno per anno ----------
create or replace function conferma_inventario(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m movimenti;
  v_tutto boolean;
  v_articoli uuid[];
  v_elimina uuid[];
  v_tenuti text[];
  v_contati int; v_azzerati int; v_lasciati int;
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
           coalesce(quantita_contata, 0) as contati, azione, prezzo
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
  insert into movimenti_righe (movimento_id, articolo_id, quantita, quantita_contata, anno_acquisto, prezzo, etichette)
  select p_id, r.articolo_id, sum(r.contati), sum(r.contati), r.anno, max(r.prezzo), 0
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
  return jsonb_build_object('contati', v_contati, 'azzerati', v_azzerati, 'lasciati', v_lasciati,
                            'eliminati', coalesce(array_length(v_elimina, 1), 0), 'non_disattivati', coalesce(to_jsonb(v_tenuti), '[]'::jsonb));
end $$;
grant execute on function conferma_inventario(bigint) to authenticated;

-- Controllo: deve dare trigger_ok = 2, funzioni_ok = 3
select
  (select count(*) from pg_trigger where tgname in ('blocca_vendite_inventario', 'blocca_righe_inventario')) as trigger_ok,
  (select count(*) from pg_proc where proname in ('_sedi_toccate', '_inventario_in_corso', '_movimento_dopo_inventario')) as funzioni_ok;
