// Boucles de logo animées (motion design léger) pour toute la gamme IAM : un SVG animé par produit,
// qui tourne en boucle (flottement doux + halo coloré + reflet qui balaie), transparent-friendly et net.
// Source : les logos de assets/marques. Sortie : assets/motion/<clé>-loop.svg + une galerie out/motion.
// Usage : node tools/motion/logo-loop.mjs
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'

const PRODUCTS = [
  { key: 'invoicer', name: 'IAM INVOICER', color: '#12a150' },
  { key: 'mails', name: 'IAM MAILS', color: '#7c3aed' },
  { key: 'btp', name: 'IAM BTP', color: '#ea580c' },
  { key: 'ecommerce', name: 'IAM E-COMMERCE', color: '#db2777' },
  { key: 'reminder', name: 'IAM REMINDER', color: '#0d9488' },
  { key: 'education', name: 'IAM EDUCATION', color: '#d97706' },
  { key: 'cloud', name: 'IAM CLOUD', color: '#0284c7' },
  { key: 'sante', name: 'IAM SANTÉ', color: '#0f9fb0' },
  { key: 'location', name: 'IAM LOCATION', color: '#3d5bd9' },
  { key: 'traffic', name: 'IAM TRAFFIC', color: '#0ea5e9' },
  { key: 'media', name: 'IAM MEDIA', color: '#e11d48' },
  { key: 'depense', name: 'IAM DÉPENSE', color: '#a21caf' },
  { key: 'sentinel', name: 'IAM SENTINEL', color: '#4f46e5' },
  { key: 'resto', name: 'IAM RESTO', color: '#3b4fa4' },
  { key: 'replica', name: 'IAM REPLICA', color: '#3c54a5' },
  { key: 'artisans', name: 'FASO ARTISANS', color: '#1f9d55' }
]

const S = 600 // toile carrée
mkdirSync('assets/motion', { recursive: true })
mkdirSync('out/motion', { recursive: true })

/** Récupère un logo sous forme exploitable : image matricielle (data URI), ou vectorielle (contenu SVG
 *  à réinsérer). Deux formats existent dans assets/marques : logos en <image> (base64) et logos en
 *  <path>. FASO ARTISANS : PNG rond. */
function logoImage(key) {
  if (key === 'artisans') {
    const p = 'assets/marques/faso-artisans.png'
    if (!existsSync(p)) return null
    const b64 = readFileSync(p).toString('base64')
    return { kind: 'image', href: `data:image/png;base64,${b64}`, w: 512, h: 512, round: true }
  }
  const p = `assets/marques/iam-${key}.svg`
  if (!existsSync(p)) return null
  const svg = readFileSync(p, 'utf8')
  const vb = svg.match(/viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)"/) // origine négative : marges autour du dessin
  if (!vb) return null
  const minX = parseFloat(vb[1]), minY = parseFloat(vb[2]), w = parseFloat(vb[3]), h = parseFloat(vb[4])
  const href = svg.match(/href="(data:image\/[^"]+)"/)
  if (href) return { kind: 'image', href: href[1], w, h, round: false }
  // Logo vectoriel : on réinsère son contenu interne (sans <title>), décalé pour partir de (0,0).
  const inner = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).replace(/<title>[\s\S]*?<\/title>/g, '')
  return { kind: 'vector', inner, minX, minY, w, h }
}

function loopSvg({ color }, img) {
  // Place le logo centré avec marge.
  const box = img.round ? 300 : 440
  const scale = Math.min(box / img.w, 300 / img.h)
  const w = img.w * scale, h = img.h * scale
  const x = (S - w) / 2, y = (S - h) / 2
  const r = img.round ? Math.min(w, h) / 2 : 0
  const logo = img.kind === 'image'
    ? `<image href="${img.href}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}"${img.round ? ' clip-path="url(#disc)"' : ''}/>`
    : `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale.toFixed(5)}) translate(${(-img.minX).toFixed(1)} ${(-img.minY).toFixed(1)})">${img.inner}</g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}" role="img">
  <defs>
    <radialGradient id="bg" cx="50%" cy="42%" r="75%"><stop offset="0%" stop-color="#ffffff"/><stop offset="100%" stop-color="#eef1f8"/></radialGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#fff" stop-opacity="0"/><stop offset="50%" stop-color="#fff" stop-opacity=".55"/><stop offset="100%" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <clipPath id="card"><rect width="${S}" height="${S}" rx="72"/></clipPath>
    ${img.round ? `<clipPath id="disc"><circle cx="${(x + w / 2).toFixed(1)}" cy="${(y + h / 2).toFixed(1)}" r="${r.toFixed(1)}"/></clipPath>` : ''}
    <style>
      .float { animation: fl 4.8s ease-in-out infinite; transform-origin: ${S / 2}px ${S / 2}px; }
      @keyframes fl { 0%,100% { transform: translateY(0) scale(1); } 50% { transform: translateY(-11px) scale(1.03); } }
      .ring { animation: spin 4.8s linear infinite; transform-origin: ${S / 2}px ${S / 2}px; }
      @keyframes spin { to { transform: rotate(360deg); } }
      .ring2 { animation: spin2 4.8s linear infinite; transform-origin: ${S / 2}px ${S / 2}px; opacity: .5; }
      @keyframes spin2 { to { transform: rotate(-360deg); } }
      .shine { animation: sw 4.8s ease-in-out infinite; }
      @keyframes sw { 0%,8% { transform: translateX(-320px) skewX(-16deg); opacity: 0; } 34% { opacity: .85; } 56%,100% { transform: translateX(760px) skewX(-16deg); opacity: 0; } }
      @media (prefers-reduced-motion: reduce) { .float,.ring,.ring2,.shine { animation: none; } .shine { opacity: 0; } }
    </style>
  </defs>
  <g clip-path="url(#card)">
    <rect width="${S}" height="${S}" fill="url(#bg)"/>
    <circle class="ring" cx="${S / 2}" cy="${S / 2}" r="256" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" stroke-dasharray="940 670"/>
    <circle class="ring2" cx="${S / 2}" cy="${S / 2}" r="238" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" stroke-dasharray="130 1365"/>
    <g class="float">${logo}</g>
    <rect class="shine" x="-160" y="-120" width="150" height="840" fill="url(#shine)"/>
  </g>
</svg>`
}

const made = []
for (const p of PRODUCTS) {
  const img = logoImage(p.key)
  if (!img) { console.log('skip (logo introuvable):', p.key); continue }
  writeFileSync(`assets/motion/${p.key}-loop.svg`, loopSvg(p, img))
  made.push(p)
}

// Galerie de prévisualisation.
const cards = made.map((p) => `<figure><img src="../../assets/motion/${p.key}-loop.svg" alt="${p.name}" width="200" height="200"><figcaption>${p.name}</figcaption></figure>`).join('\n')
writeFileSync('out/motion/index.html', `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Boucles de logo — IAM</title>
<style>body{margin:0;font-family:system-ui,Segoe UI,Arial;background:#0f1222;color:#e8ebf5}h1{text-align:center;padding:24px 0 6px}p.sub{text-align:center;margin:0 0 20px;color:#9aa4bf}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:20px;padding:24px;max-width:1200px;margin:0 auto}
figure{margin:0;background:#171a2e;border-radius:18px;padding:14px;text-align:center}figure img{width:100%;height:auto;border-radius:12px;background:#fff}figcaption{margin-top:8px;font-size:13px;color:#c7cde0}</style></head>
<body><h1>Boucles de logo animées — gamme IAM</h1><p class="sub">${made.length} produits · SVG animé en boucle (flottement + halo + reflet)</p><div class="grid">${cards}</div></body></html>`)

console.log(`${made.length} boucles écrites dans assets/motion/ ; galerie : out/motion/index.html`)
