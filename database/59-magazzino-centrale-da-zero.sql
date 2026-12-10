-- 59 – Magazzino Centrale da zero (deciso dall'utente il 10/12/2026: "il programma deve partire da zero").
-- Il programma non è ancora in uso: tutti i movimenti del Magazzino Centrale sono prove. Si cancellano TUTTI:
--  - i movimenti fatti dal Magazzino Centrale (giacenze di partenza, carichi, ordini, trasferimenti, aumenti, inventari …);
--  - quelli che lo riguardano dalle altre sedi: trasferimenti verso il Centrale e ordini delle sedi al Centrale (fornitore 900009).
-- Dopo: giacenza del Magazzino Centrale a zero, numeri dei documenti del Centrale che ripartono da 1.
-- Restano: articoli, elenco degli articoli del Centrale, fornitori, clienti, utenti, Attività Utenti.
-- Le altre sedi si sistemano dopo (stessa cosa, sede per sede).
-- Tutto o niente: se qualcosa non torna, nessuna modifica. Da eseguire dopo il 56.
begin;

create temp table da_cancellare on commit drop as
select m.id, m.tipo, m.stato, m.data_movimento from movimenti m
where m.sede_id = 'magazzino-centrale' or m.sede_altra_id = 'magazzino-centrale'
   or m.fornitore_id in (select id from fornitori where sede_collegata = 'magazzino-centrale');

-- i collegamenti di altri movimenti alle righe che spariscono (es. un ordine collegato) si staccano
update movimenti_righe r set ordine_riga_id = null
where r.ordine_riga_id in (select rr.id from movimenti_righe rr where rr.movimento_id in (select id from da_cancellare))
  and r.movimento_id not in (select id from da_cancellare);
update movimenti set ordine_collegato_id = null
where ordine_collegato_id in (select id from da_cancellare) and id not in (select id from da_cancellare);

-- prima gli inventari in corso, poi tutto il resto tranne gli inventari, poi gli inventari dal più recente
-- (stesso ordine delle prove automatiche: le regole del 46 non lasciano togliere un inventario con movimenti dopo)
delete from movimenti where id in (select id from da_cancellare where tipo = 'riallineamento' and stato = 'Provvisorio');
delete from movimenti where id in (select id from da_cancellare where tipo <> 'riallineamento');
do $$ declare r record; begin
  for r in select id from da_cancellare where tipo = 'riallineamento' order by data_movimento desc, id desc loop
    delete from movimenti where id = r.id;
  end loop;
end $$;

-- controllo: niente movimenti e niente giacenza rimasti al Magazzino Centrale
do $$ declare n int; g int; begin
  select count(*) into n from movimenti where sede_id = 'magazzino-centrale' or sede_altra_id = 'magazzino-centrale';
  select count(*) into g from giacenze where sede_id = 'magazzino-centrale' and quantita <> 0;
  if n > 0 or g > 0 then raise exception 'Restano % movimenti e % giacenze al Magazzino Centrale: niente è stato cancellato', n, g; end if;
end $$;

select (select count(*) from da_cancellare) as movimenti_cancellati,
       (select count(*) from articoli_sedi where sede_id = 'magazzino-centrale') as articoli_elenco_centrale,
       (select count(*) from giacenze where sede_id = 'magazzino-centrale' and quantita <> 0) as articoli_con_giacenza_centrale;
commit;
