// Landing-page reveals.
//  data-split   headline: words rise out of their own line, one after another
//  data-rise    block: lifts and sharpens into place
// Both play when scrolled into view and reset once they are fully below the screen again. Inside pinned
// sections the parent's .is-on class drives the same transitions instead (see sky.css).
export function initReveals() {
  document.querySelectorAll<HTMLElement>('[data-split]').forEach((el) => {
    let n = 0;
    const walk = (node: Node) => {
      [...node.childNodes].forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
          const out = document.createDocumentFragment();
          (child.textContent ?? '').split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) return out.append(' ');
            const outer = document.createElement('span');
            outer.className = 'w';
            const inner = document.createElement('span');
            inner.className = 'wi';
            inner.style.setProperty('--w', String(n++));
            inner.textContent = part;
            outer.append(inner);
            out.append(outer);
          });
          child.replaceWith(out);
        } else if (child instanceof HTMLElement && child.tagName !== 'BR') walk(child);
      });
    };
    walk(el);
  });

  const items = document.querySelectorAll<HTMLElement>('[data-split]:not([data-pinned]), [data-rise]:not([data-pinned])');
  const io = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        if (e.isIntersecting) e.target.classList.add('in');
        else if (e.boundingClientRect.top > window.innerHeight) e.target.classList.remove('in');
      }),
    { rootMargin: '0px 0px -10% 0px', threshold: 0.05 },
  );
  items.forEach((el) => io.observe(el));
}
