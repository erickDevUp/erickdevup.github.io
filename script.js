(function () {
  'use strict';

  var reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  var art = document.querySelector('.artwrap');
  var canvas = document.getElementById('dust');
  if (!art || !canvas) return;
  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var COUNT = 140;
  var W = 0, H = 0, cx = 0, cy = 0;
  var particles = [], time = 0, last = 0, raf = 0, running = false;

  function makeParticles() {
    particles = [];
    for (var i = 0; i < COUNT; i++) {
      var ratio = 1.6 + Math.random() * 0.4; // disk-like orbit, wider than tall
      // Inner ellipse sits just outside the bright ring; outer reaches the frame edges.
      var minRx = 0.195 * ratio;
      var maxRx = 0.48;
      // Power falloff puts more specks near the hole, fewer toward the edges.
      var falloff = Math.pow(Math.random(), 2.2);
      var rxFrac = minRx + falloff * (maxRx - minRx);
      var bright = Math.random() < 0.18;

      particles.push({
        rxFrac: rxFrac,
        ryFrac: rxFrac / ratio,
        theta: Math.random() * Math.PI * 2,
        omega: (0.03 + 0.06 * (1 - falloff)) * (0.85 + Math.random() * 0.3),
        radius: bright ? 1.2 + Math.random() * 0.8 : 0.5 + Math.random() * 0.6,
        alpha: bright ? 0.75 + Math.random() * 0.23 : 0.12 + Math.random() * 0.33,
        bright: bright,
        twinkleSpeed: 0.5 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2
      });
    }
  }

  function size() {
    var r = art.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width;
    H = r.height;
    cx = W / 2;
    cy = H / 2;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    makeParticles();
  }

  function frame(now) {
    if (!running) return;
    if (!last) last = now;
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fff';

    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      p.theta += p.omega * dt;
      var x = cx + p.rxFrac * W * Math.cos(p.theta);
      var y = cy + p.ryFrac * W * Math.sin(p.theta);
      var twinkle = 0.72 + 0.28 * Math.sin(time * p.twinkleSpeed + p.phase);
      var a = p.alpha * twinkle;

      if (p.bright) {
        ctx.globalAlpha = a * 0.16;
        ctx.beginPath();
        ctx.arc(x, y, p.radius * 3.2, 0, 6.284);
        ctx.fill();
      }
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(x, y, p.radius, 0, 6.284);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  }

  function start() {
    if (running || reduceQuery.matches || W === 0 || H === 0) return;
    running = true;
    last = 0;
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
    start();
  }

  var rt;
  window.addEventListener('resize', function () {
    clearTimeout(rt);
    rt = setTimeout(function () {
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
