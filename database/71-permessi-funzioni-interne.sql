-- 71 – Funzioni interne non chiamabili da chi non ha fatto l'accesso (12/12/2026, controllo di sicurezza)
-- Da eseguire nel SQL Editor di Supabase DOPO il 70. Non cambia dati né funzioni: toglie solo dei permessi.
--
-- Il controllo di sicurezza ha trovato funzioni "di servizio" che chiunque, anche senza accesso (con la chiave pubblica
-- che sta nel sito), poteva chiamare direttamente:
--  • _riapri_ordini: rimetteva "Definitivo" degli ordini "Evaso" senza merce collegata. Serve SOLO dentro
--    annulla_movimento ed elimina_movimento (41/63), che girano coi permessi del database: nessuno deve chiamarla da fuori.
--  • _invio_segna / _invio_cerca (70): scrivono e leggono i codici di invio. Le usano gli involucri di salvataggio;
--    salva_movimento e salva_carico girano coi permessi dell'utente collegato, quindi agli utenti collegati restano,
--    a chi non ha fatto l'accesso no.
-- Se si riesegue il 41, il 63 o il 70 e una di queste funzioni viene cancellata e ricreata, rieseguire il 71.

revoke execute on function _riapri_ordini(bigint[]) from public, anon, authenticated;
revoke execute on function _invio_segna(uuid, text, text) from public, anon;
revoke execute on function _invio_cerca(uuid) from public, anon;
grant execute on function _invio_segna(uuid, text, text) to authenticated;
grant execute on function _invio_cerca(uuid) to authenticated;

-- Controllo: deve dare "anon_puo" = false per tutte e tre, "collegati_possono" = false solo per _riapri_ordini.
select p.proname as funzione,
       has_function_privilege('anon', p.oid, 'execute') as anon_puo,
       has_function_privilege('authenticated', p.oid, 'execute') as collegati_possono
from pg_proc p
where p.pronamespace = 'public'::regnamespace and p.proname in ('_riapri_ordini', '_invio_segna', '_invio_cerca')
order by 1;
