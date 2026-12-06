/* ===== مرحة العيد — صاروخ بيطير من زر "أضف للسلة" لعند السلة ===== */
(function () {
  if (window.__mzRocket) return; window.__mzRocket = true;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var ROCKET = '<svg viewBox="0 0 64 64" width="40" height="40"><defs><linearGradient id="mzg" x1="0" x2="1"><stop offset="0" stop-color="#FFF1B8"/><stop offset=".5" stop-color="#F2C24E"/><stop offset="1" stop-color="#C99416"/></linearGradient></defs>'
    + '<path d="M32 4c9 7 13 17 13 28l-4 10H23l-4-10C19 21 23 11 32 4z" fill="url(#mzg)" stroke="#1F5234" stroke-width="2.5"/>'
    + '<circle cx="32" cy="24" r="5.5" fill="#1F5234"/><circle cx="32" cy="24" r="2.5" fill="#E0A218"/>'
    + '<path d="M19 32l-8 12 10-2zM45 32l8 12-10-2z" fill="#1F5234"/>'
    + '<path d="M26 44h12l-2 8h-8z" fill="#1F5234"/><path d="M28 52c1 5 3 8 4 10 1-2 3-5 4-10z" fill="#FF8A2B"><animate attributeName="d" dur=".18s" repeatCount="indefinite" values="M28 52c1 5 3 8 4 10 1-2 3-5 4-10z;M28 52c1 4 3 6 4 7 1-1 3-3 4-7z;M28 52c1 5 3 8 4 10 1-2 3-5 4-10z"/></path></svg>';
  function isAddToCart(el) {
    var b = el && el.closest && el.closest('button,a,[role="button"]');
    if (!b) return null;
    var t = (b.innerText || b.getAttribute('aria-label') || '').trim();
    if (/أضف للسلة|اضف للسلة|إضافة للسلة|أضف إلى السلة|Add to cart/i.test(t)) return b;
    if (b.matches('[data-add-to-cart],[name="add-to-cart"],.add-to-cart,.btn-add-to-cart')) return b;
    return null;
  }
  function cartTarget() {
    var c = document.querySelector('header a[href*="/cart"], header [href*="cart"], header [aria-label*="سلة"], header [aria-label*="cart" i], [data-cart-icon]');
    return c || document.querySelector('a[href*="/cart"]');
  }
  function spark(x, y) {
    var s = document.createElement('div');
    s.style.cssText = 'position:fixed;left:' + x + 'px;top:' + y + 'px;width:7px;height:7px;border-radius:50%;pointer-events:none;z-index:2147483646;background:' + (Math.random() > .5 ? '#F6D365' : '#FF8A2B') + ';box-shadow:0 0 10px #F6D365';
    document.body.appendChild(s);
    var dx = (Math.random() - .5) * 30, dy = 10 + Math.random() * 20;
    s.animate([{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(.2)', opacity: 0 }], { duration: 600, easing: 'ease-out' }).onfinish = function () { s.remove(); };
  }
  function burst(x, y) {
    for (var i = 0; i < 14; i++) {
      var p = document.createElement('div'), a = (i / 14) * Math.PI * 2, r = 30 + Math.random() * 22;
      p.style.cssText = 'position:fixed;left:' + x + 'px;top:' + y + 'px;width:6px;height:6px;border-radius:50%;pointer-events:none;z-index:2147483646;background:' + ['#F6D365', '#E0A218', '#FFFFFF', '#2C6B45'][i % 4];
      document.body.appendChild(p);
      p.animate([{ transform: 'translate(0,0)', opacity: 1 }, { transform: 'translate(' + Math.cos(a) * r + 'px,' + Math.sin(a) * r + 'px)', opacity: 0 }], { duration: 650, easing: 'cubic-bezier(.2,.8,.3,1)' }).onfinish = (function (el) { return function () { el.remove(); }; })(p);
    }
  }
  function fly(btn) {
    var cart = cartTarget(); if (!cart) return;
    var a = btn.getBoundingClientRect(), b = cart.getBoundingClientRect();
    var x0 = a.left + a.width / 2, y0 = a.top + a.height / 2, x1 = b.left + b.width / 2, y1 = b.top + b.height / 2;
    var cx = (x0 + x1) / 2 + (x1 > x0 ? -120 : 120), cy = Math.min(y0, y1) - 160; // منحنى لفوق
    var r = document.createElement('div');
    r.innerHTML = ROCKET;
    r.style.cssText = 'position:fixed;left:0;top:0;width:40px;height:40px;margin:-20px 0 0 -20px;pointer-events:none;z-index:2147483647;filter:drop-shadow(0 4px 8px rgba(0,0,0,.3))';
    document.body.appendChild(r);
    var start = null, D = 900, last = 0;
    function step(ts) {
      if (!start) start = ts;
      var t = Math.min(1, (ts - start) / D), e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      var x = (1 - e) * (1 - e) * x0 + 2 * (1 - e) * e * cx + e * e * x1;
      var y = (1 - e) * (1 - e) * y0 + 2 * (1 - e) * e * cy + e * e * y1;
      var dx = 2 * (1 - e) * (cx - x0) + 2 * e * (x1 - cx), dy = 2 * (1 - e) * (cy - y0) + 2 * e * (y1 - cy);
      var ang = Math.atan2(dy, dx) * 180 / Math.PI + 90, sc = 1 - .35 * e;
      r.style.transform = 'translate(' + x + 'px,' + y + 'px) rotate(' + ang + 'deg) scale(' + sc + ')';
      if (ts - last > 35) { spark(x, y); last = ts; }
      if (t < 1) requestAnimationFrame(step);
      else { r.remove(); burst(x1, y1); cart.classList.remove('mz-cart-bump'); void cart.offsetWidth; cart.classList.add('mz-cart-bump'); }
    }
    requestAnimationFrame(step);
  }
  document.addEventListener('click', function (ev) {
    if (reduce) return;
    var b = isAddToCart(ev.target);
    if (b && !b.disabled) fly(b);
  }, true);
})();
