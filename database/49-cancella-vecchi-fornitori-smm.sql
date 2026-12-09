-- 49 - Cancella i vecchi fornitori non piu' usati (chiesto dall'utente il 09/12/2026, dopo aver lasciato a CAL SMM solo i 95 fornitori del vecchio gestionale).
-- Da eseguire dall'utente su Supabase DOPO il backup: la cancellazione e' DEFINITIVA.
-- Cancella SOLO i fornitori che: non sono collegati a nessuna sede E non compaiono in nessun movimento.
-- Gli articoli che li avevano come fornitore restano, ma senza fornitore (si puo' rimettere dalla scheda articolo).
-- I fornitori usati da altre sedi (Magazzino Centrale, Bari, Roma per Estero) NON vengono toccati.
begin;

create temp table _via on commit drop as
select f.id, f.codice, f.ragione_sociale from fornitori f
where not exists (select 1 from fornitori_sedi s where s.fornitore_id = f.id)
  and not exists (select 1 from movimenti m where m.fornitore_id = f.id);

create temp table _conto on commit drop as
select (select count(*) from articoli a where a.fornitore_id in (select id from _via) or a.fornitore2_id in (select id from _via)) as articoli_senza_fornitore,
       (select count(*) from fornitori) as fornitori_prima;

update articoli set fornitore_id = null where fornitore_id in (select id from _via);
update articoli set fornitore2_id = null where fornitore2_id in (select id from _via);
delete from fornitori where id in (select id from _via);

select (select count(*) from _via) as fornitori_cancellati,
       (select articoli_senza_fornitore from _conto) as articoli_rimasti_senza_fornitore,
       (select fornitori_prima from _conto) as fornitori_prima,
       (select count(*) from fornitori) as fornitori_ora,
       (select count(*) from fornitori_sedi where sede_id = 'cal-smm-roma') as collegati_a_smm;

commit;
