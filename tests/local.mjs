// Führt einen der Live-Tests ohne Netz gegen den nachgebauten Server aus (fake-supabase.mjs statt Supabase):
//   node tests/local.mjs live-lab.mjs [chromium|webkit] [port]
// Songsuche, Hörproben und YouTube brauchen weiterhin Internet; ohne schlagen nur diese Prüfungen fehl.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
import { startFake } from "./fake-supabase.mjs";

const [file = "live-lab.mjs", engine = "chromium", p = "8076"] = process.argv.slice(2), ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), port = +p, fakePort = port + 1000;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".mp3": "audio/mpeg", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const { handler } = await import("../supabase/functions/bachata-musik/index.ts"), fake = await startFake({ port: fakePort, handler });
// Liefert die App aus und trägt dabei statt Supabase den nachgebauten Server ein
const real = /https:\/\/[a-z0-9]+\.supabase\.co/g;
const site = http.createServer((q, r) => {
  let f = path.join(ROOT, decodeURIComponent(new URL(q.url, "http://x").pathname).replace(/^\/bachata-lab/, "")); if (f.endsWith("/")) f += "index.html";
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  let b = fs.readFileSync(f); if (/\.(html|js)$/.test(f)) b = Buffer.from(b.toString().replace(real, fake.url)); r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); r.end(b);
}).listen(port);
spawn("node", [path.join("tests", file), engine, `http://localhost:${port}/bachata-lab/`], { cwd: ROOT, stdio: "inherit", env: { ...process.env, SUPABASE: fake.url } }).on("exit", (code) => { fake.close(); site.close(); process.exit(code); });
