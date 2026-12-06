// Écran de lancement des applications IAM (base commune), écrit dans src/renderer/index.html de
// chaque application par sync.mjs.
//
// Entre l'arrivée de la page et celle de l'application (son JavaScript pèse plusieurs centaines de
// kilo-octets : des secondes sur un réseau lent), l'écran restait blanc. Ce bloc, qui voyage avec
// la page elle-même, affiche tout de suite le logo sur le fond de l'application, dans le bon thème ;
// une barre d'attente n'apparaît que si l'attente dure, et un lien « Recharger » après dix secondes.
//
// Sans une ligne de JavaScript dans l'application : le bloc suit #root, et c'est sa feuille de
// style (renderer/public/socle/launch.css) qui l'efface dès que l'application y a rendu son
// premier écran. Le thème est posé avant le premier affichage par theme-boot.js, à côté.
//
// Ni script ni feuille de style écrits dans la page : la politique de sécurité refuse les premiers,
// et Vite ne retrouve pas toujours les secondes sous Windows (lettre du lecteur en minuscule dans
// le dossier courant : « No matching HTML proxy module found »). Deux petits fichiers à part, donc,
// que Vite recopie tels quels.

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * À augmenter quand renderer/public/socle/theme-boot.js ou launch.css change : le navigateur garde
 * ces fichiers un an, c'est ce numéro dans leur adresse qui lui fait prendre les nouveaux.
 */
export const LAUNCH_VERSION = 1

const OPEN = '<!-- lancement (base commune : écrit par tools/socle/sync.mjs, ne pas modifier ici) -->'
const CLOSE = '<!-- /lancement -->'
const BLOCK = /[ \t]*<!-- lancement \(base commune[^>]*-->[\s\S]*?<!-- \/lancement -->[ \t]*\r?\n?/g
const ROOT = /<div id="root"><\/div>[ \t]*(?:\r?\n)?/

// L'icône du produit d'abord : celle de l'écran d'accueil et de l'onglet, à sa couleur (on
// reconnaît l'application avant même qu'elle arrive), détourée et assez grande pour un écran dense
// (192 px pour 76 affichés). Sinon le logo que l'application affiche ensuite. L'icône d'iOS vient en
// dernier : elle est pleine, sans coins arrondis.
const LOGOS = ['icon-192.png', 'logo.svg', 'favicon.svg', 'logo.png', 'favicon.png', 'apple-touch-icon.png']
const MAX_LOGO_BYTES = 64 * 1024

/** Image du lancement : la première de la liste qui existe et reste légère (sinon la plus légère). */
export function launchLogo(publicDir) {
  const found = LOGOS.filter((f) => existsSync(join(publicDir, f))).map((f) => ({ f, size: statSync(join(publicDir, f)).size }))
  if (!found.length) return null
  return (found.find((x) => x.size <= MAX_LOGO_BYTES) ?? [...found].sort((a, b) => a.size - b.size)[0]).f
}

/** Palette par défaut déclarée par theme.ts (null : l'application n'a pas de thèmes). */
export function defaultPalette(themeSource) {
  return /DEFAULT_PALETTE[^=\n]*=\s*'([a-z]+)'/.exec(themeSource ?? '')?.[1] ?? null
}

const indent = (lines, n) => lines.map((l) => ' '.repeat(n) + l)

/**
 * Page d'entrée avec son écran de lancement (remplace celui d'une version précédente). `logo` :
 * fichier de public/ ou null ; `palette` : palette par défaut, ou null pour ne pas charger
 * theme-boot.js (application sans thèmes).
 *
 * Adresses en « /socle/… » : Vite y reconnaît des fichiers de public/ et les écrit selon la base
 * de l'application (« ./socle/… »). « hidden » : sans sa feuille, le bloc reste invisible.
 */
export function withLaunch(html, { logo = null, palette = null } = {}) {
  const eol = html.includes('\r\n') ? '\r\n' : '\n'
  const bare = html.replace(BLOCK, '')
  if (!/<\/head>/i.test(bare) || !ROOT.test(bare)) throw new Error('index.html : </head> ou <div id="root"></div> introuvable')
  const head = [
    OPEN,
    ...(palette ? [`<script src="/socle/theme-boot.js?v=${LAUNCH_VERSION}" data-palette="${palette}"></script>`] : []),
    `<link rel="stylesheet" href="/socle/launch.css?v=${LAUNCH_VERSION}" />`,
    CLOSE
  ]
  const body = [
    OPEN,
    '<div id="launch" hidden role="status" aria-label="Chargement de l’application">',
    ...(logo ? [`  <img src="./${logo}" width="76" height="76" alt="" />`] : []),
    '  <i aria-hidden="true"></i>',
    '  <p>Connexion lente : l’application arrive.<br /><a href="">Recharger</a></p>',
    '</div>',
    CLOSE
  ]
  return bare
    .replace(/[ \t]*<\/head>/i, (m) => indent(head, 4).join(eol) + eol + m)
    .replace(ROOT, () => '<div id="root"></div>' + eol + indent(body, 4).join(eol) + eol)
}

/** Écrit l'écran de lancement dans la page d'entrée de l'application ; vrai si elle a changé. */
export function applyLaunch(appRoot) {
  const file = join(appRoot, 'src/renderer/index.html')
  if (!existsSync(file)) return false
  const theme = join(appRoot, 'src/renderer/src/theme.ts')
  const html = readFileSync(file, 'utf8')
  const next = withLaunch(html, {
    logo: launchLogo(join(appRoot, 'src/renderer/public')),
    palette: existsSync(theme) ? defaultPalette(readFileSync(theme, 'utf8')) : null
  })
  if (next === html) return false
  writeFileSync(file, next)
  return true
}
