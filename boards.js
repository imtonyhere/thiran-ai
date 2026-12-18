// Thiran AI website: two circuit boards, made here from simple shapes (Thiran's own, no downloaded models). Sizes are
// real-world, in metres, like the other parts. makeBoardA(): a blue microcontroller board with a USB socket, a power
// jack, a big chip, header rows, a crystal, capacitors, a reset button and small LEDs. makeBoardB(): a slim black
// Wi-Fi board with a shielded module and its antenna, a small USB socket, two buttons and two rows of pins underneath.
// The board's top face is at y = 0; parts sit on it.
import * as THREE from 'three';

const mat = (color, roughness = .55, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const M = {
  blue: mat(0x0f6a86, .5), black: mat(0x141414, .5), blackPcb: mat(0x15191e, .5), plastic: mat(0x1c1c1c, .45),
  silver: mat(0xc9cdd1, .3, 1), gold: mat(0xd9b35a, .3, 1), tin: mat(0xb8bcc0, .35, .9), white: mat(0xe9e6df, .6),
  red: mat(0xd8382c, .4), green: mat(0x2fae55, .4), amber: mat(0xd9962b, .4), cap: mat(0x2b3f8f, .45), crystal: mat(0xbfc3c7, .25, 1),
};

function box(g, w, h, d, material, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y + h / 2, z);
  g.add(m);
  return m;
}
function cyl(g, r, h, material, x, y, z, segs = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, segs), material);
  m.position.set(x, y + h / 2, z);
  g.add(m);
  return m;
}
// Many identical small pieces (pins, chip legs) as one instanced mesh: cheap to draw.
function many(g, geo, material, points) {
  const m = new THREE.InstancedMesh(geo, material, points.length), t = new THREE.Object3D();
  points.forEach((p, i) => { t.position.set(p[0], p[1], p[2]); t.updateMatrix(); m.setMatrixAt(i, t.matrix); });
  g.add(m);
  return m;
}
// A row of female header sockets: black strip with a dark hole for each pin.
function headerRow(g, n, x0, z, pitch = .00254) {
  const len = n * pitch;
  box(g, len, .0085, .0025, M.plastic, x0 + len / 2, 0, z);
  many(g, new THREE.BoxGeometry(.0009, .0002, .0009), M.black, Array.from({ length: n }, (_, i) => [x0 + pitch / 2 + i * pitch, .0086, z]));
}

export function makeBoardA() {
  const g = new THREE.Group(), W = .0686, D = .0534, T = .0016;
  box(g, W, T, D, M.blue, 0, -T, 0);
  // mounting holes (dark rings) in the corners
  for (const [x, z] of [[-.0310, -.0240], [.0280, -.0240], [-.0300, .0230], [.0310, .0150]]) cyl(g, .0016, .0002, M.tin, x, 0, z, 20);
  // USB socket and power jack overhang the left edge
  box(g, .016, .011, .012, M.silver, -W / 2 + .0055, 0, -.0130);
  box(g, .014, .011, .009, M.black, -W / 2 + .0040, 0, .0175);
  cyl(g, .0022, .0004, M.silver, -W / 2 - .0028, .0055, .0175);
  // the big chip (28 legs) and its legs
  const cx = .0085, cz = .0105;
  box(g, .0355, .0040, .0075, M.black, cx, .0002, cz);
  const legs = [];
  for (let i = 0; i < 14; i++) { const x = cx - .0165 + i * .00254; legs.push([x, .0012, cz - .0043], [x, .0012, cz + .0043]); }
  many(g, new THREE.BoxGeometry(.0006, .0026, .0008), M.tin, legs);
  // header rows along both long edges
  headerRow(g, 10, -.0060, -D / 2 + .0021);
  headerRow(g, 8, -.0300, -D / 2 + .0021);   // a shorter row beside it
  headerRow(g, 8, -.0060, D / 2 - .0021);
  headerRow(g, 6, .0170, D / 2 - .0021);
  // a small 2x3 pin block at the right edge
  many(g, new THREE.BoxGeometry(.0006, .006, .0006), M.gold, [0, 1, 2].flatMap(i => [[W / 2 - .0045, .003, -.0025 + i * .00254], [W / 2 - .0020, .003, -.0025 + i * .00254]]));
  box(g, .0052, .0025, .0078, M.plastic, W / 2 - .0033, 0, 0);
  // crystal, capacitors, reset button, LEDs, a small regulator
  const xt = box(g, .0105, .0035, .0045, M.crystal, -.0115, 0, -.0005); xt.scale.z = .9;
  cyl(g, .0032, .0085, M.cap, -.0180, 0, .0085); cyl(g, .0032, .0085, M.cap, -.0180, 0, .0160);
  box(g, .006, .0025, .006, M.black, -.0230, 0, -.0200); cyl(g, .0017, .0012, M.plastic, -.0230, .0025, -.0200);
  box(g, .0016, .0008, .0010, M.amber, -.0010, 0, -.0130); box(g, .0016, .0008, .0010, M.green, .0050, 0, -.0130);
  box(g, .0016, .0008, .0010, M.amber, .0020, 0, -.0130);
  box(g, .0065, .0018, .0055, M.black, -.0230, 0, .0040);
  box(g, .0060, .0012, .0060, M.black, -.0040, 0, -.0045);
  // printed white marks along the header rows
  many(g, new THREE.BoxGeometry(.0012, .00005, .0004), M.white, Array.from({ length: 14 }, (_, i) => [-.0050 + i * .00254, .00002, D / 2 - .0055]));
  return g;
}

export function makeBoardB() {
  const g = new THREE.Group(), W = .0510, D = .0255, T = .0016;
  box(g, W, T, D, M.blackPcb, 0, -T, 0);
  // the module at one end: its own board, the metal shield, and the antenna track beyond it
  const mx = W / 2 - .0128;
  box(g, .0255, .0008, .0180, M.blackPcb, mx, 0, 0);
  box(g, .0170, .0024, .0160, M.silver, mx - .0035, .0008, 0);
  const ant = [];
  for (let i = 0; i < 6; i++) ant.push([mx + .0070, .00085, -.0060 + i * .0024]);
  many(g, new THREE.BoxGeometry(.0040, .00005, .0004), M.gold, ant);
  many(g, new THREE.BoxGeometry(.0004, .00005, .0024), M.gold, ant.slice(0, 5).map((p, i) => [p[0] + (i % 2 ? .0018 : -.0018), p[1], p[2] + .0012]));
  // small USB socket and two buttons at the other end
  box(g, .0058, .0028, .0078, M.silver, -W / 2 + .0024, 0, 0);
  for (const z of [-.0080, .0080]) { box(g, .0042, .0014, .0030, M.tin, -W / 2 + .0085, 0, z); box(g, .0018, .0010, .0014, M.black, -W / 2 + .0085, .0014, z); }
  // a small chip, a regulator and a red LED
  box(g, .0050, .0010, .0050, M.black, -.0080, 0, .0040);
  box(g, .0035, .0012, .0060, M.black, -.0080, 0, -.0055);
  box(g, .0014, .0007, .0008, M.red, -.0140, 0, .0090);
  // two rows of 19 pins underneath: black spacer strips and gold pins pointing down
  const pins = [], n = 19;
  for (const z of [-D / 2 + .0013, D / 2 - .0013]) {
    box(g, n * .00254, .0025, .0025, M.plastic, 0, -T - .0025, z);
    for (let i = 0; i < n; i++) pins.push([(i - (n - 1) / 2) * .00254, -T - .0025 - .0030, z]);
  }
  many(g, new THREE.BoxGeometry(.0006, .0080, .0006), M.gold, pins);
  // solder points on top where the pins come through
  many(g, new THREE.CylinderGeometry(.0006, .0006, .0002, 10), M.tin, pins.map(p => [p[0], .00008, p[2]]));
  return g;
}
