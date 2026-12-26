// The landing page's one 3D world: a sky that changes with the scroll, a windy hill and the Layered A in its brand colours.
// It draws into a fixed canvas behind the page. sky-director.ts tells it which pose to hold at each scroll position.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export interface Pose {
  /** Sky plates; blended by weight. `sea` is the view above the clouds. */
  day: number;
  sea: number;
  night: number;
  dusk: number;
  /** Sky framing: zoom ≥ 1, pan −1 (left) … 1 (right), lift −1 (down) … 1 (up). */
  zoom: number;
  pan: number;
  lift: number;
  /** Height of the hilltop, as a fraction of half the viewport (−1 = bottom edge). */
  hill: number;
  /** Centre of the mark, as a fraction of half the viewport. */
  x: number;
  y: number;
  /** Height of the mark, as a fraction of the viewport height. 0 hides it. */
  s: number;
  rx: number;
  ry: number;
  /** 0 = stacked mark, 1 = layers fully apart. */
  spread: number;
  /** Which layer steps forward (top → bottom). Position only: the mark never changes colour. */
  a0: number;
  a1: number;
  a2: number;
  bloom: number;
  /** The visitor's business name, standing in the grass: 0 = in the ground, 1 = up. `signW` is its widest share of the screen. */
  sign: number;
  signW: number;
}

export const BASE: Pose = {
  day: 1, sea: 0, night: 0, dusk: 0,
  zoom: 1.06, pan: 0, lift: 0,
  hill: -0.42, x: 0, y: 0, s: 0.34, rx: 0.04, ry: -0.42,
  spread: 0, a0: 1, a1: 0, a2: 0, bloom: 0.35, sign: 0, signW: 0.6,
};

export interface World {
  target: Pose;
  snap: () => void;
  intro: () => void;
  /** Plants this name on the hill, letter by letter. */
  setName: (name: string) => void;
  ready: Promise<void>;
}

// Logo geometry (viewBox 100×100), top layer first.
const LAYER_POLYS: [number, number][][][] = [
  [[[50, 6], [66, 38], [34, 38]]],
  [[[32, 42], [68, 42], [80, 66], [60, 66], [50, 46], [40, 66], [20, 66]]],
  [
    [[18, 70], [38, 70], [26, 94], [6, 94]],
    [[82, 70], [94, 94], [74, 94], [62, 70]],
  ],
];
// The logo's own colours. Fixed in every scene; only the light around the mark changes.
const BRAND = ['#94BCE3', '#5980A6', '#1D2D3D'];
const U = 3 / 88; // svg unit → world unit; the mark is 3 units tall

const FOV = 30;
const CAM_Z = 14;
const HALF_H = Math.tan((FOV * Math.PI) / 360) * CAM_Z;

function roundedShape(poly: [number, number][], radius: number) {
  const pts = poly.map(([x, y]) => new THREE.Vector2((x - 50) * U, (50 - y) * U));
  const s = new THREE.Shape();
  pts.forEach((p, i) => {
    const prev = pts[(i + pts.length - 1) % pts.length];
    const next = pts[(i + 1) % pts.length];
    const toPrev = prev.clone().sub(p);
    const toNext = next.clone().sub(p);
    const r = Math.min(radius, toPrev.length() * 0.4, toNext.length() * 0.4);
    const a = p.clone().add(toPrev.setLength(r));
    const b = p.clone().add(toNext.setLength(r));
    if (i === 0) s.moveTo(a.x, a.y);
    else s.lineTo(a.x, a.y);
    s.quadraticCurveTo(p.x, p.y, b.x, b.y);
  });
  s.closePath();
  return s;
}

const NOISE = /* glsl */ `
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p){
    vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
  }`;

// Shared by blades, flowers and soil so they agree on where the ground is.
const HILL = /* glsl */ `
  uniform float uCurve;
  float hillY(vec2 p){
    return -p.x*p.x*uCurve - p.y*p.y*.05 + sin(p.x*1.1+p.y*.7)*.05 + sin(p.x*.43-p.y*1.3+1.7)*.07;
  }`;
// Grass is kept short where the name stands. uPlot = centre x, centre z, half width, amount.
const PLOT = /* glsl */ `
  uniform vec4 uPlot;
  float mown(vec2 p){
    float x = 1. - smoothstep(uPlot.z, uPlot.z + .55, abs(p.x - uPlot.x));
    float z = smoothstep(uPlot.y - .5, uPlot.y - .1, p.y) * (1. - smoothstep(uPlot.y + .9, uPlot.y + 1.6, p.y));
    return x * z * uPlot.w;
  }`;
const WIND = /* glsl */ `
  uniform float uTime; uniform vec3 uMouse;
  vec2 wind(vec2 p){
    float gust = noise(p*.35 + vec2(-uTime*.55, uTime*.12));
    float flutter = sin(uTime*2.6 + p.x*2.1 + p.y*3.3)*.12;
    vec2 w = vec2(.10 + gust*.62 + flutter, (gust-.5)*.22);
    vec2 away = p - uMouse.xy; float d = length(away);
    return w + normalize(away+.0001)*smoothstep(1.3, 0., d)*uMouse.z;
  }`;

export function createWorld(canvas: HTMLCanvasElement, opts: { still?: boolean } = {}): World | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  const still = !!opts.still;
  const small = Math.min(window.innerWidth, window.innerHeight) < 700 || window.innerWidth < 900;
  let dpr = Math.min(window.devicePixelRatio, small ? 1.5 : 1.75);
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.autoClear = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
  camera.position.z = CAM_Z;

  /* ------------------------------------------------------------------ Sky */
  const blank = new THREE.DataTexture(new Uint8Array([24, 96, 224, 255]), 1, 1);
  blank.needsUpdate = true;
  const skyU = {
    uDay: { value: blank as THREE.Texture }, uSea: { value: blank as THREE.Texture },
    uNight: { value: blank as THREE.Texture }, uDusk: { value: blank as THREE.Texture },
    uW: { value: new THREE.Vector4(1, 0, 0, 0) },
    uFrame: { value: new THREE.Vector3(1.06, 0, 0) },
    uAspect: { value: 1 }, uTime: { value: 0 }, uPtr: { value: new THREE.Vector2() },
  };
  const sky = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: skyU,
      depthTest: false,
      depthWrite: false,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 1., 1.); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uDay, uSea, uNight, uDusk; uniform vec4 uW; uniform vec3 uFrame; uniform float uAspect, uTime; uniform vec2 uPtr;
        ${NOISE}
        vec2 frame(vec2 uv, float zoom, float pan, float lift){
          float A = 16./9.;
          vec2 span = uAspect > A ? vec2(1., A/uAspect) : vec2(uAspect/A, 1.);
          span /= zoom;
          vec2 room = (1. - span) * .5;
          vec2 c = .5 + vec2(pan, lift) * room;
          return c + (uv - .5) * span;
        }
        void main(){
          // Slow drift plus a faint warp, so the clouds never sit completely still.
          vec2 drift = vec2(sin(uTime*.021)*.012, sin(uTime*.017+1.)*.004) + uPtr*vec2(-.006, .004);
          vec2 warp = (vec2(noise(vUv*5. + uTime*.03), noise(vUv*5. + 9. - uTime*.025)) - .5) * .0055;
          vec2 uv = clamp(frame(vUv, uFrame.x, uFrame.y, uFrame.z) + drift + warp, .001, .999);
          float land = uW.x + uW.z + uW.w;
          vec3 c = vec3(0.);
          if (land > .001) {
            vec3 day = uW.x > .001 ? texture2D(uDay, uv).rgb : vec3(0.);
            vec3 dusk = uW.w > .001 ? texture2D(uDusk, uv).rgb : vec3(0.);
            vec3 night = vec3(0.);
            if (uW.z > .001) {
              night = texture2D(uNight, uv).rgb;
              vec2 g = uv * vec2(16., 9.) * 9.; vec2 id = floor(g); float h = hash(id);
              vec2 o = fract(g) - vec2(hash(id+3.1), hash(id+7.7))*.7 - .15;
              float star = smoothstep(.055, .0, length(o)) * step(.80, h) * (.45 + .55*sin(uTime*(.6+h*2.) + h*40.));
              night += star * smoothstep(.34, .12, night.b) * vec3(.9,.95,1.) * 1.3;
            }
            c = (day*uW.x + night*uW.z + dusk*uW.w) / land;
          }
          if (uW.y > .001) {
            // The cloud sea rises into view from below instead of fading in.
            vec2 su = frame(vUv, 1.06, uFrame.y, 0.);
            su.y += .24 + (1.-uW.y)*.55;
            vec3 sea = texture2D(uSea, clamp(su + drift*1.6 + warp, .001, .999)).rgb;
            float m = land < .001 ? 1. : smoothstep(0., .35, uW.y*1.35 - vUv.y*.95 + (noise(vUv*vec2(4.,3.))-.5)*.3);
            c = mix(c, sea, m);
          }
          gl_FragColor = vec4(c, 1.);
        }`,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);

  const loader = new THREE.TextureLoader();
  const load = (name: string, u: { value: THREE.Texture }) =>
    new Promise<void>((done) => {
      loader.load(`/sky/${name}${small ? '-sm' : ''}.webp`, (t) => {
        t.colorSpace = THREE.NoColorSpace;
        t.generateMipmaps = false;
        t.minFilter = THREE.LinearFilter;
        u.value = t;
        done();
      }, undefined, () => done());
    });
  const ready = Promise.all([load('day', skyU.uDay), load('dusk', skyU.uDusk)]).then(() => {
    void Promise.all([load('sea', skyU.uSea), load('night', skyU.uNight)]);
  });

  /* ----------------------------------------------------------------- Hill */
  const hill = new THREE.Group();
  scene.add(hill);
  const landU = {
    uTime: { value: 0 }, uMouse: { value: new THREE.Vector3(99, 99, 0) }, uCurve: { value: 0.041 },
    uWide: { value: 9 }, uGrow: { value: still ? 1 : 0 }, uTint: { value: new THREE.Color(1, 1, 1) },
    uLift: { value: new THREE.Color(0, 0, 0) }, uShade: { value: new THREE.Vector3(0, 0, 0) },
    uBloom: { value: 0.35 }, uPx: { value: 1 }, uQuiet: { value: 1 },
    uPlot: { value: new THREE.Vector4(0, 1.5, 0, 0) },
  };

  const soil = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 1, 80, 24),
    new THREE.ShaderMaterial({
      uniforms: landU,
      vertexShader: `${HILL} uniform float uWide; varying float vZ; void main(){ vec2 p = vec2(position.x*uWide*1.3, mix(-3.5, 6., position.y+.5)); vZ = p.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p.x, hillY(p)-.02, p.y, 1.); }`,
      fragmentShader: `uniform vec3 uTint; varying float vZ; void main(){ gl_FragColor = vec4(vec3(.13,.33,.07)*uTint, 1.); }`,
      side: THREE.DoubleSide,
    }),
  );
  soil.frustumCulled = false;
  hill.add(soil);

  const SEGS = small ? 3 : 4;
  const COUNT = small ? 26000 : 78000;
  const blade = new THREE.InstancedBufferGeometry();
  {
    const v: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < SEGS; i++) v.push(-1, i / SEGS, 0, 1, i / SEGS, 0);
    v.push(0, 1, 0);
    for (let i = 0; i < SEGS - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    idx.push(SEGS * 2 - 2, SEGS * 2 - 1, SEGS * 2);
    blade.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    blade.setIndex(idx);
    const a = new Float32Array(COUNT * 2);
    const r = new Float32Array(COUNT * 4);
    for (let i = 0; i < COUNT; i++) {
      a[i * 2] = Math.random() * 2 - 1;
      a[i * 2 + 1] = Math.pow(Math.random(), 0.85);
      for (let k = 0; k < 4; k++) r[i * 4 + k] = Math.random();
    }
    blade.setAttribute('aAt', new THREE.InstancedBufferAttribute(a, 2));
    blade.setAttribute('aRnd', new THREE.InstancedBufferAttribute(r, 4));
    blade.instanceCount = COUNT;
  }
  const grass = new THREE.Mesh(
    blade,
    new THREE.ShaderMaterial({
      uniforms: landU,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec2 aAt; attribute vec4 aRnd; uniform float uWide, uGrow; uniform vec3 uShade;
        varying float vH; varying vec3 vCol; varying float vShade; varying float vSide;
        ${NOISE} ${HILL} ${WIND} ${PLOT}
        void main(){
          vec2 p = vec2(aAt.x*uWide, mix(-2.6, 4.9, aAt.y));
          float h = position.y; vH = h; vSide = position.x;
          float patchy = noise(p*.8+4.);
          float grow = smoothstep(0., 1., uGrow*1.7 - aRnd.w*.35 - length(p.xy*vec2(.055,.03)));
          float tall = (.20 + aRnd.x*.30 + patchy*.16) * grow * (1. - .8*mown(p));
          float wid = mix(.016, .030, aRnd.y) * (1.-h*.75);
          float ang = (aRnd.z-.5)*2.2;
          vec2 w = wind(p) + (aRnd.xw-.5)*.55;
          vec3 q = vec3(p.x, hillY(p), p.y);
          q.x += position.x*wid*cos(ang); q.z += position.x*wid*sin(ang);
          q.xz += w*h*h*tall*1.15;
          q.y += tall*h*(1.-.22*dot(w,w)*h);
          float lush = noise(p*.42+20.);
          vec3 tip = mix(vec3(.45,.74,.13), vec3(.80,.90,.32), lush*.75+aRnd.y*.35);
          vec3 root = mix(vec3(.08,.27,.05), vec3(.13,.36,.07), aRnd.x);
          vCol = mix(root, tip, pow(h,.85)*.95+.05);
          // Sheen when a gust bends the blade towards the light.
          vCol += vec3(.20,.20,.06)*h*smoothstep(.35,.75,w.x);
          vCol = mix(vCol, vec3(.72,.86,.55), smoothstep(-.6,-2.6,p.y)*.35);
          vec2 sd = (p-vec2(uShade.x,.25))/vec2(1.45,.75);
          vShade = 1. - uShade.z*.62*exp(-dot(sd,sd)*1.6);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(q,1.);
        }`,
      fragmentShader: /* glsl */ `
        varying float vH; varying vec3 vCol; varying float vShade; varying float vSide; uniform vec3 uTint, uLift;
        void main(){ vec3 c = vCol*(.86+.22*abs(vSide)); gl_FragColor = vec4(c*uTint*vShade + uLift*vH*vH, 1.); }`,
    }),
  );
  grass.frustumCulled = false;
  hill.add(grass);

  // Flowers: soft petal sprites sitting on the blades. uBloom opens them one by one.
  const FL = small ? 130 : 330;
  const fgeo = new THREE.BufferGeometry();
  {
    const p = new Float32Array(FL * 3);
    const r = new Float32Array(FL * 4);
    for (let i = 0; i < FL; i++) {
      p[i * 3] = Math.random() * 2 - 1;
      p[i * 3 + 1] = Math.random();
      for (let k = 0; k < 4; k++) r[i * 4 + k] = Math.random();
    }
    fgeo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    fgeo.setAttribute('aRnd', new THREE.BufferAttribute(r, 4));
  }
  const flowers = new THREE.Points(
    fgeo,
    new THREE.ShaderMaterial({
      uniforms: landU,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 aRnd; uniform float uWide, uGrow, uBloom, uPx, uQuiet; varying vec4 vR; varying float vO;
        ${NOISE} ${HILL} ${WIND} ${PLOT}
        void main(){
          vec2 p = vec2(position.x*uWide*.92, mix(-1.4, 4.3, position.y)); vR = aRnd;
          vec2 w = wind(p); float tall = .40 + aRnd.x*.22;
          vec3 q = vec3(p.x + w.x*tall*.75, hillY(p) + tall, p.y + w.y*tall);
          float o = smoothstep(aRnd.w, aRnd.w+.12, uBloom*1.12) * smoothstep(.5,1.,uGrow);
          o *= 1. - uQuiet*(1.-smoothstep(.34,.46,abs(p.x)/uWide))*smoothstep(1.2,2.,p.y); o *= 1. - mown(p); vO = o;
          vec4 mv = modelViewMatrix * vec4(q,1.);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = o * (.13 + aRnd.y*.12) * uPx / -mv.z;
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vR; varying float vO; uniform vec3 uTint;
        void main(){
          vec2 q = gl_PointCoord*2.-1.; q.y *= 1.25; float a = atan(q.y,q.x) + vR.z*6.28; float r = length(q);
          float n = vR.x > .45 ? 7. : 5.;
          float edge = .62 + .28*abs(cos(a*n*.5));
          float al = smoothstep(edge, edge-.12, r); if (al < .02 || vO < .02) discard;
          bool gold = vR.z > .42;
          vec3 petal = gold ? mix(vec3(1.,.58,.03), vec3(1.,.78,.16), r) : mix(vec3(.86,.92,1.), vec3(1.), r);
          vec3 c = mix(gold ? vec3(.78,.30,.02) : vec3(1.,.74,.10), petal, smoothstep(.20,.32,r));
          c *= .82 + .18*smoothstep(1.,-1.,q.y);
          gl_FragColor = vec4(c*mix(vec3(1.),uTint,.85), al);
        }`,
    }),
  );
  flowers.frustumCulled = false;
  flowers.renderOrder = 3;
  hill.add(flowers);

  /* ------------------------------------------------ Pollen by day, fireflies by night */
  const MO = small ? 40 : 90;
  const mgeo = new THREE.BufferGeometry();
  mgeo.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: MO * 3 }, () => Math.random()), 3));
  const moteU = { uTime: landU.uTime, uPx: landU.uPx, uWide: landU.uWide, uNight: { value: 0 }, uAll: { value: 1 } };
  const motes = new THREE.Points(
    mgeo,
    new THREE.ShaderMaterial({
      uniforms: moteU,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float uTime, uPx, uWide, uNight; varying float vA;
        void main(){ vec3 r = position; float t = uTime*(.12+r.z*.16);
          vec3 p = vec3((r.x*2.-1.)*uWide*.85 + sin(t*1.7+r.y*20.)*.9, mix(-3.6, mix(2.6, .4, uNight), r.y) + sin(t*2.3+r.x*30.)*.45, mix(-1.5,5.,r.z));
          vA = (.35+.65*pow(.5+.5*sin(uTime*(1.+r.x*1.6)+r.y*40.),2.)) * mix(.30,1.,uNight);
          vec4 mv = modelViewMatrix*vec4(p,1.); gl_Position = projectionMatrix*mv; gl_PointSize = mix(.05,.20,uNight)*(.6+r.x)*uPx/-mv.z; }`,
      fragmentShader: `uniform float uNight, uAll; varying float vA; void main(){ float d = length(gl_PointCoord*2.-1.); float g = pow(max(0.,1.-d),mix(1.2,2.6,uNight));
        gl_FragColor = vec4(mix(vec3(1.), vec3(1.,.80,.30), uNight)*g*vA*uAll*1.5, 1.); }`,
    }),
  );
  motes.frustumCulled = false;
  motes.renderOrder = 4;
  scene.add(motes);

  /* ------------------------------------------------------------ Layered A */
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
  const hemi = new THREE.HemisphereLight('#cfe4ff', '#7fae4e', 1.0);
  const key = new THREE.DirectionalLight('#ffffff', 2.3);
  key.position.set(-5, 7, 6);
  const rim = new THREE.DirectionalLight('#9cc7ff', 1.4);
  rim.position.set(6, 2, -5);
  scene.add(hemi, key, rim);

  const tilt = new THREE.Group();
  const mark = new THREE.Group();
  tilt.add(mark);
  scene.add(tilt);
  const layers = LAYER_POLYS.map((polys, i) => {
    const g = new THREE.Group();
    const mat = new THREE.MeshPhysicalMaterial({
      color: BRAND[i], roughness: 0.38, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.24,
    });
    polys.forEach((poly) => {
      const geo = new THREE.ExtrudeGeometry(roundedShape(poly, 0.13), {
        depth: 0.52, bevelEnabled: true, bevelThickness: 0.11, bevelSize: 0.075, bevelOffset: -0.035, bevelSegments: 7, curveSegments: 10,
      });
      geo.translate(0, 0, -0.26);
      g.add(new THREE.Mesh(geo, mat));
    });
    mark.add(g);
    return g;
  });

  /* ------------------------------------------------ The name on the hill */
  // Each letter is a stack of cut-outs from one canvas glyph, so any script the browser can draw works (Bengali, Hindi…).
  const SIGN_Z = 1.5;
  const SLICES = 14;
  const GLYPH = 256; // canvas size; the type is drawn at EM px with its baseline at BASELINE
  const EM = 150;
  const BASELINE = 178;
  const DEPTH = 0.2; // of the letter height
  const SIGN_FONT = `800 ${EM}px Figtree, "Noto Sans Bengali", "Noto Sans Devanagari", system-ui, sans-serif`;
  const sign = new THREE.Group();
  hill.add(sign);
  const slab = new THREE.InstancedBufferGeometry();
  {
    const q = new THREE.PlaneGeometry(GLYPH / EM, GLYPH / EM);
    q.translate(0, (BASELINE - GLYPH / 2) / EM, 0);
    slab.setIndex(q.index);
    slab.setAttribute('position', q.attributes.position);
    slab.setAttribute('uv', q.attributes.uv);
    slab.setAttribute('aK', new THREE.InstancedBufferAttribute(Float32Array.from({ length: SLICES }, (_, i) => i / (SLICES - 1)), 1));
    slab.instanceCount = SLICES;
  }
  interface Glyph { map: THREE.Texture; w: number }
  interface Letter { ch: string; mesh: THREE.Mesh; w: number; x: number; to: number; born: number }
  const glyphs = new Map<string, Glyph>();
  const glyph = (ch: string): Glyph => {
    let g = glyphs.get(ch);
    if (g) return g;
    const c = document.createElement('canvas');
    c.width = c.height = GLYPH;
    const x = c.getContext('2d')!;
    x.font = SIGN_FONT;
    const w = x.measureText(ch).width;
    x.textAlign = 'center';
    x.fillText(ch, GLYPH / 2, BASELINE);
    const map = new THREE.CanvasTexture(c);
    map.anisotropy = 4;
    g = { map, w: (w / EM) * 0.97 };
    glyphs.set(ch, g);
    return g;
  };
  let letters: Letter[] = [];
  let signSize = 0.6;
  let signAt = 0;
  const groundY = (x: number, z: number) =>
    -x * x * landU.uCurve.value - z * z * 0.05 + Math.sin(x * 1.1 + z * 0.7) * 0.05 + Math.sin(x * 0.43 - z * 1.3 + 1.7) * 0.07;
  const segment = (t: string) =>
    'Segmenter' in Intl ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t)].map((s) => s.segment) : [...t];
  const setName = (name: string) => {
    const now = performance.now();
    let fresh = 0;
    const next = segment(name).map((ch, i): Letter => {
      const old = letters[i];
      if (old && old.ch === ch) return old;
      const g = glyph(ch);
      const mat = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: g.map }, uTint: landU.uTint, uDeep: { value: DEPTH } },
        alphaToCoverage: true,
        vertexShader: `attribute float aK; uniform float uDeep; varying vec2 vUv; varying float vK;
          void main(){ vUv = uv; vK = aK; gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy, (aK-1.)*uDeep, 1.); }`,
        fragmentShader: `uniform sampler2D uMap; uniform vec3 uTint; varying vec2 vUv; varying float vK;
          void main(){
            float a = texture2D(uMap, vUv).a; a = (a-.5)/max(fwidth(a), .0001) + .5; if (a < .02) discard;
            float up = smoothstep(.28, .75, vUv.y);
            vec3 side = mix(vec3(.72,.40,.02), vec3(1.,.70,.11), up*.6 + vK*.4);
            vec3 face = mix(vec3(.86,.91,1.), vec3(1.), up);
            gl_FragColor = vec4(mix(side, face, step(.99, vK))*mix(vec3(1.), uTint, .35), clamp(a, 0., 1.)); }`,
      });
      const mesh = new THREE.Mesh(slab, mat);
      mesh.frustumCulled = false;
      mesh.visible = ch.trim() !== '';
      sign.add(mesh);
      return { ch, mesh, w: g.w, x: NaN, to: 0, born: still ? 0 : Math.max(now, signAt) + fresh++ * 45 };
    });
    letters.forEach((l, i) => {
      if (next[i] === l) return;
      sign.remove(l.mesh);
      (l.mesh.material as THREE.Material).dispose();
    });
    letters = next;
    let x = 0;
    letters.forEach((l) => { l.to = x + l.w / 2; x += l.w; });
    letters.forEach((l) => (l.to -= x / 2));
    signSpan = x;
  };
  let signSpan = 1;
  const drawSign = (now: number, k: number) => {
    sign.visible = cur.sign > 0.01 && letters.length > 0;
    landU.uPlot.value.w = sign.visible ? cur.sign : 0;
    if (!sign.visible) return;
    const near = (CAM_Z - SIGN_Z) / CAM_Z;
    const want = Math.min(small ? 0.74 : 0.84, (cur.signW * 2 * hw * near) / signSpan);
    signSize += (want - signSize) * (still ? 1 : Math.min(1, k * 1.6));
    const cx = cur.x * 0.86 * hw * near;
    landU.uPlot.value.set(cx, SIGN_Z, (signSpan * signSize) / 2, cur.sign);
    letters.forEach((l) => {
      l.x = Number.isNaN(l.x) || still ? l.to : l.x + (l.to - l.x) * Math.min(1, k * 1.6);
      const x = cx + l.x * signSize;
      const up = still ? 1 : spring((now - l.born) / 1000);
      const e = 0.06;
      const slope = Math.atan2(groundY(x + e, SIGN_Z) - groundY(x - e, SIGN_Z), e * 2);
      l.mesh.position.set(x, groundY(x, SIGN_Z) + 0.05 - (1 - up * cur.sign) * signSize * 1.1, SIGN_Z);
      l.mesh.rotation.set(0, ptr.sx * 0.22 - 0.12, slope * 0.8 + (1 - up) * 0.35);
      l.mesh.scale.setScalar(signSize * Math.max(0.001, Math.min(1.12, up)));
    });
  };

  /* ----------------------------------------------------------------- Size */
  let hw = HALF_H;
  const resize = () => {
    const w = window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    hw = HALF_H * camera.aspect;
    skyU.uAspect.value = camera.aspect;
    landU.uWide.value = Math.max(3.4, hw * 1.32);
    landU.uCurve.value = Math.min(0.13, 1.75 / (hw * hw));
    landU.uPx.value = (h * dpr) / (2 * Math.tan((FOV * Math.PI) / 360));
  };
  window.addEventListener('resize', resize);
  resize();

  /* -------------------------------------------------------------- Pointer */
  const ptr = { x: 0, y: 0, sx: 0, sy: 0, on: 0 };
  if (!still && window.matchMedia('(hover: hover)').matches) {
    window.addEventListener('pointermove', (e) => {
      ptr.x = (e.clientX / window.innerWidth) * 2 - 1;
      ptr.y = -((e.clientY / window.innerHeight) * 2 - 1);
      ptr.on = 1;
    }, { passive: true });
  }

  /* ----------------------------------------------------------------- Loop */
  const target: Pose = { ...BASE };
  const cur: Pose = { ...BASE };
  const keys = Object.keys(BASE) as (keyof Pose)[];
  const drop = [still ? 1 : 0, still ? 1 : 0, still ? 1 : 0];
  let introAt = still ? 0 : -1;
  let sunrise = !still && window.scrollY < window.innerHeight * 0.5;
  if (sunrise) Object.assign(cur, { day: 0, dusk: 1 });
  const spring = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.pow(2, -9 * t) * Math.cos(t * 9.5));

  const tint = { day: new THREE.Color(1.04, 1.02, 0.98), night: new THREE.Color(0.13, 0.24, 0.46), dusk: new THREE.Color(1.02, 0.72, 0.56) };
  const mixed = new THREE.Color();
  let last = performance.now();
  let clock = 0;
  let slow = 0;
  let frames = 0;

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const raw = (now - last) / 1000;
    const dt = Math.min(0.05, raw);
    last = now;
    if (!still) clock += dt;

    // Step the resolution down if the device can't keep up.
    if (raw < 0.2) {
      frames++;
      if (raw > 0.024) slow++;
      if (frames >= 90) {
        if (slow > 55 && dpr > 0.8) {
          dpr = Math.max(0.8, dpr * 0.78);
          renderer.setPixelRatio(dpr);
          blade.instanceCount = Math.round(blade.instanceCount * 0.75);
          resize();
        }
        frames = slow = 0;
      }
    }

    const k = still ? 1 : 1 - Math.exp(-dt * 7);
    keys.forEach((n) => (cur[n] += (target[n] - cur[n]) * k));
    // The page opens at sunrise: dusk colours lift into full day while the mark lands.
    if (sunrise && introAt >= 0) {
      const t = Math.min(1, (now - introAt) / 2600);
      if (t >= 1 || target.day < 1) sunrise = false;
      cur.dusk = 1 - t * t * (3 - 2 * t);
      cur.day = 1 - cur.dusk;
    }
    ptr.sx += (ptr.x - ptr.sx) * 0.06;
    ptr.sy += (ptr.y - ptr.sy) * 0.06;

    skyU.uW.value.set(cur.day, cur.sea, cur.night, cur.dusk);
    skyU.uFrame.value.set(cur.zoom, cur.pan, cur.lift);
    skyU.uTime.value = clock;
    skyU.uPtr.value.set(ptr.sx, ptr.sy);

    const land = Math.max(0.001, cur.day + cur.night + cur.dusk + cur.sea);
    const nightK = cur.night / land;
    const duskK = cur.dusk / land;
    mixed.setRGB(0, 0, 0);
    mixed.r = tint.day.r * (1 - nightK - duskK) + tint.night.r * nightK + tint.dusk.r * duskK;
    mixed.g = tint.day.g * (1 - nightK - duskK) + tint.night.g * nightK + tint.dusk.g * duskK;
    mixed.b = tint.day.b * (1 - nightK - duskK) + tint.night.b * nightK + tint.dusk.b * duskK;
    landU.uTint.value.copy(mixed);
    landU.uLift.value.setRGB(0.16 * duskK, 0.05 * duskK, 0.02 * duskK);

    // Intro: the grass comes up, then the three layers land one after another.
    if (introAt >= 0 && !still) {
      const e = (now - introAt) / 1000;
      landU.uGrow.value = Math.min(1, e / 1.7);
      drop[2] = spring((e - 0.45) / 1.15);
      drop[1] = spring((e - 0.7) / 1.15);
      drop[0] = spring((e - 0.95) / 1.15);
    }

    hill.position.y = cur.hill * HALF_H;
    hill.visible = cur.hill > -1.5;
    landU.uTime.value = clock;
    landU.uBloom.value = cur.bloom;
    drawSign(now, k);
    landU.uQuiet.value = 1 - THREE.MathUtils.smoothstep(cur.bloom, 0.4, 0.6); // no flowers behind the hero copy
    const px = ptr.sx * hw * 0.93;
    const pz = THREE.MathUtils.clamp((cur.hill - ptr.sy) * 6.5, -1, 4.5);
    landU.uMouse.value.set(px, pz, ptr.on * (ptr.sy < cur.hill + 0.2 ? 0.75 : 0));
    moteU.uNight.value = nightK;
    moteU.uAll.value = Math.max(0, 1 - cur.sea);

    const size = (cur.s * 2 * HALF_H) / 3;
    tilt.visible = cur.s > 0.012;
    if (tilt.visible) {
      const floaty = THREE.MathUtils.smoothstep(cur.y - cur.s - cur.hill, 0.02, 0.35); // 0 when standing on the hill
      tilt.position.set(cur.x * hw, cur.y * HALF_H + Math.sin(clock * 0.9) * 0.07 * floaty, 0);
      tilt.scale.setScalar(size);
      tilt.rotation.set(-ptr.sy * 0.1 * floaty - ptr.sy * 0.03, ptr.sx * 0.28, 0);
      mark.rotation.set(cur.rx, cur.ry + Math.sin(clock * 0.45) * 0.09, 0);
      const act = [cur.a0, cur.a1, cur.a2];
      layers.forEach((g, i) => {
        const d = 1 - i;
        const open = cur.spread;
        g.position.set(
          open * act[i] * -0.12,
          d * open * 0.58 + (1 - drop[i]) * 5.5 + Math.sin(clock * 1.1 + i * 1.4) * 0.05 * open,
          d * open * -0.15 + open * act[i] * 0.55,
        );
        g.rotation.set(d * open * 0.16, (1 - drop[i]) * 1.4 + open * (act[i] - 0.33) * 0.22, 0);
        g.scale.setScalar(1 + open * act[i] * 0.07);
      });
      landU.uShade.value.set(cur.x * hw, 0, (1 - floaty) * drop[2]);
    } else landU.uShade.value.z = 0;

    hemi.intensity = 1.0 - nightK * 0.6;
    hemi.color.setRGB(0.81 + duskK * 0.19, 0.89 - duskK * 0.2, 1 - duskK * 0.15);
    key.intensity = 2.3 - nightK * 1.6;
    key.color.setRGB(1, 0.96 - duskK * 0.2, 0.9 - duskK * 0.42);
    scene.environmentIntensity = 0.55 - nightK * 0.3 - duskK * 0.12;

    renderer.clear();
    renderer.render(scene, camera);
  };
  requestAnimationFrame(frame);

  return {
    target,
    ready,
    setName,
    snap: () => keys.forEach((n) => { if (!sunrise || (n !== 'day' && n !== 'dusk')) cur[n] = target[n]; }),
    intro: () => {
      if (still) return;
      introAt = performance.now();
      signAt = introAt + 1500; // the name comes up once the mark has landed
    },
  };
}
