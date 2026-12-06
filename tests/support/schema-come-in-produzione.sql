-- Differenza tra gli script del repository e il database vero (letta in sola lettura il 03/12/2026):
-- le quantità delle righe sono numeriche con 2 decimali (servono per i metri); nei file di database/ questa modifica non c'è.
drop view if exists giacenze;
alter table movimenti_righe drop column totale;
alter table movimenti_righe alter column quantita type numeric(12,2);
alter table movimenti_righe add column totale numeric(12,2) generated always as (round(quantita * prezzo * (1 - sconto / 100), 2)) stored;
create or replace view giacenze as
select m.sede_id, r.articolo_id, sum(r.quantita * t.segno)::numeric(12,2) as quantita
from movimenti_righe r join movimenti m on m.id = r.movimento_id join tipi_movimento t on t.codice = m.tipo
where m.stato in ('Definitivo', 'Evaso') group by m.sede_id, r.articolo_id;
alter view giacenze set (security_invoker = on);
-- Colonna aggiunta sul database vero dallo script di importazione dei fornitori (08, non tra quelli caricati nelle prove):
-- serve alle pagine (articolo con fornitore "dedotto" dal codice, da verificare). Trovata col confronto del 06/12/2026.
alter table articoli add column if not exists fornitore_dedotto boolean not null default false;
