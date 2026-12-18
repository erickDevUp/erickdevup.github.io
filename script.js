(function () {
  'use strict';

  var reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  var art = document.querySelector('.artwrap');
  var canvas = document.getElementById('dust');
  if (!art || !canvas) return;
  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var W = 0, H = 0, dust = [], t = 0, raf = 0, running = false;

  function size() {
    var r = art.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width;
    H = r.height;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dust = Array.from({ length: 70 }, function () {
      return {
        x: Math.random() * W,
        y: Math.random() * H,
        vx: (Math.random() - 0.5) * 0.14,
        vy: -0.05 - Math.random() * 0.12,
        r: 0.6 + Math.random() * 1.5,
        a: 0.15 + Math.random() * 0.45
      };
    });
  }

  function frame() {
    if (!running) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#8b5cf6';
    t += 0.016;
    for (var i = 0; i < dust.length; i++) {
      var p = dust[i];
      p.x += p.vx + Math.sin(t + p.y * 0.01) * 0.05;
      p.y += p.vy;
      if (p.y < -6) { p.y = H + 6; p.x = Math.random() * W; }
      if (p.x < -6) p.x = W + 6;
      if (p.x > W + 6) p.x = -6;
      ctx.globalAlpha = p.a * (0.55 + 0.45 * Math.sin(t * 1.2 + p.x * 0.03));
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, 6.284);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  }

  function start() {
    if (running || reduceQuery.matches || W === 0 || H === 0) return;
    running = true;
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    ctx.clearRect(0, 0, W, H);
  }

  function applyMotion() {
    if (reduceQuery.matches) {
      stop();
      return;
    }
    if (W === 0 || H === 0) size();
    start();
  }

  var rt;
  window.addEventListener('resize', function () {
    clearTimeout(rt);
    rt = setTimeout(function () {
      if (reduceQuery.matches) return;
      size();
    }, 180);
  });

  if (reduceQuery.addEventListener) {
    reduceQuery.addEventListener('change', applyMotion);
  } else if (reduceQuery.addListener) {
    reduceQuery.addListener(applyMotion);
  }

  size();
  applyMotion();
})();
