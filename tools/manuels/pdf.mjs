// PDF A4 d'un manuel d'utilisation : node tools/manuels/pdf.mjs <logiciel>
// Lit <depot>/docs/manuel/manuel.html (avec ses captures), y recopie la feuille commune manuel.css,
// remplace {{version}} (package.json du logiciel) et {{date}} (mois en cours), puis écrit
// <depot>/docs/<fichier PDF> ; le nom du fichier et du logiciel viennent de tools/manuels/apps/<logiciel>.mjs.
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const { chromium } = createRequire(join(import.meta.dirname, '../../package.json'))('playwright')
const nom = process.argv[2]
if (!nom) throw new Error('Usage : node tools/manuels/pdf.mjs <logiciel>')
const m = await import(pathToFileURL(join(import.meta.dirname, 'apps', `${nom}.mjs`)).href)
const dir = join(m.depot, 'docs/manuel')
copyFileSync(join(import.meta.dirname, 'manuel.css'), join(dir, 'manuel.css'))
const version = JSON.parse(readFileSync(join(m.depot, 'package.json'), 'utf8')).version
const mois = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(new Date())
const html = readFileSync(join(dir, 'manuel.html'), 'utf8').replaceAll('{{version}}', version).replaceAll('{{date}}', mois.charAt(0).toUpperCase() + mois.slice(1))
const rendu = join(dir, '.rendu.html')
writeFileSync(rendu, html)
const sortie = join(m.depot, 'docs', m.pdf)
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chrome' })
try {
  const page = await browser.newPage()
  await page.goto(pathToFileURL(rendu).href, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  const manquantes = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.getAttribute('src')))
  if (manquantes.length) throw new Error('Images introuvables : ' + manquantes.join(', '))
  await page.pdf({
    path: sortie,
    format: 'A4',
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: '<div></div>',
    footerTemplate: `<div style="width:100%;font-size:7.5pt;color:#5d6475;padding:0 15mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial"><span>${m.nom} ${version} — Manuel d'utilisation</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
  })
} finally {
  await browser.close()
  rmSync(rendu, { force: true })
}
console.log('PDF : ' + sortie)
