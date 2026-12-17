/* Conexión con Supabase: sesión, carga y guardado de datos, usuarios.
   No contiene ninguna clave secreta. La clave pública (anon) vive en config.js y solo sirve junto con las reglas de seguridad de la base de datos. */
(function () {
  "use strict";
  const cfg = window.COOP_CONFIG || {};
  const C = (window.COOP_CLOUD = { configured: false, active: false, status: "" });
  const keyOk = cfg.supabaseKey && !/^PEGA/i.test(cfg.supabaseKey);
  if (!(cfg.supabaseUrl && keyOk && window.supabase)) return;
  C.configured = true;

  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  let getS = () => null, snap = null, timer = null, syncing = false, again = false, lastLoad = 0, signedOutCb = null;

  const hora = () => new Date().toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" });
  const setStatus = (t) => { C.status = t; try { onCloudStatus(); } catch (e) {} };
  const ok = (r) => { if (r.error) throw r.error; return r.data; };
  const strip = (o, k) => { const c = Object.assign({}, o); delete c[k]; return c; };
  const rid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : "u" + Date.now() + Math.random().toString(16).slice(2));

  async function all(table, cols) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const rows = ok(await sb.from(table).select(cols).range(from, from + 999));
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  }

  C.bind = (fn) => { getS = fn; };
  C.onSignedOut = (cb) => {
    signedOutCb = cb;
    sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT" && C.active && signedOutCb) signedOutCb(); });
  };

  async function perfil(id) {
    const r = await sb.from("perfiles").select("*").eq("id", id).maybeSingle();
    return r.data || null;
  }

  C.init = async () => {
    const { data } = await sb.auth.getSession();
    if (!data || !data.session) return null;
    const p = await perfil(data.session.user.id);
    if (!p || !p.activo) { await sb.auth.signOut(); return null; }
    return p;
  };

  C.login = async (email, pass) => {
    const r = await sb.auth.signInWithPassword({ email, password: pass });
    if (r.error) return { error: /invalid|credentials/i.test(r.error.message) ? "Correo o clave incorrectos." : "No se pudo entrar: " + r.error.message };
    const p = await perfil(r.data.user.id);
    if (!p) { await sb.auth.signOut(); return { error: "Tu cuenta no tiene permisos en este gestor. Habla con la administradora." }; }
    if (!p.activo) { await sb.auth.signOut(); return { error: "Tu cuenta está desactivada. Habla con la administradora." }; }
    return { perfil: p };
  };

  C.logout = async () => { C.active = false; clearTimeout(timer); timer = null; snap = null; try { await sb.auth.signOut(); } catch (e) {} };

  C.changePassword = async (pass) => {
    const r = await sb.auth.updateUser({ password: pass });
    if (r.error) return { error: /same|different/i.test(r.error.message) ? "La clave nueva debe ser distinta de la actual." : "No se pudo cambiar la clave: " + r.error.message };
    await sb.rpc("marcar_clave_cambiada");
    return {};
  };

  C.publicRows = async () => {
    const r = await sb.from("beneficios_publicos").select("*").order("aliado");
    return r.error ? [] : r.data || [];
  };

  C.listUsers = async () => {
    const r = await sb.from("perfiles").select("*").order("creado");
    return r.error ? { error: "No se pudo leer la lista de usuarios." } : { rows: r.data };
  };

  C.userAction = async (body) => {
    const r = await sb.functions.invoke("admin-usuarios", { body });
    if (r.error) {
      let m = r.error.message || "No se pudo completar la acción.";
      try { const j = await r.error.context.json(); if (j && j.error) m = j.error; } catch (e) {}
      return { error: m };
    }
    if (r.data && r.data.error) return { error: r.data.error };
    return { data: r.data };
  };

  C.load = async () => {
    const [cv, ct, cf, rt] = await Promise.all([
      all("convenios", "id,data"), all("contactos", "id,data"), all("config", "clave,valor"), all("rutas", "convenio_id,paso,hecho"),
    ]);
    const m = {}; cf.forEach((r) => (m[r.clave] = r.valor));
    const rutas = {}; rt.forEach((r) => { (rutas[r.convenio_id] = rutas[r.convenio_id] || {})[r.paso] = !!r.hecho; });
    lastLoad = Date.now();
    return {
      cols: m.cols || null, listas: m.listas || {},
      convenios: cv.map((r) => Object.assign({}, r.data, { id: r.id })),
      contactos: ct.map((r) => Object.assign({}, r.data, { uid: r.id })),
      rutas, meta: {},
    };
  };

  function flat(s) {
    const conv = new Map(), cont = new Map(), rut = new Map();
    s.convenios.forEach((c) => conv.set(c.id, JSON.stringify(strip(c, "id"))));
    s.contactos.forEach((x) => { if (!x.uid) x.uid = rid(); cont.set(x.uid, JSON.stringify(strip(x, "uid"))); });
    Object.entries(s.rutas || {}).forEach(([id, o]) => Object.entries(o).forEach(([p, v]) => rut.set(id + "\u0001" + p, !!v)));
    return { conv, cont, rut, cols: JSON.stringify(s.cols || []), listas: JSON.stringify(s.listas || {}) };
  }
  C.markSynced = (s) => { snap = flat(s); setStatus("Guardado en la nube"); };

  const chunks = (a, n = 200) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

  async function sync() {
    if (!C.active || !snap) return;
    if (syncing) { again = true; return; }
    syncing = true; timer = null; setStatus("Guardando…");
    try {
      const s = getS(), cur = flat(s);
      const upC = [], delC = [], upX = [], delX = [], upR = [];
      cur.conv.forEach((j, id) => { if (snap.conv.get(id) !== j) upC.push({ id, data: JSON.parse(j) }); });
      snap.conv.forEach((_, id) => { if (!cur.conv.has(id)) delC.push(id); });
      cur.cont.forEach((j, id) => { if (snap.cont.get(id) !== j) upX.push({ id, data: JSON.parse(j) }); });
      snap.cont.forEach((_, id) => { if (!cur.cont.has(id)) delX.push(id); });
      cur.rut.forEach((v, k) => { if (snap.rut.get(k) !== v && !(v === false && !snap.rut.has(k))) { const [convenio_id, paso] = k.split("\u0001"); upR.push({ convenio_id, paso, hecho: v }); } });
      for (const ch of chunks(upC)) ok(await sb.from("convenios").upsert(ch, { onConflict: "id" }));
      for (const ch of chunks(upX)) ok(await sb.from("contactos").upsert(ch, { onConflict: "id" }));
      for (const ch of chunks(upR)) ok(await sb.from("rutas").upsert(ch, { onConflict: "convenio_id,paso" }));
      for (const ch of chunks(delX)) ok(await sb.from("contactos").delete().in("id", ch));
      for (const ch of chunks(delC)) ok(await sb.from("convenios").delete().in("id", ch));
      const cfgRows = [];
      if (cur.cols !== snap.cols) cfgRows.push({ clave: "cols", valor: JSON.parse(cur.cols) });
      if (cur.listas !== snap.listas) cfgRows.push({ clave: "listas", valor: JSON.parse(cur.listas) });
      if (cfgRows.length) ok(await sb.from("config").upsert(cfgRows, { onConflict: "clave" }));
      snap = cur; setStatus("Guardado en la nube · " + hora());
    } catch (e) {
      const denied = e && (e.code === "42501" || /row-level security|permission/i.test(e.message || ""));
      if (denied) {
        setStatus("Sin permiso para guardar");
        try { toast("Tu rol no permite guardar ese cambio. Se recargaron los datos.", "err"); onCloudRefresh(); } catch (_) {}
      } else {
        setStatus("Sin conexión: reintentando…");
        clearTimeout(timer); timer = setTimeout(sync, 6000);
      }
    } finally {
      syncing = false;
      if (again) { again = false; sync(); }
    }
  }
  C.queue = () => { if (!C.active) return; clearTimeout(timer); setStatus("Cambios sin guardar…"); timer = setTimeout(sync, 700); };

  window.addEventListener("beforeunload", (e) => { if (C.active && (timer || syncing)) { e.preventDefault(); e.returnValue = ""; } });
  window.addEventListener("focus", () => {
    if (C.active && !timer && !syncing && Date.now() - lastLoad > 90000) { try { onCloudRefresh(); } catch (e) {} }
  });
})();
