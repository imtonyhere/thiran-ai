// Thiran AI website: the floating parts behind the cracked glass, the wire that comes through the crack and runs
// down the page as the line of "How it works", and the scroll reveals.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeBoardA } from './boards.js?v=30';

const hero = document.querySelector('.hero');
const canvas = hero.querySelector('canvas.scene');
// The hole in the glass: the middle of the chipped edge in the crack drawing (viewBox 800 x 450, stretched to the hero).
const HOLE = { x: .82, y: .27 };

// ------------------------------------------------------------------ 3D scene
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const key = new THREE.DirectionalLight(0xfff4e6, 1.6); key.position.set(-4, 6, 5); scene.add(key);
const rim = new THREE.DirectionalLight(0x9fd8cc, 0.9); rim.position.set(5, -2, -3); scene.add(rim);

const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
const CAM_Z = 12;
camera.position.set(0, 0, CAM_Z);

// A point in the hero (0..1 across, 0..1 down) at depth z, in world space, for the current camera.
const ray = new THREE.Vector3();
function worldAt(nx, ny, z) {
  ray.set(nx * 2 - 1, -(ny * 2 - 1), 0.5).unproject(camera).sub(camera.position).normalize();
  const t = (z - camera.position.z) / ray.z;
  return camera.position.clone().addScaledVector(ray, t);
}
// How tall the view is, in world units, at depth z.
const viewHeightAt = z => 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * (camera.position.z - z);

// Wrap an object so it turns around its own middle (or around a chosen point) and has a known size.
function pivot(obj, size, around) {
  // Keep the part where its model put it (size and turn) when it leaves the model.
  obj.updateWorldMatrix(true, true);
  const m = obj.matrixWorld.clone();
  obj.removeFromParent();
  m.decompose(obj.position, obj.quaternion, obj.scale);
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const centre = around || box.getCenter(new THREE.Vector3());
  const big = box.getSize(new THREE.Vector3());
  const inner = new THREE.Group(); inner.add(obj); obj.position.sub(centre);
  const outer = new THREE.Group(); outer.add(inner);
  outer.userData.unit = Math.max(big.x, big.y, big.z);
  outer.userData.size = size;
  return outer;
}

// Where each part floats: x, y in the hero (0..1), depth, size as a share of the view height, and its own motion.
const PLACES = {
  cm4:                       { x: .17, y: .30, z: -2.5, size: .30, tilt: [.35, .45, -.15], spin: 0 },
  'Capacitor-Cylindrical_6': { x: .37, y: .17, z: .5,   size: .13, tilt: [.4, 0, .5],   spin: .18 },
  'Resistor-Axial_Blue_9':   { x: .89, y: .72, z: 0,    size: .13, tilt: [.2, .3, 1.1], spin: .14, narrow: { x: .92, y: .93 } },
  'TO-220_18':               { x: .08, y: .74, z: -1,   size: .14, tilt: [.3, .6, -.3], spin: .12, narrow: { x: .07, y: .94 } },
  Button_33:                 { x: .56, y: .11, z: -3,   size: .07, tilt: [.8, .2, 0],   spin: .2, hideSmall: true },
  'Inductor-Radial_38':      { x: .94, y: .20, z: -1.5, size: .10, tilt: [.5, 0, .3],   spin: .16, hideSmall: true },
  'Diode-Light-Emitting_2':  { x: .66, y: .10, z: -5,   size: .09, tilt: [0, 0, .4],    spin: .22, hideSmall: true },
  // our own blue microcontroller board (boards.js)
  boardA:                    { x: .92, y: .5,  z: -1.5, size: .2,  tilt: [.55, -.6, .2], spin: 0, narrow: { x: .1, y: .64 } },
};
const floaters = [];
let led = null;
const LED_TURN = [0, 1.2, 0];


const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
Promise.all(['cm4', 'parts', 'led'].map(m => loader.loadAsync('models/' + m + '.glb').catch(() => null))).then(([cm4, parts, ledModel]) => {
  add('cm4', cm4.scene);
  add('boardA', makeBoardA());
  let root = parts.scene;
  while (root.children.length === 1) root = root.children[0];
  for (const child of [...root.children]) if (PLACES[child.name]) add(child.name, child);

  // The LED character, without its glowing tile floor; turned so its wire's end sits in the hole.
  const meshes = [];
  ledModel.scene.traverse(o => { if (o.isMesh) meshes.push(o); });
  meshes.forEach((m, i) => { m.visible = i === 0; });
  ledModel.scene.updateMatrixWorld(true);
  const body = meshes[0], p = body.geometry.attributes.position, v = new THREE.Vector3(), end = new THREE.Vector3(Infinity);
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(body.matrixWorld); if (v.x < end.x) end.copy(v); }
  const only = body;
  led = pivot(only, .34, end);
  led.userData.base = { x: HOLE.x, y: HOLE.y, z: 0 };
  scene.add(led);
  layout();
  hero.classList.add('ready');
}).catch(err => console.error('3D parts did not load', err));

function add(name, obj) {
  const place = PLACES[name];
  const g = pivot(obj, place.size);
  g.userData.base = place;
  g.userData.phase = Math.random() * Math.PI * 2;
  g.rotation.set(...place.tilt);
  scene.add(g);
  floaters.push(g);
}

function scaleFor(g) {
  const z = g.userData.base.z;
  g.scale.setScalar(viewHeightAt(z) * g.userData.size * (g.userData.k || 1) / g.userData.unit);
}

let W = 1, H = 1;
function layout() {
  W = hero.clientWidth; H = hero.clientHeight;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  // On narrow screens pull the camera back a little so the parts stay in view.
  camera.fov = W / H < .8 ? 42 : 30;
  camera.updateProjectionMatrix();
  // Small screens (under 700 px wide): three parts fewer, the rest a fifth smaller, so the words stay clear.
  const small = W < 700;
  for (const g of floaters) { g.visible = !(small && g.userData.base.hideSmall); g.userData.k = small ? .8 : 1; scaleFor(g); }
  if (led) scaleFor(led);
}

// ------------------------------------------------------------------ motion
const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
const pointer = { x: -9999, y: -9999, speed: 0 };
addEventListener('pointermove', e => {
  mouse.tx = e.clientX / innerWidth - .5; mouse.ty = e.clientY / innerHeight - .5;
  const r = hero.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  pointer.speed = Math.min(60, Math.hypot(x - pointer.x, y - pointer.y)); pointer.x = x; pointer.y = y;
}, { passive: true });
hero.addEventListener('pointerleave', () => { pointer.x = pointer.y = -9999; });

// A part near the mouse leans away from it and turns to face it; a quick pass sets it spinning a little.
const scr = new THREE.Vector3();
const buddyEl = document.getElementById('mascot');
const buddy = { x: 0, y: 0, r: 0 };
function findBuddy() {
  if (!buddyEl) return;
  const m = buddyEl.getBoundingClientRect(), h = hero.getBoundingClientRect();
  buddy.x = m.left + m.width / 2 - h.left; buddy.y = m.top + m.height / 2 - h.top; buddy.r = m.width / 2 + 4;
}
function react(g, at, z, pinned) {
  const u = g.userData; u.push ||= { x: 0, y: 0, rx: 0, ry: 0, spin: 0, extra: 0 };
  scr.copy(at).project(camera);
  const sx = (scr.x + 1) / 2 * W, sy = (1 - scr.y) / 2 * H, dx = sx - pointer.x, dy = sy - pointer.y, d = Math.hypot(dx, dy);
  const R = Math.max(160, W * .14), k = d < R ? (1 - d / R) ** 2 : 0;
  const px = viewHeightAt(z) / H, away = 70 * k;
  const tx = d ? dx / d * away * px : 0, ty = d ? -dy / d * away * px : 0;
  u.push.x += (tx - u.push.x) * .08; u.push.y += (ty - u.push.y) * .08;
  u.push.rx += ((d ? -dy / d : 0) * .7 * k - u.push.rx) * .08; u.push.ry += ((d ? -dx / d : 0) * .7 * k - u.push.ry) * .08;
  u.push.spin += (k * pointer.speed * .004 - u.push.spin) * .05; u.push.extra += u.push.spin;
  return u.push;
}


let heroVisible = true;
new IntersectionObserver(([e]) => { heroVisible = e.isIntersecting; }).observe(hero);

// ------------------------------------------------------------------ the parts drift, and bump into things
// Each part drifts on its own slowly turning course, gets out of the mouse's way, keeps clear of the words and the
// edges, and bounces off the other parts, off the LED in the crack, and off Thiran in the corner (who reacts).
let words = null, wordsAt = -9, ledKick = 0;
function simulate(dt, t) {
  if (t - wordsAt > 1) {
    const b = textBox(), h = hero.getBoundingClientRect();
    words = { l: b.left - h.left - scrollX, r: b.right - h.left - scrollX, t: b.top - h.top - scrollY, b: b.bottom - h.top - scrollY };
    wordsAt = t;
  }
  const bodies = [];
  for (const g of floaters) {
    const u = g.userData, b = u.base;
    if (!g.visible) continue;
    if (!u.sim) {
      const n = W / H < 1.5 && b.narrow ? b.narrow : b, a = u.phase;
      u.sim = { x: n.x * W, y: n.y * H, vx: Math.cos(a) * 15, vy: Math.sin(a) * 15, head: a, spinV: 0, spin: 0, hit: new Set() };
    }
    const m = u.sim;
    m.r = u.size * (u.k || 1) * H * .4;
    // its own course: a heading that turns slowly, at a calm drifting speed
    m.head += (Math.sin(t * .37 + u.phase * 3) + Math.sin(t * .13 + u.phase)) * .7 * dt;
    const want = calm ? 0 : 14 + u.phase * 3;
    m.vx += (Math.cos(m.head) * want - m.vx) * .6 * dt; m.vy += (Math.sin(m.head) * want - m.vy) * .6 * dt;
    // walls: the whole part stays inside the opening screen (below the top bar), so none slides off its edges and
    // looks cut off; past a wall it is pushed back firmly and its speed into the wall is taken away
    const k = 9, lo = m.r * 1.2;
    if (m.x < lo) { m.vx += (lo - m.x) * k * dt; if (m.vx < 0) m.vx *= .9; }
    if (m.x > W - lo) { m.vx -= (m.x - W + lo) * k * dt; if (m.vx > 0) m.vx *= .9; }
    if (m.y < 76 + lo) { m.vy += (76 + lo - m.y) * k * dt; if (m.vy < 0) m.vy *= .9; }
    if (m.y > H - lo) { m.vy -= (m.y - H + lo) * k * dt; if (m.vy > 0) m.vy *= .9; }
    // a gentle pull home: free to drift, but drawn back towards its own area, so the parts stay spread round the
    // words instead of collecting in an empty corner
    const home = W / H < 1.5 && b.narrow ? b.narrow : b;
    const hx = Math.min(W - lo, Math.max(lo, home.x * W)), hy = Math.min(H - lo, Math.max(76 + lo, home.y * H));
    m.vx += (hx - m.x) * .06 * dt; m.vy += (hy - m.y) * .06 * dt;
    // keep clear of the words, gently: out by the nearest side
    if (words) {
      const pad = m.r * .45, L = words.l - pad, R2 = words.r + pad, T = words.t - pad, B = words.b + pad;
      if (m.x > L && m.x < R2 && m.y > T && m.y < B) {
        const dl = m.x - L, dr = R2 - m.x, du = m.y - T, dd = B - m.y, mn = Math.min(dl, dr, du, dd), f = 3 * dt;
        if (mn === dl) m.vx -= dl * f; else if (mn === dr) m.vx += dr * f; else if (mn === du) m.vy -= du * f; else m.vy += dd * f;
      }
    }
    // out of the mouse's way; a quick pass sets it spinning
    const dx = m.x - pointer.x, dy = m.y - pointer.y, d = Math.hypot(dx, dy), RR = Math.max(160, W * .14);
    if (!calm && d < RR && d > 1) { const f = (1 - d / RR) ** 2 * 900 * dt; m.vx += dx / d * f; m.vy += dy / d * f; m.spinV += (1 - d / RR) * pointer.speed * .003; }
    bodies.push(m);
  }
  // bumps between parts: they push apart and bounce, and both start to spin
  for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
    const A = bodies[i], B = bodies[j], dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy) || 1, min = (A.r + B.r) * .8;
    if (d >= min) continue;
    const nx = dx / d, ny = dy / d, o = (min - d) / 2;
    A.x -= nx * o; A.y -= ny * o; B.x += nx * o; B.y += ny * o;
    const vn = (B.vx - A.vx) * nx + (B.vy - A.vy) * ny;
    if (vn < 0) {
      const imp = -1.8 * vn / 2;
      A.vx -= imp * nx; A.vy -= imp * ny; B.vx += imp * nx; B.vy += imp * ny;
      A.spinV += (nx - ny) * Math.min(1.2, imp * .02); B.spinV -= (nx - ny) * Math.min(1.2, imp * .02);
    }
  }
  // bumps against the things that stay put: the LED in the crack, and Thiran in the corner
  const fixed = [{ id: 'led', x: HOLE.x * W, y: HOLE.y * H - H * .06, r: H * .07 }];
  if (buddy.r) fixed.push({ id: 'buddy', x: buddy.x, y: buddy.y, r: buddy.r });
  for (const m of bodies) for (const f of fixed) {
    const dx = m.x - f.x, dy = m.y - f.y, d = Math.hypot(dx, dy) || 1, min = m.r * .8 + f.r;
    if (d >= min) { m.hit.delete(f.id); continue; }
    const nx = dx / d, ny = dy / d;
    m.x = f.x + nx * min; m.y = f.y + ny * min;
    const vn = m.vx * nx + m.vy * ny;
    if (vn < 0) { m.vx -= 1.9 * vn * nx; m.vy -= 1.9 * vn * ny; }
    m.vx += nx * 40; m.vy += ny * 40;      // a little kick away, so it really bounces off
    m.spinV += .8;
    if (!m.hit.has(f.id)) {
      m.hit.add(f.id);
      if (f.id === 'buddy') dispatchEvent(new CustomEvent('thiran:bump', { detail: { dx: -nx, dy: -ny } }));
      else ledKick = .35;
    }
  }
  for (const m of bodies) {
    const sp = Math.hypot(m.vx, m.vy);
    if (sp > 260) { m.vx *= 260 / sp; m.vy *= 260 / sp; }
    m.x += m.vx * dt; m.y += m.vy * dt;
    m.spinV *= 1 - Math.min(1, 1.4 * dt); m.spin += m.spinV * dt * 4;
  }
}

// Calmer motion: people whose computer asks for less motion get no drifting parts and no parallax; everything else
// (the wire, the lamps, the servo, Thiran) still plays, as the owner wants animations to.
const calmQuery = matchMedia('(prefers-reduced-motion: reduce)');
let calm = calmQuery.matches;
calmQuery.addEventListener('change', e => { calm = e.matches; });

const clock = new THREE.Clock();
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(.05, clock.getDelta());
  const t = clock.elapsedTime;
  mouse.x += (mouse.tx - mouse.x) * .04; mouse.y += (mouse.ty - mouse.y) * .04;
  if (heroVisible) {
    findBuddy();
    camera.position.set(calm ? 0 : mouse.x * .8, calm ? 0 : -mouse.y * .5, CAM_Z);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    simulate(dt, t);
    for (const g of floaters) {
      if (!g.visible) continue;
      const b = g.userData.base, ph = g.userData.phase, m = g.userData.sim;
      g.position.copy(worldAt(m.x / W, m.y / H, b.z));
      g.position.y += Math.sin(t * .6 + ph) * viewHeightAt(b.z) * .012;
      g.rotation.x = b.tilt[0] + Math.sin(t * .4 + ph) * .15 + m.spin * .3;
      g.rotation.y = b.tilt[1] + (b.spin ? t * b.spin : Math.sin(t * .25 + ph) * .35) + m.spin;
      g.rotation.z = b.tilt[2] + Math.cos(t * .3 + ph) * .1;
    }
    if (led) {
      // The wire's end stays in the hole; the LED sways around it, as if the crack holds the wire.
      led.position.copy(worldAt(HOLE.x, HOLE.y, 0));
      // Its wire stays in the hole, so it only turns: towards the mouse when the mouse comes close.
      const lp = react(led, led.position, 0, true);
      ledKick *= .94;   // knocked by a passing part, it rocks and settles
      led.rotation.set(LED_TURN[0] + Math.sin(t * .7) * .06 + lp.rx * .6, LED_TURN[1] + Math.sin(t * .45) * .12 + lp.ry * .8, LED_TURN[2] + Math.sin(t * .55) * .05 + Math.sin(t * 14) * ledKick);
    }
    renderer.render(scene, camera);
  }
  drawWire();
}

// ------------------------------------------------------------------ the wire in front of the glass
const wireSvg = document.querySelector('.wire-front');
const layers = [...wireSvg.querySelectorAll('.w')];                // the insulated wire, drawn in layers
const copper = [...wireSvg.querySelectorAll('.w-strip, .w-copper, .w-copper-shine')];   // its bare end at the glass
const wire = layers[0];
const BARE = 18;   // pixels of bare copper
const cap = document.getElementById('wireCap');
const steps = [...document.querySelectorAll('.step')];
const endLine = document.querySelector('.servo-end');
const servoCanvas = document.querySelector('canvas.servo');
let samples = [], total = 0, drawn = 0;

function pageBox(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
}

// The hero's words, as one box (so the wire can go round them).
function textBox() {
  const r = document.createRange(); r.selectNodeContents(document.querySelector('.hero-copy'));
  let L = Infinity, R = -Infinity, T = Infinity, B = -Infinity;
  for (const q of r.getClientRects()) { if (!q.width) continue; L = Math.min(L, q.left); R = Math.max(R, q.right); T = Math.min(T, q.top); B = Math.max(B, q.bottom); }
  return { left: L + scrollX, right: R + scrollX, top: T + scrollY, bottom: B + scrollY };
}

function buildWire() {
  const hb = pageBox(hero);
  const hx = hb.x + HOLE.x * hb.w, hy = hb.y + HOLE.y * hb.h;
  const first = pageBox(steps[0].querySelector('.dot'));
  const railX = first.x + first.w / 2, y1 = first.y + first.h / 2;
  // The wire ends in the servo's plug (servo.js says where the plug is); until then, at the top of the servo's corner.
  const sb = pageBox(servoCanvas);
  const plugX = servoCanvas.dataset.plugX ? sb.x + +servoCanvas.dataset.plugX : railX;
  const endY = servoCanvas.dataset.plugY ? sb.y + +servoCanvas.dataset.plugY : pageBox(endLine).y + 14;
  const tb = textBox();
  const W = document.documentElement.clientWidth;
  // Out of the hole it falls down the right side, clear of the words, then swings left onto the rail and runs
  // down through every step.
  const side = Math.min(W - 18, Math.max(hx, tb.right + 32));
  const top = Math.max(hy + 40, tb.top - 30), bottom = hb.y + hb.h - 30;
  const land = pageBox(document.querySelector('.way header')).y - 36;  // on the rail before the heading
  const d2 = land - bottom;
  const d = `M${hx},${hy} C${hx},${hy + (top - hy) * .55} ${side},${top - (top - hy) * .45} ${side},${top}` +
            ` L${side},${bottom} C${side},${bottom + d2 * .55} ${railX},${land - d2 * .55} ${railX},${land}` +
            (plugX - railX > 6
              ? ` L${railX},${endY - 36} C${railX},${endY - 8} ${railX + (plugX - railX) * .3},${endY} ${plugX},${endY}`
              : ` L${railX},${endY}`);
  wireSvg.setAttribute('width', W);
  wireSvg.setAttribute('height', endY + 40);
  layers.forEach(l => l.setAttribute('d', d));
  copper.forEach(c => { c.setAttribute('d', d); c.style.strokeDasharray = `${BARE} 999999`; });
  cap.setAttribute('cx', plugX); cap.setAttribute('cy', endY);
  total = wire.getTotalLength();
  samples = [];
  for (let i = 0; i <= 800; i++) { const L = total * i / 800; samples.push([L, wire.getPointAtLength(L).y]); }
  layers.forEach(l => { l.style.strokeDasharray = `${total} ${total}`; });
  steps.forEach(s => { const b = pageBox(s.querySelector('.dot')); s.dataset.y = b.y + b.h / 2; });
}

let wireArrived = false;
function drawWire() {
  if (!samples.length) return;
  const reach = scrollY + innerHeight * .72;
  let goal = 0;
  for (const [L, y] of samples) { if (y <= reach) goal = L; else break; }
  drawn += (goal - drawn) * .08;
  layers.forEach(l => { l.style.strokeDashoffset = total - drawn; l.style.opacity = drawn > BARE ? 1 : 0; });
  copper.forEach(c => { c.style.opacity = drawn > 2 ? 1 : 0; });
  const tip = samples.find(([L]) => L >= drawn);
  const tipY = tip ? tip[1] : Infinity;
  steps.forEach(s => { s.classList.toggle('lit', tipY >= +s.dataset.y - 2); s.classList.toggle('near', tipY >= +s.dataset.y - 140); });
  cap.classList.toggle('near', drawn >= total - 140);
  const arrived = drawn >= total - 2;
  cap.classList.toggle('on', arrived);
  if (arrived !== wireArrived) { wireArrived = arrived; endLine.classList.toggle('on', arrived); dispatchEvent(new CustomEvent('thiran:wire-end', { detail: arrived })); }
}

// ------------------------------------------------------------------ Thiran, the mascot (face.js, the app's own face)
const host = document.getElementById('mascot');
if (host && window.ThiranFace) {
  const face = new ThiranFace(host, { size: 100 });
  face.lifeOn();
  // Happy while you reach for Download, and while the finished project blinks at the end of the page.
  let mood = 'rest', reaching = false, blinking = false, petting = false, petted = false;
  const feel = () => { const m = petted || reaching || blinking ? 'happy' : 'rest'; if (m !== mood) { mood = m; face.to(m, m === 'happy' ? 260 : 340); } };
  addEventListener('thiran:blink', e => { const was = blinking; blinking = e.detail; feel(); if (blinking && !was) face.flick(); });
  addEventListener('pointermove', e => { if (!petted && !face.seq && face.mode === 'face') face.follow(e.clientX, e.clientY, host.getBoundingClientRect()); }, { passive: true });
  // A happy flick when you click it.
  document.querySelectorAll('.btn-primary').forEach(b => {
    b.addEventListener('pointerenter', () => { reaching = true; feel(); });
    b.addEventListener('pointerleave', () => { reaching = false; feel(); });
    // Download pressed: Thiran looks at the button and cheers with a double hop and a happy flick.
    b.addEventListener('click', () => {
      const r = b.getBoundingClientRect(), m = host.getBoundingClientRect();
      const dx = r.left + r.width / 2 - (m.left + m.width / 2), dy = r.top + r.height / 2 - (m.top + m.height / 2), d = Math.hypot(dx, dy) || 1;
      face.lookAt(dx / d, dy / d, 80);
      host.classList.remove('cheer'); void host.offsetWidth; host.classList.add('cheer');
      face.flick();
      setTimeout(() => { host.classList.remove('cheer'); face.lookAt(0, 0, 200); }, 1300);
    });
  });
  host.addEventListener('click', () => face.flick());
  // Bumped by a floating part: jolted away from it, a look at it, a quick "ouch", then back to how it was.
  let ouch = 0;
  addEventListener('thiran:bump', e => {
    const { dx, dy } = e.detail;
    host.style.setProperty('--bx', (dx * 14).toFixed(1) + 'px');
    host.style.setProperty('--by', (dy * 14).toFixed(1) + 'px');
    host.classList.remove('bumped'); void host.offsetWidth; host.classList.add('bumped');
    face.lookAt(-dx, -dy, 60);
    if (!face.seq) face.oops();
    clearTimeout(ouch);
    ouch = setTimeout(() => { mood = ''; feel(); face.lookAt(0, 0, 200); }, 900);
  });
  // Petting: stroke Thiran with the mouse and it is happy, leaning into your hand with a contented wiggle; when you
  // stop, it settles back.
  let lastX = 0, lastY = 0, stroked = 0, rest = 0;
  host.addEventListener('pointerenter', e => { petting = true; stroked = 0; lastX = e.clientX; lastY = e.clientY; });
  host.addEventListener('pointermove', e => {
    if (!petting) return;
    stroked += Math.hypot(e.clientX - lastX, e.clientY - lastY); lastX = e.clientX; lastY = e.clientY;
    const b = host.getBoundingClientRect();
    host.style.setProperty('--px', ((e.clientX - b.left - b.width / 2) / b.width * 10).toFixed(1) + 'px');
    host.style.setProperty('--py', ((e.clientY - b.top - b.height / 2) / b.height * 10).toFixed(1) + 'px');
    if (stroked > 20 && !petted) { petted = true; host.classList.add('petted'); face.lookAt(0, -.3, 160); feel(); }
    clearTimeout(rest);
    rest = setTimeout(() => { if (petted) { petted = false; host.classList.remove('petted'); feel(); } }, 1200);   // stopped stroking
  });
  host.addEventListener('pointerleave', () => {
    petting = false; clearTimeout(rest);
    rest = setTimeout(() => { petted = false; host.classList.remove('petted'); feel(); face.lookAt(0, 0, 200); }, 400);
  });
}

// ------------------------------------------------------------------ reveals, sizes, start
const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .2 });
document.querySelectorAll('.reveal, .why .cols > div').forEach(el => io.observe(el));

let resizeTimer;
function relayout() { layout(); buildWire(); }
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(relayout, 80); });
addEventListener('thiran:servo-ready', () => buildWire());
document.fonts.ready.then(relayout);
relayout();
frame();

// ------------------------------------------------------------------ the Menu button (phones and tablets)
const menuBtn = document.querySelector('.menu-btn'), menu = document.getElementById('sections');
if (menuBtn && menu) {
  const set = open => { menu.classList.toggle('open', open); menuBtn.setAttribute('aria-expanded', String(open)); };
  menuBtn.addEventListener('click', () => set(!menu.classList.contains('open')));
  menu.addEventListener('click', e => { if (e.target.closest('a')) set(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && menu.classList.contains('open')) { set(false); menuBtn.focus(); } });
  addEventListener('click', e => { if (!e.target.closest('.menu-btn, #sections')) set(false); });
}
