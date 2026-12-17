-- ============================================================
-- PASO 3: convertir en ADMINISTRADORA a la primera persona.
-- Antes: crear su usuario en Supabase > Authentication > Users > Add user
--        (con "Auto Confirm User" activado).
-- Después: cambiar los dos textos marcados y pulsar "Run".
-- ============================================================
insert into public.perfiles (id, email, nombre, rol, activo, debe_cambiar)
select id, email, 'NOMBRE DE LA ADMINISTRADORA', 'admin', true, true
from auth.users
where email = 'CORREO.DE.LA.ADMINISTRADORA@ejemplo.com'
on conflict (id) do update set rol = 'admin', activo = true;

-- Debe aparecer "Success. 1 row affected". Si dice 0 filas, el correo no coincide
-- con el usuario creado en Authentication.
