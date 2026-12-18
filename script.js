(function () {
  'use strict';

  var reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  var artImg = document.querySelector('.artwrap img');
  var canvas = document.getElementById('dust');
  if (!artImg || !canvas) return;
  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var TAU = Math.PI * 2;
  var RING_RATIO = 0.127; // outer photon-ring radius as a fraction of displayed image width
  var IMG_W = 1376, IMG_H = 1840;
  var HOLE_X = 0.501, HOLE_Y = 0.491; // black hole center in image coordinates
  var ZOOM_START = 0.58; // far away at first; halo fully visible at every scale
  var ZOOM_FIT = 0.97;   // fit limit: full lit halo still inside the frame
  var ZOOM_TAU = 50;     // seconds; moderately quicker slow approach, still creeping
  var artScale = document.querySelector('.art-scale');
  var artWrap = document.querySelector('.artwrap');
  var W = 0, H = 0, DPR = 1;
  var emit = [], field = [];
  var time = 0, zoomTime = 0, last = 0, raf = 0, running = false;
  var artInView = !('IntersectionObserver' in window);
  if ('IntersectionObserver' in window && artWrap) {
    artInView = false;
    var artObserver = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        artInView = entries[i].isIntersecting && entries[i].intersectionRatio >= 0.15;
      }
    }, { threshold: [0, 0.15, 0.5] });
    artObserver.observe(artWrap);
  }

  var DUST_TYPES = {
    small: { rMin: 0.35, rMax: 0.85, aMin: 0.16, aMax: 0.48 },
    medium: { rMin: 1.0, rMax: 1.3, aMin: 0.55, aMax: 0.78 },
    large: { rMin: 2.0, rMax: 2.8, aMin: 0.82, aMax: 0.98 }
  };

  /* Pre-render dot sprites once at every integer device-pixel size we need,
     then blit them 1:1 each frame. */
  function makeMaster(size, coreRadius, glow) {
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var x = c.getContext('2d');
    var mid = size / 2;
    if (glow) {
      var glowR = coreRadius * 3.2;
      var g = x.createRadialGradient(mid, mid, coreRadius * 0.9, mid, mid, glowR);
      g.addColorStop(0, 'rgba(255,255,255,0.24)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.10)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g;
      x.beginPath();
      x.arc(mid, mid, glowR, 0, 6.284);
      x.fill();
    }
    x.fillStyle = '#fff';
    x.beginPath();
    x.arc(mid, mid, coreRadius, 0, 6.284);
    x.fill();
    return c;
  }

  function buildSizeSprites(master, maxSize) {
    var arr = [null];
    for (var s = 1; s <= maxSize; s++) {
      var c = document.createElement('canvas');
      c.width = c.height = s;
      var x = c.getContext('2d');
      x.imageSmoothingEnabled = true;
      x.imageSmoothingQuality = 'high';
      x.drawImage(master, 0, 0, s, s);
      arr.push(c);
    }
    return arr;
  }

  var DOT_RATIO = 64 / 26;
  var GLOW_RATIO = 160 / 22;
  var SPRITE_SETS = {
    medium: buildSizeSprites(makeMaster(64, 26, false), 16),
    large: buildSizeSprites(makeMaster(160, 22, true), 48)
  };

  /* Per 100 particles: 90 small, 9 medium, 1 large; largest-remainder
     rounding keeps the totals exact for any count. */
  function typeQuota(n) {
    var raw = [n * 0.90, n * 0.09, n * 0.01];
    var sizes = [Math.floor(raw[0]), Math.floor(raw[1]), Math.floor(raw[2])];
    var left = n - (sizes[0] + sizes[1] + sizes[2]);
    var order = [0, 1, 2].sort(function (a, b) {
      var fa = raw[a] - Math.floor(raw[a]);
      var fb = raw[b] - Math.floor(raw[b]);
      return (fb - fa) || (b - a);
    });
    for (var k = 0; k < left; k++) sizes[order[k]]++;
    return { small: sizes[0], medium: sizes[1], large: sizes[2] };
  }

  function makeParticle(type, extra) {
    var t = DUST_TYPES[type];
    var p = extra;
    p.type = type;
    p.isSmall = type === 'small';
    p.radius = t.rMin + Math.pow(Math.random(), 1.5) * (t.rMax - t.rMin);
    p.alpha = t.aMin + Math.random() * (t.aMax - t.aMin);
    p.twinkleSpeed = 0.5 + Math.random() * 1.4;
    p.phase = Math.random() * TAU;

    if (p.isSmall) {
      p.devSize = Math.max(1, Math.round(p.radius * 2 * DPR));
    } else {
      var ratio = type === 'large' ? GLOW_RATIO : DOT_RATIO;
      var set = SPRITE_SETS[type];
      var s = Math.max(1, Math.min(set.length - 1, Math.round(p.radius * ratio * DPR)));
      p.sprite = set[s];
      p.half = p.sprite.width >> 1;
    }
    return p;
  }

  /* Hole center and ring radius follow the live, object-fit: cover art rect,
     so the emission stays glued to the art through sticky scroll, resize
     and the JS-driven approach zoom. */
  function holeGeometry() {
    var r = artImg.getBoundingClientRect();
    var k = Math.max(r.width / IMG_W, r.height / IMG_H);
    var dW = IMG_W * k;
    var dH = IMG_H * k;
    var left = r.left + (r.width - dW) / 2;
    var top = r.top + (r.height - dH) / 2;
    return {
      x: left + dW * HOLE_X,
      y: top + dH * HOLE_Y,
      ring: dW * RING_RATIO
    };
  }

  /* Place one emitted speck on a luminous source outside the shadow (photon
     ring, disk band, or the halo band just outside the ring) with an outward
     trajectory in ring-radius units. */
  function spawnEmission(p, initial) {
    var r = Math.random();
    var theta, r0;

    if (r < 0.48) {
      // Bright photon ring around the shadow (r0 1.00-1.05 R).
      theta = Math.random() * TAU;
      r0 = 1.0 + Math.random() * 0.05;
      p.sx = Math.cos(theta) * r0;
      p.sy = Math.sin(theta) * r0;
      p.phi = theta + (Math.random() - 0.5) * 0.12;
      p.curl = (Math.random() - 0.5) * 0.03;
    } else if (r < 0.86) {
      // Horizontal accretion disk band outside the shadow (|x| 1.1-3 R).
      var side = Math.random() < 0.5 ? -1 : 1;
      var mag = 1.1 + Math.pow(Math.random(), 1.7) * 1.9;
      p.sx = side * mag;
      p.sy = (Math.random() * 2 - 1) * 0.055;
      p.phi = Math.atan2(p.sy, p.sx) + (Math.random() - 0.5) * 0.22;
      p.curl = (Math.random() - 0.5) * 0.025;
    } else {
      // A few start in the halo band immediately outside the ring.
      theta = Math.random() * TAU;
      r0 = 1.05 + Math.random() * 0.45;
      p.sx = Math.cos(theta) * r0;
      p.sy = Math.sin(theta) * r0;
      p.phi = theta + (Math.random() - 0.5) * 0.15;
      p.curl = (Math.random() - 0.5) * 0.03;
    }

    p.v0 = 0.10 + Math.random() * 0.12; // calm 0.10-0.22 R/s drift near the source
    // Most specks stay in a thick band near their source; a smaller share
    // travels farther to carry the spray out across the page.
    p.scaleD = Math.random() < 0.24 ? 3.6 : 0.7;
    var span = 1 - Math.exp(-16 / p.scaleD);
    p.maxD = Math.max(0.25, -Math.log(1 - Math.random() * span) * p.scaleD);
    p.d = initial ? p.maxD * Math.pow(Math.random(), 2.2) : 0;
  }

  function makeParticles() {
    // More particles on larger viewports, always a multiple of 10.
    var total = Math.round((W * H) / 430 / 10) * 10;
    total = Math.max(500, Math.min(4000, total));
    var emitCount = Math.round((total * 0.91) / 10) * 10;
    var fieldCount = total - emitCount;

    emit = [];
    field = [];

    var eq = typeQuota(emitCount);
    for (var i = 0; i < emitCount; i++) {
      var et = i < eq.small ? 'small' : i < eq.small + eq.medium ? 'medium' : 'large';
      var p = makeParticle(et, {});
      spawnEmission(p, true);
      emit.push(p);
    }

    var fq = typeQuota(fieldCount);
    for (var j = 0; j < fieldCount; j++) {
      var ft = j < fq.small ? 'small' : j < fq.small + fq.medium ? 'medium' : 'large';
      field.push(makeParticle(ft, {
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
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width;
    H = r.height;
    canvas.width = Math.max(1, Math.round(W * DPR));
    canvas.height = Math.max(1, Math.round(H * DPR));
    // Draw in device pixels so sprite blits stay 1:1.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    makeParticles();
  }

  function drawParticle(p, x, y, fade) {
    var twinkle = 0.72 + 0.28 * Math.sin(time * p.twinkleSpeed + p.phase);
    var px = Math.round(x * DPR);
    var py = Math.round(y * DPR);
    ctx.globalAlpha = p.alpha * twinkle * fade;

    if (p.isSmall) {
      ctx.fillRect(px, py, p.devSize, p.devSize);
    } else {
      ctx.drawImage(p.sprite, px - p.half, py - p.half);
    }
  }

  function setScale(v) {
    if (artScale) artScale.style.transform = 'scale(' + v.toFixed(5) + ')';
  }

  function applyZoom() {
    var scale = ZOOM_FIT - (ZOOM_FIT - ZOOM_START) * Math.exp(-zoomTime / ZOOM_TAU);
    setScale(scale);
  }

  function frame(now) {
    if (!running) return;
    if (!last) last = now;
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;
    if (artInView) {
      zoomTime += dt;
      applyZoom();
    }

    var hole = holeGeometry();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fff';

    for (var i = 0; i < field.length; i++) {
      var f = field[i];
      f.x += (f.vx + Math.cos(time * f.bobSpeed + f.phase) * 0.12) * dt;
      f.y += (f.vy + Math.sin(time * f.bobSpeed + f.phase) * f.bob * 0.08) * dt;
      if (f.x < -4) f.x = W + 4;
      else if (f.x > W + 4) f.x = -4;
      if (f.y < -4) f.y = H + 4;
      else if (f.y > H + 4) f.y = -4;
      drawParticle(f, f.x, f.y, 1);
    }

    for (var j = 0; j < emit.length; j++) {
      var p = emit[j];
      // Slow outward drift with gentle deceleration; re-emits at the source.
      p.d += (p.v0 / (1 + 0.25 * p.d)) * dt;
      if (p.d >= p.maxD) spawnEmission(p, false);

      var distFade = 1 / (1 + p.d / 2.2);
      var fadeZone = Math.min(0.5, p.maxD * 0.35);
      var lifeFade = p.d > p.maxD - fadeZone
        ? Math.max(0, (p.maxD - p.d) / fadeZone)
        : 1;

      var phi = p.phi + p.curl * p.d;
      var nx = p.sx + p.d * Math.cos(phi);
      var ny = p.sy + p.d * Math.sin(phi);
      // Never draw anything inside the shadow.
      if (nx * nx + ny * ny >= 1.0) {
        drawParticle(p, hole.x + nx * hole.ring, hole.y + ny * hole.ring, distFade * lifeFade);
      }
    }

    // Clear any sprite/glow pixels that cross into the shadow radius.
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(hole.x * DPR, hole.y * DPR, hole.ring * DPR + 1, 0, TAU);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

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
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function resetZoom() {
    zoomTime = 0;
    setScale(ZOOM_FIT);
  }

  function applyMotion() {
    if (reduceQuery.matches) {
      stop();
      resetZoom();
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

  setScale(reduceQuery.matches ? ZOOM_FIT : ZOOM_START);
  size();
  applyMotion();
})();
