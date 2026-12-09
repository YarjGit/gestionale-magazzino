-- 50 – Barcode con l'anno di acquisto (etichette stampate dal 1° gennaio 2027)
-- Da eseguire dopo il 49. Se si riesegue il 33 (nuovo_barcode), rieseguire anche questo.
--
-- Formato (EAN-13 vero, letto dalla pistola, provato il 09/12/2026):
--   2 + AA (anno a due cifre, 01…49) + numero interno dell'articolo (9 cifre) + cifra di controllo
--   es. articolo numero 1082, anno 2027 → 2270000010820
-- I barcode di oggi restano validi per sempre (anche la serie 200 = "senza anno", AA = 00).
-- I barcode del vecchio gestionale che iniziano con 250…269 non si confondono (anni 2050…2069 non usati).
-- In vendita la giacenza si toglie SEMPRE dal lotto più vecchio: l'anno letto serve solo a trovare l'articolo
-- e, all'inventario, a contare per anno.

-- 1) Numero interno di ogni articolo (non cambia mai)
alter table articoli add column if not exists numero_interno bigint;

-- gli articoli con barcode della serie 200 tengono il loro numero (200 000001082 → 1082)
update articoli a set numero_interno = x.n
from (select distinct on (substr(barcode, 4, 9)) id, substr(barcode, 4, 9)::bigint as n
      from articoli where barcode ~ '^200\d{10}$' and numero_interno is null
      order by substr(barcode, 4, 9), id) x
where a.id = x.id and not exists (select 1 from articoli b where b.numero_interno = x.n);

-- tutti gli altri prendono i numeri successivi, in ordine di codice
update articoli a set numero_interno = m.massimo + x.rn
from (select id, row_number() over (order by codice, id) as rn from articoli where numero_interno is null) x,
     (select coalesce(max(numero_interno), 0) as massimo from articoli) m
where a.id = x.id;

create unique index if not exists articoli_numero_interno on articoli (numero_interno);

-- un barcode "con anno" non si può salvare come barcode di un articolo (sarebbe letto come un altro articolo)
alter table articoli drop constraint if exists articoli_barcode_non_con_anno;
alter table articoli add constraint articoli_barcode_non_con_anno check (barcode is null or barcode !~ '^2(0[1-9]|[1-4]\d)\d{10}$');

-- 2) Numero successivo: unico contatore per numeri interni e barcode della serie 200
create or replace function _prossimo_numero_interno() returns bigint
language plpgsql volatile security definer set search_path = public as $$
declare v_n bigint;
begin
  perform pg_advisory_xact_lock(hashtext('barcode:200'));
  select greatest(coalesce((select max(numero_interno) from articoli), 0),
                  coalesce((select max(substr(barcode, 4, 9)::bigint) from articoli where barcode ~ '^200\d{10}$'), 0)) + 1 into v_n;
  return v_n;
end $$;

-- ogni articolo nuovo riceve il suo numero interno; poi non si cambia più
create or replace function _numero_interno_articolo() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_n bigint;
begin
  if tg_op = 'UPDATE' and old.numero_interno is not null then
    new.numero_interno := old.numero_interno;
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('barcode:200'));
  if new.barcode ~ '^200\d{10}$' then
    v_n := substr(new.barcode, 4, 9)::bigint;
    if exists (select 1 from articoli where numero_interno = v_n and id is distinct from new.id) then v_n := null; end if;
  end if;
  new.numero_interno := coalesce(v_n, _prossimo_numero_interno());
  return new;
end $$;

drop trigger if exists articoli_numero_interno on articoli;
create trigger articoli_numero_interno before insert or update on articoli
  for each row execute function _numero_interno_articolo();

-- barcode nuovo della serie 200: ora salta anche i numeri interni già dati ad altri articoli
create or replace function nuovo_barcode() returns text
language plpgsql volatile security definer set search_path = public as $$
declare v_n bigint; v_dodici text; v_somma int; i int; v_codice text;
begin
  v_n := _prossimo_numero_interno();   -- prende anche il lucchetto
  loop
    v_dodici := '200' || lpad(v_n::text, 9, '0');
    v_somma := 0;
    for i in 1..12 loop v_somma := v_somma + substr(v_dodici, i, 1)::int * case when i % 2 = 0 then 3 else 1 end; end loop;
    v_codice := v_dodici || ((10 - v_somma % 10) % 10)::text;
    exit when not exists (select 1 from articoli where barcode = v_codice or numero_interno = v_n);
    v_n := v_n + 1;
  end loop;
  return v_codice;
end $$;

-- 3) Barcode con l'anno da stampare sull'etichetta
create or replace function barcode_con_anno(p_articolo uuid, p_anno int) returns text
language plpgsql stable set search_path = public as $$
declare v_n bigint; v_dodici text; v_somma int := 0; i int;
begin
  if p_anno is null or p_anno < 2001 or p_anno > 2049 then raise exception 'ANNO_NON_VALIDO|%', p_anno; end if;
  select numero_interno into v_n from articoli where id = p_articolo;
  if v_n is null then raise exception 'Articolo non trovato'; end if;
  if v_n > 999999999 then raise exception 'Numero interno troppo grande'; end if;
  v_dodici := '2' || lpad((p_anno % 100)::text, 2, '0') || lpad(v_n::text, 9, '0');
  for i in 1..12 loop v_somma := v_somma + substr(v_dodici, i, 1)::int * case when i % 2 = 0 then 3 else 1 end; end loop;
  return v_dodici || ((10 - v_somma % 10) % 10)::text;
end $$;

-- 4) Lettura della pistola: barcode con l'anno → articolo + anno; qualsiasi altro barcode → articolo(i), anno vuoto
--    (più righe solo per i vecchi barcode uguali su articoli diversi: si sceglie dalla lista come oggi)
create or replace function leggi_barcode(p_codice text) returns table (articolo_id uuid, anno int)
language plpgsql stable set search_path = public as $$
declare v text := trim(coalesce(p_codice, '')); v_aa int; v_somma int := 0; i int;
begin
  if v ~ '^2\d{12}$' then
    v_aa := substr(v, 2, 2)::int;
    if v_aa between 1 and 49 then
      for i in 1..12 loop v_somma := v_somma + substr(v, i, 1)::int * case when i % 2 = 0 then 3 else 1 end; end loop;
      if ((10 - v_somma % 10) % 10)::text = substr(v, 13, 1) then
        return query select a.id, 2000 + v_aa from articoli a where a.numero_interno = substr(v, 4, 9)::bigint;
        return;
      end if;
    end if;
  end if;
  if v <> '' then
    return query select a.id, null::int from articoli a where a.barcode = v;
  end if;
end $$;

grant execute on function barcode_con_anno(uuid, int), leggi_barcode(text) to authenticated;
revoke execute on function _prossimo_numero_interno() from public, anon, authenticated;

-- Controllo: deve dare articoli_senza_numero = 0 e numeri_doppi = 0
select count(*) filter (where numero_interno is null) as articoli_senza_numero,
       count(*) - count(distinct numero_interno) as numeri_doppi,
       count(*) filter (where barcode ~ '^200\d{10}$' and numero_interno = substr(barcode, 4, 9)::bigint) as serie200_stesso_numero,
       max(numero_interno) as numero_piu_alto
from articoli;
