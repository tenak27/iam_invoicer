// Captures d'un manuel d'utilisation : node tools/manuels/capturer.mjs <logiciel>
// Le plan de captures de chaque logiciel est dans tools/manuels/apps/<logiciel>.mjs ; il exporte
//   depot    dossier du dépôt du logiciel (les images vont dans <depot>/docs/manuel/captures)
//   port     port local de l'instance jetable
//   options  réglages de demarrer() / navigateur() propres au logiciel (facultatif)
//   plan     async ({ nav, app, cliquer }) => { … captures sous chaque rôle … }
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cliquer, demarrer, navigateur } from './outil.mjs'

const nom = process.argv[2]
if (!nom) throw new Error('Usage : node tools/manuels/capturer.mjs <logiciel>')
const m = await import(pathToFileURL(join(import.meta.dirname, 'apps', `${nom}.mjs`)).href)
const app = await demarrer(m.depot, { port: m.port, ...(m.options?.instance ?? {}) })
let nav
try {
  nav = await navigateur(app, { dossier: join(m.depot, 'docs/manuel/captures'), ...(m.options?.navigateur ?? {}) })
  await m.plan({ nav, app, cliquer })
} finally {
  await nav?.fermer()
  await app.arreter()
}
