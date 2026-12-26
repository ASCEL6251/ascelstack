/**
 * Brings the painted meadow to life on the inner pages: gusts roll over the hill, flowers nod,
 * and the grass parts around the cursor or finger. A small canvas sits exactly over the CSS image and
 * redraws only the hill, so without WebGL (or with reduced motion) the still picture simply stays.
 */
type Host = { el: HTMLElement; pseudo: '::before' | '::after' | null };

const VERT = 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }';
const FRAG = `
precision highp float;
uniform sampler2D uTex; uniform vec2 uRes; uniform vec4 uMap; uniform float uTime; uniform vec4 uPtr; uniform vec2 uVel;
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 uv = (px - uMap.xy) / uMap.zw;
  if (uv.y < .66) { gl_FragColor = vec4(0.); return; }
  vec2 p = vec2(uv.x*2.05, uv.y);                     // even units, picture height = 1
  float c = uv.x - .55;
  float ground = .725 + c*c*(c < 0. ? .84 : 1.02);    // outline of the hill
  float grass = smoothstep(-.035, .03, uv.y - ground);
  float near = mix(.55, 1.25, smoothstep(.7, 1., uv.y));

  float gust = noise(vec2(p.x*2.1 - uTime*.55, p.y*5. + uTime*.12));
  gust = smoothstep(.2, .85, gust);
  float clump = noise(p*vec2(26., 34.) + vec2(-uTime*.9, 0.));
  float flutter = sin(uTime*2.7 + p.x*19. + p.y*31. + clump*4.);
  vec2 bend = vec2(.0015 + gust*.0085 + flutter*(.0011 + gust*.0022) + (clump-.5)*.0045, gust*.0022 + flutter*.0008);

  // Cursor: blades lean away from it and trail behind its movement.
  vec2 away = px - uPtr.xy; float d = length(away) / uPtr.z;
  float touch = exp(-d*d*2.2) * uPtr.w;
  vec2 push = away / (uPtr.z*.5) * .020 + uVel * .020;
  push += vec2(sin(uTime*9. + p.x*60.), cos(uTime*8. + p.y*70.)) * .0016;
  bend = (bend*near + push*touch) * grass;

  vec3 col = texture2D(uTex, clamp(uv - bend*vec2(.488, 1.), .001, .999)).rgb;
  // Bent blades catch the light, as on the landing page.
  float green = grass * smoothstep(.0, .22, col.g - col.b);
  col *= 1. + green*((gust-.42)*.20 + touch*.10);
  gl_FragColor = vec4(col, 1.);
}`;

const ptr = { x: -9999, y: -9999, vx: 0, vy: 0, at: 0 };

function createMeadow({ el, pseudo }: Host): { frame(now: number): void } | null {
  const css = getComputedStyle(el, pseudo);
  const src = () => [...getComputedStyle(el, pseudo).backgroundImage.matchAll(/url\("?([^")]+)"?\)/g)].pop()?.[1];
  let url = src();
  if (!url) return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'meadow-wind';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
  if (!gl) return null;

  const prog = gl.createProgram()!;
  for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, code);
    gl.compileShader(s);
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const u = Object.fromEntries(['uRes', 'uMap', 'uTime', 'uPtr', 'uVel'].map((n) => [n, gl.getUniformLocation(prog, n)]));

  const img = new Image();
  let ready = false;
  let lost = false;
  img.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    ready = true;
    layout();
    if (!canvas.isConnected) {
      el.append(canvas);
      el.classList.add('has-wind');
    }
  };
  img.src = url;
  canvas.addEventListener('webglcontextlost', () => {
    lost = true;
    canvas.remove();
  });

  let W = 1, dpr = 1;
  let map = [0, 0, 1, 1];
  // Same box, same `background-size` and `background-position` as the CSS picture underneath.
  function layout() {
    const w = pseudo ? parseFloat(css.width) : el.clientWidth;
    const h = pseudo ? parseFloat(css.height) : el.clientHeight;
    if (!ready || !w || !h) return;
    const s = canvas.style;
    s.position = pseudo ? css.position : 'absolute';
    s.left = pseudo ? css.left : '0';
    s.top = pseudo ? css.top : '0';
    s.width = `${w}px`;
    s.height = `${h}px`;
    s.zIndex = pseudo ? (css.zIndex === 'auto' ? 'auto' : '-2') : 'auto';
    if (pseudo) s.webkitMaskImage = s.maskImage = css.maskImage;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(2.6e6 / (w * h)));
    W = w;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const last = (v: string) => v.split(',').pop()!.trim();
    const size = last(css.backgroundSize);
    const fixed = size.match(/auto ([\d.]+)px/);
    const k = fixed ? parseFloat(fixed[1]) / img.height : Math.max(w / img.width, h / img.height);
    const iw = img.width * k, ih = img.height * k;
    const [px, py] = last(css.backgroundPosition).split(' ').map(parseFloat);
    map = [((w - iw) * px) / 100, ((h - ih) * py) / 100, iw, ih];
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(u.uRes, canvas.width, canvas.height);
    gl!.uniform4f(u.uMap, map[0] * dpr, map[1] * dpr, iw * dpr, ih * dpr);
    // Everything above the hill is skipped, which keeps this cheap on phones.
    const hill = Math.max(0, h - (map[1] + ih * 0.66));
    gl!.enable(gl!.SCISSOR_TEST);
    gl!.scissor(0, 0, canvas.width, Math.ceil(hill * dpr));
  }
  new ResizeObserver(() => {
    const now = src();
    if (now && now !== url) {
      url = now;
      ready = false;
      img.src = now;
    } else layout();
  }).observe(el);

  let sx = -9999, sy = -9999, power = 0, vx = 0, vy = 0, prev = 0;
  return {
    frame(now) {
      if (!ready || lost) return;
      const dt = Math.min(0.05, (now - prev) / 1000 || 0.016);
      prev = now;
      const r = canvas.getBoundingClientRect();
      const k = r.width ? W / r.width : 1;
      const tx = (ptr.x - r.left) * k, ty = (ptr.y - r.top) * k;
      const live = now - ptr.at < 1400 && ty > 0 && ty < r.height * k;
      if (power < 0.02) [sx, sy] = [tx, ty];
      const e = 1 - Math.exp(-dt * 10);
      sx += (tx - sx) * e;
      sy += (ty - sy) * e;
      power += ((live ? 1 : 0) - power) * (1 - Math.exp(-dt * (live ? 7 : 1.8)));
      vx += (ptr.vx - vx) * e;
      vy += (ptr.vy - vy) * e;
      gl.uniform1f(u.uTime, (now / 1000) % 900);
      gl.uniform4f(u.uPtr, sx * dpr, sy * dpr, Math.max(90, Math.min(170, W * 0.12)) * dpr, power);
      gl.uniform2f(u.uVel, vx, vy);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}

export function initMeadows() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const hosts: Host[] = [];
  const add = (sel: string, pseudo: Host['pseudo']) => document.querySelectorAll<HTMLElement>(sel).forEach((el) => hosts.push({ el, pseudo }));
  add('.ui-sky .sky-hero:not(.pj-hero), .ui-sky .sky-cta', '::after');
  add('.pj-stage, body.auth-sky', '::before');
  add('.cpop-sky--day, .cpop-sky--dusk', null);
  if (!hosts.length) return;

  let lx = 0, ly = 0, lt = 0;
  window.addEventListener('pointermove', (e) => {
    const now = performance.now();
    const dt = Math.max(8, now - lt);
    if (dt < 120) {
      const lim = (v: number) => Math.max(-1, Math.min(1, v));
      ptr.vx = lim((e.clientX - lx) / dt / 1.6);
      ptr.vy = lim((e.clientY - ly) / dt / 1.6);
    }
    [lx, ly, lt] = [e.clientX, e.clientY, now];
    [ptr.x, ptr.y, ptr.at] = [e.clientX, e.clientY, now];
  }, { passive: true });

  const made = new Map<Element, ReturnType<typeof createMeadow>>();
  const on = new Set<Element>();
  let running = false;
  const loop = (now: number) => {
    if (!on.size) {
      running = false;
      return;
    }
    if (now - ptr.at > 60) ptr.vx = ptr.vy = 0;
    on.forEach((el) => made.get(el)?.frame(now));
    requestAnimationFrame(loop);
  };
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      const host = hosts.find((h) => h.el === e.target)!;
      if (!e.isIntersecting) return void on.delete(e.target);
      if (!made.has(e.target)) made.set(e.target, createMeadow(host));
      on.add(e.target);
    });
    if (on.size && !running) {
      running = true;
      requestAnimationFrame(loop);
    }
  }, { rootMargin: '120px 0px' });
  hosts.forEach((h) => io.observe(h.el));
}
