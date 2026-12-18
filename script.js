(function () {
  'use strict';

  var reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  var artImg = document.querySelector('.artwrap img');
  var canvas = document.getElementById('dust');
  if (!artImg || !canvas) return;
  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var HALO_ASPECT = 1.8; // elliptical halo, wider than tall like the disk
  var W = 0, H = 0;
  var halo = [], field = [];
  var time = 0, last = 0, raf = 0, running = false;

  var DUST_TYPES = {
    small: { rMin: 0.35, rMax: 0.85, aMin: 0.16, aMax: 0.48, glow: 0 },
    medium: { rMin: 1.0, rMax: 1.3, aMin: 0.55, aMax: 0.78, glow: 0 },
    bright: { rMin: 1.4, rMax: 2.0, aMin: 0.82, aMax: 0.98, glow: 0.16 }
  };

  // Per 10 particles: 8 small, 1 medium, 1 bright.
  function typeFor(i) {
    var m = i % 10;
    if (m === 8) return 'medium';
    if (m === 9) return 'bright';
    return 'small';
  }

  function makeParticle(i, extra) {
    var type = typeFor(i);
    var t = DUST_TYPES[type];
    var p = extra;
    p.type = type;
    p.radius = t.rMin + Math.pow(Math.random(), 1.5) * (t.rMax - t.rMin);
    p.alpha = t.aMin + Math.random() * (t.aMax - t.aMin);
    p.glow = t.glow;
    p.twinkleSpeed = 0.5 + Math.random() * 1.4;
    p.phase = Math.random() * Math.PI * 2;
    return p;
  }

  function holeCenter() {
    var r = artImg.getBoundingClientRect();
    return {
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      ring: r.width * 0.195
    };
  }

  function maxEllipticalRadius(cx, cy) {
    var corners = [[0, 0], [W, 0], [0, H], [W, H]];
    var max = 0;
    for (var i = 0; i < corners.length; i++) {
      var dx = (corners[i][0] - cx) / HALO_ASPECT;
      var dy = corners[i][1] - cy;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d > max) max = d;
    }
    return max;
  }

  function makeParticles() {
    var hole = holeCenter();
    var rMin = Math.max(hole.ring * 1.02, 36);
    var rMax = Math.max(maxEllipticalRadius(hole.x, hole.y) * 1.12, rMin + 300);

    // More particles on larger viewports, always a multiple of 10.
    var total = Math.round((W * H) / 1000 / 10) * 10;
    total = Math.max(300, Math.min(2000, total));
    var haloCount = Math.round((total * 0.85) / 10) * 10;
    var fieldCount = total - haloCount;

    // Decaying radial density: most halo dust hugs the bright ring.
    var scale = Math.max(hole.ring * 0.9, 0.06 * Math.min(W, H));
    var span = 1 - Math.exp(-(rMax - rMin) / scale);

    halo = [];
    field = [];

    for (var i = 0; i < haloCount; i++) {
      var r = rMin - scale * Math.log(1 - Math.random() * span);
      // A small fraction drifts outward from the ring like radiation.
      var out = Math.random() < 0.18 ? 0.8 + Math.random() * 2.2 : 0;
      halo.push(makeParticle(i, {
        r: r,
        theta: Math.random() * Math.PI * 2,
        // Inner particles orbit a bit faster than outer ones.
        omega: (0.02 + 0.075 * (rMin / r)) * (0.85 + Math.random() * 0.3),
        out: out,
        outCap: out ? rMin + scale * 3.2 : 0,
        rReset: rMin * (0.98 + Math.random() * 0.12)
      }));
    }

    for (var j = 0; j < fieldCount; j++) {
      field.push(makeParticle(j, {
        x: Math.random() * W,
        y: Math.random() * H,
        vx: (Math.random() - 0.5) * 0.5,
        vy: (Math.random() - 0.5) * 0.5,
        bobSpeed: 0.15 + Math.random() * 0.35,
        bob: 1.5 + Math.random() * 3
      }));
    }
  }

  function size() {
    var r = canvas.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width;
    H = r.height;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    makeParticles();
  }

  function drawParticle(p, x, y) {
    var twinkle = 0.72 + 0.28 * Math.sin(time * p.twinkleSpeed + p.phase);
    var a = p.alpha * twinkle;

    if (p.glow) {
      ctx.globalAlpha = a * p.glow;
      ctx.beginPath();
      ctx.arc(x, y, p.radius * 3.2, 0, 6.284);
      ctx.fill();
    }
    ctx.globalAlpha = a;
    ctx.beginPath();
    ctx.arc(x, y, p.radius, 0, 6.284);
    ctx.fill();
  }

  function frame(now) {
    if (!running) return;
    if (!last) last = now;
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;

    var hole = holeCenter();
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fff';

    for (var i = 0; i < field.length; i++) {
      var f = field[i];
      f.x += (f.vx + Math.cos(time * f.bobSpeed + f.phase) * 0.12) * dt;
      f.y += (f.vy + Math.sin(time * f.bobSpeed + f.phase) * f.bob * 0.08) * dt;
      if (f.x < -4) f.x = W + 4;
      else if (f.x > W + 4) f.x = -4;
      if (f.y < -4) f.y = H + 4;
      else if (f.y > H + 4) f.y = -4;
      drawParticle(f, f.x, f.y);
    }

    for (var j = 0; j < halo.length; j++) {
      var p = halo[j];
      p.theta += p.omega * dt;
      if (p.out) {
        p.r += p.out * dt;
        if (p.r > p.outCap) p.r = p.rReset;
      }
      var x = hole.x + p.r * HALO_ASPECT * Math.cos(p.theta);
      var y = hole.y + p.r * Math.sin(p.theta);
      drawParticle(p, x, y);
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
