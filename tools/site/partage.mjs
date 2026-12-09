// Images d'aperçu des liens partagés (WhatsApp, Facebook, LinkedIn) : 1200 × 630, le logo du logiciel, sa
// promesse et une vraie capture. Générées une fois (navigateur Edge du poste) dans assets/partage/<clé>.jpg,
// committées, puis copiées par build.mjs et build-entreprise.mjs (og:image).
// Usage : node tools/site/partage.mjs [clé…]   (sans clé : toute la gamme)
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const SITES = [
  ['invoicer', 'iam-invoicer.svg', 'Toute votre gestion, même sans Internet', 'docs/formation/captures/tableau-de-bord.jpg', 'invoice.iamtechnology.store'],
  ['mails', 'iam-mails.svg', 'Toutes vos boîtes mail réunies', 'site-mails/captures/tableau-de-bord.jpg', 'mails.iamtechnology.store'],
  ['btp', 'iam-btp.svg', 'Vos chantiers et vos machines, sous contrôle', 'site-btp/captures/tableau-de-bord.jpg', 'btp.iamtechnology.store'],
  ['ecommerce', 'iam-ecommerce.svg', 'Votre boutique en ligne en 5 minutes', 'site-ecommerce/captures/vitrine.jpg', 'ecommerce.iamtechnology.store'],
  ['reminder', 'iam-reminder.svg', 'N’oubliez plus rien en rentrant', 'site-reminder/captures/taches.jpg', 'reminder.iamtechnology.store'],
  ['education', 'iam-education.svg', 'Toute votre école dans une seule application', 'site-education/captures/tableau-de-bord.jpg', 'education.iamtechnology.store'],
  ['cloud', 'iam-cloud.svg', 'Vos fichiers et votre équipe, au même endroit', 'site-cloud/captures/tableau-de-bord.jpg', 'cloud.iamtechnology.store'],
  ['sante', 'iam-sante.svg', 'Un patient, un dossier, dans toutes les structures', 'site-sante/captures/tableau-de-bord.jpg', 'sante.iamtechnology.store'],
  ['location', 'iam-location.svg', 'Vos loyers encaissés, sans courir après', 'site-location/captures/tableau-de-bord.jpg', 'location.iamtechnology.store'],
  ['traffic', 'iam-traffic.svg', 'Voyez ce qui passe sur votre réseau', 'site-traffic/captures/tableau-de-bord.jpg', 'traffic.iamtechnology.store'],
  ['media', 'iam-media.svg', 'Les films de votre NAS, sur tous vos écrans', 'site-media/captures/accueil.jpg', 'media.iamtechnology.store'],
  ['depense', 'iam-depense.svg', 'Gardez la main sur vos dépenses', 'site-depense/captures/tableau-de-bord.jpg', 'depense.iamtechnology.store'],
  ['sentinel', 'iam-sentinel.svg', 'Tout votre parc, sous les yeux', 'site-sentinel/captures/posture-direct.jpg', 'sentinel.iamtechnology.store'],
  ['resto', 'iam-resto.svg', 'Votre restaurant, de la table à la caisse', 'site-resto/captures/tableau-de-bord.jpg', 'restaurant.iamtechnology.store'],
  ['replica', 'iam-replica.svg', 'Vos serveurs, sauvegardés chez vous', 'site-replica/captures/tableau-de-bord.jpg', 'replica.iamtechnology.store'],
  ['technology', 'iam-technology.svg', '16 logiciels, faits à Ouagadougou', 'docs/formation/captures/tableau-de-bord.jpg', 'iamtechnology.store'],
]

const data = (file, type) => `data:${type};base64,${readFileSync(file).toString('base64')}`
const page = ([, logo, promesse, capture, host]) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; overflow: hidden; font-family: 'Segoe UI', system-ui, sans-serif;
    background: radial-gradient(circle at 85% 20%, #fff6dc 0, transparent 45%), linear-gradient(135deg, #f4f8fd 0%, #e6eef8 100%); position: relative; }
  .txt { position: absolute; left: 64px; top: 70px; width: 470px; display: flex; flex-direction: column; gap: 28px; }
  .txt img { height: 74px; width: auto; align-self: flex-start; }
  h1 { font-size: 50px; line-height: 1.06; letter-spacing: -.025em; color: #0b2545; font-weight: 800; }
  .host { position: absolute; left: 64px; bottom: 62px; display: inline-flex; align-items: center; gap: 10px; padding: 12px 22px;
    border-radius: 999px; background: #0b3a66; color: #fff; font-size: 22px; font-weight: 700; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #e2a81f; }
  .shot { position: absolute; left: 580px; top: 78px; width: 760px; border-radius: 22px; overflow: hidden; background: #fff;
    box-shadow: 0 40px 90px -30px rgba(11, 37, 69, .55), 0 0 0 10px rgba(255, 255, 255, .6); }
  .shot img { display: block; width: 100%; height: auto; }
</style></head><body>
  <div class="txt"><img src="${data(`assets/marques/${logo}`, 'image/svg+xml')}" alt=""><h1>${promesse}</h1></div>
  <div class="host"><span class="dot"></span>${host}</div>
  <div class="shot"><img src="${data(capture, 'image/jpeg')}" alt=""></div>
</body></html>`

const only = process.argv.slice(2)
mkdirSync('assets/partage', { recursive: true })
const browser = await chromium.launch({ channel: 'msedge' })
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } })
for (const site of SITES.filter(([k]) => !only.length || only.includes(k))) {
  await tab.setContent(page(site), { waitUntil: 'load' })
  await tab.screenshot({ path: `assets/partage/${site[0]}.jpg`, type: 'jpeg', quality: 86 })
  console.log('assets/partage/' + site[0] + '.jpg')
}
await browser.close()
