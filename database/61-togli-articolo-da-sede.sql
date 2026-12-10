-- 61 – Togliere un articolo dall'elenco di una sede (deciso dall'utente il 10/12/2026).
-- Dalla scheda articolo, dentro una sede (es. CAL SMM o Magazzino Centrale), "🗑️ Togli da …":
--  - l'articolo esce SOLO dall'elenco di quella sede: le altre sedi che lo hanno lo tengono;
--  - se dopo non è più nell'elenco di nessuna sede, non ha movimenti e non è un pezzo di un articolo montato, sparisce del tutto;
--  - bloccato se la sede ne ha ancora in giacenza (GIACENZA_PRESENTE) o se ne sta ricevendo da un trasferimento (IN_ARRIVO).
-- Se poi la sede lo carica, lo riceve, lo conta all'inventario …, rientra da solo nel suo elenco (regole del 56).
-- Da eseguire dopo il 56. Si può rieseguire.

create or replace function togli_articolo_da_sede(p_articolo uuid, p_sede text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_giac numeric;
begin
  if not e_autorizzato() then raise exception 'NON_AUTORIZZATO'; end if;
  if not exists (select 1 from articoli where id = p_articolo) then raise exception 'ARTICOLO_NON_TROVATO'; end if;

  select coalesce(sum(quantita), 0) into v_giac from giacenze where articolo_id = p_articolo and sede_id = p_sede;
  if v_giac <> 0 then
    raise exception 'GIACENZA_PRESENTE|La sede ne ha ancora % in giacenza: prima toglili (diminuzione o inventario)', v_giac;
  end if;
  if exists (select 1 from movimenti m join movimenti_righe r on r.movimento_id = m.id
             where r.articolo_id = p_articolo and m.tipo = 'trasferimento_a_filiale' and m.sede_altra_id = p_sede
               and m.stato in ('Definitivo', 'Evaso') and m.ricevuto_il is null) then
    raise exception 'IN_ARRIVO|Un trasferimento con questo articolo sta arrivando alla sede: prima ricevilo';
  end if;

  delete from articoli_sedi where articolo_id = p_articolo and sede_id = p_sede;

  if not exists (select 1 from articoli_sedi where articolo_id = p_articolo)
     and not exists (select 1 from movimenti_righe where articolo_id = p_articolo)
     and not exists (select 1 from articoli a, jsonb_array_elements(a.componenti) c where c->>'articolo_id' = p_articolo::text) then
    delete from articoli where id = p_articolo;
    return 'cancellato';
  end if;
  return 'tolto';
end $$;
revoke execute on function togli_articolo_da_sede(uuid, text) from public, anon;
grant execute on function togli_articolo_da_sede(uuid, text) to authenticated;
