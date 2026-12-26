// Service trees: one procedural 3D tree per industry.
// Trunk = the industry, branches = service groups (one leaf per service),
// roots hanging out of a floating island = the registrations and compliance it stands on.
import * as THREE from 'three';
import type { Industry } from '../data/industries';

const LAYER_COLOR = { build: '#FFB21C', grow: '#FF7A50', run: '#3F9A2A' } as const;
const GROUND_Y = -1.15;
const ISLAND_R = 1.75;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const seg = (g: number, a: number, b: number) => clamp01((g - a) / (b - a));
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const backOut = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

interface Growable {
  tubes: { geo: THREE.TubeGeometry; from: number; to: number }[];
  pops: { obj: THREE.Object3D; at: number; size: number }[];
  labels: { el: HTMLElement; anchor: THREE.Object3D; at: number }[];
  sway: THREE.Object3D[];
  group: THREE.Group;
}

const rnd = (seed: number) => {
  let a = (seed * 1e6) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** A limb: tapers from r0 to r1, with ridged bark and an optional flare at the foot. */
function limb(curve: THREE.Curve<THREE.Vector3>, r0: number, r1: number, mat: THREE.Material, segs = 48, radial = 14, flare = 0) {
  const geo = new THREE.TubeGeometry(curve, segs, 1, radial, false);
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const c = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, c);
    const r = r0 + (r1 - r0) * Math.pow(t, 0.8) + flare * Math.exp(-t * 9);
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      const a = (j / radial) * Math.PI * 2;
      const ridge = 1 + 0.07 * Math.sin(a * 5 + t * 7) + 0.05 * Math.sin(a * 3 - t * 17) + (flare ? 0.32 * Math.exp(-t * 9) * Math.cos(a * 5) : 0);
      pos.setXYZ(k, c.x + nor.getX(k) * r * ridge, c.y + nor.getY(k) * r * ridge, c.z + nor.getZ(k) * r * ridge);
    }
  }
  geo.setDrawRange(0, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { geo, mesh };
}

function setTube(geo: THREE.TubeGeometry, p: number) {
  const total = geo.index ? geo.index.count : 0;
  geo.setDrawRange(0, Math.floor((total * p) / 6) * 6);
}

/** Points spread evenly on a sphere (Fibonacci lattice). */
function fib(n: number) {
  const pts: THREE.Vector3[] = [];
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 2;
    const rad = Math.sqrt(1 - y * y);
    pts.push(new THREE.Vector3(Math.cos(g * i) * rad, y, Math.sin(g * i) * rad));
  }
  return pts;
}

/** A cupped, curled leaf that grows along +Y from its stalk. */
function leafGeometry(w: number, len: number, sx = 4, sy = 7) {
  const geo = new THREE.PlaneGeometry(1, 1, sx, sy);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) * 2;
    const t = p.getY(i) + 0.5;
    const half = w * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.85);
    p.setXYZ(i, u * half, t * len, Math.abs(u) * half * 0.42 - t * t * len * 0.28);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Streaky bark, used as colour and bump. */
function barkTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  const r = rnd(0.42);
  g.fillStyle = '#a39a92';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 620; i++) {
    const v = 60 + r() * 190;
    g.strokeStyle = `rgba(${v},${v * 0.95},${v * 0.9},${0.18 + r() * 0.4})`;
    g.lineWidth = 0.6 + r() * 3.4;
    const x = r() * 256;
    const y = r() * 256;
    const l = 20 + r() * 80;
    g.beginPath();
    g.moveTo(x, y);
    g.bezierCurveTo(x + l * 0.3, y + r() * 8 - 4, x + l * 0.6, y + r() * 8 - 4, x + l, y + r() * 6 - 3);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 2);
  t.anisotropy = 4;
  return t;
}

/** What the glossy surfaces reflect: blue sky, a sun, soft clouds and grass below. */
function skyEnvironment(renderer: THREE.WebGLRenderer) {
  const env = new THREE.Scene();
  const dome = new THREE.SphereGeometry(20, 32, 24);
  const col = new Float32Array(dome.attributes.position.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < dome.attributes.position.count; i++) {
    const y = dome.attributes.position.getY(i) / 20;
    if (y > 0) c.set('#dcebff').lerp(new THREE.Color('#2f74e8'), Math.pow(y, 0.6));
    else c.set('#a9c86a').lerp(new THREE.Color('#4a6b24'), Math.min(1, -y * 1.6));
    c.toArray(col, i * 3);
  }
  dome.setAttribute('color', new THREE.BufferAttribute(col, 3));
  env.add(new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const glow = (x: number, y: number, z: number, r: number, power: number) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power * 0.96) }));
    m.position.set(x, y, z);
    env.add(m);
  };
  glow(-8, 11, 9, 2.6, 16);
  glow(11, 6, 6, 3.4, 2.6);
  glow(-12, 3, -7, 4, 2);
  glow(6, 8, -11, 3, 3);
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0.012);
  pm.dispose();
  return rt.texture;
}

interface Kit {
  bark: THREE.Material;
  twig: THREE.Material;
  foliage: THREE.Material;
  leaf: Record<keyof typeof LAYER_COLOR, THREE.Material>;
  fruit: Record<keyof typeof LAYER_COLOR, THREE.Material>;
  amber: THREE.Material;
  small: THREE.BufferGeometry;
  big: THREE.BufferGeometry;
  lite: boolean;
}

function makeKit(lite: boolean): Kit {
  const map = barkTexture();
  const wood = (color: string) => new THREE.MeshStandardMaterial({ color, map, bumpMap: map, bumpScale: 2.4, roughness: 0.72, envMapIntensity: 0.55 });
  const gloss = (color: string, o: Partial<THREE.MeshPhysicalMaterialParameters> = {}) =>
    new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.12, side: THREE.DoubleSide, ...o });
  const fruit = (color: string) => gloss(color, { roughness: 0.16, clearcoatRoughness: 0.03, side: THREE.FrontSide, envMapIntensity: 1.15 });
  return {
    bark: wood('#b98a5e'),
    twig: wood('#c79663'),
    foliage: gloss('#ffffff', { roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.25 }),
    // A little of their own colour, as light passes through a leaf
    leaf: {
      build: gloss('#ffae12', { emissive: '#ff9d00', emissiveIntensity: 0.42 }),
      grow: gloss('#ff5f35', { emissive: '#ff4418', emissiveIntensity: 0.4 }),
      run: gloss('#3fae2b', { emissive: '#2f9a1c', emissiveIntensity: 0.4 }),
    },
    fruit: { build: fruit('#ffa800'), grow: fruit('#f2431b'), run: fruit('#1f9a2e') },
    amber: fruit('#e08a1e'),
    small: leafGeometry(0.036, 0.15, 2, 4),
    big: leafGeometry(0.12, 0.42),
    lite,
  };
}

/** A clump of small glossy leaves, facing outwards. */
function foliage(kit: Kit, count: number, radius: number, r: () => number) {
  const mesh = new THREE.InstancedMesh(kit.small, kit.foliage, count);
  const o = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const tint = new THREE.Color();
  fib(count).forEach((p, i) => {
    const d = radius * (0.35 + 0.65 * Math.cbrt(r()));
    o.position.set(p.x * d, p.y * d * 0.72, p.z * d);
    dir.set(p.x + (r() - 0.5) * 1.1, p.y + 0.35 + (r() - 0.5) * 0.9, p.z + (r() - 0.5) * 1.1).normalize();
    o.quaternion.setFromUnitVectors(up, dir);
    o.rotateY(r() * Math.PI * 2);
    o.scale.setScalar(0.75 + r() * 0.75);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    // Sunlit outside, darker inside.
    tint.setHSL(0.25 + r() * 0.055, 0.62 + r() * 0.14, 0.17 + 0.2 * (d / radius) + r() * 0.07);
    mesh.setColorAt(i, tint);
  });
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** The floating island: turf on top, soil and stone below, roots hanging out. */
function makeIsland(kit: Kit) {
  const island = new THREE.Group();
  island.position.y = GROUND_Y;
  const r = rnd(0.77);
  const edge = (a: number) => ISLAND_R * (1 + 0.05 * Math.sin(a * 3 + 1) + 0.035 * Math.sin(a * 7) + 0.02 * Math.sin(a * 13 + 2));

  const mound = (rho: number) => 0.1 * (1 - rho * rho);
  const topGeo = new THREE.CircleGeometry(1, 96, 0, Math.PI * 2);
  const rings = 10;
  const verts: number[] = [];
  const cols: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  topGeo.dispose();
  // Turf: rings from the middle to the rim, then a lip that rolls over the soil.
  const profile: [number, number][] = [];
  for (let i = 0; i <= rings; i++) profile.push([i / rings, mound(i / rings)]);
  profile.push([1.02, -0.04], [1.0, -0.1]);
  const turfRows = profile.length;
  // Soil and stone
  profile.push([0.985, -0.1], [0.95, -0.2], [0.82, -0.32], [0.62, -0.46], [0.4, -0.58], [0.18, -0.68], [0.0, -0.72]);
  const N = 96;
  profile.forEach(([rho, y], row) => {
    for (let j = 0; j <= N; j++) {
      const a = (j / N) * Math.PI * 2;
      const soil = row >= turfRows;
      const rough = Math.min(1, Math.max(0, row - turfRows) / 3);
      const bump = soil ? rough * (0.09 * Math.sin(a * 9 + row * 2.1) + 0.06 * Math.sin(a * 17 - row) + 0.05 * Math.sin(a * 5 + row * 4)) : 0;
      const R = edge(a) * rho * (1 + bump * 0.8);
      verts.push(Math.cos(a) * R, y + (soil ? bump * 0.5 : 0.012 * Math.sin(a * 11 + row)), Math.sin(a) * R);
      if (soil) c.set(row - turfRows < 2 ? '#7a4a26' : '#94714f').offsetHSL(0, 0, (r() - 0.5) * 0.07);
      else c.set('#5d9a1f').offsetHSL(0, 0, (r() - 0.5) * 0.05);
      cols.push(c.r, c.g, c.b);
    }
  });
  for (let i = 0; i < profile.length - 1; i++) {
    if (i === turfRows - 1) continue;
    for (let j = 0; j < N; j++) {
      const a = i * (N + 1) + j;
      const b = a + N + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const body = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, envMapIntensity: 0.45, side: THREE.DoubleSide }));
  body.receiveShadow = true;
  island.add(body);

  // Grass blades
  const blade = new THREE.PlaneGeometry(1, 1, 1, 3);
  const bp = blade.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const t = bp.getY(i) + 0.5;
    bp.setXYZ(i, bp.getX(i) * 0.02 * (1 - t * 0.92), t * 0.17, t * t * 0.07);
  }
  blade.computeVertexNormals();
  // Light the blades like the turf they stand on.
  const bn = blade.attributes.normal;
  for (let i = 0; i < bn.count; i++) bn.setXYZ(i, 0, 0.9, 0.44);
  const count = kit.lite ? 2600 : 7000;
  const grass = new THREE.InstancedMesh(blade, new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide, envMapIntensity: 0.45 }), count);
  const o = new THREE.Object3D();
  const place = (rho: number, a: number) => o.position.set(Math.cos(a) * edge(a) * rho, mound(rho) - 0.01, Math.sin(a) * edge(a) * rho);
  for (let i = 0; i < count; i++) {
    const rho = Math.sqrt(r()) * 1.01;
    const a = r() * Math.PI * 2;
    place(rho, a);
    // Blades at the rim lean outwards.
    o.rotation.set(0, Math.PI / 2 - a + (r() - 0.5) * (rho > 0.9 ? 1.4 : 6.28), 0);
    o.rotateX((r() - 0.3) * 0.5 + (rho > 0.93 ? 0.6 : 0));
    o.scale.set(0.8 + r() * 0.7, 0.55 + r() * 0.85, 1);
    o.updateMatrix();
    grass.setMatrixAt(i, o.matrix);
    c.setHSL(0.215 + r() * 0.06, 0.68, 0.25 + r() * 0.2);
    grass.setColorAt(i, c);
  }
  grass.receiveShadow = true;
  island.add(grass);

  // Daisies, like the ones on the hill
  const flowers = 26;
  const petals = 9;
  const petal = leafGeometry(0.016, 0.055, 2, 3);
  petal.rotateX(Math.PI / 2 - 0.25);
  const petalMesh = new THREE.InstancedMesh(petal, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5, side: THREE.DoubleSide }), flowers * petals);
  const eyeMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.018, 10, 8), new THREE.MeshPhysicalMaterial({ color: '#ffb21c', roughness: 0.4, clearcoat: 0.6 }), flowers);
  const q = new THREE.Object3D();
  o.add(q);
  for (let i = 0; i < flowers; i++) {
    place(0.25 + r() * 0.68, r() * Math.PI * 2);
    o.position.y += 0.13 + r() * 0.05;
    o.rotation.set((r() - 0.5) * 0.7, r() * 6.28, (r() - 0.5) * 0.7);
    o.scale.setScalar(1.3 + r() * 0.8);
    o.updateMatrix();
    eyeMesh.setMatrixAt(i, o.matrix);
    for (let k = 0; k < petals; k++) {
      q.rotation.y = (k / petals) * Math.PI * 2;
      q.updateMatrix();
      petalMesh.setMatrixAt(i * petals + k, new THREE.Matrix4().multiplyMatrices(o.matrix, q.matrix));
    }
  }
  petalMesh.castShadow = true;
  island.add(petalMesh, eyeMesh);
  return island;
}

function makeLabel(host: HTMLElement, name: string, count: number, kind: 'branch' | 'root', layer?: string) {
  const el = document.createElement('div');
  el.className = `tree-label tree-label--${kind}${layer ? ` is-${layer}` : ''}`;
  el.innerHTML = `<span class="tl-n"></span><span class="tl-c"></span>`;
  el.querySelector('.tl-n')!.textContent = name;
  el.querySelector('.tl-c')!.textContent = String(count);
  host.appendChild(el);
  return el;
}

function buildTree(ind: Industry, host: HTMLElement, seed: number, kit: Kit): Growable {
  const group = new THREE.Group();
  const tubes: Growable['tubes'] = [];
  const pops: Growable['pops'] = [];
  const labels: Growable['labels'] = [];
  const sway: Growable['sway'] = [];
  const r = rnd(seed);
  const up = new THREE.Vector3(0, 1, 0);

  const clump = (at: number, pos: THREE.Vector3, count: number, radius: number) => {
    const m = foliage(kit, Math.round(count * (kit.lite ? 0.5 : 1)), radius, r);
    m.position.copy(pos);
    m.rotation.y = r() * 6.28;
    group.add(m);
    pops.push({ obj: m, at, size: 1 });
    sway.push(m);
  };

  // Trunk
  const trunkTop = new THREE.Vector3(0.07, 0.55, 0.02);
  const trunk = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, GROUND_Y - 0.02, 0),
    new THREE.Vector3(-0.09, -0.72, 0.03),
    new THREE.Vector3(0.03, -0.15, -0.03),
    trunkTop,
  ]);
  const t = limb(trunk, 0.14, 0.06, kit.bark, 64, 20, 0.12);
  group.add(t.mesh);
  tubes.push({ geo: t.geo, from: 0.0, to: 0.22 });
  clump(0.36, trunkTop.clone().add(new THREE.Vector3(0, 0.22, 0)), 340, 0.56);

  // Branches
  const n = ind.branches.length;
  ind.branches.forEach((b, i) => {
    const a = (i / n) * Math.PI * 2 + seed;
    const y0 = -0.35 + (i / Math.max(1, n - 1)) * 0.65;
    const reach = 1.3 + (i % 2) * 0.2;
    const start = trunk.getPoint(clamp01((y0 - GROUND_Y) / (trunkTop.y - GROUND_Y)));
    const end = new THREE.Vector3(Math.cos(a) * reach, y0 + 0.95 + (i % 2) * 0.22, Math.sin(a) * reach);
    const curve = new THREE.CatmullRomCurve3([
      start,
      new THREE.Vector3(Math.cos(a + 0.12) * 0.5, y0 + 0.36, Math.sin(a + 0.12) * 0.5),
      new THREE.Vector3(Math.cos(a - 0.06) * reach * 0.72, y0 + 0.78, Math.sin(a - 0.06) * reach * 0.72),
      end,
    ]);
    const from = 0.18 + (i / n) * 0.3;
    const to = from + 0.22;
    const br = limb(curve, 0.064, 0.024, kit.twig, 40, 10);
    group.add(br.mesh);
    tubes.push({ geo: br.geo, from, to });

    // Side twigs, each ending in leaves
    [0.45, 0.66, 0.82].forEach((at, k) => {
      const p = curve.getPoint(at);
      const side = a + (k % 2 ? 1 : -1) * (0.9 + r() * 0.5);
      const tip = p.clone().add(new THREE.Vector3(Math.cos(side) * 0.36, 0.24 + r() * 0.2, Math.sin(side) * 0.36));
      const mid = p.clone().lerp(tip, 0.5).add(new THREE.Vector3(0, -0.04, 0));
      const tw = limb(new THREE.CatmullRomCurve3([p, mid, tip]), 0.022, 0.01, kit.twig, 12, 7);
      group.add(tw.mesh);
      const f = from + 0.22 * at;
      tubes.push({ geo: tw.geo, from: f, to: f + 0.08 });
      clump(f + 0.07, tip, 120, 0.27);
    });

    // The group itself: a glossy fruit at the tip, sized by service count,
    // in a rosette of coloured leaves, exactly one per service.
    const size = 0.15 + b.count * 0.012;
    const head = new THREE.Group();
    // Sits proud of the foliage, tipped outwards, so the group colour always reads.
    head.position.copy(end).add(new THREE.Vector3(Math.cos(a) * 0.14, 0.24, Math.sin(a) * 0.14));
    const fruit = new THREE.Mesh(new THREE.SphereGeometry(size, 40, 28), kit.fruit[b.layer]);
    fruit.castShadow = true;
    head.add(fruit);
    group.add(head);
    pops.push({ obj: head, at: to, size: 1 });
    sway.push(head);
    clump(to - 0.02, end.clone().add(new THREE.Vector3(Math.cos(a) * -0.06, -0.06, Math.sin(a) * -0.06)), 170, 0.31);

    for (let k = 0; k < b.count; k++) {
      const th = (k / b.count) * Math.PI * 2 + i;
      const lift = k % 2 ? 1.1 : 0.45;
      const dir = new THREE.Vector3(Math.cos(th), lift, Math.sin(th)).normalize();
      const leaf = new THREE.Mesh(kit.big, kit.leaf[b.layer]);
      leaf.position.copy(dir).multiplyScalar(size * 0.82);
      // Point along dir, with the glossy face turned up.
      leaf.quaternion.setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(
          new THREE.Vector3().crossVectors(dir, up).normalize(),
          dir,
          new THREE.Vector3().crossVectors(new THREE.Vector3().crossVectors(dir, up).normalize(), dir).normalize(),
        ),
      );
      leaf.castShadow = true;
      head.add(leaf);
      pops.push({ obj: leaf, at: to + 0.02 + k * 0.012, size: 1 });
    }

    const anchor = new THREE.Object3D();
    anchor.position.copy(end).add(new THREE.Vector3(Math.cos(a) * 0.14, 0.5 + size, Math.sin(a) * 0.14));
    group.add(anchor);
    labels.push({ el: makeLabel(host, b.name, b.count, 'branch', b.layer), anchor, at: to + 0.05 });
  });

  // Roots: they leave the soil under the island and hang in the air
  const m = ind.roots.length;
  ind.roots.forEach((root, j) => {
    const a = (j / m) * Math.PI * 2 + seed + 0.9;
    const depth = GROUND_Y - 1.0 - (j % 2) * 0.16;
    const end = new THREE.Vector3(Math.cos(a) * 1.05, depth, Math.sin(a) * 1.05);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(a) * 0.12, GROUND_Y - 0.3, Math.sin(a) * 0.12),
      new THREE.Vector3(Math.cos(a + 0.3) * 0.5, GROUND_Y - 0.66, Math.sin(a + 0.3) * 0.5),
      new THREE.Vector3(Math.cos(a - 0.1) * 0.8, GROUND_Y - 0.78, Math.sin(a - 0.1) * 0.8),
      end,
    ]);
    const from = 0.05 + j * 0.06;
    const rt = limb(curve, 0.062, 0.016, kit.bark, 40, 9);
    group.add(rt.mesh);
    tubes.push({ geo: rt.geo, from, to: from + 0.2 });

    // Rootlets: one per service in the compliance group, tipped with a bead
    const bead = new THREE.SphereGeometry(0.026, 14, 10);
    for (let k = 0; k < root.count; k++) {
      const p = curve.getPoint(0.42 + (k / root.count) * 0.56);
      const s = k * 2.4;
      const tip = p.clone().add(new THREE.Vector3(Math.sin(s) * 0.15, -0.1 - r() * 0.12, Math.cos(s) * 0.15));
      const hair = limb(new THREE.CatmullRomCurve3([p, p.clone().lerp(tip, 0.5).add(new THREE.Vector3(Math.sin(s) * 0.04, 0.01, 0)), tip]), 0.011, 0.004, kit.twig, 8, 5);
      group.add(hair.mesh);
      const at = from + 0.1 + k * 0.008;
      tubes.push({ geo: hair.geo, from: at, to: at + 0.05 });
      const b = new THREE.Mesh(bead, kit.amber);
      b.position.copy(tip);
      group.add(b);
      pops.push({ obj: b, at: at + 0.04, size: 1 });
    }

    const node = new THREE.Mesh(new THREE.SphereGeometry(0.075 + root.count * 0.004, 32, 24), kit.amber);
    node.position.copy(end);
    group.add(node);
    pops.push({ obj: node, at: from + 0.2, size: 1 });

    const anchor = new THREE.Object3D();
    anchor.position.copy(end).add(new THREE.Vector3(0, -0.42, 0));
    group.add(anchor);
    labels.push({ el: makeLabel(host, root.name, root.count, 'root'), anchor, at: from + 0.22 });
  });

  return { tubes, pops, labels, sway, group };
}

export interface TreeScene {
  setGrow: (i: number, g: number) => void;
  dispose: () => void;
}

export function createTreeScene(canvas: HTMLCanvasElement, labelHost: HTMLElement, inds: Industry[]): TreeScene | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const lite = window.innerWidth < 900;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  const target = new THREE.Vector3(0, -0.24, 0);

  scene.environment = skyEnvironment(renderer);
  scene.environmentIntensity = 0.85;

  const key = new THREE.DirectionalLight('#fff3dc', 3.1);
  key.position.set(-4, 6.5, 5);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(lite ? 1024 : 2048);
  Object.assign(key.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 2, far: 16 });
  key.shadow.radius = 5;
  key.shadow.normalBias = 0.02;
  scene.add(key);
  const rim = new THREE.DirectionalLight('#9CC7FF', 1.6);
  rim.position.set(5, 2, -5);
  scene.add(rim);

  const kit = makeKit(lite);
  const ground = makeIsland(kit);
  scene.add(ground);

  const world = new THREE.Group();
  scene.add(world);
  const trees = inds.map((ind, i) => {
    const t = buildTree(ind, labelHost, i * 1.3 + 0.3, kit);
    t.group.visible = false;
    t.pops.forEach((p) => p.obj.scale.setScalar(0.0001));
    t.labels.forEach((l) => (l.el.style.opacity = '0'));
    world.add(t.group);
    return t;
  });
  const grow = inds.map(() => 0);

  const apply = (i: number) => {
    const g = grow[i];
    const t = trees[i];
    t.group.visible = g > 0.001;
    t.tubes.forEach((tb) => setTube(tb.geo, easeOut(seg(g, tb.from, tb.to))));
    t.pops.forEach((p) => {
      const s = backOut(seg(g, p.at, p.at + 0.08));
      p.obj.scale.setScalar(Math.max(0.0001, s * p.size));
    });
  };

  type Box = { x: number; y: number; w: number; h: number; el: HTMLElement };
  type Placed = { box: Box; x: number; y: number };
  const boxes = new Map<HTMLElement, Box>();
  // Labels never climb over the section heading.
  let ceiling = 0;
  // The legend keeps its corner clear.
  const legendEl = labelHost.parentElement?.querySelector<HTMLElement>('.ind-legend');
  let legend = { x: Infinity, y: Infinity };
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    const head = labelHost.closest('section')?.querySelector('.ind-h')?.getBoundingClientRect();
    ceiling = head ? Math.max(0, head.bottom - canvas.getBoundingClientRect().top + 8) : 0;
    legend = legendEl?.offsetWidth ? { x: legendEl.offsetLeft, y: legendEl.offsetTop } : { x: Infinity, y: Infinity };
    boxes.forEach((b) => (b.w = 0));
    camera.aspect = w / h;
    const dist = w / h < 0.9 ? 8.6 : 9.2;
    camera.position.set(0, 0.95, dist);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
  const onPointer = (e: PointerEvent) => {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
  };
  window.addEventListener('pointermove', onPointer, { passive: true });

  let visible = true;
  const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
  io.observe(canvas);

  const v = new THREE.Vector3();
  const clock = new THREE.Clock();
  let raf = 0;
  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (!visible) return;
    const time = clock.getElapsedTime();
    pointer.sx += (pointer.x - pointer.sx) * 0.05;
    pointer.sy += (pointer.y - pointer.sy) * 0.05;
    world.rotation.y = time * 0.12 + pointer.sx * 0.35;
    world.rotation.x = pointer.sy * 0.05;
    ground.rotation.copy(world.rotation);
    trees.forEach((t) => {
      if (!t.group.visible) return;
      // A light breeze
      t.sway.forEach((o, k) => {
        o.rotation.x = Math.sin(time * 1.1 + k * 1.7) * 0.05;
        o.rotation.z = Math.cos(time * 0.9 + k * 2.3) * 0.05;
      });
    });
    renderer.render(scene, camera);

    // Project labels onto the HTML overlay
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const shown: Placed[] = [];
    trees.forEach((t, i) => {
      const g = grow[i];
      t.labels.forEach((l) => {
        const o = seg(g, l.at, l.at + 0.08);
        l.el.style.opacity = String(o);
        const box = boxes.get(l.el) ?? { x: NaN, y: 0, w: 0, h: 0, el: l.el };
        boxes.set(l.el, box);
        if (o <= 0) {
          box.x = NaN;
          return;
        }
        if (!box.w) {
          box.w = l.el.offsetWidth;
          box.h = l.el.offsetHeight;
        }
        l.anchor.getWorldPosition(v);
        v.project(camera);
        const half = box.w / 2 + 4;
        const y = Math.max(ceiling + box.h, ((1 - v.y) / 2) * h);
        const right = y > legend.y - box.h * 1.5 ? legend.x - half - 8 : w - half;
        shown.push({ box, x: Math.min(right, Math.max(half, ((v.x + 1) / 2) * w)), y });
      });
    });
    // Keep labels off one another: the lower of two that touch moves down.
    shown.sort((p, q) => p.y - q.y);
    for (let i = 1; i < shown.length; i++) {
      for (let k = 0; k < i; k++) {
        const p = shown[k];
        const q = shown[i];
        if (Math.abs(p.x - q.x) < (p.box.w + q.box.w) / 2 + 8 && Math.abs(q.y - p.y) < p.box.h + 6) q.y = p.y + p.box.h + 6;
      }
    }
    shown.forEach(({ box, x, y }) => {
      const first = Number.isNaN(box.x);
      box.x = first ? x : box.x + (x - box.x) * 0.16;
      box.y = first ? y : box.y + (y - box.y) * 0.16;
      box.el.style.transform = `translate(${box.x.toFixed(1)}px, ${box.y.toFixed(1)}px) translate(-50%, -100%)`;
    });
  };
  tick();

  return {
    setGrow(i, g) {
      if (grow[i] === g) return;
      grow[i] = g;
      apply(i);
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener('pointermove', onPointer);
      renderer.dispose();
    },
  };
}
