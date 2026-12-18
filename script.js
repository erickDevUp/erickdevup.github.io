(function () {
  'use strict';

  var reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  var artScale = document.querySelector('.art-scale');
  var artImg = document.querySelector('.art-scale img');
  var artWrap = document.querySelector('.artwrap');
  var canvas = document.getElementById('dust');
  var glintCanvas = document.getElementById('glint');
  if (!artImg || !canvas || !artScale || !artWrap || !glintCanvas) return;
  var ctx = canvas.getContext('2d');
  var gctx = glintCanvas.getContext('2d');
  if (!ctx || !gctx) return;

  var TAU = Math.PI * 2;
  var RING_RATIO = 0.127; // outer photon-ring radius as a fraction of displayed image width
  var IMG_W = 1376, IMG_H = 1840;
  var HOLE_X = 0.501, HOLE_Y = 0.491; // black hole center in image coordinates
  var ZOOM_START = 0.58; // far away at first; halo fully visible at every scale
  var ZOOM_TAU = 25;     // seconds; calm decelerating approach, still visibly creeping
  var ZOOM_WIDTH = 0.70; // final lit halo width as a fraction of viewport width
  var LIT_W = 0.895;     // lit bbox width as a fraction of the frame width
  var LIT_H = 0.212;     // lit bbox height as a fraction of the frame height
  var REDUCED_SCALE = 0.97; // static in-column fit for reduced motion
  var GLINT_PERIOD = 40;  // seconds per revolution of the ring glint
  var GLINT_SPAN = 0.78;  // primary arc angular span (radians)
  var GLINT_SPAN_MINOR = 0.55;
  var GLINT_BASE_R = 256; // raster radius of the pre-rendered glow sprites
  var GLINT_SPRITE_SIZE = 700;
  var PULSE_PERIOD = 6;   // seconds per glow breath
  var PULSE_BASE = 0.16;  // peak glow alpha at neutral pulse
  var PULSE_SWING = 0.23; // +-23% opacity swing
  var fitScale = ZOOM_START;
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
    medium: { rMin: 1.0, rMax: 1.3, aMin: 0.55, aMax: 0.78 }
  };

  /* Pre-render dot sprites once at every integer device-pixel size we need,
     then blit them 1:1 each frame. */
  function makeMaster(size, coreRadius) {
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var x = c.getContext('2d');
    var mid = size / 2;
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
  var DOT_SPRITES = buildSizeSprites(makeMaster(64, 26), 16);

  /* Per 100 particles: 95 small, 5 medium; largest-remainder
     rounding keeps the totals exact for any count. */
  function typeQuota(n) {
    var raw = [n * 0.95, n * 0.05];
    var sizes = [Math.floor(raw[0]), Math.floor(raw[1])];
    var left = n - (sizes[0] + sizes[1]);
    var order = [0, 1].sort(function (a, b) {
      var fa = raw[a] - Math.floor(raw[a]);
      var fb = raw[b] - Math.floor(raw[b]);
      return (fb - fa) || (b - a);
    });
    for (var k = 0; k < left; k++) sizes[order[k]]++;
    return { small: sizes[0], medium: sizes[1] };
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
      var set = DOT_SPRITES;
      var s = Math.max(1, Math.min(set.length - 1, Math.round(p.radius * DOT_RATIO * DPR)));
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
      var et = i < eq.small ? 'small' : 'medium';
      var p = makeParticle(et, {});
      spawnEmission(p, true);
      emit.push(p);
    }

    var fq = typeQuota(fieldCount);
    for (var j = 0; j < fieldCount; j++) {
      var ft = j < fq.small ? 'small' : 'medium';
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
    glintCanvas.width = canvas.width;
    glintCanvas.height = canvas.height;
    gctx.setTransform(1, 0, 0, 1, 0, 0);
    measureFit();
    makeParticles();
    if (reduceQuery.matches) applyTransform(REDUCED_SCALE);
    else applyZoom();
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

  function measureFit() {
    var r = artWrap.getBoundingClientRect();
    if (!r.width || !r.height) {
      fitScale = ZOOM_START;
      return;
    }
    var horizontal = (ZOOM_WIDTH * window.innerWidth) / (LIT_W * r.width);
    var margin = Math.max(16, Math.min(window.innerWidth, window.innerHeight) * 0.06);
    var vertical = Math.max(1, window.innerHeight - margin * 2) / (LIT_H * r.height);
    fitScale = Math.max(ZOOM_START, Math.min(horizontal, vertical));
  }

  function applyTransform(scale) {
    var r = artWrap.getBoundingClientRect();
    if (!r.width || !r.height) return;
    artScale.style.left = r.left + 'px';
    artScale.style.top = r.top + 'px';
    artScale.style.width = r.width + 'px';
    artScale.style.height = r.height + 'px';
    // Grow in place around the column frame center; no pan.
    artScale.style.transform = 'scale(' + scale.toFixed(5) + ')';
  }

  function applyZoom() {
    var scale = fitScale - (fitScale - ZOOM_START) * Math.exp(-zoomTime / ZOOM_TAU);
    applyTransform(scale);
  }

  function drawArc(c, cx, cy, R, center, span, strength) {
    if (R <= 0 || strength <= 0) return;
    var steps = 16;
    var start = center - span / 2;
    var passes = [
      { w: R * 0.42, a: 0.10 },
      { w: R * 0.22, a: 0.20 },
      { w: R * 0.10, a: 0.34 },
      { w: R * 0.04, a: 0.36 }
    ];
    c.lineCap = 'butt';
    for (var pi = 0; pi < passes.length; pi++) {
      var pass = passes[pi];
      c.lineWidth = Math.max(1, pass.w);
      for (var s = 0; s < steps; s++) {
        var t0 = start + span * (s / steps);
        var t1 = start + span * ((s + 1) / steps);
        var mid = (s + 0.5) / steps;
        var prof = Math.cos((mid - 0.5) * Math.PI);
        var a = pass.a * strength * prof * prof;
        if (a <= 0.002) continue;
        c.strokeStyle = 'rgba(255,255,255,' + a.toFixed(4) + ')';
        c.beginPath();
        c.arc(cx, cy, R, t0, t1);
        c.stroke();
      }
    }
  }

  /* Pre-render the glint arc and the soft glow ring once; each frame only
     blits and rotates them, keeping the animation cheap at 60fps. */
  function buildGlintSprite() {
    var c = document.createElement('canvas');
    c.width = c.height = GLINT_SPRITE_SIZE;
    drawArc(c.getContext('2d'), GLINT_SPRITE_SIZE / 2, GLINT_SPRITE_SIZE / 2,
      GLINT_BASE_R, 0, GLINT_SPAN, 1);
    return c;
  }

  function buildPulseSprite() {
    var c = document.createElement('canvas');
    c.width = c.height = GLINT_SPRITE_SIZE;
    var x = c.getContext('2d');
    var mid = GLINT_SPRITE_SIZE / 2;
    var R = GLINT_BASE_R;
    var glowW = R * 0.22;
    var inner = Math.max(0, R - glowW * 1.5);
    var outer = R + glowW * 1.5;
    var g = x.createRadialGradient(mid, mid, inner, mid, mid, outer);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.24, 'rgba(255,255,255,0.35)');
    g.addColorStop(0.5, 'rgba(255,255,255,1)');
    g.addColorStop(0.76, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.beginPath();
    x.arc(mid, mid, outer, 0, TAU);
    x.fill();
    return c;
  }

  var glintSprite = buildGlintSprite();
  var pulseSprite = buildPulseSprite();
  gctx.imageSmoothingEnabled = true;
  gctx.imageSmoothingQuality = 'low';

  function drawRing(hole) {
    gctx.setTransform(1, 0, 0, 1, 0, 0);
    gctx.clearRect(0, 0, glintCanvas.width, glintCanvas.height);
    var cx = hole.x * DPR;
    var cy = hole.y * DPR;
    var R = hole.ring * DPR;
    if (R <= 0) return;
    var sc = R / GLINT_BASE_R;
    var gsc = R * 1.05 / GLINT_BASE_R;
    var half = GLINT_SPRITE_SIZE * sc / 2;

    // Soft feathered ring glow breathing slowly.
    var pulse = 1 + PULSE_SWING * Math.sin(time * TAU / PULSE_PERIOD);
    gctx.globalAlpha = PULSE_BASE * pulse;
    gctx.drawImage(pulseSprite, cx - half, cy - half, half * 2, half * 2);
    gctx.globalAlpha = 1;

    // Slow orbiting specular glint along the outer photon ring, plus a fainter opposite arc.
    var angle = (time * TAU / GLINT_PERIOD) - 0.6;
    gctx.save();
    gctx.translate(cx, cy);
    gctx.rotate(angle);
    gctx.scale(gsc, gsc);
    gctx.drawImage(glintSprite, -GLINT_SPRITE_SIZE / 2, -GLINT_SPRITE_SIZE / 2);
    gctx.restore();

    gctx.save();
    gctx.globalAlpha = 0.38;
    gctx.translate(cx, cy);
    gctx.rotate(angle + Math.PI);
    gctx.scale(gsc, gsc);
    gctx.drawImage(glintSprite, -GLINT_SPRITE_SIZE / 2, -GLINT_SPRITE_SIZE / 2);
    gctx.restore();
  }

  function frame(now) {
    if (!running) return;
    if (!last) last = now;
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;
    if (artInView) zoomTime += dt;
    applyZoom();

    var hole = holeGeometry();
    drawRing(hole);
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

    // Clear any sprite pixels that cross into the shadow radius.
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
    gctx.clearRect(0, 0, glintCanvas.width, glintCanvas.height);
  }

  function resetZoom() {
    zoomTime = 0;
    applyTransform(REDUCED_SCALE);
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
    measureFit();
    if (reduceQuery.matches) applyTransform(REDUCED_SCALE);
    else applyZoom();
    clearTimeout(rt);
    rt = setTimeout(function () {
      size();
    }, 180);
  });

  window.addEventListener('scroll', function () {
    if (!reduceQuery.matches) return;
    applyTransform(REDUCED_SCALE);
  }, { passive: true });

  if (reduceQuery.addEventListener) {
    reduceQuery.addEventListener('change', applyMotion);
  } else if (reduceQuery.addListener) {
    reduceQuery.addListener(applyMotion);
  }

  size();
  applyMotion();
})();
