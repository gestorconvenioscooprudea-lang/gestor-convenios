// Edge Function: admin-usuarios
// Permite que SOLO una administradora cree cuentas, cambie roles, desactive o elimine usuarios y restablezca claves.
// La clave de servicio (SERVICE_ROLE) la pone Supabase automáticamente en el servidor; nunca viaja al navegador.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const ROLES = ["admin", "gestor", "analista"];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const caller = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await caller.auth.getUser();
    if (!user) return json({ error: "Sesión no válida. Vuelve a entrar." }, 401);

    const admin = createClient(url, service, { auth: { persistSession: false } });
    const { data: yo } = await admin.from("perfiles").select("rol,activo").eq("id", user.id).maybeSingle();
    if (!yo || yo.rol !== "admin" || !yo.activo) return json({ error: "Solo la administradora puede hacer esto." }, 403);

    const b = await req.json();
    const self = b.id === user.id;

    switch (b.accion) {
      case "crear": {
        const email = String(b.email ?? "").trim().toLowerCase();
        const nombre = String(b.nombre ?? "").trim();
        const clave = String(b.clave ?? "");
        if (!EMAIL.test(email)) return json({ error: "Correo no válido." }, 400);
        if (!nombre) return json({ error: "Falta el nombre." }, 400);
        if (clave.length < 8) return json({ error: "La clave debe tener al menos 8 caracteres." }, 400);
        if (!ROLES.includes(b.rol)) return json({ error: "Rol no válido." }, 400);
        const { data, error } = await admin.auth.admin.createUser({ email, password: clave, email_confirm: true, user_metadata: { nombre } });
        if (error) return json({ error: /already|registered|exists/i.test(error.message) ? "Ya existe una cuenta con ese correo." : error.message }, 400);
        const { error: e2 } = await admin.from("perfiles").insert({ id: data.user.id, email, nombre, rol: b.rol, activo: true, debe_cambiar: true });
        if (e2) { await admin.auth.admin.deleteUser(data.user.id); return json({ error: "No se pudo crear el perfil." }, 500); }
        return json({ ok: true });
      }
      case "rol": {
        if (self) return json({ error: "No puedes cambiar tu propio rol." }, 400);
        if (!ROLES.includes(b.rol)) return json({ error: "Rol no válido." }, 400);
        const { error } = await admin.from("perfiles").update({ rol: b.rol }).eq("id", b.id);
        return error ? json({ error: error.message }, 500) : json({ ok: true });
      }
      case "activo": {
        if (self) return json({ error: "No puedes desactivar tu propia cuenta." }, 400);
        const activo = !!b.activo;
        const { error } = await admin.from("perfiles").update({ activo }).eq("id", b.id);
        if (error) return json({ error: error.message }, 500);
        await admin.auth.admin.updateUserById(b.id, { ban_duration: activo ? "none" : "87600h" });
        return json({ ok: true });
      }
      case "clave": {
        const clave = String(b.clave ?? "");
        if (clave.length < 8) return json({ error: "La clave debe tener al menos 8 caracteres." }, 400);
        const { error } = await admin.auth.admin.updateUserById(b.id, { password: clave });
        if (error) return json({ error: error.message }, 500);
        await admin.from("perfiles").update({ debe_cambiar: true }).eq("id", b.id);
        return json({ ok: true });
      }
      case "eliminar": {
        if (self) return json({ error: "No puedes eliminar tu propia cuenta." }, 400);
        const { error } = await admin.auth.admin.deleteUser(b.id);
        return error ? json({ error: error.message }, 500) : json({ ok: true });
      }
      default:
        return json({ error: "Acción desconocida." }, 400);
    }
  } catch (e) {
    return json({ error: "Error inesperado: " + (e as Error).message }, 500);
  }
});
