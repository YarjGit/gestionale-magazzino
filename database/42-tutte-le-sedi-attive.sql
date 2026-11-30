-- ============================================================================================================
-- 42 – Tutte le 17 sedi attive (deciso dall'utente il 30/11/2026)
-- ============================================================================================================
-- Nel prototipo le sedi attive sono in js/sedi.js (SEDI_ATTIVE = tutte); qui le segna attive anche nel database,
-- così le funzioni che guardano "sedi.attiva" (es. giacenza nelle altre sedi della scheda articolo, versione Angular)
-- vedono tutte le sedi. Non cambia giacenze né movimenti. Si può rieseguire.

update sedi set attiva = true where attiva is distinct from true;

-- Controllo: deve dare 17
select count(*) as sedi_attive from sedi where attiva;
