/**
 * Projects showcase. While the section is pinned, every project drops in from the top corner,
 * curls into a ball, rolls once round a loop and opens into its place in the line.
 * The line then drifts by itself and also moves with the scroll, a drag or a sideways swipe.
 */
import { gsap, reducedMotion, getLenis } from './motion';

type Slide = { slug: string; name: string; meta: string; summary: string; url: string | null };

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Share of the pinned scroll used by the arrivals; the rest slides the line. */
const ARRIVE = 0.7;
const STAGGER = 0.34;
const DRIFT = 42; // px per second

export function initFlight() {
  const root = document.querySelector<HTMLElement>('[data-flight]');
  const data = document.getElementById('pj-slides');
  if (!root || !data) return;
  const slides: Slide[] = JSON.parse(data.textContent || '[]');
  const line = root.querySelector<HTMLElement>('[data-line]')!;
  const cards = [...root.querySelectorAll<HTMLAnchorElement>('[data-fly]')];
  const dots = [...root.querySelectorAll<HTMLButtonElement>('[data-goto]')];
  const swaps = [...root.querySelectorAll<HTMLElement>('.pj-swap')];
  const info = root.querySelector<HTMLElement>('[data-info]')!;
  const $ = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const btn = $<HTMLAnchorElement>('[data-f-btn]');
  const n = cards.length;

  let index = 0;
  let swapTimer = 0;
  function show(i: number) {
    if (i === index) return;
    index = i;
    dots.forEach((d, k) => d.setAttribute('aria-selected', String(k === i)));
    swaps.forEach((el) => el.classList.add('is-out'));
    clearTimeout(swapTimer);
    swapTimer = window.setTimeout(() => {
      const s = slides[index];
      $('[data-f-cat]').textContent = s.meta;
      $('[data-f-name]').textContent = s.name;
      $('[data-f-sum]').textContent = s.summary;
      $('[data-f-btn-label]').textContent = s.url ? 'Visit site' : 'View project';
      $('[data-f-btn-arrow]').textContent = s.url ? '↗' : '↓';
      btn.href = s.url ?? `#${s.slug}`;
      if (s.url) {
        btn.target = '_blank';
        btn.rel = 'noopener';
      } else {
        btn.removeAttribute('target');
        btn.removeAttribute('rel');
      }
      swaps.forEach((el) => el.classList.remove('is-out'));
    }, 220);
  }

  // Projects without a public link jump to their entry further down the page.
  [...cards, btn].forEach((a) =>
    a.addEventListener('click', (e) => {
      const h = a.getAttribute('href');
      const target = h?.startsWith('#') ? document.querySelector<HTMLElement>(h) : null;
      if (!target) return;
      e.preventDefault();
      const lenis = getLenis();
      if (lenis) lenis.scrollTo(target, { offset: -100, duration: 1.4 });
      else target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
    }),
  );

  // Reduced motion: a plain row that scrolls sideways.
  if (reducedMotion) {
    const centre = (i: number) => {
      const c = cards[i];
      line.scrollTo({ left: c.offsetLeft - (line.clientWidth - c.offsetWidth) / 2 });
    };
    dots.forEach((d, i) => d.addEventListener('click', () => (centre(i), show(i))));
    cards.forEach((c, i) => c.addEventListener('focus', () => show(i)));
    return;
  }

  root.classList.add('is-live');
  cards.forEach((c) => c.querySelector('img')?.setAttribute('loading', 'eager'));

  let W = 0, H = 0, cw = 0, ch = 0, step = 1, total = 1, top = 0, span = 1, lead = 0;
  const measure = () => {
    W = line.clientWidth;
    H = window.innerHeight;
    cw = cards[0].offsetWidth;
    ch = cards[0].offsetHeight;
    step = cw + (W < 700 ? 16 : 30);
    total = step * n;
    const r = root.getBoundingClientRect();
    lead = H * 0.45; // the first card sets off before the section pins
    top = r.top + window.scrollY - lead;
    span = Math.max(1, r.height - H + lead);
  };
  measure();
  const ro = new ResizeObserver(measure);
  ro.observe(root);
  ro.observe(document.body);

  let p = 0; // eased scroll progress
  let first = true;
  let shift = 0; // drift, drags and dot jumps, in px
  let vel = 0;
  let hold = false; // pointer or focus on the line
  let dragging = false;
  let holdUntil = 0;

  const wrap = (x: number) => ((((x + total / 2) % total) + total) % total) - total / 2;
  const scrolled = () => smooth(0, 1, (p - ARRIVE) / (1 - ARRIVE)) * step * 3;

  function place(card: HTMLElement, x: number, t: number) {
    const near = 1 - clamp(Math.abs(x) / step);
    const rest = mix(0.86, 1, near * near * (3 - 2 * near));
    if (t >= 1) {
      card.style.transform = `translate3d(${x.toFixed(1)}px,0,0) scale(${rest.toFixed(4)})`;
      card.style.clipPath = '';
      card.style.zIndex = near > 0.5 ? '2' : '1';
      card.style.visibility = Math.abs(x) > W / 2 + cw ? 'hidden' : 'visible';
      return;
    }
    if (t <= 0) {
      card.style.visibility = 'hidden';
      return;
    }
    card.style.visibility = 'visible';
    card.style.zIndex = '5';

    // Path: a diagonal from the top right corner, one full loop, then a curve down into the slot.
    const D = Math.SQRT1_2;
    const R = Math.min(W * 0.2, H * 0.17);
    const px = R * 0.7;
    const py = R * 0.55;
    const from = (H * 0.62 + ch) / D;
    const a = 0.34;
    const b = 0.74;
    let cx: number, cy: number;
    if (t < a) {
      const d = from * (1 - Math.sin((t / a) * Math.PI * 0.5) * 0.35 - (t / a) * 0.65);
      cx = px + d * D;
      cy = py - d * D;
    } else if (t < b) {
      const f = ((t - a) / (b - a)) * Math.PI * 2;
      cx = px - D * R + D * R * Math.cos(f) - D * R * Math.sin(f);
      cy = py - D * R + D * R * Math.cos(f) + D * R * Math.sin(f);
    } else {
      const u = (t - b) / (1 - b);
      const e = u * (2 - u);
      const mx = px - D * R * 0.9;
      const my = py + D * R * 0.9;
      cx = (1 - e) * (1 - e) * px + 2 * e * (1 - e) * mx + e * e * x;
      cy = (1 - e) * (1 - e) * py + 2 * e * (1 - e) * my;
    }
    const ball = smooth(0.1, a, t) * (1 - smooth(b, 0.97, t));
    const turn = -398 + 20 * smooth(0, a, t) + 360 * clamp((t - a * 0.8) / (b - a * 0.8)) + 18 * smooth(b, 1, t);
    const size = mix(mix(0.62, 0.5, smooth(0, a, t)), rest, smooth(b, 1, t));
    const inset = ((cw - ch) / 2) * ball;
    card.style.transform = `translate3d(${cx.toFixed(1)}px,${cy.toFixed(1)}px,0) rotate(${turn.toFixed(2)}deg) scale(${size.toFixed(4)})`;
    card.style.clipPath = `inset(0 ${inset.toFixed(1)}px round ${mix(22, ch / 2, ball).toFixed(1)}px)`;
  }

  let visible = false;
  new IntersectionObserver(([e]) => (visible = e.isIntersecting), { rootMargin: '60% 0px' }).observe(root);

  gsap.ticker.add((_time, delta) => {
    if (!visible) return;
    const dt = Math.min(0.05, delta / 1000);
    const goal = clamp((window.scrollY - top) / span);
    p = first ? goal : p + (goal - p) * (1 - Math.exp(-dt * 9));
    first = false;

    const flight = clamp(p / ARRIVE) * (1 + STAGGER * (n - 1));
    const landed = smooth(0.985, 1, p / ARRIVE);
    if (!dragging) {
      const want = hold || performance.now() < holdUntil ? 0 : -DRIFT * landed;
      vel += (want - vel) * (1 - Math.exp(-dt * 2.4));
      shift += vel * dt;
    }

    let best = 0;
    let bestX = Infinity;
    cards.forEach((card, i) => {
      const x = wrap(i * step + shift - scrolled());
      if (Math.abs(x) < bestX) {
        bestX = Math.abs(x);
        best = i;
      }
      // Fill the line from the left edge of the screen; places past that edge queue up on the right.
      const edge = -(W + cw) / 2;
      const lx = landed < 1 && x < edge ? x + total : x;
      const rank = clamp(Math.floor((lx - edge) / step), 0, n - 1);
      place(card, lx, landed >= 1 ? 1 : clamp(flight - rank * STAGGER));
    });
    root.style.setProperty('--in', smooth(0.8, 1, p / ARRIVE).toFixed(3));
    info.inert = p < ARRIVE * 0.9;
    if (landed >= 1) show(best);
  });

  const centreOn = (i: number) => {
    holdUntil = performance.now() + 3200;
    vel = 0;
    const o = { v: shift };
    gsap.to(o, { v: shift - wrap(i * step + shift - scrolled()), duration: 0.8, ease: 'power3.out', onUpdate: () => (shift = o.v) });
  };
  dots.forEach((d, i) => d.addEventListener('click', () => centreOn(i)));
  cards.forEach((c, i) => c.addEventListener('focus', () => c.matches(':focus-visible') && centreOn(i)));

  // Drag or swipe the line. touch-action: pan-y keeps page scrolling native.
  let lastX = 0, lastT = 0, moved = 0;
  line.addEventListener('pointerdown', (e) => {
    if (p < ARRIVE || (e.pointerType === 'mouse' && e.button !== 0)) return;
    dragging = true;
    moved = 0;
    vel = 0;
    lastX = e.clientX;
    lastT = performance.now();
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const now = performance.now();
    const dx = e.clientX - lastX;
    vel = vel * 0.6 + (dx / Math.max(0.004, (now - lastT) / 1000)) * 0.4;
    lastX = e.clientX;
    lastT = now;
    moved += Math.abs(dx);
    shift += dx;
  });
  const drop = () => {
    if (!dragging) return;
    dragging = false;
    vel = clamp(vel, -2200, 2200);
    holdUntil = performance.now() + 1400;
  };
  window.addEventListener('pointerup', drop);
  window.addEventListener('pointercancel', drop);
  line.addEventListener('dragstart', (e) => e.preventDefault());
  line.addEventListener(
    'click',
    (e) => {
      if (moved <= 6) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      moved = 0;
    },
    true,
  );
  line.addEventListener(
    'wheel',
    (e) => {
      if (p < ARRIVE || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      shift -= e.deltaX;
      vel = 0;
      holdUntil = performance.now() + 1400;
    },
    { passive: false },
  );
  // Rest while someone is pointing at a card or tabbing through them.
  cards.forEach((c) => {
    c.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && (hold = true));
    c.addEventListener('pointerleave', () => (hold = false));
    c.addEventListener('focusin', () => c.matches(':focus-visible') && (hold = true));
    c.addEventListener('focusout', () => (hold = false));
  });
}
