// Runs in <head> before the first paint (a blocking same-origin script, so the CSP needs no 'unsafe-inline'): applies the
// saved theme so a light-theme user never sees a dark flash, and sets the browser's theme-color to match.
// Keep in step with src/shared/theme.ts (key "hub-theme", values dark | light | system, colours THEME_COLORS).
(function () {
  var t = "dark";
  try {
    var v = localStorage.getItem("hub-theme");
    if (v === "light" || v === "dark" || v === "system") t = v;
  } catch {
    /* private window */
  }
  var light =
    t === "light" || (t === "system" && !!window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches);
  var root = document.documentElement;
  if (light) root.setAttribute("data-theme", "light");
  else root.removeAttribute("data-theme");
  var m = document.querySelector('meta[name="theme-color"]');
  if (!m) {
    m = document.createElement("meta");
    m.setAttribute("name", "theme-color");
    document.head.appendChild(m);
  }
  m.setAttribute("content", light ? "#f3f5f4" : "#0b1215");
})();
