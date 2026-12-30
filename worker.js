// Page view counter. Every other request is served from the static files.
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Home page: always https, without www
    const www = url.hostname === "www.ferrislaketransport.com";
    if (url.pathname === "/" && (www || (url.hostname === "ferrislaketransport.com" && url.protocol === "http:"))) {
      return Response.redirect("https://ferrislaketransport.com/" + url.search, 301);
    }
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
