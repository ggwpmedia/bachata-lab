// Kleiner Supabase-Ersatz für lokale Tests: Login, Tabellen (PostgREST-Teilmenge), Dateispeicher und die Edge Function.
// Alles im Arbeitsspeicher; Zeilen und Dateien sind wie mit Row Level Security nach Konto getrennt.
// Aufruf: node tests/fake-supabase.mjs [port]   oder als Modul: startFake({ port, handler })
import http from "node:http";
import { randomUUID } from "node:crypto";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
const PK = { bachata_songs: ["user_id", "id"], bachata_settings: ["user_id"] };   // sonst: id
const column = (row, spec) => { const [name, path] = spec.includes(":") ? spec.split(":") : [spec, spec]; return [name, path.split(/->>?/).reduce((v, k) => v?.[k], row) ?? null]; };   // "alias:spalte->feld"

export function startFake({ port = 54321, handler = null, log = false } = {}) {
  const users = new Map(), tables = new Map(), files = new Map(), calls = [];
  const table = (n) => { if (!tables.has(n)) tables.set(n, []); return tables.get(n); };
  const tokenFor = (u) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: u.id, email: u.email, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
  const session = (u) => ({ access_token: tokenFor(u), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "r-" + u.id, user: pub(u) });
  const pub = (u) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, app_metadata: {}, user_metadata: {}, created_at: u.created_at });
  const who = (req) => { try { return JSON.parse(Buffer.from((req.headers.authorization || "").split(".")[1], "base64url")).sub || null; } catch { return null; } };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x"), p = url.pathname, chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks), json = () => JSON.parse(raw.toString() || "null");
    const send = (status, body, headers = {}) => { const buf = Buffer.isBuffer(body) ? body : Buffer.from(body === undefined ? "" : JSON.stringify(body)); res.writeHead(status, { "content-type": "application/json", ...CORS, ...headers }); res.end(buf); };
    if (req.method === "OPTIONS") return send(200);
    const uid = who(req); calls.push({ m: req.method, p: p + url.search, uid, size: raw.length });
    if (log) console.log(req.method, p + url.search, raw.length);
    try {
      // ---- Auth
      if (p === "/auth/v1/signup") { const { email, password } = json(); if ([...users.values()].some((u) => u.email === email)) return send(422, { code: 422, msg: "User already registered" }); const u = { id: randomUUID(), email, password, created_at: new Date().toISOString() }; users.set(u.id, u); return send(200, session(u)); }
      if (p === "/auth/v1/token") { const b = json(); const u = b.refresh_token ? users.get(b.refresh_token.slice(2)) : [...users.values()].find((x) => x.email === b.email && x.password === b.password); return u ? send(200, session(u)) : send(400, { error: "invalid_grant", error_description: "Invalid login credentials" }); }
      if (p === "/auth/v1/user") return users.has(uid) ? send(200, pub(users.get(uid))) : send(401, { msg: "invalid" });
      if (p === "/auth/v1/logout") return send(204);
      if (!uid && !p.startsWith("/storage/v1/object/public/")) return send(401, { message: "no auth" });   // unterschriebene Adressen gelten ohne Anmeldung
      // ---- Tabellen
      if (p.startsWith("/rest/v1/")) {
        const name = p.slice(9), all = table(name), pk = PK[name] || ["id"];
        const conds = [...url.searchParams].filter(([k]) => !["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)).map(([k, v]) => { const [op, ...r] = v.split("."), val = r.join("."); return (row) => op === "eq" ? String(row[k]) === val : op === "gte" ? String(row[k]) >= val : op === "in" ? val.slice(1, -1).split(",").map((s) => s.replace(/^"|"$/g, "")).includes(String(row[k])) : op === "is" ? row[k] == null : true; });
        const mine = () => all.filter((r) => r.user_id === uid && conds.every((c) => c(r)));
        if (req.method === "GET") {
          let rows = mine(); const o = url.searchParams.get("order"); if (o) { const [k, d] = o.split("."); rows = [...rows].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (d === "desc" ? -1 : 1)); }
          const sel = url.searchParams.get("select"); if (sel && sel !== "*") rows = rows.map((r) => Object.fromEntries(sel.split(",").map((k) => column(r, k))));
          if ((req.headers.accept || "").includes("vnd.pgrst.object")) return rows.length === 1 ? send(200, rows[0]) : send(406, { code: "PGRST116", message: "no rows", details: "" });
          return send(200, rows);
        }
        if (req.method === "POST") { const b = json(), rows = Array.isArray(b) ? b : [b]; for (const r of rows) { if (r.user_id && r.user_id !== uid) return send(403, { message: "new row violates row-level security policy" }); const row = { user_id: uid, created_at: new Date().toISOString(), ...r, updated_at: new Date().toISOString() }; const i = all.findIndex((x) => x.user_id === uid && pk.every((k) => x[k] === row[k])); if (i >= 0) { if (!(req.headers.prefer || "").includes("merge-duplicates")) return send(409, { message: "duplicate key" }); all[i] = { ...all[i], ...r, updated_at: row.updated_at }; } else all.push(row); } return send(201); }
        if (req.method === "PATCH") { const b = json(), m = mine(); m.forEach((r) => Object.assign(r, b, { updated_at: new Date().toISOString() })); return (req.headers.prefer || "").includes("return=representation") ? send(200, m) : send(204); }
        if (req.method === "DELETE") { const del = new Set(mine()); tables.set(name, all.filter((r) => !del.has(r))); return send(204); }
      }
      // ---- Dateispeicher (nur der eigene Ordner)
      if (p.startsWith("/storage/v1/object/")) {
        const path = decodeURIComponent(p.slice(19)), own = (full) => full.split("/")[1] === uid;
        if (path.startsWith("list/")) {   // Ordner haben wie im Original keine id
          const { prefix } = json(), base = `${path.slice(5)}/${prefix}/`; if (!own(base)) return send(200, []); const names = new Map();
          for (const f of files.keys()) if (f.startsWith(base)) { const [first, ...rest] = f.slice(base.length).split("/"); names.set(first, rest.length ? null : f); } return send(200, [...names].map(([name, id]) => ({ name, id })));
        }
        if (path.startsWith("sign/")) { const f = path.slice(5); return own(f) && files.has(f) ? send(200, { signedURL: `/object/public/${f}?token=t` }) : send(400, { statusCode: "404", error: "not_found", message: "Object not found" }); }
        if (path.startsWith("public/")) { const f = files.get(path.slice(7)), m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || ""); if (!f) return send(404, {}); if (!m) return send(200, f.buf, { "content-type": f.type, "accept-ranges": "bytes" });
          const a = +m[1], b = Math.min(f.buf.length - 1, m[2] ? +m[2] : Infinity); return send(206, f.buf.subarray(a, b + 1), { "content-type": f.type, "accept-ranges": "bytes", "content-range": `bytes ${a}-${b}/${f.buf.length}` }); }
        if (req.method === "DELETE") { for (const pre of json().prefixes) if (own(path + "/" + pre)) files.delete(path + "/" + pre); return send(200, []); }
        if (req.method === "GET") { const f = files.get(path.replace(/^authenticated\//, "")); return f && own(path) ? send(200, f.buf, { "content-type": f.type }) : send(400, { statusCode: "404", error: "not_found", message: "Object not found" }); }
        if (!own(path)) return send(400, { statusCode: "403", error: "Unauthorized", message: "new row violates row-level security policy" });
        // Der Browser schickt multipart/form-data: Dateityp und Bytes herauslösen
        const ct = req.headers["content-type"] || ""; let buf = raw, type = ct;
        if (ct.startsWith("multipart/")) { const f = [...(await new Response(raw, { headers: { "content-type": ct } }).formData()).values()].find((v) => typeof v !== "string"); type = f.type || "application/octet-stream"; buf = Buffer.from(await f.arrayBuffer()); }
        if (files.has(path) && req.headers["x-upsert"] !== "true" && req.method === "POST") return send(400, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
        files.set(path, { buf, type }); return send(200, { Key: path, Id: randomUUID() });
      }
      if (p === "/functions/v1/delete-account") { users.delete(uid); return send(200, { ok: true }); }
      // ---- Edge Function (dieselbe Datei, die auch in Supabase läuft)
      if (p.startsWith("/functions/v1/") && handler) {
        const r = await handler(new Request("http://edge" + p.slice(13) + url.search, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : raw }));
        res.writeHead(r.status, { ...Object.fromEntries(r.headers), ...CORS }); return res.end(Buffer.from(await r.arrayBuffer()));
      }
      send(404, { message: "unbekannt: " + p });
    } catch (e) { console.error("fake-supabase:", e); send(500, { message: e.message }); }
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${port}`, users, tables, files, calls, table, close: () => server.close() })));
}
if (import.meta.url === `file://${process.argv[1]}`) startFake({ port: +process.argv[2] || 54321, log: true }).then((f) => console.log(f.url));
