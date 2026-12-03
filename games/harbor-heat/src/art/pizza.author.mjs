import { Batch, THREE, exportModel } from '../../scripts/author-lib.mjs';

const material = (name, color, options) => Object.assign(new THREE.MeshStandardMaterial({
  color, roughness: 0.68, ...options,
}), { name });
const cream = material('buttermilk enamel', '#fff0c9');
const light = material('illuminated cream lettering', '#fff0c9', { emissive: '#ffe7b1', emissiveIntensity: 0.45 });
const coral = material('tomato coral', '#db6048');
const red = material('oxblood paint', '#752d31');
const teal = material('sea-glass enamel', '#3a9b8a');
const wood = material('aged dock timber', '#806147');
const ink = material('charcoal iron', '#242d32');
const steel = material('brushed nickel', '#b1c4bf', { metalness: 0.48, roughness: 0.43 });
const brass = material('brass trim', '#dea353', { metalness: 0.22 });
const stone = material('heat-darkened terracotta', '#9d5140');
const flame = material('sodium-gold coals', '#ffad40', { emissive: '#ff5914', emissiveIntensity: 2 });
const dough = material('floured dough', '#f0cb8e');
const sauce = material('crushed tomatoes', '#ae4137');
const basil = material('cut herbs', '#5f783a');
const kraft = material('unbleached carton', '#cfa678');
const rubber = material('charcoal rubber', '#27262a');
const board = (b, m, x, y, z, w, h, d, rotation) =>
  b.add(m, new THREE.BoxGeometry(w, h, d), [x, y, z], rotation);
const disc = (b, m, x, y, z, r, h, rotation) =>
  b.add(m, new THREE.CylinderGeometry(r, r, h, 20), [x, y, z], rotation);
const sphere = (b, m, x, y, z, r, scale) =>
  b.add(m, new THREE.SphereGeometry(r, 14, 10), [x, y, z], undefined, scale);
const rail = (b, m, from, to, r) => {
  const a = new THREE.Vector3(...from);
  const v = new THREE.Vector3(...to).sub(a);
  const rotation = new THREE.Euler().setFromQuaternion(new THREE.Quaternion()
    .setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.clone().normalize()));
  b.add(m, new THREE.CylinderGeometry(r, r, v.length(), 8), a.addScaledVector(v, 0.5).toArray(), rotation.toArray());
};

const strokes = {
  A: [[0,0,.5,1,1,0],[.22,.46,.78,.46]], B: [[0,0,0,1,.7,1,1,.8,.72,.52,0,.52],[.72,.52,1,.25,.7,0,0,0]],
  C: [[1,1,.22,1,0,.78,0,.23,.22,0,1,0]], D: [[0,0,0,1,.68,1,1,.74,1,.25,.68,0,0,0]],
  E: [[1,1,0,1,0,0,1,0],[0,.52,.78,.52]], F: [[1,1,0,1,0,0],[0,.52,.78,.52]],
  G: [[1,1,.22,1,0,.78,0,.23,.22,0,1,0,1,.47,.57,.47]], H: [[0,0,0,1],[1,0,1,1],[0,.52,1,.52]],
  I: [[.5,0,.5,1],[.16,0,.84,0],[.16,1,.84,1]], K: [[0,0,0,1],[1,1,0,.43,1,0]],
  L: [[0,1,0,0,1,0]], M: [[0,0,0,1,.5,.48,1,1,1,0]], N: [[0,0,0,1,1,0,1,1]],
  O: [[.22,0,.78,0,1,.22,1,.78,.78,1,.22,1,0,.78,0,.22,.22,0]],
  P: [[0,0,0,1,.72,1,1,.78,1,.59,.72,.45,0,.45]], R: [[0,0,0,1,.72,1,1,.78,1,.59,.72,.45,0,.45],[.48,.45,1,0]],
  S: [[1,1,.2,1,0,.78,.2,.53,.8,.47,1,.22,.8,0,0,0]], T: [[0,1,1,1],[.5,1,.5,0]],
  U: [[0,1,0,.22,.23,0,.77,0,1,.22,1,1]], V: [[0,1,.5,0,1,1]],
  W: [[0,1,.20,0,.5,.46,.80,0,1,1]], X: [[0,0,1,1],[0,1,1,0]], Y: [[0,1,.5,.5,1,1],[.5,.5,.5,0]],
  Z: [[0,1,1,1,0,0,1,0]], "'": [[.68,1,.49,.74]], '1': [[.2,.72,.53,1,.53,0],[.18,0,.86,0]],
  '2': [[0,.78,.22,1,.78,1,1,.78,.83,.56,0,0,1,0]], '3': [[0,1,1,1,.61,.56,1,.35,1,.22,.78,0,0,0]],
  '4': [[.75,0,.75,1,0,.3,1,.3]], '5': [[1,1,0,1,0,.53,.82,.53,1,.33,1,.22,.78,0,0,0]],
};

function lettering(b, m, text, x, y, z, height, slant = 0.10, side = 1) {
  const width = height * 0.63;
  const advance = width + height * 0.23;
  const start = x - (advance * (text.length - 1) + width + slant * height) * 0.5 * side;
  for (let i = 0; i < text.length; i += 1) {
    for (const stroke of strokes[text[i]] ?? []) {
      for (let j = 0; j + 3 < stroke.length; j += 2) {
        const [ax, ay, bx, by] = stroke.slice(j, j + 4);
        const dx = ((bx - ax) * width + (by - ay) * slant * height) * side;
        const dy = (by - ay) * height;
        board(b, m, start + (i * advance + (ax * width + ay * slant * height + dx * side * 0.5)) * side,
          y + ay * height + dy * 0.5, z, Math.hypot(dx, dy) + height * 0.10,
          height * 0.12, 0.014, [0, 0, Math.atan2(dy, dx)]);
      }
    }
  }
}

function plaque(b, text, y, z, w, h, size, accent = red) {
  board(b, cream, 0, y, z, w, h, 0.04);
  board(b, accent, 0, y, z + 0.024, w - 0.09, h - 0.09, 0.012);
  lettering(b, light, text, 0, y - size * 0.5, z + 0.038, size);
}

function cabinet(b, w = 2.06) {
  board(b, ink, 0, 0.075, 0, w - 0.16, 0.15, 0.91);
  board(b, teal, 0, 0.55, 0, w, 0.86, 1.02);
  board(b, wood, 0, 1.01, 0, w + 0.13, 0.11, 1.12);
  board(b, cream, 0, 0.95, 0.541, w + 0.1, 0.065, 0.055);
  board(b, coral, 0, 0.27, 0.522, w - 0.02, 0.062, 0.024);
  for (let x = -w / 2 + 0.13; x < w / 2; x += 0.17) board(b, cream, x, 0.53, 0.517, 0.018, 0.40, 0.016);
}

function carton(b, x, y, z, lidOpen = false) {
  board(b, kraft, x, y, z, 0.50, 0.052, 0.49);
  for (const dx of [-0.242, 0.242]) board(b, kraft, x + dx, y + 0.042, z, 0.023, 0.045, 0.49);
  for (const dz of [-0.236, 0.236]) board(b, kraft, x, y + 0.042, z + dz, 0.48, 0.045, 0.019);
  if (lidOpen) {
    board(b, kraft, x, y + 0.28, z - 0.30, 0.50, 0.46, 0.03, [-0.26, 0, 0]);
  } else {
    board(b, cream, x, y + 0.073, z, 0.51, 0.025, 0.50);
    board(b, red, x, y + 0.087, z, 0.49, 0.005, 0.12);
    board(b, coral, x, y + 0.054, z + 0.254, 0.34, 0.026, 0.007);
  }
}

const canopy = new Batch();
board(canopy, wood, 0, 1.19, -0.99, 11.9, 2.38, 0.085);
for (let i = 0; i < 67; i += 1) {
  board(canopy, i % 11 === 0 ? wood : teal, -5.84 + i * 0.177, 1.18, -0.932, 0.165, 2.34, 0.054);
}
for (const x of [-5.96, -1.90, 1.90, 5.96]) board(canopy, ink, x, 1.24, -0.91, 0.12, 2.54, 0.16);
board(canopy, wood, 0, 2.40, -0.74, 12.2, 0.14, 0.34);
board(canopy, ink, 0, 2.20, 0.85, 12.2, 0.10, 0.15);
for (let i = 0; i < 32; i += 1) {
  const x = -5.89 + 0.38 * i;
  const stripe = i % 2 ? coral : cream;
  board(canopy, stripe, x, 2.37, 0.03, 0.38, 0.072, 2.11, [0.15, 0, 0]);
  board(canopy, stripe, x, 2.15, 1.08, 0.38, 0.20, 0.05);
}
board(canopy, ink, 0, 2.78, -0.26, 0.14, 0.80, 0.14);
for (const x of [-2.55, 2.55]) board(canopy, ink, x, 2.68, -0.26, 0.13, 0.58, 0.14);
board(canopy, teal, 0, 2.99, -0.23, 6.5, 1.15, 0.16);
board(canopy, cream, 0, 2.99, -0.138, 6.33, 1.01, 0.052);
board(canopy, red, 0, 2.99, -0.10, 6.18, 0.89, 0.035);
lettering(canopy, light, "VELL'S PIZZERIA", 0, 2.96, -0.073, 0.43, 0.18);
lettering(canopy, cream, 'MAINSAIL BOARDWALK', 0, 2.66, -0.071, 0.16);
for (const s of [-1, 1]) {
  disc(canopy, brass, s * 2.69, 3.04, -0.066, 0.056, 0.017, [Math.PI / 2, 0, 0]);
  for (let j = 0; j < 5; j += 1) {
    const x = s * (0.68 + j * 1.17);
    board(canopy, ink, x, 2.086, 0.86, 0.064, 0.078, 0.066);
    sphere(canopy, light, x, 2.018, 0.86, 0.050, [1, 1.2, 1]);
  }
}
await exportModel('pizza-canopy', canopy.group("Vell’s striped boardwalk shopfront"));

const counter = new Batch();
cabinet(counter);
plaque(counter, '1 ORDER', 0.65, 0.551, 1.53, 0.38, 0.22);
board(counter, ink, 0, 1.59, -0.37, 1.80, 0.54, 0.065);
board(counter, brass, 0, 1.77, -0.318, 1.65, 0.040, 0.037);
for (let i = 0; i < 5; i += 1) {
  const x = -0.67 + i * 0.335;
  const y = 1.57 + (i % 3 - 1) * 0.017;
  board(counter, cream, x, y, -0.324, 0.23, 0.33, 0.018, [0, 0, (i % 3 - 1) * 0.10]);
  disc(counter, brass, x, y + 0.146, -0.305, 0.024, 0.018, [Math.PI / 2, 0, 0]);
  for (let j = 0; j < 3; j += 1) board(counter, red, x - 0.018 * j, y + 0.046 - 0.044 * j, -0.311, 0.16 - 0.030 * j, 0.012, 0.010);
}
board(counter, ink, 0.70, 1.14, 0.19, 0.30, 0.16, 0.32);
sphere(counter, brass, -0.71, 1.119, 0.26, 0.09, [1, 0.68, 1]);
disc(counter, ink, -0.71, 1.072, 0.26, 0.105, 0.018);
await exportModel('pizza-counter', counter.group('Orders, tickets and service bell'));

const prep = new Batch();
cabinet(prep);
plaque(prep, '2 PREP', 0.65, 0.551, 1.43, 0.38, 0.22);
board(prep, cream, -0.32, 1.086, 0.14, 0.97, 0.045, 0.69);
disc(prep, dough, -0.31, 1.128, 0.15, 0.254, 0.042);
disc(prep, brass, -0.31, 1.107, 0.15, 0.269, 0.007);
for (let i = 0; i < 7; i += 1) disc(prep, cream, -0.70 + 0.12 * i, 1.11, 0.38 - 0.037 * (i % 3), 0.019, 0.009);
for (const [x, fill] of [[0.10, sauce], [0.46, cream], [0.81, basil]]) {
  board(prep, steel, x, 1.11, -0.27, 0.30, 0.10, 0.35);
  board(prep, fill, x, 1.161, -0.27, 0.25, 0.013, 0.29);
  for (let i = 0; i < 6; i += 1) board(prep, fill, x - 0.085 + 0.085 * (i % 3), 1.17, -0.36 + 0.13 * Math.floor(i / 3), 0.05, 0.018, 0.046, [0, i, 0]);
}
disc(prep, wood, 0.57, 1.116, 0.26, 0.048, 0.42, [0, 0, Math.PI / 2]);
disc(prep, ink, 0.57, 1.116, 0.26, 0.019, 0.58, [0, 0, Math.PI / 2]);
await exportModel('pizza-prep', prep.group('Dough bench and mise en place'));

const oven = new Batch();
board(oven, ink, 0, 0.10, 0, 2.13, 0.20, 1.27);
board(oven, stone, 0, 0.67, 0, 2.04, 0.95, 1.23);
board(oven, steel, 0, 1.15, 0.11, 2.08, 0.088, 1.41);
board(oven, stone, 0, 1.41, -0.38, 1.79, 0.49, 0.50);
board(oven, red, 0, 1.51, 0.02, 1.85, 0.72, 1.15);
bakePortal(oven);
plaque(oven, '3 OVEN', 0.70, 0.623, 1.43, 0.39, 0.23);
disc(oven, steel, -0.63, 2.075, -0.42, 0.093, 0.45);
disc(oven, ink, -0.63, 2.31, -0.42, 0.14, 0.054);
await exportModel('pizza-oven', oven.group('Terracotta deck oven and doneness dial'));

function bakePortal(b) {
  board(b, ink, 0, 1.455, 0.601, 1.55, 0.52, 0.065);
  board(b, ink, 0, 1.745, 0.585, 1.24, 0.20, 0.083);
  for (let i = 0; i < 11; i += 1) {
    const a = Math.PI * i / 10;
    board(b, i % 4 === 1 ? coral : stone, Math.cos(a) * 0.744, 1.46 + Math.sin(a) * 0.40, 0.645, 0.17, 0.169, 0.12, [0, 0, a - Math.PI / 2]);
  }
  for (const x of [-0.75, 0.75]) {
    for (const y of [1.245, 1.35]) board(b, stone, x, y, 0.639, 0.17, 0.096, 0.11);
  }
  for (let i = 0; i < 13; i += 1) {
    const x = (i - 6) * 0.098;
    sphere(b, i % 3 === 0 ? coral : flame, x, 1.23 + (i % 3) * 0.022, 0.638, 0.055, [1, 0.70 + (i % 4) * 0.2, 0.35]);
  }
  const front = [Math.PI / 2, 0, 0];
  disc(b, brass, 0.57, 1.891, 0.545, 0.192, 0.075, front);
  disc(b, cream, 0.57, 1.891, 0.590, 0.163, 0.018, front);
  for (let i = 0; i < 9; i += 1) {
    const t = Math.PI * (0.15 + i * 0.088);
    board(b, i < 3 ? coral : i < 6 ? teal : ink, 0.57 + Math.cos(t) * 0.125,
      1.891 + Math.sin(t) * 0.125, 0.605, 0.028, 0.014, 0.010, [0, 0, t]);
  }
  board(b, red, 0.55, 1.936, 0.615, 0.11, 0.014, 0.018, [0, 0, 2.02]);
}

const pass = new Batch();
cabinet(pass);
plaque(pass, '4 BOX', 0.65, 0.551, 1.32, 0.38, 0.22);
board(pass, cream, 0, 1.09, 0.15, 0.79, 0.05, 0.68);
carton(pass, 0, 1.147, 0.16, true);
for (let i = 0; i < 3; i += 1) carton(pass, -0.66, 1.09 + i * 0.099, -0.10);
board(pass, ink, 0.71, 1.095, 0, 0.076, 0.034, 0.47);
disc(pass, steel, 0.71, 1.141, -0.13, 0.09, 0.024, [0, 0, Math.PI / 2]);
await exportModel('pizza-pass', pass.group('Boxing pass, open carton and carton blanks'));

const rack = new Batch();
for (const x of [-0.87, 0.87]) {
  for (const z of [-0.39, 0.39]) board(rack, ink, x, 0.87, z, 0.073, 1.70, 0.073);
}
for (const y of [0.22, 0.62, 1.01, 1.39]) {
  board(rack, steel, 0, y, 0, 1.74, 0.06, 0.85);
  board(rack, teal, 0, y + 0.047, 0.433, 1.76, 0.084, 0.032);
}
board(rack, red, 0, 1.54, 0.02, 1.87, 0.30, 0.93);
plaque(rack, '5 PICK UP', 1.56, 0.50, 1.76, 0.36, 0.19);
for (const x of [-0.58, 0, 0.58]) {
  board(rack, brass, x, 1.09, -0.30, 0.014, 0.13, 0.09);
  board(rack, cream, x, 1.18, -0.275, 0.14, 0.06, 0.015);
}
await exportModel('pizza-rack', rack.group('Empty dispatch rack with slot tags'));

for (const [id, accent, title, subtitle] of [
  ['boardwalk', coral, 'BOARDWALK', 'LIFEGUARDS'],
  ['pier', teal, 'PIER STEPS', 'HANDOFF'],
  ['market', brass, 'BOARDWALK', 'MARKET'],
]) {
  const b = new Batch();
  board(b, ink, 0, 0.074, 0, 1.16, 0.148, 0.69);
  for (const x of [-0.64, 0.64]) {
    board(b, wood, x, 1.16, 0, 0.10, 2.21, 0.14);
    board(b, accent, x, 2.275, 0, 0.128, 0.084, 0.17);
  }
  board(b, accent, 0, 1.52, 0, 1.37, 0.93, 0.16);
  board(b, cream, 0, 1.52, 0, 1.19, 0.76, 0.177);
  board(b, red, 0, 1.52, 0, 1.10, 0.68, 0.197);
  for (const side of [-1, 1]) {
    lettering(b, light, title, 0, 1.56, 0.11 * side, 0.108, 0.07, side);
    lettering(b, cream, subtitle, 0, 1.33, 0.11 * side, 0.10, 0.07, side);
    const iconZ = 0.126 * side;
    if (id === 'boardwalk') {
      b.add(cream, new THREE.TorusGeometry(0.20, 0.050, 8, 24), [0, 2.24, iconZ]);
      for (let i = 0; i < 4; i += 1) {
        const t = Math.PI * (0.25 + 0.5 * i);
        board(b, coral, 0.195 * Math.cos(t), 2.24 + 0.195 * Math.sin(t), iconZ * 1.21, 0.107, 0.09, 0.10, [0, 0, t]);
      }
    } else if (id === 'pier') {
      board(b, cream, 0, 2.24, iconZ, 0.063, 0.45, 0.08);
      board(b, cream, 0, 2.35, iconZ, 0.30, 0.061, 0.08);
      b.add(cream, new THREE.TorusGeometry(0.18, 0.032, 6, 16, Math.PI), [0, 2.22, iconZ], [0, 0, Math.PI]);
    } else {
      board(b, cream, 0, 2.20, iconZ, 0.50, 0.23, 0.11);
      for (let i = 0; i < 6; i += 1) board(b, i % 2 ? cream : coral, (i - 2.5) * 0.093, 2.35, iconZ, 0.092, 0.10, 0.13);
    }
  }
  await exportModel('pizza-drop-' + id, b.group(title + ' ' + subtitle));
}

const bike = new Batch();
const wheelR = 0.34;
for (const z of [-0.57, 0.57]) {
  bike.add(rubber, new THREE.TorusGeometry(wheelR - 0.023, 0.023, 8, 32), [0, wheelR, z], [0, Math.PI / 2, 0]);
  bike.add(steel, new THREE.TorusGeometry(wheelR - 0.049, 0.012, 6, 32), [0, wheelR, z], [0, Math.PI / 2, 0]);
  disc(bike, ink, 0, wheelR, z, 0.036, 0.13, [0, 0, Math.PI / 2]);
  for (let i = 0; i < 12; i += 1) {
    const a = i * Math.PI / 6;
    rail(bike, steel, [i % 2 ? 0.04 : -0.04, wheelR, z],
      [0, wheelR + Math.sin(a) * (wheelR - 0.051), z + Math.cos(a) * (wheelR - 0.051)], 0.0035);
  }
}
const crank = [0, 0.32, -0.06];
const saddle = [0, 0.88, -0.25];
const head = [0, 0.87, 0.40];
for (const [a, b] of [[crank, saddle], [crank, head], [saddle, head]]) rail(bike, teal, a, b, 0.026);
for (const side of [-1, 1]) {
  const rear = [side * 0.046, wheelR, -0.57];
  for (const point of [crank, saddle]) rail(bike, teal, rear, point, 0.015);
  rail(bike, teal, [side * 0.047, wheelR, 0.57], head, 0.016);
  rail(bike, steel, [side * 0.15, 0.71, -0.64], rear, 0.012);
  rail(bike, ink, [side * 0.071, 0.32 + side * 0.09, -0.06], [side * 0.071, 0.32, -0.06], 0.014);
  board(bike, ink, side * 0.13, 0.32 + side * 0.09, -0.06, 0.13, 0.032, 0.10);
  board(bike, rubber, side * 0.238, 1.033, 0.36, 0.12, 0.035, 0.035);
}
rail(bike, steel, [0, 1.033, 0.36], head, 0.017);
rail(bike, steel, [-0.21, 1.033, 0.36], [0.21, 1.033, 0.36], 0.016);
board(bike, rubber, 0, 0.930, -0.266, 0.22, 0.057, 0.24);
board(bike, ink, 0, 0.725, -0.63, 0.405, 0.04, 0.47);
board(bike, red, 0, 0.835, -0.65, 0.42, 0.185, 0.455);
board(bike, cream, 0, 0.946, -0.65, 0.44, 0.047, 0.469);
board(bike, brass, 0, 0.827, -0.880, 0.22, 0.032, 0.018);
await exportModel('pizza-bike', bike.group('Vell’s sea-glass delivery bicycle'));
