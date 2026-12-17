# Gestor de convenios · Cooprudea Social

Aplicación web instalable (PWA) con dos caras:

- **Sitio de beneficios** (público, sin clave): convenios activos y vigentes para los asociados.
- **Gestor** (con usuario y clave): convenios, contactos, hojas de ruta, reportes, columnas y usuarios.

## Cómo está armada

| Pieza | Dónde vive | Qué hace |
|---|---|---|
| Aplicación (esta carpeta) | GitHub Pages | Pantallas del sitio y del gestor. No guarda datos. |
| Base de datos y usuarios | Supabase (proyecto `gestor-convenios`) | Guarda los datos, controla quién entra y qué puede hacer cada rol. |
| Función `admin-usuarios` | Supabase (Edge Functions) | Permite a la administradora crear y gestionar cuentas. |

## Roles

- **Administradora**: todo, incluida la gestión de usuarios y de columnas.
- **Gestor**: crea y edita convenios, contactos y hojas de ruta; importa datos.
- **Analista**: solo consulta y reportes.
- **Público** (sin cuenta): solo ve la lista de beneficios activos y vigentes, sin contactos ni datos internos.

## Archivos

- `index.html`: la aplicación.
- `config.js`: dirección y clave **pública** del proyecto Supabase.
- `cloud.js`: conexión con Supabase.
- `sw.js`, `manifest.webmanifest`, `icons/`: para instalarla como app.
- `lib/`: librerías (Supabase, Excel, códigos QR).
- `img/`: logo y fotos. Para cambiar la foto de la portada, reemplazar `img/comunidad.jpg`.
- `base-de-datos/`: scripts SQL y la función de usuarios (se ejecutan una sola vez).
- `.github/workflows/mantener-activa.yml`: consulta la base cada 3 días para que el plan gratuito de Supabase no la pause.

## Seguridad en pocas palabras

- La clave de `config.js` es pública por diseño. Por sí sola no da acceso a nada: lo que cada persona puede leer o cambiar lo deciden las reglas de la base de datos (RLS) según su rol.
- Las claves secretas nunca están en este repositorio ni en el navegador.
- Cada cambio en convenios, contactos y configuración queda en la tabla `historial` (solo la ve la administradora), para poder recuperar datos.

## Respaldo

El plan gratuito de Supabase no incluye copias de seguridad automáticas. Hasta pasar a un plan de pago, descargar cada semana el Excel desde **Datos y app**.

## Cambiar de dueño

1. Supabase: invitar a la nueva persona como *Owner* en la organización y retirar la anterior.
2. GitHub: transferir el repositorio (Settings > Danger Zone > Transfer).
3. Cambiar la clave y el correo de recuperación de la cuenta que creó el proyecto.
