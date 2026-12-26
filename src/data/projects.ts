/**
 * Portfolio shown on /projects.
 *
 * To add a project: drop a 1440×900 screenshot in /public/projects/ and add an
 * entry below. `featured: true` puts it in the big scroll-in showcase at the top
 * (only the first featured project is used there). `demo: true` marks concept
 * work so it is labelled honestly on the page — remove the flag for real clients.
 */
export interface Project {
  slug: string;
  name: string;
  /** Short category line, e.g. "Consumer web app". */
  category: string;
  year: string;
  summary: string;
  /** What we did. Kept short — shown as chips. */
  services: string[];
  stack: string[];
  image: string;
  /** Live URL. Leave undefined for concept / private work. */
  url?: string;
  featured?: boolean;
  demo?: boolean;
  /** Optional headline result, e.g. { value: '3×', label: 'faster checkout' }. */
  result?: { value: string; label: string };
}

export const projects: Project[] = [
  {
    slug: 'ascel-explore',
    name: 'AscelExplore',
    category: 'Immersive 3D concept',
    year: '2026',
    summary:
      'An interactive journey through five chapters of stone, water and light, presented by Ascelstack and based on Undream Studio’s original 3D experience.',
    services: ['3D storytelling', 'Interactive web', 'Motion'],
    stack: ['WebGL'],
    image: '/projects/ascel-explore.webp',
    url: 'https://ascelstate.ascelstack.com/',
    featured: true,
    demo: true,
  },
  {
    slug: 'virtux-gaming-hub',
    name: 'Virtux Gaming Hub',
    category: 'Esports & gaming lounge',
    year: '2026',
    summary:
      "Ranaghat's first premium gaming hub, online: a cinematic 3D hero, live PS5 arena availability, quick slot reservations, café menu and pricing in one bold, dark experience.",
    services: ['Brand experience', 'Web development', 'Booking flow', '3D & motion'],
    stack: ['Next.js', 'Tailwind CSS', 'Three.js'],
    image: '/projects/virtux-gaming-hub.webp',
    url: 'https://www.virtuxgaminghub.com',
  },
  {
    slug: 'ascel-store',
    name: 'Ascel Store',
    category: 'Fashion e-commerce',
    year: '2026',
    summary:
      'An editorial apparel storefront for men and women: a seasonal hero carousel, instant product search, category navigation and a checkout with COD, UPI and first-order offers.',
    services: ['E-commerce', 'Art direction', 'Web development', 'Payments'],
    stack: ['Astro', 'Cloudflare'],
    image: '/projects/ascel-store.jpg',
    url: 'https://store.ascelstack.com',
  },
  {
    slug: 'ascel-cafe',
    name: 'AscelCafe',
    category: 'Café & restaurant',
    year: '2026',
    summary:
      'A loud, joyful site for a café and brunch kitchen: a 3D floating-food hero, live open/closed status, opening hours and a menu that makes you hungry before you scroll.',
    services: ['Brand experience', 'Motion', 'Website'],
    stack: ['Astro', 'GSAP', 'Lenis', 'Cloudflare'],
    image: '/projects/ascel-cafe.jpg',
    url: 'https://cafe.ascelstack.com',
  },
  {
    slug: 'ascel-beauty',
    name: 'Ascel Beauty',
    category: 'Skincare brand concept',
    year: '2026',
    summary:
      'A playful skincare site with a 3D cream jar in the hero and dedicated pages for everyday face and body products, from Cloud Whip Moisturizer to Night Velvet Repair.',
    services: ['Brand experience', 'Web development', '3D & motion'],
    stack: ['Astro'],
    image: '/projects/ascel-beauty.webp',
    url: 'https://ascelbeauty.ascelstack.com/',
    demo: true,
  },
  {
    slug: 'ascel-bus',
    name: 'Ascel Bus',
    category: 'Intercity coach travel concept',
    year: '2026',
    summary:
      'A cinematic coach travel site with a scroll-controlled fleet showcase, a look inside the cabin and sample itineraries through the Western Ghats, the Nilgiri Hills and the coast.',
    services: ['Experience design', 'Web development', 'Scroll animation'],
    stack: ['Astro'],
    image: '/projects/ascel-bus.webp',
    url: 'https://ascelbus.ascelstack.com/',
    demo: true,
  },
  {
    slug: 'ascel-bill',
    name: 'Ascel Bill',
    category: 'GST billing SaaS',
    year: '2026',
    summary:
      'Offline-first GST billing for Indian counters: keyboard-first Rule 46 invoices, automatic CGST/SGST/IGST to the paisa, UPI QR on every bill, GSTR-1 ready reports and an assistant that answers from your own books.',
    services: ['SaaS product', 'Web app', 'Compliance', 'AI assistant'],
    stack: ['Astro', 'TypeScript', 'Lenis', 'Cloudflare'],
    image: '/projects/ascel-bill.jpg',
    url: 'https://ascelbill.ascelstack.com',
    demo: true,
    result: { value: 'GSTR-1', label: 'ready, even offline' },
  },
];

export const featuredProject = projects.find((p) => p.featured) ?? projects[0];
