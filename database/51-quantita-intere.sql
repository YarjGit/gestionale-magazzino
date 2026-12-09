-- 51 – Quantità sempre intere (deciso dall'utente il 09/12/2026): niente più decimali, anche per le stoffe a metri.
-- Da eseguire dopo il 50. I prezzi restano con due decimali: qui si parla solo di quantità (pezzi, metri contati interi).

-- 1) Le quantità con decimali che ci sono già (8 giacenze di partenza di stoffe) si arrotondano al numero più vicino:
--    12,50 → 13 · 19,20 → 19 · 53,10 → 53 · 5,65 → 6 (da ,50 in su si sale)
--    Il blocco durante un inventario in corso (46) non deve fermare questa correzione: si sospendono i soli trigger di controllo.
alter table movimenti_righe disable trigger user;
update movimenti_righe set quantita = round(quantita) where quantita <> trunc(quantita);
update movimenti_righe set quantita_contata = round(quantita_contata) where quantita_contata <> trunc(quantita_contata);
alter table movimenti_righe enable trigger user;
update inevasi_annullati set quantita = round(quantita) where quantita <> trunc(quantita);

-- 2) D'ora in poi il database rifiuta le quantità con la virgola, con un messaggio chiaro
create or replace function _quantita_intere() returns trigger language plpgsql as $$
begin
  if new.quantita <> trunc(new.quantita) or (new.quantita_contata is not null and new.quantita_contata <> trunc(new.quantita_contata)) then
    raise exception 'QUANTITA_DECIMALE|Le quantità devono essere numeri interi, senza virgola (%)', coalesce(nullif(new.quantita, trunc(new.quantita)), new.quantita_contata);
  end if;
  return new;
end $$;
drop trigger if exists movimenti_righe_quantita_intere on movimenti_righe;
create trigger movimenti_righe_quantita_intere before insert or update of quantita, quantita_contata on movimenti_righe
  for each row execute function _quantita_intere();

-- e, come ultima sicurezza, i vincoli sulle tabelle
alter table movimenti_righe drop constraint if exists quantita_senza_decimali;
alter table movimenti_righe add constraint quantita_senza_decimali
  check (quantita = trunc(quantita) and (quantita_contata is null or quantita_contata = trunc(quantita_contata)));
alter table inevasi_annullati drop constraint if exists quantita_senza_decimali;
alter table inevasi_annullati add constraint quantita_senza_decimali check (quantita = trunc(quantita));
-- composizione dei montati: pezzi per uno sempre interi
alter table articoli drop constraint if exists componenti_senza_decimali;
alter table articoli add constraint componenti_senza_decimali check (componenti is null or jsonb_typeof(componenti) <> 'array'
  or not jsonb_path_exists(componenti, '$[*] ? (@.quantita.floor() != @.quantita)'));

-- Controllo: deve dare righe_con_decimali = 0 e giacenze_negative = 0
select (select count(*) from movimenti_righe where quantita <> trunc(quantita) or quantita_contata <> trunc(quantita_contata)) as righe_con_decimali,
       (select count(*) from giacenze where quantita < 0) as giacenze_negative,
       (select count(*) from giacenze where quantita <> trunc(quantita)) as giacenze_con_decimali;
