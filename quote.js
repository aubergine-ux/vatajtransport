// Instant price for one vehicle, New York pickups and deliveries only.
// Every price covers the whole round trip, not just the miles with the vehicle on.
// Upstate trips also get a lower flexible-date price, for when the truck is already going that way.
var Quote = (function () {
  var PRICE = {
    base: 220,       // every job
    loaded: 1.60,    // per mile, pickup to delivery
    empty: 1.42,     // per mile, to the pickup and back home
    large: 50,       // full-size pickup, large SUV or van
    dead: 75,        // does not run (not offered yet, the form turns these away)
    stuck: 100,      // no keys or wheels that will not turn (not offered yet)
    rush: 50,        // same day or holiday
    auction: 25,     // waiting at an auction yard
    overnight: 160,  // too far to drive there and back in a day
    dayMiles: 480,
    farFrom: 200,    // round trips longer than this get the discount below
    farOff: 0.30,    // off every mile past farFrom
    min: 275
  };
  var OPENS = "2027-01-11"; // first pickup date offered
  var HOME = [41.443, -73.681];

  // Hudson crossings a trailer can use: latitude, longitude, eastbound toll
  var CROSS = [
    [41.07, -73.88, 40], [41.52, -73.99, 16], [41.70, -73.945, 16],
    [41.98, -73.95, 16], [42.22, -73.85, 16], [42.64, -73.75, 0]
  ];
  var SOUND = [40.80, -73.81], NARROWS = [40.605, -74.04], CITY_TOLL = 50, THRUWAY = 0.15;
  var RIVER = [
    [40.6, -74.03], [40.85, -73.95], [41.1, -73.89], [41.3, -73.965], [41.5, -73.99],
    [41.7, -73.945], [41.95, -73.965], [42.2, -73.85], [42.65, -73.745], [42.8, -73.68]
  ];

  function air(a, b) {
    var r = Math.PI / 180;
    var h = Math.pow(Math.sin((b[0] - a[0]) * r / 2), 2) +
      Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.pow(Math.sin((b[1] - a[1]) * r / 2), 2);
    return 7918 * Math.asin(Math.sqrt(h));
  }
  // S: Staten Island. L: Long Island, Queens and Brooklyn. E and W: sides of the Hudson.
  function side(p) {
    if (p.side) return p.side;
    if (p[0] > 42.8) return "W";
    for (var i = 1; i < RIVER.length; i++) {
      var a = RIVER[i - 1], b = RIVER[i];
      if (p[0] <= b[0]) return p[1] < a[1] + (b[1] - a[1]) * (p[0] - a[0]) / (b[0] - a[0]) ? "W" : "E";
    }
    return "W";
  }
  function at(p, s) { return { 0: p[0], 1: p[1], side: s }; }
  function leg(a, b) {
    var s = side(a), t = side(b), next, best;
    if (s === t) return { miles: air(a, b), toll: 0 };
    if (s === "S" || t === "S") {
      next = s === "S" ? leg(at(NARROWS, "L"), b) : leg(a, at(NARROWS, "L"));
      return { miles: air(s === "S" ? a : b, NARROWS) + next.miles, toll: CITY_TOLL + next.toll };
    }
    if (s === "L" || t === "L") {
      next = s === "L" ? leg(at(SOUND, "E"), b) : leg(a, at(SOUND, "E"));
      return { miles: air(s === "L" ? a : b, SOUND) + next.miles, toll: CITY_TOLL + next.toll };
    }
    CROSS.forEach(function (c) {
      var toll = s === "W" ? c[2] : 0, miles = air(a, c) + air(c, b);
      if (!best || miles + toll / 2 < best.miles + best.toll / 2) best = { miles: miles, toll: toll };
    });
    return best;
  }
  function upstate(p) { return p[0] > 42.3 || p[1] < -74.9; }
  function road(a, b) {
    var l = leg(a, b), miles = l.miles * 1.31 + 3;
    return { miles: miles, toll: l.toll + ((upstate(a) || upstate(b)) && miles > 75 ? miles * THRUWAY : 0) };
  }

  function place(zips, zip) {
    var z = zips[zip];
    if (!z) return null;
    var p = { 0: z[0], 1: z[1], zip: zip, town: z[2] };
    if (/^11/.test(zip)) p.side = "L";
    if (/^103/.test(zip)) p.side = "S";
    return p;
  }

  // Trips that need a phone call: Manhattan, and islands reached by ferry
  function needsCall(p) {
    return /^10[0-2]/.test(p.zip) || /^(06390|11964|11965|11770)$/.test(p.zip);
  }

  var LARGE = /\b(f-?[123]50|silverado|sierra|ram|tundra|titan|tahoe|suburban|yukon|escalade|expedition|excursion|sequoia|armada|navigator|qx80|gx ?460|lx ?5[67]0|land cruiser|hummer|cybertruck|sprinter|transit|express|savana|promaster|econoline|e-?[123]50)\b/i;
  var TOO_BIG = /\b(f-?[4-9]50|[45]500(hd)?|box truck|bus|rv|motor ?home|tractor|boat|camper|trailer|dump|forklift|excavator|skid ?steer)\b/i;

  // job: { from, to, vehicle, large, known (size comes from the model list), dually, runs: "yes" | "no" | "stuck", rush, auction }
  function price(job) {
    if (needsCall(job.from) || needsCall(job.to)) return { call: "place" };
    if (TOO_BIG.test(job.vehicle || "")) return { call: "vehicle" };
    if (job.dually) return { call: "dually" }; // can be at the trailer's weight limit
    var out = road(HOME, job.from), haul = road(job.from, job.to), back = road(job.to, HOME);
    var empty = out.miles + back.miles, total = empty + haul.miles;
    var sum = PRICE.base + haul.miles * PRICE.loaded + empty * PRICE.empty + out.toll + haul.toll + back.toll;
    if (total > PRICE.dayMiles) sum += PRICE.overnight;
    sum -= Math.max(0, total - PRICE.farFrom) * PRICE.farOff;
    var extra = 0;
    if (job.large || (!job.known && LARGE.test(job.vehicle || ""))) extra += PRICE.large;
    if (job.runs === "no") extra += PRICE.dead;
    if (job.runs === "stuck") extra += PRICE.stuck;
    if (job.auction) extra += PRICE.auction;
    sum = Math.max(sum + extra, PRICE.min);
    if (job.rush) sum += PRICE.rush;
    // Flexible date: only the miles with the vehicle on, shown when it saves a real amount
    var flex = Math.max(PRICE.base + haul.miles * PRICE.loaded + haul.toll + extra, PRICE.min);
    var show = (upstate(job.from) || upstate(job.to)) && sum - flex >= 75;
    return { price: Math.ceil(sum / 5) * 5, flex: show ? Math.ceil(flex / 5) * 5 : 0, miles: Math.max(1, Math.round(haul.miles)), total: total };
  }

  function nth(year, month, day, n) { // nth weekday of a month; n = -1 for the last
    var d = n > 0 ? new Date(year, month, 1) : new Date(year, month + 1, 0);
    while (d.getDay() !== day) d.setDate(d.getDate() + (n > 0 ? 1 : -1));
    if (n > 1) d.setDate(d.getDate() + 7 * (n - 1));
    return d.getDate();
  }
  function holiday(d) {
    var y = d.getFullYear(), m = d.getMonth(), n = d.getDate();
    return (m === 0 && n === 1) || (m === 6 && n === 4) || (m === 11 && (n === 24 || n === 25 || n === 31)) ||
      (m === 4 && n === nth(y, 4, 1, -1)) || (m === 8 && n === nth(y, 8, 1, 1)) || (m === 10 && n === nth(y, 10, 4, 4));
  }
  function iso(d) {
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  }

  return { price: price, place: place, road: road, holiday: holiday, iso: iso, OPENS: OPENS, HOME: HOME };
})();

if (typeof document !== "undefined") (function () {
  var form = document.getElementById("quote-form");
  var list = document.getElementById("quote-list");
  if (!form || !list) return;
  var f = form.elements;
  var out = document.getElementById("quote-price");
  var text = document.getElementById("send-text");
  var email = document.getElementById("send-email");
  var send = document.getElementById("send-quote");
  var said = document.getElementById("quote-said");
  var details = null, sendId = null, sending = false;
  var zips = null, towns = null, loading = null, failed = false;
  var ALIAS = { "manhattan": "new york", "new york city": "new york", "nyc": "new york", "queens": "jamaica" };

  function load() {
    if (loading) return;
    failed = false;
    loading = fetch("zips.json").then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (z) { index(z); zips = z; update(); }).catch(function () { loading = null; failed = true; update(); });
  }
  // Each town is priced from its most central ZIP
  function index(z) {
    var by = {};
    Object.keys(z).forEach(function (zip) {
      var key = z[zip][2].toLowerCase();
      (by[key] = by[key] || { name: z[zip][2], zips: [] }).zips.push(zip);
    });
    Object.keys(by).forEach(function (key) {
      var t = by[key], la = 0, lo = 0, best = Infinity;
      t.zips.forEach(function (zip) { la += z[zip][0] / t.zips.length; lo += z[zip][1] / t.zips.length; });
      t.zips.forEach(function (zip) {
        var d = Math.pow(z[zip][0] - la, 2) + Math.pow((z[zip][1] - lo) * 0.74, 2);
        if (d < best) { best = d; t.zip = zip; }
      });
    });
    towns = by;
  }
  function townKey(value) {
    var key = value.trim().toLowerCase().replace(/\s*,?\s+(ny|new york)$|,\s*(ny|new york)?$/, "").replace(/\s+/g, " ").replace(/^(mt|st)\.? /, function (m, w) { return w === "mt" ? "mount " : "saint "; });
    return ALIAS[key] || key;
  }
  function find(value) { // ZIP or town name to a place
    var zip = /\b\d{5}\b/.exec(value);
    if (zip) return Quote.place(zips, zip[0]);
    var t = towns.hasOwnProperty(townKey(value)) && towns[townKey(value)];
    return t ? Quote.place(zips, t.zip) : null;
  }
  function matches(value) {
    var v = value.trim();
    if (!zips || v.length < 2) return [];
    if (/^\d+$/.test(v)) {
      return v.length < 3 || v.length > 4 ? [] : Object.keys(zips).filter(function (z) { return z.indexOf(v) === 0; }).sort().slice(0, 6)
        .map(function (z) { return z + " " + zips[z][2]; });
    }
    var key = townKey(v);
    return Object.keys(towns).filter(function (k) { return k.indexOf(key) === 0; }).sort(function (a, b) {
      return (b === key) - (a === key) || towns[b].zips.length - towns[a].zips.length || (a < b ? -1 : 1);
    }).slice(0, 6).map(function (k) { return towns[k].name + ", NY"; });
  }

  // Town suggestions under the pickup and delivery boxes
  function suggest(input) {
    var box = document.getElementById(input.getAttribute("aria-controls")), hits = [], at = -1;
    function draw() {
      box.textContent = "";
      hits.forEach(function (name, i) {
        var li = document.createElement("li");
        li.id = box.id + i;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", i === at);
        li.textContent = name;
        li.addEventListener("click", function () { pick(i); });
        box.appendChild(li);
      });
      box.hidden = !hits.length;
      input.setAttribute("aria-expanded", !!hits.length);
      if (at >= 0) input.setAttribute("aria-activedescendant", box.id + at);
      else input.removeAttribute("aria-activedescendant");
    }
    function close() { hits = []; at = -1; draw(); }
    function pick(i) { input.value = hits[i]; close(); update(); }
    input.addEventListener("input", function () { hits = matches(input.value); at = -1; draw(); });
    input.addEventListener("blur", close);
    box.addEventListener("pointerdown", function (e) { e.preventDefault(); });
    box.addEventListener("mousedown", function (e) { e.preventDefault(); });
    input.addEventListener("keydown", function (e) {
      if (!hits.length) return;
      if (e.key === "ArrowDown") at = (at + 1) % hits.length;
      else if (e.key === "ArrowUp") at = at <= 0 ? hits.length - 1 : at - 1;
      else if (e.key === "Enter") { e.preventDefault(); pick(Math.max(at, 0)); return; }
      else if (e.key === "Escape") { close(); return; }
      else return;
      e.preventDefault();
      draw();
    });
  }

  function show(big, small, more) {
    if (out.textContent === big + small + more) return;
    out.textContent = "";
    [["strong", big], ["span", small], ["span", more, "flex"]].forEach(function (part) {
      if (!part[1]) return;
      var el = document.createElement(part[0]);
      el.textContent = part[1];
      if (part[2]) el.className = part[2];
      out.appendChild(el);
    });
  }
  function dollars(n) { return "$" + n.toLocaleString("en-US"); }
  function nice(day) {
    return new Date(day + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" });
  }
  var OTHER = "Other";
  function options(select, first, names) {
    select.textContent = "";
    select.appendChild(new Option(first, ""));
    names.forEach(function (n) { select.appendChild(new Option(n, n)); });
    select.appendChild(new Option("Other or not listed", OTHER));
  }
  function modelMark() { // *, ^, + or "" for a listed model, null when it isn't one
    var m = f.model.value;
    if (!m || m === OTHER || !CARS[f.make.value]) return null;
    var hit = CARS[f.make.value].split(",").filter(function (x) { return x.replace(/[*^+]$/, "") === m; })[0];
    return hit ? (/[*^+]$/.exec(hit) || [""])[0] : null;
  }
  function fillModels() {
    var make = f.make.value, known = CARS[make];
    f.model.disabled = !known;
    if (known) options(f.model, "Select", known.replace(/[*^+]/g, "").split(","));
    else {
      f.model.textContent = "";
      f.model.appendChild(new Option(make ? "Type it below" : "Pick a make first", ""));
    }
  }
  function isTruck() {
    var mark = modelMark();
    return mark === "*" || mark === "^";
  }
  // Show only the questions that fit the vehicle
  function shape() {
    var typed = f.make.value === OTHER || f.model.value === OTHER;
    document.getElementById("q-other-box").hidden = !typed;
    document.getElementById("q-truck").hidden = !isTruck();
    document.getElementById("q-large-box").hidden = modelMark() !== null;
  }
  function vehicle() {
    var typed = f.make.value === OTHER || f.model.value === OTHER;
    return [f.year.value, f.make.value === OTHER ? "" : f.make.value, typed ? f.other.value.trim() : f.model.value]
      .concat(isTruck() ? [f.cab.value.toLowerCase(), f.bed.value, f.dually.value] : []).filter(Boolean).join(" ");
  }
  function large() {
    var mark = modelMark();
    return mark === null ? f.large.checked : mark === "*" || mark === "+";
  }

  // [heading, small print, price, true if this can't be sent as a request]
  function result() {
    details = null;
    var a = f.pickup.value.trim(), b = f.delivery.value.trim();
    if (!a || !b) return ["Your price", "Enter pickup and delivery to see it."];
    if (f.runs.value !== "yes") return ["Running vehicles only for now", "We can’t take cars that don’t run yet.", null, true];
    if (failed) return ["Call or text for a price", "The price tool didn’t load. You can still send your details below."];
    if (!zips) return ["Working it out", "One moment."];
    var from = find(a), to = find(b);
    if (!from || !to) return ["Pick a New York town or ZIP", "We don’t know “" + (from ? b : a) + "” yet. Going outside New York? Call or text us.", null, true];
    var today = Quote.iso(new Date()), day = f.date.value, d = day ? new Date(day + "T12:00:00") : null;
    if (d && day < f.date.min) return ["Pick a later date", "The first pickup date is " + nice(f.date.min) + ".", null, true];
    if (d && d.getDay() === 0) return ["Pick another day", "We’re closed Sundays.", null, true];
    var rush = !!d && (day === today || Quote.holiday(d));
    details = {
      fromTown: from.town, toTown: to.town, fromZip: from.zip, toZip: to.zip, rush: rush,
      large: large(), known: modelMark() !== null, dually: isTruck() && !!f.dually.value
    };
    var q = Quote.price({
      from: from, to: to, vehicle: vehicle(), large: large(), known: modelMark() !== null, dually: isTruck() && !!f.dually.value,
      runs: f.runs.value, rush: rush, auction: f.auction.checked
    });
    if (q.call) return ["Call or text for a price", q.call === "place" ? "This one needs a quick look at the route first." : q.call === "dually" ? "Duallys are wide and heavy, so we check the exact truck first." : "This one needs a quick look at the vehicle first."];
    var trip = from.town + " to " + to.town + ", about " + q.miles + (q.miles === 1 ? " mile" : " miles");
    return [dollars(q.price), trip + ". Tolls included" + (rush ? ", with $50 for a same-day or holiday pickup." : "."), q];
  }

  function update() {
    shape();
    var r = result(), flex = r[2] ? r[2].flex : 0;
    show(r[0], r[1], flex ? "Flexible on the date? From " + dollars(flex) + " when we’re already headed that way." : "");
    out.classList.toggle("has-price", !!r[2]);
    var runs = form.querySelector("[name=runs]:checked");
    var lines = ["Hi Ruby, I'd like a quote.",
      "Pickup: " + f.pickup.value.trim(),
      "Delivery: " + f.delivery.value.trim(),
      "Vehicle: " + vehicle() + (modelMark() === null && f.large.checked ? " (large)" : ""),
      "Condition: " + runs.parentNode.textContent.trim(),
      "Pickup date: " + (f.date.value ? nice(f.date.value) : "")];
    if (f.auction.checked) lines.push("Picking up from an auction");
    if (r[2]) lines.push("Website estimate: " + r[0]);
    if (flex) lines.push("Flexible date: from " + dollars(flex) + ", if you're headed that way");
    var body = encodeURIComponent(lines.join("\n"));
    // "?&body=" is the form both iOS and Android accept
    text.href = "sms:+19144629633?&body=" + body;
    email.href = "mailto:ruby@ferrislaketransport.com?subject=" + encodeURIComponent("Quote request") + "&body=" + body;
  }

  // Send the request to Truck Desk
  function tell(message, bad) {
    said.textContent = message;
    said.classList.toggle("bad", !!bad);
    said.hidden = !message;
  }
  function newId() {
    var n = crypto.getRandomValues(new Uint32Array(4));
    return Array.prototype.map.call(n, function (x) { return ("0000000" + x.toString(16)).slice(-8); }).join("");
  }
  function missing() { // first thing still needed: [message, field to go to]
    var typed = f.make.value === OTHER || f.model.value === OTHER;
    if (!f.pickup.value.trim()) return ["Add the pickup town or ZIP first.", f.pickup];
    if (!f.delivery.value.trim()) return ["Add the delivery town or ZIP first.", f.delivery];
    if (!f.make.value) return ["Pick the make first.", f.make];
    if (typed ? !f.other.value.trim() : !f.model.value) return typed ? ["Type the make and model first.", f.other] : ["Pick the model first.", f.model];
    var digits = f.phone.value.replace(/\D/g, "").length;
    if (!f.who.value.trim()) return ["Add your name first.", f.who];
    if (digits < 10 || digits > 15) return ["Add your phone number with the area code, so we can reach you.", f.phone];
    return null;
  }
  function submit(e) {
    e.preventDefault();
    if (sending) return;
    var need = missing();
    if (need) { tell(need[0], true); need[1].focus(); return; }
    if (!zips && !failed) { load(); tell("Still working out the price. Try again in a moment.", true); return; }
    var r = result();
    if (r[3]) { tell(r[0] + ". " + r[1], true); return; }
    var body = {
      id: sendId = sendId || newId(), name: f.who.value.trim(), phone: f.phone.value.trim(), website: f.website.value,
      from: f.pickup.value.trim(), to: f.delivery.value.trim(), vehicle: vehicle(), date: f.date.value,
      auction: f.auction.checked, price: r[2] ? r[2].price : null, flex: r[2] ? r[2].flex : null
    };
    for (var k in details) body[k] = details[k];
    sending = send.disabled = true;
    tell("Sending…");
    fetch("/api/quotes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(function (res) {
      if (!res.ok) throw new Error(res.status);
      tell("Request sent. We’ll call or text you at " + body.phone + ".");
      send.textContent = "Sent";
      sending = false; // the button stays off until something changes
    }).catch(function () {
      sending = send.disabled = false;
      tell("That didn’t go through. Please use the text or email button below, or call (914) 462-9633.", true);
    });
  }
  function changed() { // edited since the last try, so it counts as a new request
    if (sending) return;
    sendId = null;
    send.disabled = false;
    send.textContent = "Send request";
    tell("");
  }

  var now = new Date(), today = Quote.iso(now);
  for (var y = now.getFullYear() + 1; y >= 1950; y--) f.year.appendChild(new Option(y, y));
  options(f.make, "Select", Object.keys(CARS));
  f.make.addEventListener("change", fillModels);
  f.date.min = today > Quote.OPENS ? today : Quote.OPENS;
  suggest(f.pickup);
  suggest(f.delivery);
  form.addEventListener("focusin", load);
  form.addEventListener("input", function () { load(); update(); });
  form.addEventListener("change", update); // after fillModels, which runs on the select itself
  form.addEventListener("input", changed);
  form.addEventListener("submit", submit);
  update();
  list.hidden = true;
  form.hidden = false;
})();
