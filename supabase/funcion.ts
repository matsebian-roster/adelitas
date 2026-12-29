// APPCC y FORMACIÓN Las Adelitas: única puerta a los datos. Cada petición se comprueba aquí según la persona, su puesto y la app.
import postgres from "npm:postgres@3.4.5";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 3, idle_timeout: 20 });
const cubo = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } }).storage.from("adelitas");
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
// deno-lint-ignore no-explicit-any
type O = Record<string, any>;
class Er extends Error { constructor(m: string, public s = 400, public code = "") { super(m); } }
const hx = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (t: string) => hx(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
const cifra = async (k: string, s: string) => hx(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(s), iterations: 210000 }, await crypto.subtle.importKey("raw", new TextEncoder().encode(k), "PBKDF2", false, ["deriveBits"]), 256));
const azar = (n = 32) => hx(crypto.getRandomValues(new Uint8Array(n)));
const txt = (x: unknown, n: number) => String(x ?? "").slice(0, n);
const idOk = (x: unknown): x is string => typeof x === "string" && /^[\w.~:@+-]{1,200}$/.test(x);
const nor = (t: unknown) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const pal = (t: unknown) => nor(t).split(/[\s.]+/).filter((z) => z.length > 1 && !/^(de|del|la|las|el|los)$/.test(z))[0] || "";
const usu = (p: O) => p.usu || [pal(p.n), pal(p.ap)].filter(Boolean).join(".").replace(/[^a-z0-9.]/g, "");
const OPER = ["realizaciones", "etiquetas", "incidencias", "pospuestos", "avisos", "cola", "estaciones", "lotesuso"];
const COLS = ["catalogo", "archivos", "formacion", "certificados", ...OPER];
const APPS = ["panel", "appcc", "formacion"];
const uno = async (c: string, id: string): Promise<O | null> => (await sql`select d from adelitas.docs where c=${c} and id=${id}`)[0]?.d ?? null;
const freno = async (k: string, max: number) => {
  await sql`insert into adelitas.intentos(k) values(${k})`;
  const [r] = await sql`select count(*)::int n from adelitas.intentos where k=${k} and t>now()-interval '15 minutes'`;
  if (r.n > max) throw new Er("Demasiados intentos. Espera 15 minutos.", 429);
};
const limpia = (k: string) => sql`delete from adelitas.intentos where k=${k}`;

type U = { p: string; x: O; niv: number; app: string; cfg: O; h: string; ref?: string };
const nivDe = (cfg: O, p?: O) => cfg.roles?.find((r: O) => r.id === p?.rol)?.niv || 0;
const soloC = (p: O) => p.usa === "cursos" || (!p.usa && p.rol === "camarero");
const cabe = (app: string, p: O, niv: number) => app === "panel" ? niv >= 3 : app === "appcc" ? !soloC(p) : true;
async function quien(tk: unknown): Promise<U> {
  const h = await sha(txt(tk, 200));
  const [s] = await sql`select p,app from adelitas.sesiones where h=${h} and exp>now()`;
  if (!s) throw new Er("Tu sesión ha terminado. Entra otra vez.", 401);
  const cfg = await uno("catalogo", "config") || {}, x = cfg.personal?.find((p: O) => p.id === s.p), niv = nivDe(cfg, x);
  if (!x || !x.act || x.del || !cabe(s.app, x, niv)) throw new Er("Tu cuenta ya no tiene acceso.", 401);
  return { p: s.p, x, niv, app: s.app, cfg, h };
}
const comun = (u: U, q?: O) => u.niv >= 4 || !!q?.loc?.some((l: string) => u.x.loc?.includes(l));
// lo que cada uno puede leer; null = no le llega
function ve(u: U, c: string, id: string, d: O): O | null {
  const PN = u.app === "panel", F = u.app === "formacion";
  if (c === "catalogo") {
    if (id === "config") {
      if (u.niv >= 3 && !F) return d;
      const { papeles: _p, ...r } = d;
      r.personal = (d.personal || []).filter((p: O) => p.id === u.p || !F || nivDe(d, p) >= 3).map((p: O) => p.id === u.p ? p : { id: p.id, n: p.n, ap: p.ap, rol: p.rol, loc: p.loc, act: p.act, del: p.del, usa: p.usa });
      if (F) { delete r.proveedores; delete r.motivos; }
      return r;
    }
    if (id === "productos") return F ? {} : d;
    if (id === "curso_c3") return u.app === "appcc" ? null : d;
    return id === "plantillas" ? d : null;
  }
  if (c === "archivos") return d.priv ? (d.priv === u.p ? d : null) : F ? null : u.niv >= 3 || u.ref?.includes('"' + id + '"') ? d : null;
  if (c === "formacion" || c === "certificados") {
    const de = d.p || id;
    if (de === u.p) return u.app === "appcc" ? null : d;
    return PN && comun(u, u.cfg.personal?.find((p: O) => p.id === de)) ? d : null;
  }
  if (OPER.includes(c)) return F || (d.local && u.niv < 4 && !u.x.loc?.includes(d.local)) ? null : d;
  return null;
}
const NO = () => new Er("No tienes permiso para guardar eso.", 403);
const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// lo que cada uno puede escribir; devuelve el documento que se guarda
function pone(u: U, c: string, id: string, a: O | null, b: O | null): O | null {
  const F = u.app === "formacion", PN = u.app === "panel";
  if (c === "catalogo") {
    if (F || u.niv < 3 || !b || !["config", "plantillas", "productos", "curso_c3"].includes(id)) throw NO();
    if (id === "curso_c3" && u.niv < 4) throw NO();
    if (id === "config") {
      if (!Array.isArray(b.personal) || !Array.isArray(b.roles)) throw new Er("Datos no válidos.");
      if (u.niv < 7 && !igual(a?.roles, b.roles)) throw NO();
      const V = new Map((a?.personal || []).map((p: O) => [p.id, p])), N = new Map(b.personal.map((p: O) => [p.id, p])), us = new Set<string>();
      for (const k of V.keys()) if (!N.has(k)) throw new Er("No se puede quitar a nadie de la lista: desactívalo.");
      for (const [k, n] of N as Map<string, O>) {
        delete n.pin; const v = V.get(k) as O | undefined;
        if (!n.del && n.act) { const w = nor(usu(n)); if (us.has(w)) throw new Er("Hay dos personas con el usuario " + w + "."); us.add(w); }
        if (igual(v, n)) continue;
        const nv = v ? nivDe(a!, v) : 0, nn = nivDe(b, n);
        if ((v?.prop || n.prop) && (k !== u.p || !v?.prop || !n.prop || !n.act || n.del || nn < 7)) throw new Er("Esa cuenta solo la puede cambiar su dueño.", 403);
        if (u.niv < 7) {
          if (nn > u.niv || nv > u.niv || (nv >= u.niv && k !== u.p) || (k === u.p && nn !== nv)) throw NO();
          if (u.niv < 4 && (!(n.loc || []).some((l: string) => u.x.loc?.includes(l)) || (n.loc || []).some((l: string) => !u.x.loc?.includes(l) && !v?.loc?.includes(l)))) throw NO();
        }
      }
    }
    return b;
  }
  if (c === "archivos") { if (F || u.niv < 3 || (a?.priv && a.priv !== u.p) || (b?.priv && b.priv !== u.p)) throw NO(); return b; }
  if (c === "formacion") {
    if (!b) throw NO();
    const otro = PN && id !== u.p && comun(u, u.cfg.personal?.find((p: O) => p.id === id));
    const lee = (t: unknown): O => { try { return JSON.parse(String(t || "{}")); } catch { return {}; } };
    if (otro) return { ...b, p: id };
    if (id !== u.p || u.app === "appcc") throw NO();
    const v = lee(a?.u), n = lee(b.u); n.t = v.t || {}; n.v = v.v || {};
    return { ...(a || {}), p: id, u: JSON.stringify(n), at: Date.now() };
  }
  if (c === "certificados") {
    const de = a?.p || b?.p, otro = PN && de !== u.p && comun(u, u.cfg.personal?.find((p: O) => p.id === de));
    if (a && b && a.p !== b.p) throw NO();
    if (otro) return b;
    if (de === u.p && !a && b && b.est === "firma" && u.app !== "appcc") return b;
    throw NO();
  }
  if (OPER.includes(c)) {
    if (F) throw NO();
    for (const d of [a, b]) if (d?.local && u.niv < 4 && !u.x.loc?.includes(d.local)) throw NO();
    if (!b && u.niv < 3 && !["cola", "estaciones", "lotesuso", "pospuestos"].includes(c) && a?.by && a.by !== u.p) throw NO();
    return b;
  }
  throw NO();
}
const plano = (x: unknown): x is O => !!x && typeof x === "object" && !Array.isArray(x);
const mezcla = (a: O, b: O): O => { for (const k in b) { if (k === "__proto__") continue; const v = b[k]; if (plano(v) && v.__delete__ === true) delete a[k]; else if (plano(v) && plano(a[k])) mezcla(a[k], v); else a[k] = v; } return a; };
// quien solo rellena ve los documentos que cuelgan de sus listas
const refs = async (u: U) => { if (u.niv < 3 && u.app === "appcc") u.ref = JSON.stringify(await uno("catalogo", "plantillas") || {}); };
async function guarda(u: U, b: O) {
  const { c, id, m } = b;
  if (!COLS.includes(c) || !idOk(id) || !["set", "mez", "del"].includes(m) || (m !== "del" && !plano(b.d))) throw new Er("Datos no válidos.");
  return await sql.begin(async (q: typeof sql) => {
    await q`select pg_advisory_xact_lock(hashtext(${c + "/" + id}::text))`;
    const a = (await q`select d from adelitas.docs where c=${c} and id=${id}`)[0]?.d ?? null;
    if (m === "mez" && !a) throw new Er("No existe", 409, "noexiste");
    const n = pone(u, c, id, a ? structuredClone(a) : null, m === "del" ? null : m === "mez" ? mezcla(structuredClone(a), b.d) : b.d);
    const [r] = await q`insert into adelitas.docs(c,id,d,p) values(${c},${id},${n ? q.json(n) : null},${u.p}) on conflict(c,id) do update set d=excluded.d,p=excluded.p,t=now(),v=nextval('adelitas.v_seq') returning v::text v`;
    await q`insert into adelitas.registro(p,app,c,doc,op) values(${u.p},${u.app},${c},${id},${m})`;
    return { v: +r.v, d: n && ve(u, c, id, n) };
  });
}
async function datos(u: U, desde: number) {
  await refs(u); const f = new Date(Date.now() - 100 * 864e5).toISOString().slice(0, 10), ms = Date.now();
  const L = desde
    ? await sql`select c,id,d,v::text v from adelitas.docs where v>${Math.max(0, desde - 30)} order by v limit 3000`
    : await sql`select c,id,d,v::text v from adelitas.docs where d is not null and (c not in('realizaciones','cola','etiquetas') or (c='realizaciones' and d->'fecha'>=to_jsonb(${f}::text)) or (c='cola' and d->'at'>=to_jsonb(${ms - 2 * 864e5}::bigint)) or (c='etiquetas' and d->>'sit'='activa')) limit 20000`;
  const [w] = await sql`select coalesce(max(v),0)::text v from adelitas.docs`, out: unknown[] = [];
  for (const r of L) { const d = r.d === null ? null : ve(u, r.c, r.id, r.d); if (d || desde) out.push([r.c, r.id, d]); }
  if (!desde || L.some((r: O) => r.c === "catalogo")) out.push(["catalogo", "pines", await pines(u)]);
  return { v: +w.v, docs: out };
}
// quién tiene contraseña, nunca la contraseña
async function pines(u: U) {
  const o: O = {}; for (const r of await sql`select p from adelitas.claves`) if (r.p === u.p || u.niv >= 3) o[r.p] = { pin: { h: "web" } };
  if (u.app === "panel") for (const r of await sql`select p,app,max(t) t,max(exp) e from adelitas.invitaciones group by p,app`) { o[r.p] ??= {}; (o[r.p].env ??= {})[r.app] = +new Date(r.t); }
  return o;
}
async function sesion(p: string, app: string) { const tk = azar(); await sql`delete from adelitas.sesiones where exp<now()`; await sql`insert into adelitas.sesiones(h,p,app,exp) values(${await sha(tk)},${p},${app},now()+${app === "panel" ? "12 hours" : app === "appcc" ? "30 days" : "90 days"}::interval)`; return { tk, p }; }
const claveOk = (k: unknown, niv: number) => {
  const s = String(k ?? ""), min = niv >= 3 ? 8 : 6;
  if (s.length < min || s.length > 72) throw new Er("La contraseña necesita al menos " + min + " caracteres.");
  if (/^(.)\1+$/.test(s) || "01234567890".includes(s) || "09876543210".includes(s) || /^(contrase|password|adelitas|matsebian|qwerty)/i.test(s) && s.length < 12) throw new Er("Esa contraseña es demasiado fácil de adivinar.");
  return s;
};
const ponClave = async (p: string, k: string) => { const s = azar(12), h = await cifra(k, s); await sql`insert into adelitas.claves(p,s,h) values(${p},${s},${h}) on conflict(p) do update set s=excluded.s,h=excluded.h,t=now()`; };
const vale = async (p: string, k: unknown) => { const [r] = await sql`select s,h from adelitas.claves where p=${p}`; return (await cifra(txt(k, 100), r?.s || "nadie")) === r?.h; };
const manda = (u: U, id: string) => { const q = u.cfg.personal?.find((p: O) => p.id === id); if (!q || q.del || !q.act) throw new Er("Esa persona no está activa."); if (id !== u.p && (u.app !== "panel" || !comun(u, q) || (u.niv < 7 && nivDe(u.cfg, q) >= u.niv) || q.prop)) throw NO(); return q; };

const A: Record<string, (b: O, ip: string) => Promise<unknown>> = {
  async entra(b, ip) {
    if (!APPS.includes(b.app)) throw new Er("Datos no válidos.");
    await freno("ip:" + ip, 40);
    const w = nor(txt(b.u, 100)).replace(/\s+/g, "."), cfg = await uno("catalogo", "config") || {}, g: O[] = (cfg.personal || []).filter((p: O) => p.act && !p.del);
    let x = g.filter((p) => nor(usu(p)) === w || (p.email && nor(p.email) === w)); if (!x.length) x = g.filter((p) => pal(p.n) === w); if (x.length > 1) throw new Er("Hay varias personas con ese nombre. Usa nombre.apellido.", 403);
    await freno("u:" + (x[0]?.id || w), 6);
    if (x[0] && !(await sql`select 1 from adelitas.claves where p=${x[0].id}`).length) throw new Er("Esta cuenta todavía no tiene contraseña. Se crea con el enlace de acceso que te han enviado.", 403);
    const ok = await vale(x[0]?.id || "", b.c); if (!x[0] || !ok) throw new Er("Usuario o contraseña incorrectos.", 403);
    const niv = nivDe(cfg, x[0]); if (!cabe(b.app, x[0], niv)) throw new Er(b.app === "panel" ? "En el panel solo entran gerentes, supervisión y dirección." : "Tu cuenta solo usa la app FORMACIÓN.", 403);
    await limpia("u:" + x[0].id); return sesion(x[0].id, b.app);
  },
  async altaver(b, ip) { const v = await inv(b.t, ip); return { usuario: usu(v.x), n: v.x.n, min: nivDe(v.cfg, v.x) >= 3 ? 8 : 6 }; },
  async alta(b, ip) { const v = await inv(b.t, ip), k = claveOk(b.c, nivDe(v.cfg, v.x)); await ponClave(v.p, k); await sql`delete from adelitas.invitaciones where p=${v.p}`; await sql`delete from adelitas.sesiones where p=${v.p}`; return sesion(v.p, v.app); },
  async sal(b) { await sql`delete from adelitas.sesiones where h=${await sha(txt(b.tk, 200))}`; return {}; },
  async datos(b) { const u = await quien(b.tk); return { p: u.p, ...await datos(u, +b.desde || 0) }; },
  async pon(b) { return guarda(await quien(b.tk), b); },
  async busca(b) {
    const u = await quien(b.tk); if (!COLS.includes(b.c) || b.c === "catalogo") throw new Er("Datos no válidos.");
    let w = sql`c=${b.c} and d is not null`;
    for (const [k, o, v] of (b.w || []).slice(0, 5)) { if (!/^\w{1,30}$/.test(k) || !["string", "number"].includes(typeof v)) throw new Er("Datos no válidos."); const j = sql`${JSON.stringify(v)}::text::jsonb`, f = sql`d->${k}`; w = o === "==" ? sql`${w} and ${f}=${j}` : o === ">=" ? sql`${w} and ${f}>=${j}` : o === "<=" ? sql`${w} and ${f}<=${j}` : o === "<" ? sql`${w} and ${f}<${j}` : o === ">" ? sql`${w} and ${f}>${j}` : (() => { throw new Er("Datos no válidos."); })(); }
    return { docs: (await sql`select id,d from adelitas.docs where ${w} order by id limit 3000`).map((r: O) => [r.id, ve(u, b.c, r.id, r.d)]).filter((r: O) => r[1]) };
  },
  async clave(b) {
    const u = await quien(b.tk);
    if (b.id && b.id !== u.p) { const q = manda(u, b.id); await ponClave(b.id, claveOk(b.c, nivDe(u.cfg, q))); await sql`delete from adelitas.sesiones where p=${b.id}`; }
    else { await freno("u:" + u.p, 6); if (!await vale(u.p, b.v)) throw new Er("La contraseña de ahora no es correcta.", 403); await limpia("u:" + u.p); await ponClave(u.p, claveOk(b.c, u.niv)); await sql`delete from adelitas.sesiones where p=${u.p} and h<>${u.h}`; }
    return {};
  },
  async invita(b) {
    const u = await quien(b.tk), q = manda(u, b.id); if (!APPS.includes(b.app)) throw new Er("Datos no válidos."); const n = nivDe(u.cfg, q);
    if (u.app !== "panel" || !cabe(b.app, q, n)) throw new Er("Por su puesto, esa persona no usa esa app.");
    const t = azar(24); await sql`insert into adelitas.invitaciones(h,p,app,exp,por) values(${await sha(t)},${b.id},${b.app},now()+interval '7 days',${u.p})`;
    const [r] = await sql`select 1 from adelitas.claves where p=${b.id}`; return { t: r ? "" : t, usuario: usu(q) };
  },
  async sube(b) {
    const u = await quien(b.tk); if (!/^(image\/(png|jpeg|webp|gif|svg\+xml|heic)|application\/pdf|video\/mp4|text\/(plain|csv)|application\/(vnd\.[\w.-]+|msword))$/.test(txt(b.ct, 100))) throw new Er("Ese tipo de archivo no se puede guardar.");
    const id = azar(16), { data, error } = await cubo.createSignedUploadUrl(id); if (error) throw new Er("No se ha podido subir.", 500); return { id, url: data.signedUrl };
  },
  async urls(b) {
    const u = await quien(b.tk); await refs(u); const out: O = {}, ids = [...new Set((b.ids || []).filter((x: unknown) => /^[0-9a-f]{32}$/.test(String(x))))].slice(0, 60) as string[];
    for (const i of ids) {
      const L = await sql`select c,id,d from adelitas.docs where d::text like ${"%" + i + "%"} limit 5`;
      const plan = L.some((r: O) => r.c === "catalogo" && ["plantillas", "productos"].includes(r.id)) && u.app !== "formacion" || L.some((r: O) => r.c === "catalogo" && r.id === "config" && r.d.perfil?.logo === i);
      if (plan || L.some((r: O) => r.c !== "catalogo" && ve(u, r.c, r.id, r.d))) { const { data } = await cubo.createSignedUrl(i, 3600); if (data) out[i] = data.signedUrl; }
    }
    return { urls: out };
  },
  async contenido(b) {
    const u = await quien(b.tk), n = txt(b.n, 60), h = /^historial\/(base|\d{4}-\d\d)\.js$/.test(n), c = /^cursos\/(index|metodo_adela|lider_(encargado|jefe|gerente))\.html$/.test(n);
    if (!(h && u.app !== "formacion" && u.x.loc?.includes("ibiza") || c && u.app !== "appcc")) throw NO();
    const { data, error } = await cubo.download(n); if (error) throw new Er("No está disponible.", 404); return { x: await data.text() };
  },
  // carga inicial: solo con una llave de un rato, creada a mano en la base
  async carga(b, ip) {
    await freno("k:" + ip, 200); const [k] = await sql`select 1 from adelitas.llaves where h=${await sha(txt(b.k, 200))} and exp>now()`; if (!k) throw NO();
    for (const [c, id, d] of b.docs || []) { if (!COLS.includes(c) || !idOk(id)) throw new Er("Datos no válidos."); await sql`insert into adelitas.docs(c,id,d) values(${c},${id},${sql.json(d)}) on conflict(c,id) do update set d=excluded.d,t=now(),v=nextval('adelitas.v_seq')`; }
    for (const [n, ct, x] of b.files || []) { const { error } = await cubo.upload(n, Uint8Array.from(atob(x), (z) => z.charCodeAt(0)), { contentType: ct, upsert: true }); if (error) throw new Er(n + ": " + error.message, 500); }
    return { ok: 1 };
  },
};
async function inv(t: unknown, ip: string) {
  await freno("v:" + ip, 30); const [v] = await sql`select p,app from adelitas.invitaciones where h=${await sha(txt(t, 200))} and exp>now()`, cfg = await uno("catalogo", "config") || {}, x = v && cfg.personal?.find((p: O) => p.id === v.p && p.act && !p.del);
  if (!x) throw new Er("Este enlace ya se ha usado o ha caducado. Pide otro a tu responsable.", 403); return { p: v.p as string, app: v.app as string, x: x as O, cfg };
}
Deno.serve(async (r) => {
  if (r.method === "OPTIONS") return new Response(null, { headers: CORS });
  const di = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
  try { const b = await r.json(), f = Object.hasOwn(A, b.a) && A[b.a]; if (!f) throw new Er("Petición no válida."); return di(await f(b, (r.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "-")); }
  catch (e) { if (e instanceof Er) return di({ error: e.message, code: e.code }, e.s); console.error(e); return di({ error: "No se ha podido completar." }, 500); }
});
