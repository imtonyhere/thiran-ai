// Thiran AI website, the end of the page: every part flies onto one breadboard as you scroll, our Wi-Fi board joins
// with three jumper wires, and then a red, a green and a blue LED blink in turn (Thiran in the corner is happy then).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeBoardB } from './boards.js?v=30';

const section = document.querySelector('.start');
const canvas = section.querySelector('canvas.assembly');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.6;
const key = new THREE.DirectionalLight(0xfff4e6, 1.5); key.position.set(-.1, .3, .2); scene.add(key);

const camera = new THREE.PerspectiveCamera(30, 1, 0.005, 5);
const LOOK = new THREE.Vector3(0, .012, 0);   // the board fills the strip under the words

// Everything sits in one group, turned so the breadboard lies across the screen (its long side left to right).
const board = new THREE.Group();
board.rotation.y = Math.PI / 2;
board.position.x = -.028;   // centre the breadboard and the Wi-Fi board together
scene.add(board);

// Lift a part out of its model but keep where the model put it (size, turn and place), in world units.
function lift(obj) {
  obj.updateWorldMatrix(true, true);
  const m = obj.matrixWorld.clone();
  obj.removeFromParent();
  m.decompose(obj.position, obj.quaternion, obj.scale);
  return obj;
}

const parts = [];      // { obj, end: {p, q}, start: {p, q}, delay }
const leds = [];       // { mats, colour, light }
let wires = [];
const COLOURS = [0xff2a1f, 0x2bdc5c, 0x2f6bff];

function addPart(obj, endPos, endQuat, order) {
  board.add(obj);
  const end = { p: endPos.clone(), q: endQuat.clone() };
  // Start somewhere around the board, up in the air, turned any way.
  const a = Math.random() * Math.PI * 2, r = .07 + Math.random() * .08;
  const start = {
    p: new THREE.Vector3(end.p.x + Math.cos(a) * r, end.p.y + .05 + Math.random() * .08, end.p.z + Math.sin(a) * r),
    q: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6)),
  };
  parts.push({ obj, end, start, order });
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
// The models load only when the visitor scrolls near Get started, so the opening screen loads faster.
const near = new Promise(res => { const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { o.disconnect(); res(); } }, { rootMargin: '900px 0px' }); o.observe(section); });
near.then(() => Promise.all(['parts'].map(m => loader.loadAsync('models/' + m + '.glb')))).then(([set]) => {
  set.scene.updateMatrixWorld(true);
  let root = set.scene;
  while (root.children.length === 1) root = root.children[0];
  const kids = [...root.children];
  let ledPart = null;
  for (const k of kids) {
    const o = lift(k);
    if (k.name.startsWith('Breadboard')) { board.add(o); continue; }   // the breadboard is there from the start
    if (k.name.startsWith('Diode-Light-Emitting')) { ledPart = o; continue; }
    addPart(o, o.position, o.quaternion);
  }

  // Three LEDs in a column (red, green, blue), each a copy of the set's LED with its own colour.
  if (ledPart) {
    const box = new THREE.Box3().setFromObject(ledPart), c = box.getCenter(new THREE.Vector3());
    [-.0335, -.0255, -.0175].forEach((z, i) => {
      const o = i === 0 ? ledPart : ledPart.clone(true);
      const mats = [];
      // The LED's body is the mesh that is neither its legs nor its reflector; its colour was painted on, so it gets a
      // plain coloured material that can light up.
      o.traverse(m => {
        if (!m.isMesh) return;
        let n = m, inner = false;
        while (n && n !== o) { if (/^(Legs|Reflector)/.test(n.name)) inner = true; n = n.parent; }
        if (inner) return;
        m.material = new THREE.MeshStandardMaterial({ color: new THREE.Color(COLOURS[i]).multiplyScalar(.5), roughness: .25, metalness: 0,
          transparent: true, opacity: .92, emissive: new THREE.Color(COLOURS[i]), emissiveIntensity: 0 });
        mats.push(m.material);
      });
      const p = o.position.clone().add(new THREE.Vector3(.0058 - c.x, 0, z - c.z));
      addPart(o, p, o.quaternion);
      const light = new THREE.PointLight(COLOURS[i], 0, .05, 2);
      light.position.set(.0058, c.y + .006, z);
      board.add(light);
      leds.push({ mats, light });
    });
  }

  // Our own slim Wi-Fi board (boards.js) stands on its pins beside the breadboard, life size, its long side along it.
  const dev = makeBoardB();
  const eb = new THREE.Box3().setFromObject(dev), es = eb.getSize(new THREE.Vector3()), ec = eb.getCenter(new THREE.Vector3());
  const holder = new THREE.Group(); dev.position.sub(ec); holder.add(dev);
  addPart(holder, new THREE.Vector3(0, es.y / 2, .0405 + .007 + es.x / 2), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)));
  const devNear = .0405 + .007 + .01;   // where the wires leave the Wi-Fi board, near its end by the breadboard

  // Three jumper wires from the Wi-Fi board to the LEDs, like real ones: each end is a black plug housing standing straight
  // up on its pin, and the glossy insulated wire rises out of it, arcs over and comes down into the other one.
  // They grow in after the parts land.
  const housingGeo = new THREE.BoxGeometry(.0025, .0075, .0025);
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: .55 });
  const pinGeo = new THREE.CylinderGeometry(.00032, .00032, .003, 8);
  const pinMat = new THREE.MeshStandardMaterial({ color: 0xd8c27a, roughness: .3, metalness: 1 });
  const plugAt = p => {
    const g = new THREE.Group();
    const h = new THREE.Mesh(housingGeo, housingMat); h.position.y = .0045; g.add(h);
    const pin = new THREE.Mesh(pinGeo, pinMat); pin.position.y = .0002; g.add(pin);
    g.position.copy(p); g.visible = false; board.add(g);
    return g;
  };
  wires = [-.0335, -.0255, -.0175].map((z, i) => {
    const from = new THREE.Vector3(-.0105, es.y + .001, devNear + i * .0028), to = new THREE.Vector3(.0058 + .004, .0045, z + .002);
    const up = .0085;   // the wire leaves the top of each housing
    const top = Math.max(from.y, to.y) + .02 + i * .005;
    const curve = new THREE.CatmullRomCurve3([
      from.clone().setY(from.y + up), from.clone().setY(from.y + up + .006),
      from.clone().lerp(to, .5).setY(top),
      to.clone().setY(to.y + up + .006), to.clone().setY(to.y + up),
    ], false, 'centripetal');
    const geo = new THREE.TubeGeometry(curve, 120, .0008, 12, false);
    const mat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(COLOURS[i]).multiplyScalar(.55), roughness: .35, clearcoat: .8, clearcoatRoughness: .25 });
    const mesh = new THREE.Mesh(geo, mat);
    geo.setDrawRange(0, 0);
    board.add(mesh);
    return { mesh, count: geo.index.count, plugs: [plugAt(from), plugAt(to)] };
  });

  // Fly in a sensible order: big parts first, the LEDs last, the Pi just before them.
  parts.forEach((p, i) => { p.order = p.order ?? i; });
  parts.forEach((p, i) => { p.delay = (i / parts.length) * .55; });
  layout();
}).catch(err => console.error('assembly did not load', err));

// ------------------------------------------------------------------ scroll, motion, blinking
let W = 1, H = 1;
function layout() {
  W = canvas.clientWidth; H = canvas.clientHeight;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  camera.fov = W / H < .9 ? 46 : 30;
  camera.updateProjectionMatrix();
}
addEventListener('resize', layout);

let visible = false;
// It plays by itself (about 3 seconds) once a good part of Get started is on screen, and again on the next visit.
let startedAt = null;
new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (!visible) startedAt = null; }, { threshold: [0, .3] }).observe(section);
new IntersectionObserver(([e]) => { if (e.isIntersecting && startedAt === null) startedAt = performance.now(); }, { threshold: .3 }).observe(section);

const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
addEventListener('pointermove', e => { mouse.tx = e.clientX / innerWidth - .5; mouse.ty = e.clientY / innerHeight - .5; }, { passive: true });

const backOut = x => { const c = 1.4; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));


const clock = new THREE.Clock();
let shownPlaced = -1, blinking = false;
function frame() {
  requestAnimationFrame(frame);
  if (!visible || !parts.length) {
    if (blinking) { blinking = false; shownPlaced = -1; dispatchEvent(new CustomEvent('thiran:blink', { detail: false })); }
    return;
  }
  const t = clock.getElapsedTime();
  const build = startedAt === null ? 0 : clamp((performance.now() - startedAt) / 3400);

  let placed = 0;
  for (const part of parts) {
    const k = clamp((build - part.delay) / .45);
    const e = backOut(k);
    part.obj.position.lerpVectors(part.start.p, part.end.p, e);
    part.obj.quaternion.slerpQuaternions(part.start.q, part.end.q, clamp(k * 1.2));
    if (k >= 1) placed++;
  }
  const wireK = clamp((build - .85) / .15);
  for (const w of wires) {
    w.mesh.geometry.setDrawRange(0, Math.floor(w.count * wireK / 3) * 3);
    w.plugs[0].visible = wireK > 0; w.plugs[1].visible = wireK >= 1;
  }

  const done = placed === parts.length && wireK >= 1;
  // Blink: red, green, blue in turn, then all three together, and round again.
  const step = Math.floor(t / .38) % 5;
  leds.forEach((l, i) => {
    const on = done && (step === i || step === 4);
    const v = on ? 2.6 : 0;
    l.mats.forEach(m => { m.emissiveIntensity += (v - m.emissiveIntensity) * .5; });
    l.light.intensity += ((on ? .02 : 0) - l.light.intensity) * .5;
  });

  if (placed !== shownPlaced || done !== blinking) {
    shownPlaced = placed; blinking = done;
    dispatchEvent(new CustomEvent('thiran:blink', { detail: done }));
  }

  // The camera drifts a little with the mouse and slowly comes round as the parts land.
  mouse.x += (mouse.tx - mouse.x) * .05; mouse.y += (mouse.ty - mouse.y) * .05;
  const ang = -.5 + build * .5 + mouse.x * .35;
  const dist = W / H < .9 ? .3 : .19;
  camera.position.set(Math.sin(ang) * dist, .13 - mouse.y * .04 + (1 - build) * .03, Math.cos(ang) * dist);
  camera.lookAt(LOOK);
  renderer.render(scene, camera);
}
layout();
frame();
