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
