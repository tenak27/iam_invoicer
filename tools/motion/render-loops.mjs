// Rend les boucles de logo (assets/motion/*-loop.svg) en MP4 + GIF dans out/motion (ignoré par git et
// Docker : ce sont des fichiers lourds, régénérables). Boucle parfaitement sans raccord (période 4,8 s).
// Nécessite ffmpeg : paquet ffmpeg-static, ou la variable FFMPEG, ou ffmpeg dans le PATH.
// Usage : node tools/motion/render-loops.mjs
import { chromium } from 'playwright'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function ffmpegPath() {
  if (process.env.FFMPEG && existsSync(process.env.FFMPEG)) return process.env.FFMPEG
  try { const p = createRequire(import.meta.url)('ffmpeg-static'); if (p && existsSync(p)) return p } catch {}
  return 'ffmpeg' // suppose présent dans le PATH
}
const FFMPEG = ffmpegPath()
const PERIOD = 4800, FPS = 15, N = Math.round((PERIOD / 1000) * FPS) // 72 images, boucle sans raccord
const SRC = 'assets/motion', OUT = 'out/motion'
mkdirSync(OUT, { recursive: true })
const keys = readdirSync(SRC).filter((f) => f.endsWith('-loop.svg')).map((f) => f.replace('-loop.svg', ''))

const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chrome' })
const ctx = await browser.newContext({ viewport: { width: 600, height: 600 }, deviceScaleFactor: 1 })
const page = await ctx.newPage()

for (const key of keys) {
  const dir = mkdtempSync(join(tmpdir(), `loop-${key}-`))
  await page.goto(pathToFileURL(`${SRC}/${key}-loop.svg`).href)
  await page.waitForTimeout(200)
  for (let i = 0; i < N; i++) {
    await page.evaluate((ms) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = ms } }, (i * PERIOD) / N)
    await page.screenshot({ path: join(dir, `f${String(i).padStart(3, '0')}.png`), clip: { x: 0, y: 0, width: 600, height: 600 } })
  }
  const pat = join(dir, 'f%03d.png'), pal = join(dir, 'pal.png')
  execFileSync(FFMPEG, ['-y', '-framerate', String(FPS), '-i', pat, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/${key}-loop.mp4`], { stdio: 'ignore' })
  // GIF plus léger : 360 px, 12,5 i/s.
  execFileSync(FFMPEG, ['-y', '-framerate', String(FPS), '-i', pat, '-vf', 'fps=12.5,scale=360:-1:flags=lanczos,palettegen=stats_mode=diff', pal], { stdio: 'ignore' })
  execFileSync(FFMPEG, ['-y', '-framerate', String(FPS), '-i', pat, '-i', pal, '-lavfi', 'fps=12.5,scale=360:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer', '-loop', '0', `${OUT}/${key}-loop.gif`], { stdio: 'ignore' })
  rmSync(dir, { recursive: true, force: true })
  console.log('rendu', key)
}
await browser.close()

// Galerie : SVG animé + liens MP4/GIF.
const cards = keys.map((k) => `<figure><img src="../../${SRC}/${k}-loop.svg" alt="${k}" width="200" height="200"><figcaption>${k}<br><a href="${k}-loop.mp4">MP4</a> · <a href="${k}-loop.gif">GIF</a></figcaption></figure>`).join('\n')
writeFileSync(`${OUT}/index.html`, `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Boucles de logo — IAM</title>
<style>body{margin:0;font-family:system-ui,Segoe UI,Arial;background:#0f1222;color:#e8ebf5}h1{text-align:center;padding:24px 0 6px}p.sub{text-align:center;margin:0 0 20px;color:#9aa4bf}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:20px;padding:24px;max-width:1200px;margin:0 auto}
figure{margin:0;background:#171a2e;border-radius:18px;padding:14px;text-align:center}figure img{width:100%;height:auto;border-radius:12px;background:#fff}figcaption{margin-top:8px;font-size:13px;color:#c7cde0}a{color:#8ea2ff}</style></head>
<body><h1>Boucles de logo animées — gamme IAM</h1><p class="sub">${keys.length} produits · SVG animé + MP4 + GIF</p><div class="grid">${cards}</div></body></html>`)
console.log(`${keys.length} boucles rendues dans ${OUT}/ (MP4 + GIF) ; galerie ${OUT}/index.html`)
