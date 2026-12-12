// Aplica apariencia guardada antes de pintar (script clásico, síncrono, en <head> antes del CSS). La CSP impide script inline.
(function () {
  var d = document.documentElement, g = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  var p = g('mesa-palette'), b = g('mesa-bg'), a = g('mesa-anim');
  d.dataset.palette = /^(cielo|menta|atardecer|noche)$/.test(p) ? p : 'cielo';
  d.dataset.bg = /^(burbujas|burbujas-plus|burbujas-subida|burbujas-flotantes|olas|ondas|plantas)$/.test(b) ? b : 'burbujas';
  d.dataset.anim = a === 'on' || a === 'off' ? a : (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'off' : 'on');
})();
