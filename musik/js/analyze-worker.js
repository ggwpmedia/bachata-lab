// Analyse in einem eigenen Thread, damit die Seite während der Auswertung bedienbar bleibt (wichtig auf dem Handy).
import { analyze } from "./analyzer.js";
onmessage = e => { try { postMessage({ ok: analyze(e.data.y, undefined, { ...(e.data.opts || {}), onProgress: p => postMessage({ progress: p }) }) }); } catch (err) { postMessage({ err: err?.message || String(err) }); } };
