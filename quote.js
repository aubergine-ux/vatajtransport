// Instant price for one vehicle, New York pickups and deliveries only.
// Every price covers the whole round trip, not just the miles with the vehicle on.
// Upstate trips also get a lower flexible-date price, for when the truck is already going that way.
var Quote = (function () {
  var PRICE = {
    base: 220,       // every job
    loaded: 1.60,    // per mile, pickup to delivery
    empty: 1.42,     // per mile, to the pickup and back home
    large: 50,       // full-size pickup, large SUV or van
    dead: 75,        // does not run
    stuck: 100,      // no keys or wheels that will not turn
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

  // job: { from, to, vehicle, large, runs: "yes" | "no" | "stuck", rush, auction }
  function price(job) {
    if (needsCall(job.from) || needsCall(job.to)) return { call: "place" };
    if (TOO_BIG.test(job.vehicle || "")) return { call: "vehicle" };
    var out = road(HOME, job.from), haul = road(job.from, job.to), back = road(job.to, HOME);
    var empty = out.miles + back.miles, total = empty + haul.miles;
    var sum = PRICE.base + haul.miles * PRICE.loaded + empty * PRICE.empty + out.toll + haul.toll + back.toll;
    if (total > PRICE.dayMiles) sum += PRICE.overnight;
    sum -= Math.max(0, total - PRICE.farFrom) * PRICE.farOff;
    var extra = 0;
    if (job.large || LARGE.test(job.vehicle || "")) extra += PRICE.large;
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
  var zips = null, loading = null, failed = false;

  function load() {
    if (loading) return;
    failed = false;
    loading = fetch("zips.json").then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (z) { zips = z; update(); }).catch(function () { loading = null; failed = true; update(); });
  }
  function show(big, small, more) {
    if (out.textContent === big + small + more) return;
    out.textContent = "";
    [["strong", big], ["span", small], ["span", more]].forEach(function (part) {
      if (!part[1]) return;
      var el = document.createElement(part[0]);
      el.textContent = part[1];
      if (part[1] === more) el.className = "bol-flex";
      out.appendChild(el);
    });
  }
  function dollars(n) { return "$" + n.toLocaleString("en-US"); }

  function result() {
    var a = f.pickup.value.trim().slice(0, 5), b = f.delivery.value.trim().slice(0, 5);
    if (!/^\d{5}$/.test(a) || !/^\d{5}$/.test(b)) return ["Your price", "Enter both ZIP codes to see it."];
    if (failed) return ["Call or text for a price", "The price tool didn’t load. Your details are still filled in below."];
    if (!zips) return ["Working it out", "One moment."];
    var from = Quote.place(zips, a), to = Quote.place(zips, b);
    if (!from || !to) return ["Call or text us", (from ? b : a) + " isn’t a New York ZIP we know. Prices here are for trips inside New York State."];
    if (!f.runs.value) return ["Almost there", "Tell us if the vehicle runs."];
    var today = Quote.iso(new Date()), day = f.date.value, d = day ? new Date(day + "T12:00:00") : null;
    if (d && day < f.date.min) return ["Pick a later date", "The first pickup date is " + nice(f.date.min) + "."];
    if (d && d.getDay() === 0) return ["Pick another day", "We’re closed Sundays."];
    var rush = !!d && (day === today || Quote.holiday(d));
    var q = Quote.price({
      from: from, to: to, vehicle: f.vehicle.value, large: f.size.value === "large",
      runs: f.runs.value, rush: rush, auction: f.auction.checked
    });
    if (q.call) return ["Call or text for a price", q.call === "place" ? "This one needs a quick look at the route first." : "This one needs a quick look at the vehicle first."];
    var trip = from.town + " to " + to.town + ", about " + q.miles + (q.miles === 1 ? " mile" : " miles");
    return [dollars(q.price), trip + ". Tolls included" + (rush ? ", with $50 for a same-day or holiday pickup." : "."), q, trip];
  }
  function nice(day) {
    return new Date(day + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" });
  }

  function update() {
    var r = result();
    var flex = r[2] ? r[2].flex : 0;
    show(r[0], r[1], flex ? "Flexible on the date? From " + dollars(flex) + " when we’re already headed that way. Ask us and we’ll tell you if a trip is coming up." : "");
    out.classList.toggle("has-price", !!r[2]);
    var lines = ["Hi Ruby, I'd like a quote.",
      "Pickup ZIP: " + f.pickup.value.trim(),
      "Delivery ZIP: " + f.delivery.value.trim(),
      "Vehicle: " + f.vehicle.value.trim() + (f.size.value === "large" ? " (large)" : ""),
      "Condition: " + (f.runs.value ? f.runs.options[f.runs.selectedIndex].text : ""),
      "Pickup date: " + (f.date.value ? nice(f.date.value) : "")];
    if (f.auction.checked) lines.push("Picking up from an auction");
    if (r[2]) lines.push("Website estimate: " + r[0]);
    if (flex) lines.push("Flexible date: from " + dollars(flex) + ", if you're headed that way");
    var body = encodeURIComponent(lines.join("\n"));
    // "?&body=" is the form both iOS and Android accept
    text.href = "sms:+19144629633?&body=" + body;
    email.href = "mailto:ruby@ferrislaketransport.com?subject=" + encodeURIComponent("Quote request") + "&body=" + body;
  }

  var today = Quote.iso(new Date());
  f.date.min = today > Quote.OPENS ? today : Quote.OPENS;
  form.addEventListener("focusin", load);
  form.addEventListener("input", function () { load(); update(); });
  form.addEventListener("change", update);
  form.addEventListener("submit", function (e) { e.preventDefault(); });
  update();
  list.hidden = true;
  form.hidden = false;
})();
