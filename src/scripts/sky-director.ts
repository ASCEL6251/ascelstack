// Scroll → pose. Each key frame is pinned to a point inside a section (p = 0 when the section reaches the top of
// the screen, p = 1 when its end reaches the bottom), so the world plays the same forwards and backwards.
import { ScrollTrigger, getLenis, reducedMotion } from './motion';
import { BASE, createWorld, type Pose } from './sky-world';
import { onBusiness } from './business-name';

interface Key {
  el: string;
  p: number;
  pose: Partial<Pose>;
  /** Overrides on phones and portrait tablets. */
  m?: Partial<Pose>;
  /** Centre the mark on this element (inside the section's sticky frame); `fit` is its share of the element's height. */
  on?: string;
  fit?: number;
}

/** y that stands a mark of height s on a hill of height h. */
const sit = (h: number, s: number) => h + s + 0.045;

const LAY = { zoom: 1.34, pan: 0.92, lift: 0.75, hill: -0.86, spread: 1, a0: 0, a1: 0, a2: 0, x: 0.44, y: 0.04, s: 0.52, rx: 0.16 };
const LAY_M = { x: 0.05, y: 0.46, s: 0.26, hill: -1.25, pan: 0.5 };
const NIGHT = { day: 0, night: 1, hill: -0.82, s: 0, x: 0.5, y: -0.3, zoom: 1.12, lift: 0.3, bloom: 0.2 };

const KEYS: Key[] = [
  { el: '[data-hero]', p: 0, pose: { sign: 1, zoom: 1.34, pan: -0.9, lift: 0.35, y: sit(-0.41, 0.268), hill: -0.41, s: 0.268 }, m: { hill: -0.3, s: 0.25, y: sit(-0.3, 0.25), pan: -0.2, signW: 0.86 } },
  { el: '[data-hero]', p: 0.08, pose: { sign: 1, zoom: 1.34, pan: -0.9, lift: 0.35, y: sit(-0.42, 0.275), hill: -0.42, s: 0.275, ry: -0.2 }, m: { hill: -0.34, s: 0.25, y: sit(-0.34, 0.25), pan: -0.2, signW: 0.86 } },
  { el: '[data-hero]', p: 0.22, pose: { ...LAY, a0: 1, ry: -0.62 }, m: LAY_M },
  { el: '[data-hero]', p: 0.36, pose: { ...LAY, a0: 1, ry: -0.36 }, m: LAY_M },
  { el: '[data-hero]', p: 0.44, pose: { ...LAY, a1: 1, ry: 0.1 }, m: LAY_M },
  { el: '[data-hero]', p: 0.57, pose: { ...LAY, a1: 1, ry: 0.36 }, m: LAY_M },
  { el: '[data-hero]', p: 0.65, pose: { ...LAY, a2: 1, ry: 0.55 }, m: LAY_M },
  { el: '[data-hero]', p: 0.78, pose: { ...LAY, a2: 1, ry: 0.3 }, m: LAY_M },
  { el: '[data-hero]', p: 0.9, pose: { zoom: 1.3, pan: 0.9, lift: 0.6, hill: -0.56, x: 0.42, s: 0.54, y: sit(-0.56, 0.54), a0: 1, a1: 1, a2: 1, ry: -0.35 + Math.PI * 2, bloom: 0.7 }, m: { x: 0, s: 0.32, y: sit(-0.1, 0.32), hill: -0.1, pan: 0.5 } },
  { el: '[data-hero]', p: 1, pose: { zoom: 1.3, pan: 0.9, lift: 0.6, hill: -0.62, x: 0.42, s: 0.54, y: sit(-0.62, 0.54), a0: 1, a1: 1, a2: 1, ry: -0.2 + Math.PI * 2, bloom: 0.7 }, m: { x: 0, s: 0.32, y: sit(-0.14, 0.32), hill: -0.14, pan: 0.5 } },

  { el: '[data-work]', p: 0, pose: { day: 0, sea: 1, hill: -2.4, s: 0, x: 0, y: 0.3, a0: 1, ry: -0.3 + Math.PI * 2 } },
  { el: '[data-work]', p: 1, pose: { day: 0, sea: 1, hill: -2.4, s: 0, x: 0.3, y: 0, a0: 1, pan: 0.6, ry: -0.3 + Math.PI * 2 } },

  { el: '[data-loop]', p: 0.02, pose: { day: 0, sea: 1, hill: -2.4, a0: 1, ry: -0.3 + Math.PI * 2 }, on: '[data-ring]', fit: 0.4 },
  { el: '[data-loop]', p: 0.92, pose: { day: 0, sea: 1, hill: -2.4, a0: 1, ry: -0.3 + Math.PI * 4 }, on: '[data-ring]', fit: 0.4 },

  { el: '[data-run]', p: 0, pose: { ...NIGHT, ry: Math.PI * 4 } },
  { el: '[data-run]', p: 0.66, pose: { ...NIGHT, ry: Math.PI * 4 } },
  { el: '[data-run]', p: 0.86, pose: { ...NIGHT, night: 0.42, dusk: 0.58, ry: Math.PI * 4, bloom: 0.5 } },
  { el: '[data-run]', p: 1, pose: { ...NIGHT, night: 0.36, dusk: 0.64, ry: Math.PI * 4, bloom: 0.5 } },

  { el: '#services', p: 0, pose: { s: 0, hill: -0.94, zoom: 1.1, lift: 0.4, x: 0.5, y: -0.3, ry: Math.PI * 4 } },
  { el: '#services', p: 1, pose: { s: 0, hill: -0.94, zoom: 1.1, lift: 0.4, x: 0.5, y: -0.3, ry: Math.PI * 4 } },

  { el: '[data-ind]', p: 0, pose: { s: 0, hill: -0.72, zoom: 1.3, pan: -0.2, lift: 0.7, x: 0.5, y: -0.3, bloom: 0.8, ry: Math.PI * 4 }, m: { hill: -1.05 } },
  { el: '[data-ind]', p: 1, pose: { s: 0, hill: -0.72, zoom: 1.3, pan: 0.5, lift: 0.7, x: 0.5, y: -0.3, bloom: 0.8, ry: Math.PI * 4 }, m: { hill: -1.05 } },

  { el: '[data-proc]', p: 0, pose: { zoom: 1.34, pan: 0.92, lift: 0.7, hill: -0.52, x: 0.44, s: 0.5, y: sit(-0.52, 0.5) + 0.3, spread: 0.95, a0: 0, bloom: 0, ry: -0.7 + Math.PI * 4 }, m: { x: 0, s: 0.2, y: 0.52, hill: -0.98, pan: 0.5 } },
  { el: '[data-proc]', p: 0.95, pose: { zoom: 1.34, pan: 0.92, lift: 0.7, hill: -0.5, x: 0.44, s: 0.52, y: sit(-0.5, 0.52), a0: 1, a1: 1, a2: 1, bloom: 1, ry: -0.35 + Math.PI * 4 }, m: { x: 0, s: 0.2, y: 0.52, hill: -0.94, pan: 0.5 } },

  { el: '[data-cta]', p: -0.02, pose: { sign: 1, signW: 0.42, day: 0, dusk: 1, zoom: 1.16, pan: 0.5, lift: 0.3, hill: -0.44, x: 0.44, s: 0.5, y: sit(-0.44, 0.5), bloom: 1, ry: -0.42 + Math.PI * 4 }, m: { x: 0, s: 0.26, hill: -0.62, y: sit(-0.62, 0.26), pan: 0.6, signW: 0.8 } },
  { el: '.footer', p: 1, pose: { day: 0, dusk: 1, zoom: 1.1, pan: 0.2, lift: 0.1, hill: -0.62, x: 0, s: 0.2, y: sit(-0.62, 0.2), bloom: 1, ry: -0.2 + Math.PI * 4 }, m: { hill: -0.7, s: 0.14, y: sit(-0.7, 0.14), pan: 0.6 } },
];

export function direct(canvas: HTMLCanvasElement) {
  const world = createWorld(canvas, { still: reducedMotion });
  if (!world) {
    document.body.classList.add('no-webgl');
    return;
  }

  type Stop = { y: number; pose: Pose };
  let stops: Stop[] = [];

  const measure = () => {
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const phone = vw < 900 || vw / vh < 0.95;
    const max = document.documentElement.scrollHeight - vh;
    stops = KEYS.flatMap((k): Stop[] => {
      const el = document.querySelector<HTMLElement>(k.el);
      if (!el) return [];
      const top = el.getBoundingClientRect().top + window.scrollY;
      const travel = Math.max(0, el.offsetHeight - vh);
      const pose: Pose = { ...BASE, ...k.pose, ...(phone ? k.m : null) };
      if (k.on) {
        const spot = el.querySelector<HTMLElement>(k.on);
        const frame = spot?.closest<HTMLElement>('[data-sticky]');
        if (spot && frame) {
          const a = spot.getBoundingClientRect();
          const b = frame.getBoundingClientRect();
          pose.x = ((a.left + a.width / 2) / vw) * 2 - 1;
          pose.y = -(((a.top - b.top + a.height / 2) / vh) * 2 - 1);
          pose.s = (a.height * (k.fit ?? 0.5)) / vh;
        }
      }
      return [{ y: Math.min(max, top + travel * k.p), pose }];
    }).sort((a, b) => a.y - b.y);
  };

  const names = Object.keys(BASE) as (keyof Pose)[];
  const apply = () => {
    const y = window.scrollY;
    if (!stops.length) return;
    let i = 0;
    while (i < stops.length - 1 && stops[i + 1].y <= y) i++;
    const a = stops[i];
    const b = stops[Math.min(i + 1, stops.length - 1)];
    const t = b.y > a.y ? Math.min(1, Math.max(0, (y - a.y) / (b.y - a.y))) : 0;
    const e = t * t * (3 - 2 * t);
    names.forEach((n) => (world.target[n] = a.pose[n] + (b.pose[n] - a.pose[n]) * e));
  };

  const refresh = () => {
    measure();
    apply();
  };
  refresh();
  world.snap();
  window.addEventListener('scroll', apply, { passive: true });
  getLenis()?.on('scroll', apply);
  ScrollTrigger.addEventListener('refresh', refresh);
  new ResizeObserver(refresh).observe(document.body);

  // The sign's lettering is drawn to a canvas, so its font has to be in before the first letter.
  const font = Promise.race([document.fonts.load('800 100px Figtree').catch(() => []), new Promise((r) => setTimeout(r, 1500))]);
  Promise.all([world.ready, font]).then(() => {
    document.documentElement.classList.add('sky-ready');
    world.intro();
    onBusiness((_, shown) => world.setName(shown));
  });
}
