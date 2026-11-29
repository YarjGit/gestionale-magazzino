-- Montaggio di articoli (es. calice = nodo in alabastro + coppa), deciso con l'utente il 29/11/2026.
-- Solo per il prototipo su Supabase (con ERPNext lo fa strumenti/erpnext/fase3_configura.py).
-- Nella scheda dell'articolo montato ("Composto da") i pezzi e quanti ne servono per uno: [{ "articolo_id": "...", "quantita": 1 }]
alter table articoli add column if not exists componenti jsonb not null default '[]'::jsonb;

-- Movimento "Montaggio": riga positiva = articoli montati (anno del montaggio), righe negative = pezzi usati.
-- Segno +1 come l'inventario: la vista giacenze somma le righe con il loro segno.
insert into tipi_movimento (codice, nome, segno) values ('montaggio', 'Montaggio', 1)
on conflict (codice) do nothing;
