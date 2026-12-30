// Footer year
document.getElementById("year").textContent = new Date().getFullYear();

// Ease sections in as they scroll into view
if ("IntersectionObserver" in window) {
  document.documentElement.classList.add("js");
  var seen = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add("in");
        seen.unobserve(entry.target);
      }
    });
  }, { rootMargin: "0px 0px -10% 0px" });
  document.querySelectorAll(".band > .wrap").forEach(function (el) {
    el.classList.add("reveal");
    seen.observe(el);
  });
}

// Quote details: swap the checklist for fields that fill in a text or email
(function () {
  var form = document.getElementById("quote-form");
  var list = document.getElementById("quote-list");
  if (!form || !list) return;
  var text = document.getElementById("send-text");
  var email = document.getElementById("send-email");
  var fields = [
    ["Pickup ZIP", "pickup"],
    ["Delivery ZIP", "delivery"],
    ["Vehicle", "vehicle"],
    ["Running", "runs"],
    ["Pickup date", "date"]
  ];
  function update() {
    var lines = ["Hi Ruby, I'd like a quote."];
    fields.forEach(function (f) {
      lines.push(f[0] + ": " + form.elements[f[1]].value.trim());
    });
    var body = encodeURIComponent(lines.join("\n"));
    // "?&body=" is the form both iOS and Android accept
    text.href = "sms:+19144629633?&body=" + body;
    email.href = "mailto:ruby@ferrislaketransport.com?subject=" + encodeURIComponent("Quote request") + "&body=" + body;
  }
  form.addEventListener("input", update);
  form.addEventListener("submit", function (e) { e.preventDefault(); });
  update();
  list.hidden = true;
  form.hidden = false;
})();

// View counter in the footer. Counts once per browser session; stays hidden if the count can't be loaded.
(function () {
  var el = document.getElementById("views");
  if (!el || !window.fetch) return;
  var counted = false;
  try { counted = sessionStorage.getItem("counted") === "1"; } catch (e) {}
  fetch("/api/views", { method: counted ? "GET" : "POST" })
    .then(function (res) {
      if (!res.ok) throw new Error(res.status);
      return res.json();
    })
    .then(function (data) {
      try { sessionStorage.setItem("counted", "1"); } catch (e) {}
      el.textContent = " · " + data.views.toLocaleString("en-US") + (data.views === 1 ? " view" : " views");
      el.hidden = false;
    })
    .catch(function () {});
})();
