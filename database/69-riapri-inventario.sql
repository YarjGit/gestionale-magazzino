-- 69 – Riaprire un inventario "Solo una parte" già confermato per modificarlo (richiesta dell'utente l'11/12/2026).
-- Solo gli AMMINISTRATORI. L'inventario torna Provvisorio con i suoi pezzi contati (anno, quantità, etichette da ristampare);
-- le righe che la conferma aveva generato (la giacenza di prima e i contati) spariscono, così la giacenza torna a quella di PRIMA
-- dell'inventario finché non lo si riconferma. Nessuna giacenza viene ricalcolata a mano: cambia solo lo stato.
-- Protezioni (il database rifiuta, tutto o niente):
--   * solo amministratore; solo inventari "Solo una parte"; solo Definitivi;
--   * niente se in quella sede c'è già un inventario in corso (ne basta uno per sede);
--   * niente se dopo l'inventario ci sono altri movimenti dei suoi articoli in quella sede (la giacenza di prima non sarebbe più quella);
--   * niente se contiene righe "elimina" / "azzera" / "lascia" (non esistono nelle parti: sono dei "tutto il magazzino").
-- Da eseguire dopo il 64 (usa le funzioni del 46). Rieseguibile.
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

  -- i pezzi contati da rimettere in bozza (anche gli articoli sparati e contati 0: vanno a zero alla nuova conferma)
  create temp table _riap on commit drop as
    select r.articolo_id, r.anno_acquisto as anno, r.quantita_contata as contati, r.prezzo, coalesce(r.etichette, 0) as etichette
    from movimenti_righe r where r.movimento_id = p_id and r.quantita_contata is not null
    union all
    select r.articolo_id, extract(year from current_date)::int, 0, max(r.prezzo), 0
    from movimenti_righe r where r.movimento_id = p_id and r.quantita_contata is null
    group by r.articolo_id
    having not exists (select 1 from movimenti_righe x where x.movimento_id = p_id and x.articolo_id = r.articolo_id and x.quantita_contata is not null);

  -- 1) lo stato torna Provvisorio: da qui la giacenza non conta più le righe dell'inventario (torna a quella di prima)
  update movimenti set stato = 'Provvisorio', modificato_il = now(), modificato_da = auth.jwt() ->> 'email' where id = p_id;
  -- 2) le righe della conferma (giacenza di prima e contati) lasciano il posto a quelle della bozza
  delete from movimenti_righe where movimento_id = p_id;
  insert into movimenti_righe (movimento_id, articolo_id, quantita, quantita_contata, anno_acquisto, prezzo, etichette)
  select p_id, articolo_id, 0, contati, anno, coalesce(prezzo, 0), etichette from _riap;
  select count(distinct articolo_id) into v_n from _riap;
  perform controlla_giacenza(m.sede_id, coalesce(v_art, '{}'));
  return jsonb_build_object('inventario', p_id, 'articoli', v_n);
end $$;
grant execute on function riapri_inventario(bigint) to authenticated;
