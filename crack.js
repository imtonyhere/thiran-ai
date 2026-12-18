// Thiran AI website: the broken glass over the hero, drawn the way glass really shatters. Round the hole (where the
// LED's wire comes through) the pane is broken into irregular pieces: small and many near the hole, bigger further
// out, never in neat rings (that would look like a spider's web). A few long cracks run on across the pane and fade.
// Every piece is its own small liquid-glass lens: it bends what is behind it at its broken edges (Chrome and Edge;
// elsewhere it is lightly frosted). The pieces settle in when the page opens, shift a little with the mouse, and the
// piece under the mouse is pressed down a little, tilting towards where the mouse presses. A fixed seed keeps the same pattern on every visit; it is
// drawn at the hero's real size, so it is never stretched.
const HOLE = { x: .82, y: .27 };   // the same place as in site.js
const NS = 'http://www.w3.org/2000/svg';
const svg = document.querySelector('.cracked-glass');
const hero = document.querySelector('.hero');
const ua = navigator.userAgent;
const BENDS = /(Chrome|Chromium|Edg)\/\d+/.test(ua) && !/Firefox\//.test(ua);

function rng(seed) {   // small seeded random numbers (mulberry32)
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const el = (name, attrs, parent) => { const n = document.createElementNS(NS, name); for (const k in attrs) n.setAttribute(k, attrs[k]); parent.appendChild(n); return n; };
const pts = list => list.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
const sat = v => v < 0 ? 0 : v > 1 ? 1 : v;

// One crack: a dark edge just below, a bright edge on top, and a faint second face beside it (the break's other side).
// It tapers towards its tip, and cracks are brightest near the impact and fainter further out (the words stay clear).
let C = { x: 0, y: 0, reach: 1 };
function crack(g, line, w0, a0, taper = true) {
  const n = line.length - 1;
  for (let i = 0; i < n; i++) {
    const far = Math.min(1, Math.hypot(line[i][0] - C.x, line[i][1] - C.y) / C.reach);
    const f = taper ? i / n : 0, w = w0 * (1 - f * .75), a = a0 * (1 - f * .55) * (1 - far * .82), seg = [line[i], line[i + 1]];
    if (a < .02) continue;
    el('polyline', { points: pts(seg), stroke: `rgba(0,0,0,${(a * .8).toFixed(3)})`, 'stroke-width': (w + 1.1).toFixed(2), transform: 'translate(.7 1)' }, g);
    el('polyline', { points: pts(seg), stroke: `rgba(236,244,247,${a.toFixed(3)})`, 'stroke-width': w.toFixed(2) }, g);
    if (w > .8) el('polyline', { points: pts(seg), stroke: `rgba(200,225,232,${(a * .22).toFixed(3)})`, 'stroke-width': (w * .7).toFixed(2), transform: 'translate(-1.6 .6)' }, g);
  }
}

// Cut a polygon to the side of the line between two seeds that is nearer seed a (one step of the shatter pattern).
function keepNear(poly, ax, ay, bx, by) {
  const mx = (ax + bx) / 2, my = (ay + by) / 2, nx = bx - ax, ny = by - ay, side = p => (p[0] - mx) * nx + (p[1] - my) * ny;
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const P = poly[i], Q = poly[(i + 1) % poly.length], sp = side(P), sq = side(Q);
    if (sp <= 0) out.push(P);
    if ((sp <= 0) !== (sq <= 0)) { const t = sp / (sp - sq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
  }
  return out;
}

// A broken edge is never perfectly straight: two small kinks, the same for both pieces that share the edge.
function hash(x) { const v = Math.sin(x) * 43758.5453; return v - Math.floor(v); }
function kinked(A, B) {
  const flip = A[0] > B[0] || (A[0] === B[0] && A[1] > B[1]);
  const [P, Q] = flip ? [B, A] : [A, B];
  const key = Math.round(P[0] * 2) * 7.13 + Math.round(P[1] * 2) * 3.71 + Math.round(Q[0] * 2) * 1.37 + Math.round(Q[1] * 2) * 5.29;
  const dx = Q[0] - P[0], dy = Q[1] - P[1], len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
  const o1 = (hash(key) - .5) * len * .1, o2 = (hash(key + 1.7) - .5) * len * .1;
  const mid = [[P[0] + dx / 3 + nx * o1, P[1] + dy / 3 + ny * o1], [P[0] + dx * 2 / 3 + nx * o2, P[1] + dy * 2 / 3 + ny * o2]];
  return flip ? mid.reverse() : mid;
}

let pieces = [];
function draw() {
  const W = hero.clientWidth, H = hero.clientHeight;
  if (!W || !H) return;
  const r = rng(20261218), R = Math.hypot(W, H);
  const cx = HOLE.x * W, cy = HOLE.y * H;
  C = { x: cx, y: cy, reach: Math.max(W, H) * .62 };
  const s = Math.min(1.25, Math.max(.7, W / 1280));
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.replaceChildren();
  const g = el('g', { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg);

  // Real shattered glass breaks into long pieces that point at the impact (wedges and slivers), small near the hole
  // and bigger further out. The pattern is worked out on a "stretched" map where distance from the hole grows like a
  // logarithm and the angle is widened; there the pieces are evenly spread, and mapped back they become wedges.
  const zone = Math.min(Math.max(Math.min(W, H) * .27, 140), 270);   // a small broken area: few cracks
  const hr = 24 * s, A = 1.6, P = 2 * Math.PI * A, v0 = Math.log(hr), vmax = Math.log(zone);
  // Not a flower: a real break is lopsided. How far the glass is broken depends on the direction (a few directions
  // run far, others barely break), and the pieces sit at uneven angles and distances.
  const w1 = r() * 6.3, w2 = r() * 6.3, w3 = r() * 6.3;
  const reach = th => .18 + .82 * sat(.5 + .45 * Math.sin(th + w1) + .3 * Math.sin(2 * th + w2) + .2 * Math.sin(3 * th + w3));
  const seeds = [];
  for (let row = 0, v = v0 + .4; v < vmax + 1.6; row++, v += .7 + r() * .35) {
    const n = Math.round(P / (1.2 + r() * .5)), off = r() * P;
    for (let i = 0; i < n; i++) {
      const u = ((i + (r() - .5) * 1.1) / n * P + off) % P, vv = v + (r() - .5) * .5;
      const far = Math.log(hr + (zone - hr) * reach(u / A));
      seeds.push({ u, v: vv, row, real: vv < far });
    }
  }
  const all = seeds.flatMap(sd => [sd, { ...sd, u: sd.u - P, real: false }, { ...sd, u: sd.u + P, real: false }]);
  const toXY = (u, v) => { const t = u / A, rr = Math.exp(v); return [cx + Math.cos(t) * rr, cy + Math.sin(t) * rr * .92]; };
  const wob = q => {   // a broken edge is never smooth: every point moves a little, the same for both pieces
    const key = Math.round(q[0] * 2) * 7.13 + Math.round(q[1] * 2) * 3.71;
    return [q[0] + (hash(key) - .5) * 3, q[1] + (hash(key + 2.3) - .5) * 3];
  };
  const cells = [];
  for (const sd of seeds) {
    if (!sd.real) continue;
    let poly = [[sd.u - 3, v0], [sd.u + 3, v0], [sd.u + 3, sd.v + 3], [sd.u - 3, sd.v + 3]];
    for (const o of all) {
      if (o === sd || Math.abs(o.u - sd.u) > 5 || Math.abs(o.v - sd.v) > 3) continue;
      poly = keepNear(poly, sd.u, sd.v, o.u, o.v);
      if (poly.length < 3) break;
    }
    if (poly.length < 3) continue;
    const out = [];   // each edge as 4 short steps, mapped back to the screen (they curve gently, like real breaks)
    for (let k = 0; k < poly.length; k++) {
      const a0 = poly[k], a1 = poly[(k + 1) % poly.length];
      for (let q = 0; q < 4; q++) out.push(wob(toXY(a0[0] + (a1[0] - a0[0]) * q / 4, a0[1] + (a1[1] - a0[1]) * q / 4)));
    }
    cells.push({ poly: out, ring: sd.row });
  }

  // The cracks: only the edges between two broken pieces (and round the hole). The outer outline is never drawn,
  // so the cracks simply stop in the glass, as real ones do; that is what keeps it from looking like a flower.
  const ekey = (A, B) => [A, B].map(q => Math.round(q[0]) + ':' + Math.round(q[1])).sort().join('|');
  const onHole = (A, B) => Math.hypot(A[0] - cx, A[1] - cy) < hr * 1.25 && Math.hypot(B[0] - cx, B[1] - cy) < hr * 1.25;
  const count = new Map();
  for (const c of cells) for (let k = 0; k < c.poly.length; k += 4) {
    const key = ekey(c.poly[k], c.poly[(k + 4) % c.poly.length]);
    count.set(key, (count.get(key) || 0) + 1);
  }
  const inside = (A, B) => count.get(ekey(A, B)) > 1 || onHole(A, B);
  const seen = new Set();
  for (const c of cells) {
    const p = c.poly;
    c.whole = true;
    for (let k = 0; k < p.length; k += 4) {
      const line = [p[k], p[k + 1], p[k + 2], p[k + 3], p[(k + 4) % p.length]];
      if (!inside(line[0], line[4])) { c.whole = false; continue; }
      const key = ekey(line[0], line[4]);
      if (seen.has(key)) continue;
      seen.add(key);
      const near = 1 - sat(Math.hypot(line[0][0] - cx, line[0][1] - cy) / zone);
      crack(g, line, .6 + near * 1.2, .3 + near * .5, false);
    }
  }

  // Long cracks: from the hole itself across the pane, at uneven angles, now and then splitting; they fade far out.
  const longAngles = [];
  for (let i = 0; i < 6; i++) {
    let a, tries = 0;
    do { a = r() * Math.PI * 2; tries++; } while (tries < 20 && longAngles.some(b => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < .45));
    longAngles.push(a);
    const line = [];
    let d = hr * 1.1, x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * .92, h = a;
    line.push([x, y]);
    const len = R * (.45 + r() * .5);
    while (d < len) {
      const st = 18 + r() * 38; h += (r() - .5) * .22; h += (a - h) * .25;
      x += Math.cos(h) * st; y += Math.sin(h) * st; d += st; line.push([x, y]);
      if (x < -40 || x > W + 40 || y < -40 || y > H + 40) break;
    }
    crack(g, line, 1.5, .78);
    if (r() < .5 && line.length > 6) {          // a branch splits off and dies out
      const k = 3 + Math.floor(r() * (line.length - 5)), b = [line[k]];
      let bh = a + (r() < .5 ? -1 : 1) * (.3 + r() * .35), bx = line[k][0], by = line[k][1];
      for (let t = 0, bl = (60 + r() * 160) * s; t < bl;) { const st = 14 + r() * 24; bh += (r() - .5) * .25; bx += Math.cos(bh) * st; by += Math.sin(bh) * st; t += st; b.push([bx, by]); }
      crack(g, b, .9, .5);
    }
  }

  // Short micro-cracks crowd round the hole; loose chips catch the light.
  for (let i = 0; i < 12; i++) {
    const a = r() * Math.PI * 2, d = hr * (1.1 + r() * 2.4), l = 4 + r() * 12;
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * .9, b = a + (r() - .5) * 1.6;
    crack(g, [[x, y], [x + Math.cos(b) * l, y + Math.sin(b) * l]], .6, .3 + r() * .25);
  }
  for (let i = 0; i < 4; i++) {
    const a = r() * Math.PI * 2, d = hr * (1.1 + r() * .8), x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * .9;
    const k = (5 + r() * 9) * s, t = a + Math.PI / 2;
    el('polygon', { points: pts([[x, y], [x + Math.cos(a) * k, y + Math.sin(a) * k], [x + Math.cos(t) * k * .6, y + Math.sin(t) * k * .6]]),
      fill: `rgba(230,240,244,${(.05 + r() * .08).toFixed(3)})`, stroke: 'rgba(236,244,247,.45)', 'stroke-width': .6 }, g);
  }

  // The hole: a jagged ring at the pieces' inner edge, with nothing left inside it but its broken rim.
  const hole = [];
  for (let i = 0; i < 36; i++) hole.push(wob(toXY(i / 36 * P, v0)));
  el('polygon', { points: pts(hole), fill: 'rgba(0,0,0,.28)', stroke: 'rgba(0,0,0,.7)', 'stroke-width': 3.2, transform: 'translate(.8 1.2)' }, g);
  el('polygon', { points: pts(hole), stroke: 'rgba(240,246,248,.9)', 'stroke-width': 1.6 }, g);
  pieces = cells.filter(c => c.whole);
  buildShards(cx, cy);
}

// ------------------------------------------------------------------ the pieces as liquid glass
let defs = null;
function defsHost() {
  if (defs) return defs;
  const host = document.createElementNS(NS, 'svg');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none';
  defs = document.createElementNS(NS, 'defs');
  host.appendChild(defs);
  document.body.appendChild(host);
  return defs;
}
// The bend map of one piece: near each broken edge the view behind is pulled outwards, strongest right at the edge,
// fading over `bezel` pixels, like the rounded lip of thick glass (red = across, green = up and down).
function bendMap(local, w, h, bezel) {
  const cw = Math.max(1, Math.ceil(w)), ch = Math.max(1, Math.ceil(h));
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const ctx = c.getContext('2d'), img = ctx.createImageData(cw, ch), data = img.data;
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    const px = i + .5, py = j + .5;
    let best = Infinity, bx = 0, by = 0;
    for (let k = 0; k < local.length; k++) {
      const A = local[k], B = local[(k + 1) % local.length], ex = B[0] - A[0], ey = B[1] - A[1], l2 = ex * ex + ey * ey || 1;
      const t = sat(((px - A[0]) * ex + (py - A[1]) * ey) / l2), qx = A[0] + ex * t, qy = A[1] + ey * t, d2 = (px - qx) ** 2 + (py - qy) ** 2;
      if (d2 < best) { best = d2; bx = qx; by = qy; }
    }
    const d = Math.sqrt(best) || 1e-3, nx = (bx - px) / d, ny = (by - py) / d;     // towards the nearest edge
    const depth = sat(d / bezel), edge = 1 - Math.sqrt(Math.max(0, (2 - depth) * depth));
    const o = (j * cw + i) * 4;
    data[o] = Math.round(255 * (.5 - nx * edge * .5));
    data[o + 1] = Math.round(255 * (.5 - ny * edge * .5));
    data[o + 2] = 128; data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

const layer = document.createElement('div');
layer.className = 'shards';
layer.setAttribute('aria-hidden', 'true');
// The mouse is sensed by a still, invisible copy of each piece: a lifted piece moves, and must not lose the mouse.
const hits = document.createElement('div');
hits.className = 'shard-hits';
hits.setAttribute('aria-hidden', 'true');
if (svg) { svg.after(layer); layer.after(hits); }
let shards = [], firstTime = true, lensOn = BENDS, uid = 0;

function buildShards(cx, cy) {
  layer.replaceChildren(); hits.replaceChildren();
  if (defs) defs.replaceChildren();
  shards = pieces.map((pc, n) => {
    const xs = pc.poly.map(p => p[0]), ys = pc.poly.map(p => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
    const local = pc.poly.map(p => [p[0] - x0, p[1] - y0]);
    const clip = `polygon(${local.map(p => p[0].toFixed(1) + 'px ' + p[1].toFixed(1) + 'px').join(',')})`;
    const d = document.createElement('div');
    d.className = 'shard';
    d.style.cssText = `left:${x0}px;top:${y0}px;width:${w}px;height:${h}px;clip-path:${clip};--sheen:${100 + (n * 47) % 80}deg`;
    if (lensOn) {
      const id = 'shardlens' + (++uid), f = document.createElementNS(NS, 'filter');
      f.setAttribute('id', id); f.setAttribute('color-interpolation-filters', 'sRGB');
      f.setAttribute('x', '0'); f.setAttribute('y', '0'); f.setAttribute('width', '100%'); f.setAttribute('height', '100%');
      f.innerHTML = `<feImage href="${bendMap(local, w, h, Math.min(14, Math.max(6, Math.min(w, h) / 4)))}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="field"/>` +
        `<feDisplacementMap in="SourceGraphic" in2="field" scale="26" xChannelSelector="R" yChannelSelector="G"/>`;
      defsHost().appendChild(f);
      d.style.backdropFilter = d.style.webkitBackdropFilter = `url(#${id}) saturate(1.2) brightness(1.06)`;
    } else {
      d.style.backdropFilter = d.style.webkitBackdropFilter = 'blur(1.2px) saturate(1.15) brightness(1.05)';
    }
    const e = document.createElementNS(NS, 'svg');
    e.setAttribute('viewBox', `0 0 ${w} ${h}`);
    e.innerHTML = `<polygon points="${pts(local)}" fill="none" stroke="rgba(240,246,248,.5)" stroke-width="1.5" stroke-linejoin="round"/>`;
    d.appendChild(e);
    layer.appendChild(d);
    const hit = document.createElement('div');
    hit.className = 'shard-hit';
    hit.style.cssText = `left:${x0}px;top:${y0}px;width:${w}px;height:${h}px;clip-path:${clip}`;
    hits.appendChild(hit);
    // its resting place: a slight tilt and depth of its own, so the pane reads as broken, not drawn
    const rnd = k => hash((n + 1) * 91.7 + k * 269.5);
    const rest = { rx: (rnd(1) - .5) * 4, ry: (rnd(2) - .5) * 5, tz: rnd(3) * 10, px: 0, py: 0 };
    const mx = x0 + w / 2 - cx, my = y0 + h / 2 - cy, md = Math.hypot(mx, my) || 1;
    return { el: d, hit, rest, cur: { ...rest }, tgt: { ...rest }, ring: Math.max(0, pc.ring), out: [mx / md, my / md], hot: false };
  });
  shards.forEach(sh => { sh.el.style.transform = pose(sh.cur); });
  if (firstTime && shards.length) {
    firstTime = false;
    shards.forEach(sh => sh.el.animate([
      { opacity: 0, transform: `translate3d(${sh.out[0] * 60}px,${sh.out[1] * 60}px,160px) rotateX(${-sh.out[1] * 14}deg) rotateY(${sh.out[0] * 14}deg)` },
      { opacity: 1, transform: pose(sh.rest), offset: .75 },
      { opacity: 1, transform: pose(sh.rest) },
    ], { duration: 1300, delay: 250 + sh.ring * 80, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }));
  }
  shards.forEach(sh => {
    sh.hit.addEventListener('pointerenter', () => { sh.hot = true; sh.el.classList.add('hot'); wake(); });
    sh.hit.addEventListener('pointerleave', () => { sh.hot = false; sh.el.classList.remove('hot'); aim(); wake(); });
    sh.hit.addEventListener('pointermove', e => {
      const b = sh.hit.getBoundingClientRect(), lx = (e.clientX - b.left) / b.width - .5, ly = (e.clientY - b.top) / b.height - .5;
      Object.assign(sh.tgt, { rx: sh.rest.rx + ly * 7, ry: sh.rest.ry - lx * 8, tz: sh.rest.tz - 22, px: 0, py: 0 });
      sh.el.style.setProperty('--mx', ((lx + .5) * 100).toFixed(1) + '%');
      sh.el.style.setProperty('--my', ((ly + .5) * 100).toFixed(1) + '%');
      wake();
    });
  });
}

const pose = c => `translate3d(${c.px.toFixed(2)}px,${c.py.toFixed(2)}px,${c.tz.toFixed(2)}px) rotateX(${c.rx.toFixed(2)}deg) rotateY(${c.ry.toFixed(2)}deg)`;
let gx = 0, gy = 0;
function aim() {          // every piece not under the mouse follows it a little; the outer ones more
  for (const sh of shards) {
    if (sh.hot) continue;
    const k = .5 + sh.ring * .15;
    Object.assign(sh.tgt, { rx: sh.rest.rx + gy * 3 * k, ry: sh.rest.ry - gx * 4 * k, tz: sh.rest.tz, px: -gx * 10 * k, py: -gy * 8 * k });
  }
}
let running = false;
function wake() { if (!running) { running = true; requestAnimationFrame(tick); } }
function tick() {
  let alive = false;
  for (const sh of shards) {
    const c = sh.cur, t = sh.tgt;
    let d = 0;
    for (const key of ['rx', 'ry', 'tz', 'px', 'py']) { c[key] += (t[key] - c[key]) * .12; d += Math.abs(t[key] - c[key]); }
    if (d > .02) alive = true;
    sh.el.style.transform = pose(c);
  }
  if (alive) requestAnimationFrame(tick); else running = false;
}
if (hero) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');   // less motion asked for: the pieces stay still
  hero.addEventListener('pointermove', e => {
    if (calm.matches) return;
    const b = hero.getBoundingClientRect();
    gx = (e.clientX - b.left) / b.width - .5; gy = (e.clientY - b.top) / b.height - .5;
    aim(); wake();
  }, { passive: true });
  hero.addEventListener('pointerleave', () => { gx = gy = 0; aim(); wake(); });
}

// A safety net for slower laptops: if the bending glass makes the page stutter (frames slower than ~30 a second
// over the first two seconds), the pieces switch to light frost, which costs far less.
function watchSpeed() {
  if (!lensOn) return;
  let n = 0, t0 = 0, slow = 0;
  const f = now => {
    if (!t0) t0 = now;
    if (++n < 90) return requestAnimationFrame(f);
    const avg = (now - t0) / n;
    n = 0; t0 = now;
    slow = avg > 40 && document.visibilityState === 'visible' && document.hasFocus() ? slow + 1 : 0;
    if (slow < 3) return requestAnimationFrame(f);     // three slow stretches in a row, about five seconds
    {
      lensOn = false;
      shards.forEach(sh => { sh.el.style.backdropFilter = sh.el.style.webkitBackdropFilter = 'blur(1.2px) saturate(1.15) brightness(1.05)'; });
      if (defs) defs.replaceChildren();
    }
  };
  requestAnimationFrame(f);
}

if (svg && hero) {
  draw();
  setTimeout(watchSpeed, 4000);   // after the start-up (models loading), not during it
  let t;
  addEventListener('resize', () => { clearTimeout(t); t = setTimeout(draw, 80); });
}
