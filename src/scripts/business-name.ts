// The visitor's own business name. Typed in the hero, it stands on the hill (sky-world.ts), fills every
// [data-biz] element on the page and travels to the contact form. Kept for this tab only.
const KEY = 'asc:biz';
export const MAX = 24;

/** What the hill shows until the visitor types. */
const SAMPLES = ['Your business', 'Your café', 'Your shop', 'Your clinic', 'Your startup'];

type Listener = (name: string, shown: string) => void;
const listeners = new Set<Listener>();
let name = '';
let sample = 0;
let timer = 0;

export const clean = (s: string) => s.replace(/\s+/g, ' ').trimStart().slice(0, MAX);

const shown = () => name.trim() || SAMPLES[sample];
const tell = () => listeners.forEach((fn) => fn(name.trim(), shown()));

export function onBusiness(fn: Listener) {
  listeners.add(fn);
  fn(name.trim(), shown());
}

export function setBusiness(next: string) {
  name = clean(next);
  try {
    if (name.trim()) sessionStorage.setItem(KEY, name.trim());
    else sessionStorage.removeItem(KEY);
  } catch {}
  tell();
}

export const getBusiness = () => name.trim();

/** Swaps in a new sample name every few seconds while `active()` holds and nothing has been typed. */
export function rotateSamples(active: () => boolean) {
  clearInterval(timer);
  timer = window.setInterval(() => {
    if (name.trim() || document.hidden || !active()) return;
    sample = (sample + 1) % SAMPLES.length;
    tell();
  }, 3600);
}

try {
  name = clean(sessionStorage.getItem(KEY) ?? '');
} catch {}
