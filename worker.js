// Page view counter, and the inbox that holds quote requests until Truck Desk collects them.
// Every other request is served from the static files.
import { DurableObject } from "cloudflare:workers";

export class ViewCounter extends DurableObject {
  async read() {
    return (await this.ctx.storage.get("views")) ?? 0;
  }
  async add() {
    const views = (await this.read()) + 1;
    await this.ctx.storage.put("views", views);
    return views;
  }
}

// Every request is also emailed, as a backup that doesn't depend on Truck Desk
const MAIL_TO = "ruby@ferrislaketransport.com", MAIL_FROM = "quotes@quotes.ferrislaketransport.com";
const KEEP_TRYING = 3 * 24 * 3600000;
function sendMail(env, q) {
  const from = q.fromTown || q.from, to = q.toTown || q.to;
  const extras = [q.rush && "Same day or holiday", q.auction && "Auction pickup", q.dually && "Dually", q.large && "Large vehicle"].filter(Boolean);
  const text = [
    "New quote request from ferrislaketransport.com", "",
    "Name: " + q.name, "Phone: " + q.phone,
    "Pickup: " + from + (q.fromZip ? " " + q.fromZip : ""), "Delivery: " + to + (q.toZip ? " " + q.toZip : ""),
    "Vehicle: " + q.vehicle, "Pickup date: " + (q.date || "Not given"),
    ...(extras.length ? ["Also: " + extras.join(", ")] : []),
    "Price shown: " + (q.price ? "$" + q.price : "None"), ...(q.flex ? ["Flexible date: from $" + q.flex] : [])
  ].join("\n");
  return env.EMAIL.send({
    to: MAIL_TO, from: { email: MAIL_FROM, name: "Ferris Lake quotes" },
    subject: ("Quote request: " + q.vehicle + ", " + from + " to " + to).slice(0, 200), text
  });
}

// Quote requests wait here ("q:"), and are deleted once Truck Desk confirms it saved them.
// Emails still to send wait separately ("m:"), and are retried until they go out.
const MOST_WAITING = 300, PER_HOUR = 6;
export class QuoteInbox extends DurableObject {
  recent = new Map(); // address -> times, in memory only, to slow down spam

  async add(quote, ip) {
    const key = "q:" + quote.id;
    if (await this.ctx.storage.get(key)) return "ok"; // the same request sent twice
    const now = Date.now();
    for (const [who, times] of this.recent) {
      const left = times.filter((t) => now - t < 3600000);
      if (left.length) this.recent.set(who, left);
      else this.recent.delete(who);
    }
    const mine = this.recent.get(ip) ?? [];
    if (mine.length >= PER_HOUR) return "slow";
    const room = async (prefix) => (await this.ctx.storage.list({ prefix, limit: MOST_WAITING })).size < MOST_WAITING;
    const save = {};
    if (await room("q:")) save[key] = { ...quote, at: now };
    if (await room("m:")) save["m:" + quote.id] = { ...quote, at: now };
    if (!Object.keys(save).length) return "full";
    await this.ctx.storage.put(save);
    await this.ctx.storage.setAlarm(now);
    this.recent.set(ip, [...mine, now]);
    return "ok";
  }
  async alarm() {
    let left = false;
    for (const [key, quote] of await this.ctx.storage.list({ prefix: "m:" })) {
      try {
        await sendMail(this.env, quote);
        await this.ctx.storage.delete(key);
      } catch (e) {
        console.error("Quote email not sent:", e.code ?? e.name, e.message);
        if (Date.now() - quote.at > KEEP_TRYING) await this.ctx.storage.delete(key);
        else left = true;
      }
    }
    // A new request may have set an earlier alarm in the meantime; leave that one alone
    if (left && (await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 10 * 60000);
  }
  async waiting() {
    const all = await this.ctx.storage.list({ prefix: "q:" });
    return [...all.values()].sort((a, b) => a.at - b.at).slice(0, 50);
  }
  async remove(ids) {
    await this.ctx.storage.delete(ids.map((id) => "q:" + id));
  }
}

const ID = /^[\w-]{8,64}$/;
const line = (v, most) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, most) : "");
const zip = (v) => (/^\d{5}$/.test(v) ? v : "");
const money = (v) => (Number.isFinite(v) && v > 0 && v < 100000 ? Math.round(v) : null);

// Keep only the fields we know, at sensible lengths. Returns null if something needed is missing.
function readQuote(d) {
  if (!d || typeof d !== "object" || !ID.test(d.id)) return null;
  const q = {
    id: d.id, name: line(d.name, 80), phone: line(d.phone, 30),
    from: line(d.from, 60), to: line(d.to, 60), fromTown: line(d.fromTown, 60), toTown: line(d.toTown, 60),
    fromZip: zip(d.fromZip), toZip: zip(d.toZip), vehicle: line(d.vehicle, 120),
    date: /^\d{4}-\d\d-\d\d$/.test(d.date) ? d.date : "",
    large: d.large === true, known: d.known === true, dually: d.dually === true, rush: d.rush === true, auction: d.auction === true,
    price: money(d.price), flex: money(d.flex)
  };
  const digits = q.phone.replace(/\D/g, "").length;
  return q.name && q.from && q.to && q.vehicle && digits >= 10 && digits <= 15 ? q : null;
}

async function hasKey(request, env) {
  const hash = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const a = await hash(request.headers.get("Authorization") ?? ""), b = await hash("Bearer " + env.DESK_KEY);
  return a.every((n, i) => n === b[i]);
}

async function quotes(request, env, url) {
  const headers = { "Cache-Control": "no-store" };
  const say = (status, body) => Response.json(body, { status, headers });
  const inbox = env.QUOTES.get(env.QUOTES.idFromName("inbox"));

  if (url.pathname === "/api/quotes" && request.method === "POST") {
    if (request.headers.get("Origin") !== url.origin) return say(403, { error: "origin" });
    const text = await request.text();
    if (text.length > 4000) return say(413, { error: "size" });
    let data;
    try { data = JSON.parse(text); } catch { return say(400, { error: "bad" }); }
    if (data?.website) return say(200, { ok: true }); // a hidden box only bots fill in
    const quote = readQuote(data);
    if (!quote) return say(400, { error: "bad" });
    let done;
    try {
      done = await inbox.add(quote, request.headers.get("CF-Connecting-IP") ?? "unknown");
    } catch (e) { // the inbox itself is down, so email it straight away
      console.error("Quote inbox failed:", e.message);
      try { await sendMail(env, quote); done = "ok"; } catch { done = "down"; }
    }
    return done === "ok" ? say(200, { ok: true }) : say(done === "slow" ? 429 : 503, { error: done });
  }

  // Everything below is for Truck Desk only
  if (!env.DESK_KEY) return say(503, { error: "off" });
  if (!(await hasKey(request, env))) return say(401, { error: "key" });
  if (url.pathname === "/api/quotes" && request.method === "GET") return say(200, { quotes: await inbox.waiting() });
  if (url.pathname === "/api/quotes/received" && request.method === "POST") {
    let ids;
    try { ids = (await request.json()).ids; } catch {}
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || !ids.every((id) => ID.test(id))) return say(400, { error: "bad" });
    await inbox.remove(ids);
    return say(200, { ok: true });
  }
  return say(404, { error: "none" });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Home page: always https, without www
    const www = url.hostname === "www.ferrislaketransport.com";
    if (url.pathname === "/" && (www || (url.hostname === "ferrislaketransport.com" && url.protocol === "http:"))) {
      return Response.redirect("https://ferrislaketransport.com/" + url.search, 301);
    }
    if (url.pathname === "/api/quotes" || url.pathname === "/api/quotes/received") return quotes(request, env, url);
    if (url.pathname !== "/api/views") return env.ASSETS.fetch(request);

    const counter = env.VIEWS.get(env.VIEWS.idFromName("site"));
    const headers = { "Cache-Control": "no-store" };
    if (request.method === "GET") {
      return Response.json({ views: await counter.read() }, { headers });
    }
    if (request.method === "POST") {
      // Only count views sent by the site's own pages
      if (request.headers.get("Origin") !== url.origin) {
        return new Response("Forbidden", { status: 403, headers });
      }
      return Response.json({ views: await counter.add() }, { headers });
    }
    return new Response("Method not allowed", { status: 405, headers: { ...headers, Allow: "GET, POST" } });
  }
};
