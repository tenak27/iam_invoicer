// Images des diapositives de la page de connexion (tools/socle/renderer/vitrine.tsx).
// Reprend les captures publiées sur le site de chaque logiciel (site/assets/captures) et les écrit,
// réduites en WebP, dans <application>/src/renderer/public/connexion/ : elles partent avec l'interface
// (web, ordinateur, Android) et s'affichent sans réseau.
//   node tools/connexion/captures.mjs            toutes les applications
//   node tools/connexion/captures.mjs iam-btp    une seule
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const docs = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

/** Captures retenues, dans l'ordre des diapositives. */
export const CAPTURES = {
  'iam-erp': ['tableau-de-bord.png', 'factures.png', 'caisse.png', 'bilan.png'],
  'iam-mails': ['tableau-de-bord.jpg', 'boite.jpg', 'expediteurs.jpg', 'notifications.jpg'],
  'iam-btp': ['tableau-de-bord.jpg', 'chantier.jpg', 'machines.jpg', 'planning.jpg'],
  'iam-ecommerce': ['vitrine.jpg', 'produits.jpg', 'commandes.jpg', 'tableau-de-bord.jpg'],
  'iam-reminder': ['lieux.jpg', 'regle.jpg', 'taches.jpg', 'historique.jpg'],
  'iam-education': ['tableau-de-bord.jpg', 'appel.jpg', 'bulletin.jpg', 'finances.jpg'],
  'iam-cloud': ['fichiers.jpg', 'document.jpg', 'discussions.jpg', 'taches.jpg'],
  'iam-sante': ['dossier.jpg', 'consultation.jpg', 'file-attente.jpg', 'pilotage.jpg'],
  'iam-location': ['tableau-de-bord.jpg', 'biens.jpg', 'paiements.jpg', 'etat-des-lieux.jpg'],
  'faso-artisans': ['client-accueil.jpg', 'client-carte.jpg', 'artisan-fiche.jpg', 'artisan-tableau.jpg'],
  // La première diapositive de TRAFFIC est la courbe animée de l'écran de connexion (pas de capture)
  'iam-traffic': ['appareils.jpg', 'alertes.jpg', 'outils.jpg'],
  'iam-depense': ['tableau-de-bord.jpg', 'portefeuilles.jpg', 'budgets.jpg', 'rapports.jpg'],
  'iam-sentinel': ['posture.jpg', 'appareils.jpg', 'vulnerabilites.jpg', 'araignee.jpg'],
  'iam-resto': ['salle.jpg', 'caisse.jpg', 'cuisine.jpg', 'tableau-de-bord.jpg']
}

const wanted = process.argv.slice(2)
for (const [app, files] of Object.entries(CAPTURES)) {
  if (wanted.length && !wanted.includes(app)) continue
  const src = join(docs, app, 'site/assets/captures')
  const out = join(docs, app, 'src/renderer/public/connexion')
  if (!existsSync(src)) { console.warn(`${app} : pas de captures (${src})`); continue }
  // Le dossier ne contient que les images de la page de connexion : on le refait en entier
  if (existsSync(out)) for (const f of readdirSync(out)) rmSync(join(out, f))
  mkdirSync(out, { recursive: true })
  let total = 0
  for (const f of files) {
    const dst = join(out, f.replace(/\.(png|jpe?g)$/i, '.webp'))
    const info = await sharp(join(src, f)).resize({ width: 1280, withoutEnlargement: true }).webp({ quality: 80, effort: 5 }).toFile(dst)
    total += info.size
  }
  console.log(`${app} : ${files.length} images, ${Math.round(total / 1024)} Ko`)
}
