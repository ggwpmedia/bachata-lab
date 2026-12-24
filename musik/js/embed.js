// Bindet die Musik-App in eine andere Seite ein (Bachata Lab): dieselbe Oberfläche wie index.html, aber in einem Shadow DOM, damit sich
// die Stile beider Apps nicht in die Quere kommen. Farben und Schriften erbt sie über die CSS-Variablen der umgebenden Seite.
import { host } from "./host.js";
import { accountServices } from "./account.js";

// el: leeres Element; account: { sb, url, key, user } (Supabase); hooks: visible/onView/onPlay wie in host.js. Ergebnis: Steuerung (controls in app.js).
export async function mountMusic(el, account, hooks) {
  const base = new URL("../", import.meta.url).href, r = await fetch(base + "index.html", { cache: "no-cache" }); if (!r.ok) throw new Error(`Seite nicht erreichbar (${r.status})`);
  const doc = new DOMParser().parseFromString(await r.text(), "text/html"), app = document.createElement("div");
  app.id = "app"; app.className = "in"; app.append(...doc.getElementById("app").childNodes);
  const root = el.shadowRoot || el.attachShadow({ mode: "open" }); root.replaceChildren(doc.querySelector("style"), app);
  Object.assign(host, { root, base, space: `bachatalab.musik.${account.user.id}.` }, accountServices(account), hooks);
  return (await import("./app.js")).controls;
}
