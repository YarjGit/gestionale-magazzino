-- Il database lavora in ora italiana (trovato con le prove sul Supabase locale, 06/12/2026).
-- Prima Supabase usava l'ora di Londra (UTC): tra mezzanotte e l'una (le due con l'ora legale) le funzioni del database
-- (current_date, anno di oggi, data di ricezione dei trasferimenti) pensavano che fosse ancora IERI. Esempio vero provato:
-- un inventario confermato a mezzanotte e mezza finiva nel giorno prima dei carichi di oggi e sbagliava gli anni di acquisto;
-- a Capodanno una merce ricevuta all'una entrava nell'anno vecchio.
-- Le date e ore già salvate NON cambiano (sono salvate in modo assoluto): cambia solo il "giorno di oggi" usato dal database.
-- Si può rieseguire. Dopo averlo eseguito, le pagine aperte prendono l'ora italiana entro pochi minuti
-- (oppure: Supabase → Project Settings → Database → "Restart server" per averla subito).
do $$ begin
  execute format('alter database %I set timezone to %L', current_database(), 'Europe/Rome');
end $$;
set timezone to 'Europe/Rome';
-- controllo: deve dire Europe/Rome
select current_setting('TimeZone') as fuso_orario, now() as adesso, current_date as oggi;
