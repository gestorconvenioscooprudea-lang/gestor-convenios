-- ============================================================
-- Gestor de convenios Cooprudea Social
-- PASO 1: base de datos, permisos por rol e historial de cambios
-- Se pega completo en Supabase > SQL Editor y se pulsa "Run".
-- Se puede ejecutar más de una vez sin dañar nada.
-- ============================================================

-- 1) TABLAS ---------------------------------------------------
create table if not exists public.perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  nombre text,
  rol text not null default 'analista' check (rol in ('admin','gestor','analista')),
  activo boolean not null default true,
  debe_cambiar boolean not null default false,
  creado timestamptz not null default now()
);

create table if not exists public.convenios (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  actualizado timestamptz default now(),
  por uuid
);

create table if not exists public.contactos (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  actualizado timestamptz default now(),
  por uuid
);

create table if not exists public.config (
  clave text primary key,
  valor jsonb not null,
  actualizado timestamptz default now(),
  por uuid
);

create table if not exists public.rutas (
  convenio_id text not null references public.convenios(id) on delete cascade,
  paso text not null,
  hecho boolean not null default false,
  actualizado timestamptz default now(),
  por uuid,
  primary key (convenio_id, paso)
);

create table if not exists public.historial (
  id bigserial primary key,
  tabla text not null,
  registro text,
  accion text not null,
  antes jsonb,
  despues jsonb,
  por uuid,
  en timestamptz not null default now()
);

-- 2) FUNCIONES ------------------------------------------------
-- Devuelve el rol de quien está conectado (o nada si no tiene cuenta activa).
create or replace function public.rol_actual()
returns text language sql stable security definer set search_path = public as $$
  select rol from public.perfiles where id = auth.uid() and activo
$$;
revoke all on function public.rol_actual() from public, anon;
grant execute on function public.rol_actual() to authenticated;

-- La persona marca que ya cambió su clave temporal.
create or replace function public.marcar_clave_cambiada()
returns void language sql security definer set search_path = public as $$
  update public.perfiles set debe_cambiar = false where id = auth.uid()
$$;
revoke all on function public.marcar_clave_cambiada() from public, anon;
grant execute on function public.marcar_clave_cambiada() to authenticated;

-- Sella quién y cuándo modificó cada registro.
create or replace function public.sellar()
returns trigger language plpgsql as $$
begin
  new.actualizado := now();
  new.por := auth.uid();
  return new;
end $$;

-- Guarda una copia de cada cambio para poder recuperar datos.
create or replace function public.guardar_historial()
returns trigger language plpgsql security definer set search_path = public as $$
declare reg text;
begin
  if tg_op = 'DELETE' then
    reg := coalesce(to_jsonb(old)->>'id', to_jsonb(old)->>'clave');
    insert into public.historial(tabla, registro, accion, antes, por)
      values (tg_table_name, reg, tg_op, to_jsonb(old), auth.uid());
    return old;
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(old) - 'actualizado' - 'por') = (to_jsonb(new) - 'actualizado' - 'por') then
    return new;
  end if;
  reg := coalesce(to_jsonb(new)->>'id', to_jsonb(new)->>'clave');
  insert into public.historial(tabla, registro, accion, antes, despues, por)
    values (tg_table_name, reg, tg_op, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), auth.uid());
  return new;
end $$;

-- 3) SEGURIDAD POR FILAS (RLS) --------------------------------
alter table public.perfiles  enable row level security;
alter table public.convenios enable row level security;
alter table public.contactos enable row level security;
alter table public.config    enable row level security;
alter table public.rutas     enable row level security;
alter table public.historial enable row level security;

drop policy if exists perfiles_ver on public.perfiles;
create policy perfiles_ver on public.perfiles for select to authenticated
  using (id = auth.uid() or public.rol_actual() = 'admin');
drop policy if exists perfiles_admin on public.perfiles;
create policy perfiles_admin on public.perfiles for all to authenticated
  using (public.rol_actual() = 'admin') with check (public.rol_actual() = 'admin');

drop policy if exists historial_ver on public.historial;
create policy historial_ver on public.historial for select to authenticated
  using (public.rol_actual() = 'admin');

do $$
declare t text;
begin
  foreach t in array array['convenios','contactos','config','rutas'] loop
    execute format('drop policy if exists leer on public.%I', t);
    execute format($p$create policy leer on public.%I for select to authenticated
      using (public.rol_actual() in ('admin','gestor','analista'))$p$, t);
    execute format('drop policy if exists escribir on public.%I', t);
    execute format($p$create policy escribir on public.%I for all to authenticated
      using (public.rol_actual() in ('admin','gestor'))
      with check (public.rol_actual() in ('admin','gestor'))$p$, t);
    execute format('drop trigger if exists sellar_%1$s on public.%1$I', t);
    execute format('create trigger sellar_%1$s before insert or update on public.%1$I for each row execute function public.sellar()', t);
  end loop;
  foreach t in array array['convenios','contactos','config'] loop
    execute format('drop trigger if exists hist_%1$s on public.%1$I', t);
    execute format('create trigger hist_%1$s after insert or update or delete on public.%1$I for each row execute function public.guardar_historial()', t);
  end loop;
end $$;

-- 4) VISTA PÚBLICA --------------------------------------------
-- Es lo único que puede ver alguien SIN usuario: convenios activos,
-- vigentes y no ocultados, y solo estos campos. Sin contactos ni datos internos.
create or replace view public.beneficios_publicos
with (security_invoker = false) as
select
  c.id,
  c.data->>'aliado' as aliado,
  c.data->>'sector' as sector,
  nullif(c.data->>'resumen','') as resumen,
  c.data->>'descripcion' as descripcion,
  nullif(c.data->>'requisitos','') as requisitos,
  nullif(c.data->>'vencimiento','') as vencimiento
from public.convenios c
where c.data->>'estado' = 'Activo'
  and coalesce(c.data->>'verPublico','') <> 'No'
  and coalesce(c.data->>'descripcion','') <> ''
  and (coalesce(c.data->>'vencimiento','') = '' or (c.data->>'vencimiento') >= to_char(current_date,'YYYY-MM-DD'));

-- 5) PERMISOS DE ACCESO ---------------------------------------
grant usage on schema public to anon, authenticated;
revoke all on public.perfiles, public.convenios, public.contactos, public.config, public.rutas, public.historial from anon;
grant select, insert, update, delete on public.perfiles, public.convenios, public.contactos, public.config, public.rutas to authenticated;
grant select on public.historial to authenticated;
grant usage, select on sequence public.historial_id_seq to authenticated;
grant select on public.beneficios_publicos to anon, authenticated;
