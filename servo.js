// Thiran AI website: the SG90 servo at the end of the wire. The wire plugs into the servo's connector; when the wire
// arrives, the servo's arm sweeps to and fro, as a real SG90 does (half a turn each way).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const canvas = document.querySelector('canvas.servo');
if (canvas) start();

function start() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = .7;
  const key = new THREE.DirectionalLight(0xfff4e6, 1.4); key.position.set(-3, 8, 6); scene.add(key);
  const camera = new THREE.PerspectiveCamera(28, 1, .1, 200);

  const servo = new THREE.Group();
  servo.rotation.y = -Math.PI / 2;      // the cable and its plug point left, towards the wire coming down the rail
  scene.add(servo);
  let horn = null, plug = null, active = false, visible = false;
  const centre = new THREE.Vector3();

  addEventListener('thiran:wire-end', e => { active = e.detail; });
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(canvas);

  // The model loads only when the visitor scrolls near it, so the opening screen loads faster.
  new Promise(res => { const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { o.disconnect(); res(); } }, { rootMargin: '900px 0px' }); o.observe(canvas); })
  .then(() => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('models/servo.glb')).then(g => {
    g.scene.updateMatrixWorld(true);
    const meshes = [];
    g.scene.traverse(o => { if (o.isMesh) meshes.push(o); });
    // The arm was "body.116" in the model and the cable's plug "body.459"; find them by name before they are moved.
    const under = (m, re) => { for (let n = m.parent; n; n = n.parent) if (re.test(n.name)) return true; return false; };
    const arm = meshes.find(m => under(m, /^body\.?116/)), plugMesh = meshes.find(m => under(m, /^body\.?459/));
    for (const m of meshes) {           // keep every piece where the model put it, in one flat group
      const w = m.matrixWorld.clone(); m.removeFromParent(); w.decompose(m.position, m.quaternion, m.scale); servo.add(m);
    }
    // Measure in the servo's own space (not yet turned), then turn it back.
    const turn = servo.rotation.y; servo.rotation.y = 0; servo.updateMatrixWorld(true);
    const hb = new THREE.Box3().setFromObject(arm), hc = hb.getCenter(new THREE.Vector3());
    const shaft = new THREE.Vector3(.17, hc.y, hc.z);     // the output shaft, at the arm's round end
    const pivot = new THREE.Group(); pivot.position.copy(shaft); servo.add(pivot);
    arm.position.sub(shaft); pivot.add(arm);
    horn = pivot;
    plug = plugMesh;
    servo.rotation.y = turn; servo.updateMatrixWorld(true);
    new THREE.Box3().setFromObject(servo).getCenter(centre);
    layout();
  }).catch(err => console.error('servo did not load', err));

  function layout() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    camera.position.set(centre.x + 1.5, centre.y + 9, centre.z + 17);
    camera.lookAt(centre);
    camera.updateMatrixWorld();
    if (plug) {
      // Tell the page where the plug is, so the wire ends in it.
      servo.updateMatrixWorld(true);
      const p = new THREE.Box3().setFromObject(plug).getCenter(new THREE.Vector3()).project(camera);
      canvas.dataset.plugX = ((p.x + 1) / 2 * w).toFixed(1);
      canvas.dataset.plugY = ((1 - p.y) / 2 * h).toFixed(1);
      dispatchEvent(new Event('thiran:servo-ready'));
    }
    renderer.render(scene, camera);
  }
  addEventListener('resize', layout);

  const clock = new THREE.Clock();
  let angle = 0, spin = 0;
  (function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(.05, clock.getDelta());
    if (!visible || !horn) return;
    spin = active ? spin + dt : 0;
    // Sweep 0 to 180 degrees and back, about once a second and a half; at rest it eases back to 0.
    const goal = active ? (1 - Math.cos(spin * 4.2)) / 2 * Math.PI : 0;
    angle += (goal - angle) * Math.min(1, dt * 14);
    horn.rotation.y = angle;
    renderer.render(scene, camera);
  })();
}
