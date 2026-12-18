// Thiran AI website: liquid glass buttons, our own take on the idea. The button is a lens: whatever is behind it (the
// cracks, the floating parts) bends at its rounded rim, as through a thick piece of glass. Chrome and Edge can bend
// the backdrop with an SVG filter; other browsers get frosted glass instead. Pressing springs it (it swells a little
// and squishes towards a drag), and letting go bounces it back. No glow: the rim's light is drawn as the glass's edge.
// Use: <a class="btn" data-glass>…</a>. data-glass="spring" gives a solid button only the spring.
const NS = 'http://www.w3.org/2000/svg';
const ua = navigator.userAgent;
const BENDS = /(Chrome|Chromium|Edg)\/\d+/.test(ua) && !/Firefox\//.test(ua);
let defs = null;

function defsHost() {
  if (defs) return defs;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none';
  defs = document.createElementNS(NS, 'defs');
  svg.appendChild(defs);
  document.body.appendChild(svg);
  return defs;
}

// The bend map: for each point near the rim, which way (red = across, green = up and down) and how far the view
// behind is pulled, strongest right at the edge and fading over `bezel` pixels, like the curve of a lens.
function bendMap(w, h, radius, bezel) {
  const k = Math.min(2, devicePixelRatio || 1), cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const ctx = c.getContext('2d'), img = ctx.createImageData(cw, ch), data = img.data;
  const hw = w / 2, hh = h / 2, r = Math.min(radius, hw, hh);
  const sat = v => v < 0 ? 0 : v > 1 ? 1 : v;
  for (let j = 0; j < ch; j++) {
    const py = (j + .5) / k - hh;
    for (let i = 0; i < cw; i++) {
      const px = (i + .5) / k - hw;
      const qx = Math.abs(px) - (hw - r), qy = Math.abs(py) - (hh - r);
      let d, nx, ny;
      if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy) || 1; d = l - r; nx = qx / l * Math.sign(px); ny = qy / l * Math.sign(py); }
      else if (qx > qy) { d = qx - r; nx = Math.sign(px) || 1; ny = 0; }
      else { d = qy - r; nx = 0; ny = Math.sign(py) || 1; }
      const depth = sat(-d / bezel), edge = 1 - Math.sqrt(Math.max(0, (2 - depth) * depth));
      const o = (j * cw + i) * 4;
      data[o] = Math.round(255 * (.5 - nx * edge * .5));
      data[o + 1] = Math.round(255 * (.5 - ny * edge * .5));
      data[o + 2] = 128;
      data[o + 3] = Math.round(255 * sat(.5 - d));
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

let uid = 0;
function makeGlass(btn) {
  const lens = document.createElement('span');
  lens.className = 'lg-lens';
  lens.setAttribute('aria-hidden', 'true');
  btn.prepend(lens);
  btn.classList.add('lg');
  let filter = null, last = '';
  const build = () => {
    const w = Math.round(btn.offsetWidth), h = Math.round(btn.offsetHeight);
    if (w < 4 || h < 4) return;
    const key = w + 'x' + h;
    if (key === last) return;
    last = key;
    if (!BENDS) { lens.style.backdropFilter = lens.style.webkitBackdropFilter = 'blur(8px) saturate(1.35) brightness(1.08)'; return; }
    const radius = parseFloat(getComputedStyle(btn).borderTopLeftRadius) || h / 2;
    const bezel = Math.min(18, Math.min(w, h) / 2), bend = 16;
    const id = 'lg' + (++uid);
    filter?.remove();
    filter = document.createElementNS(NS, 'filter');
    filter.setAttribute('id', id);
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    filter.innerHTML =
      `<feImage href="${bendMap(w, h, radius, bezel)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="field"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="field" scale="${bend * 2}" xChannelSelector="R" yChannelSelector="G" result="bent"/>` +
      `<feComponentTransfer in="bent" result="tone"><feFuncR type="linear" slope="1.05" intercept=".03"/><feFuncG type="linear" slope="1.05" intercept=".03"/><feFuncB type="linear" slope="1.05" intercept=".035"/></feComponentTransfer>` +
      `<feComposite in="tone" in2="field" operator="in"/>`;
    defsHost().appendChild(filter);
    lens.style.backdropFilter = lens.style.webkitBackdropFilter = `url(#${id}) blur(.6px) saturate(1.3)`;
  };
  build();
  new ResizeObserver(build).observe(btn);
}

// The spring: swell on press, squish towards a drag (a rubber band: the further you pull, the less it follows),
// bounce back on release.
function makeSpring(btn) {
  const s = { press: 0, pv: 0, tx: 0, txv: 0, ty: 0, tyv: 0, P: 0, X: 0, Y: 0 };
  let down = null, raf = 0, prev = 0;
  const band = (o, lim) => Math.sign(o) * lim * (1 - 1 / (Math.abs(o) * .55 / lim + 1));
  const step = (v, vel, target, stiff, damp, dt) => { const a = -stiff * (v - target) - damp * vel; vel += a * dt; return [v + vel * dt, vel]; };
  const frame = now => {
    const dt = Math.min(.033, prev ? (now - prev) / 1000 : 1 / 60); prev = now;
    const soft = down ? [380, 26] : [210, 11];     // pressing is firm; letting go bounces
    [s.press, s.pv] = step(s.press, s.pv, s.P, ...soft, dt);
    [s.tx, s.txv] = step(s.tx, s.txv, s.X, ...soft, dt);
    [s.ty, s.tyv] = step(s.ty, s.tyv, s.Y, ...soft, dt);
    const w = btn.offsetWidth || 1, h = btn.offsetHeight || 1;
    const grow = Math.min(.1, 7 / Math.max(w, h)) * s.press;
    const ex = Math.min(.1, .5 * Math.abs(s.tx) / w), ey = Math.min(.1, .5 * Math.abs(s.ty) / h);
    btn.style.translate = `${s.tx.toFixed(2)}px ${s.ty.toFixed(2)}px`;
    btn.style.scale = `${((1 + grow) * (1 + ex) / Math.sqrt(1 + ey)).toFixed(4)} ${((1 + grow) * (1 + ey) / Math.sqrt(1 + ex)).toFixed(4)}`;
    const still = !down && Math.abs(s.press - s.P) + Math.abs(s.pv) + Math.abs(s.tx) + Math.abs(s.txv) + Math.abs(s.ty) + Math.abs(s.tyv) < .002;
    if (still) { btn.style.translate = btn.style.scale = ''; raf = 0; prev = 0; return; }
    raf = requestAnimationFrame(frame);
  };
  const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
  btn.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const r = btn.getBoundingClientRect();
    down = { id: e.pointerId, cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height };
    s.P = 1; wake();
  });
  addEventListener('pointermove', e => {
    if (!down || e.pointerId !== down.id) return;
    const ox = e.clientX - Math.max(down.cx - down.w / 2, Math.min(down.cx + down.w / 2, e.clientX));
    const oy = e.clientY - Math.max(down.cy - down.h / 2, Math.min(down.cy + down.h / 2, e.clientY));
    s.X = band(ox, 10); s.Y = band(oy, 10); wake();
  }, { passive: true });
  const up = e => { if (!down || (e && e.pointerId !== down.id)) return; down = null; s.P = 0; s.X = s.Y = 0; wake(); };
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
  btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { s.P = 1; wake(); setTimeout(() => { s.P = 0; wake(); }, 140); } });
}

document.querySelectorAll('[data-glass]').forEach(btn => {
  if (btn.dataset.glass !== 'spring') makeGlass(btn);
  makeSpring(btn);
});
