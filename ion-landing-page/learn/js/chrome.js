// Header and footer shared with the demo page (../index.html): same markup, same language choice.
// Only these are translated; the lessons are in English. Strings are copied from the demo page.
const ID = {
  "Experience": "Pengalaman",
  "About ION": "Tentang ION",
  "Try it": "Coba",
  "Full flow": "Alur lengkap",
  "The apps": "Aplikasi",
  "Build": "Bangun",
  "Learn ION": "Pelajari ION",
  "Ask VIONA ↗": "Tanya VIONA ↗",
  "Join ION →": "Gabung ION →",
  "Working buyer and seller apps for testing on Indonesia's open commerce network.": "Aplikasi pembeli dan penjual yang berfungsi untuk menguji di jaringan perdagangan terbuka Indonesia.",
  "On this page": "Di halaman ini",
  "Run a test order": "Jalankan pesanan uji coba",
  "The full flow": "Alur lengkap",
  "Build and test": "Bangun dan uji",
  "ION website": "Situs ION",
  "Reference applications for testing. No real transactions.": "Aplikasi referensi untuk pengujian. Tidak ada transaksi sungguhan."
};

export function initChrome() {
  const nav = document.getElementById('nav'), menu = document.getElementById('mm');
  const parts = [nav, document.querySelector('footer.foot')];
  const units = parts.flatMap(p => [...p.querySelectorAll('a,button,p,strong,span')])
    .filter(el => !el.children.length && ID[el.textContent.trim()])
    .map(el => [el, el.textContent]);

  function set(lang) {
    units.forEach(([el, en]) => { el.textContent = lang === 'id' ? ID[en.trim()] : en; });
    parts.forEach(p => { p.lang = lang; });
    document.querySelector('.langnote').hidden = lang !== 'id';
    document.querySelectorAll('.lang button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.l === lang)));
    try { localStorage.setItem('ion-demo-lang', lang); } catch { /* storage unavailable */ }
  }

  let lang = 'en';
  try {
    const q = new URLSearchParams(location.search).get('lang');
    lang = q === 'id' || q === 'en' ? q : localStorage.getItem('ion-demo-lang') || (navigator.language.toLowerCase().startsWith('id') ? 'id' : 'en');
  } catch { /* storage unavailable */ }
  document.querySelectorAll('.lang button').forEach(b => b.addEventListener('click', () => set(b.dataset.l)));
  if (lang === 'id') set('id');

  addEventListener('scroll', () => nav.classList.toggle('scrolled', scrollY > 8), { passive: true });
  const toggle = nav.querySelector('.menu-toggle');
  const close = () => { menu.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); };
  toggle.addEventListener('click', () => toggle.setAttribute('aria-expanded', String(menu.classList.toggle('open'))));
  menu.querySelectorAll('a').forEach(a => a.addEventListener('click', close));
  addEventListener('keydown', e => { if (e.key === 'Escape' && menu.classList.contains('open')) { close(); toggle.focus(); } });
}
