// Recopie la base commune (tools/socle) dans les applications IAM.
//   node tools/socle/sync.mjs            toutes les applications
//   node tools/socle/sync.mjs iam-btp    une seule
//   server/*.ts          → src/server/socle/
//   renderer/*.ts(x),css → src/renderer/src/socle/
//   renderer/public/…    → src/renderer/public/… (service worker des notifications)
//   desktop/background.ts → src/desktop/socle.ts (application de bureau en arrière-plan)
//   android/*.java       → android/app/src/main/java/<paquet>/ (notifications en arrière-plan),
//                          paquet tiré de l'appId de capacitor.config.ts
//   build/postcss.config.mjs → postcss.config.mjs à la racine (survol réservé à la souris, toutes les apps)
// IAM INVOICER (ce dépôt) a déjà ses propres téléchargements et sa fenêtre de mise à jour : il ne
// reçoit que le tactile, les styles communs, le panneau « API et webhooks », la récupération des
// comptes, le menu à sections repliables, l'invitation à installer, le mouvement commun et le graphique en direct (son
// serveur importe directement tools/socle/server/integrations.ts, recovery.ts et live.ts).
// IAM REMINDER a ses propres notifications natives (rappels géolocalisés) : pas de service Android ni
// de bureau.
// Les applications de EXTRA ne prennent qu'une partie de la base : les fichiers de leur liste (tactile,
// gestes fluides, matières, mouvement, graphique en direct, envoi compressé), et, avec « keep », la mise à jour de ceux de
// la base qu'elles possèdent déjà — jamais un fichier qu'elles n'ont pas. Sans « keep », leur copie a
// ses variantes et n'est pas touchée (la console).
// Toutes reçoivent l'écran de lancement, écrit dans src/renderer/index.html (launch.mjs).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyLaunch } from './launch.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const docs = resolve(here, '../../..')
export const APPS = ['iam-mails', 'iam-btp', 'iam-ecommerce', 'iam-reminder', 'iam-education', 'iam-cloud', 'iam-sante', 'iam-location', 'faso-artisans', 'iam-traffic']
const SELF = 'iam-erp'
const NO_BACKGROUND = new Set(['iam-reminder'])
const FLUID = ['touch.ts', 'fluid.ts', 'apple.css', 'motion.css']
// Graphique en direct des tableaux de bord : composant, feuille et calculs (côté serveur : live.ts)
const LIVE = ['livechart.tsx', 'livechart.css', 'livemath.ts']
// Page de connexion avec diapositives (vitrine.tsx et sa feuille)
const VITRINE = ['vitrine.tsx', 'vitrine.css', 'langue-choix.tsx', 'langue.ts']
/** Connexion avec Google, Facebook ou Microsoft (social.tsx ; serveur : social.ts). */
const SOCIAL = ['social.tsx', 'social.css']
/** Copies partielles : fichiers de renderer/ et de server/ à recopier tels quels ; keep : voir l'en-tête. */
export const EXTRA = {
  'iam-depense': { renderer: [...FLUID, ...LIVE, ...VITRINE, ...SOCIAL, 'compte.tsx'], server: ['static.ts', 'live.ts', 'social.ts'], keep: true },
  'iam-sentinel': { renderer: [...FLUID, ...LIVE, ...VITRINE, ...SOCIAL, 'compte.tsx'], server: ['static.ts', 'live.ts', 'social.ts'], keep: true },
  'iam-resto': { renderer: [...FLUID, ...LIVE, ...VITRINE, ...SOCIAL, 'compte.tsx'], server: ['static.ts', 'live.ts', 'social.ts'], keep: true },
  // Copie de DÉPENSE sans variante locale (chaque fichier comparé à l'historique de la base le 2026-12-06)
  'traore-depenses': { renderer: [...FLUID, ...LIVE], server: ['static.ts', 'live.ts'], keep: true },
  // La console a sa propre feuille de mouvement (motion.css à côté de main.tsx)
  'iam-console': { renderer: ['touch.ts', 'fluid.ts', 'apple.css', ...LIVE], server: ['static.ts', 'live.ts'] },
  // Interface à part (lecteur vidéo) : elle n'appelle ni le tactile ni les gestes communs, mais sa
  // copie de la base suit (touch.ts importe fluid.ts et apple.css : ils l'accompagnent)
  'iam-media': { renderer: FLUID, server: ['static.ts'], keep: true }
}
// Écran de lancement : thème posé d'avance et feuille, chargés par index.html
const LAUNCH_FILES = ['renderer/public/socle/theme-boot.js', 'renderer/public/socle/launch.css']

let changed = 0
function put(src, dst, transform) {
  const content = transform ? transform(readFileSync(src, 'utf8')) : readFileSync(src)
  if (existsSync(dst) && readFileSync(dst).equals(Buffer.from(content))) return
  mkdirSync(dirname(dst), { recursive: true })
  writeFileSync(dst, content)
  changed++
}
function copyTree(from, to, filter = () => true) {
  for (const f of readdirSync(from)) {
    const src = join(from, f)
    if (statSync(src).isDirectory()) copyTree(src, join(to, f), filter)
    else if (filter(f)) put(src, join(to, f))
  }
}
/** Met à jour, dans `to`, les fichiers que l'application possède déjà et que la base fournit dans `from`. */
function refreshTree(from, to) {
  if (!existsSync(from) || !existsSync(to)) return
  for (const f of readdirSync(to)) {
    const src = join(from, f)
    if (!existsSync(src)) continue
    if (statSync(src).isDirectory()) {
      if (statSync(join(to, f)).isDirectory()) refreshTree(src, join(to, f))
    } else if (statSync(join(to, f)).isFile()) put(src, join(to, f))
  }
}

const wanted = process.argv.slice(2)
for (const app of [...APPS, ...Object.keys(EXTRA), SELF]) {
  if (wanted.length && !wanted.includes(app)) continue
  const root = join(docs, app)
  if (!existsSync(root)) {
    console.warn(`${app} : dossier absent`)
    continue
  }
  changed = 0
  // Survol réservé à la souris, appliqué à la compilation de l'interface (Vite lit ce fichier tout seul)
  put(join(here, 'build/postcss.config.mjs'), join(root, 'postcss.config.mjs'))
  if (app === SELF) {
    for (const f of ['touch.ts', 'fluid.ts', 'apple.css', 'socle.css', 'integrations.tsx', 'recovery.tsx', 'navfold.tsx', 'install.tsx', 'motion.css', 'mascotte.tsx', 'langue.ts', 'langue-choix.tsx', 'compte.tsx', ...LIVE, 'vitrine.tsx', 'vitrine.css', ...SOCIAL]) put(join(here, 'renderer', f), join(root, 'src/renderer/src/socle', f))
    // Images de la mascotte (public/socle/mascotte)
    copyTree(join(here, 'renderer/public/socle/mascotte'), join(root, 'src/renderer/public/socle/mascotte'))
    for (const f of LAUNCH_FILES) put(join(here, f), join(root, 'src', f))
  } else if (EXTRA[app]) {
    for (const f of EXTRA[app].renderer) put(join(here, 'renderer', f), join(root, 'src/renderer/src/socle', f))
    for (const f of EXTRA[app].server) put(join(here, 'server', f), join(root, 'src/server/socle', f))
    for (const f of LAUNCH_FILES) put(join(here, f), join(root, 'src', f))
    if (EXTRA[app].keep) {
      refreshTree(join(here, 'server'), join(root, 'src/server/socle'))
      for (const f of readdirSync(join(here, 'renderer'))) if (/\.(tsx?|css)$/.test(f) && existsSync(join(root, 'src/renderer/src/socle', f))) put(join(here, 'renderer', f), join(root, 'src/renderer/src/socle', f))
      refreshTree(join(here, 'renderer/public/socle'), join(root, 'src/renderer/public/socle'))
    }
  } else {
    copyTree(join(here, 'server'), join(root, 'src/server/socle'))
    for (const f of readdirSync(join(here, 'renderer'))) if (/\.(tsx?|css)$/.test(f)) put(join(here, 'renderer', f), join(root, 'src/renderer/src/socle', f))
    copyTree(join(here, 'renderer/public'), join(root, 'src/renderer/public'))
    // Site de présentation : liens de téléchargement toujours à jour
    if (existsSync(join(root, 'site/index.html'))) put(join(here, 'site/socle-telechargements.js'), join(root, 'site/socle-telechargements.js'))
    if (!NO_BACKGROUND.has(app)) {
      if (existsSync(join(root, 'src/desktop'))) put(join(here, 'desktop/background.ts'), join(root, 'src/desktop/socle.ts'))
      const cap = existsSync(join(root, 'capacitor.config.ts')) ? readFileSync(join(root, 'capacitor.config.ts'), 'utf8') : ''
      const appId = /appId:\s*'([^']+)'/.exec(cap)?.[1]
      if (appId && existsSync(join(root, 'android'))) {
        const dir = join(root, 'android/app/src/main/java', ...appId.split('.'))
        for (const f of readdirSync(join(here, 'android'))) put(join(here, 'android', f), join(dir, f), (s) => s.replace('package __PACKAGE__;', `package ${appId};`))
      }
    }
  }
  // Écran de lancement dans la page d'entrée (logo et palette par défaut de l'application)
  if (applyLaunch(root)) changed++
  console.log(`${app.padEnd(16)} ${changed ? changed + ' fichier(s) mis à jour' : 'à jour'}`)
}
