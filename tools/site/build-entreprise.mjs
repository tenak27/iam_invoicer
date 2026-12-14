// Construit le site d'IAM Technology (iamtechnology.store) : site-entreprise/ → out/site-entreprise.
// Même charte que le site d'IAM INVOICER : on reprend son <head> (styles), son illustration d'accueil
// et ses déchirures de papier, puis on y place le contenu de site-entreprise/body.html.
// Usage : node tools/site/build-entreprise.mjs
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as Icons from '@phosphor-icons/react'
import { EDITEUR, finishSite, injectNouveautes, jsonLd, pagePrices, shareImage, stampAssets, writeSeoFiles } from './premium.mjs'
import { writeGammeIcons, GAMME } from './gamme.mjs'
import { writeLegalPages } from './legal.mjs'
import { englishPage, hreflang } from './replica-en.mjs'

// « node tools/site/build-entreprise.mjs mails » : site d'IAM MAILS (site-mails/ → out/site-mails)
// « node tools/site/build-entreprise.mjs btp » : site d'IAM BTP (site-btp/ → out/site-btp)
const MAILS = process.argv[2] === 'mails'
const BTP = process.argv[2] === 'btp'
// « node tools/site/build-entreprise.mjs ecommerce » : site d'IAM E-COMMERCE (site-ecommerce/ → out/site-ecommerce)
const ECOM = process.argv[2] === 'ecommerce'
// « node tools/site/build-entreprise.mjs reminder » : site d'IAM REMINDER (site-reminder/ → out/site-reminder)
const REMINDER = process.argv[2] === 'reminder'
// « node tools/site/build-entreprise.mjs education » : site d'IAM EDUCATION (site-education/ → out/site-education)
const EDU = process.argv[2] === 'education'
// « node tools/site/build-entreprise.mjs cloud » : site d'IAM CLOUD (site-cloud/ → out/site-cloud)
const CLOUD = process.argv[2] === 'cloud'
// « node tools/site/build-entreprise.mjs sante » : site d'IAM SANTÉ (site-sante/ → out/site-sante)
const SANTE = process.argv[2] === 'sante'
// « node tools/site/build-entreprise.mjs location » : site d'IAM LOCATION (site-location/ → out/site-location)
const LOCATION = process.argv[2] === 'location'
// « node tools/site/build-entreprise.mjs traffic » : site d'IAM TRAFFIC (site-traffic/ → out/site-traffic)
const TRAFFIC = process.argv[2] === 'traffic'
// « node tools/site/build-entreprise.mjs media » : site d'IAM MEDIA (site-media/ → out/site-media)
const MEDIA = process.argv[2] === 'media'
// « node tools/site/build-entreprise.mjs depense » : site d'IAM DÉPENSE (site-depense/ → out/site-depense)
const DEPENSE = process.argv[2] === 'depense'
// « node tools/site/build-entreprise.mjs sentinel » : site d'IAM SENTINEL (site-sentinel/ → out/site-sentinel)
const SENTINEL = process.argv[2] === 'sentinel'
// « node tools/site/build-entreprise.mjs resto » : site d'IAM RESTO (site-resto/ → out/site-resto)
const RESTO = process.argv[2] === 'resto'
// « node tools/site/build-entreprise.mjs replica » : site d'IAM REPLICA (site-replica/ → out/site-replica).
// Logiciel installé chez le client (NAS, serveur) : pas d'application hébergée derrière le site, qui est donc
// une page statique avec sa politique de contenu intégrée, comme celle d'IAM Technology.
const REPLICA = process.argv[2] === 'replica'
const V = REPLICA
  ? {
      dir: 'site-replica',
      out: 'out/site-replica',
      host: 'replica.iamtechnology.store',
      // Barre de la fenêtre de l'aperçu : la console tourne sur le NAS du client, pas sous /app
      bar: '192.168.1.10:8787',
      assets: ['iam-replica.svg', 'iam-replica-mark.svg'],
      title: 'IAM REPLICA — Sauvegarde, surveillance et reprise de vos serveurs, chez vous | IAM Technology',
      description: "IAM REPLICA : installé sur votre NAS ou votre serveur avec Docker, il sauvegarde chaque nuit vos serveurs (fichiers, conteneurs, bases PostgreSQL, MySQL, MariaDB, MongoDB), surveille serveurs, sites et disques, analyse leur sécurité, suit les serveurs physiques et Proxmox par un agent, alerte par e-mail, Telegram ou WhatsApp et relance les applications en cas de panne. Licence annuelle en FCFA, payée par carte.",
      ogTitle: 'IAM REPLICA — Vos serveurs, sauvegardés chez vous',
      icon: 'iam-replica-mark.svg'
    }
  : RESTO
  ? {
      dir: 'site-resto',
      out: 'out/site-resto',
      host: 'restaurant.iamtechnology.store',
      assets: ['iam-resto.svg', 'iam-resto-mark.svg'],
      title: 'IAM RESTO — Commande par QR code, caisse, cuisine et gestion de restaurant | IAM Technology',
      description: "IAM RESTO : vos clients commandent en scannant le QR code de leur table, la caisse valide, la cuisine prépare et le service suit, le tout en direct. Carte avec options et plat du jour, salles et occupation des tables, encaissement espèces, Orange Money, Moov Money et Wave, fournisseurs, stock, personnel, comptabilité et rapports. Pour les restaurants, maquis et cafés du Burkina Faso.",
      ogTitle: 'IAM RESTO — Votre restaurant, de la table à la caisse',
      icon: 'iam-resto-mark.svg'
    }
  : SENTINEL
  ? {
      dir: 'site-sentinel',
      out: 'out/site-sentinel',
      assets: ['iam-sentinel.svg', 'iam-sentinel-mark.svg'],
      title: 'IAM SENTINEL — Découverte, inventaire et sécurité de tout votre parc réseau | IAM Technology',
      description: "IAM SENTINEL : une plateforme client-serveur qui découvre, cartographie et sécurise chaque machine du réseau (Windows, macOS, Linux, imprimantes, caméras, routeurs). Carte en araignée, inventaire temps réel, score de risque et vulnérabilités, actions à distance signées et tracées. Hébergée ou installée sur site, facturée en FCFA, pour les entreprises, banques, écoles et administrations du Burkina Faso.",
      ogTitle: 'IAM SENTINEL — Tout votre parc, sous les yeux',
      icon: 'iam-sentinel-mark.svg'
    }
  : DEPENSE
  ? {
      dir: 'site-depense',
      out: 'out/site-depense',
      assets: ['iam-depense.svg', 'iam-depense-mark.svg'],
      title: 'IAM DÉPENSE — Portefeuilles, dépenses de projet, récurrences et budgets | IAM Technology',
      description: "IAM DÉPENSE : tous vos portefeuilles (espèces, banque, Orange Money, Moov Money, Wave) au même endroit, dépenses et recettes classées, suivi des dépenses par projet, abonnements et charges récurrentes, budgets mensuels par catégorie et rapports clairs. Pour les familles, les associations et les entreprises du Burkina Faso.",
      ogTitle: 'IAM DÉPENSE — Gardez la main sur vos dépenses',
      icon: 'iam-depense-mark.svg'
    }
  : MEDIA
  ? {
      dir: 'site-media',
      out: 'out/site-media',
      assets: ['iam-media.svg', 'iam-media-mark.svg'],
      title: 'IAM MEDIA — Les films et séries de votre NAS, sur tous vos écrans | IAM Technology',
      description: "IAM MEDIA : les films, séries, animés et documentaires rangés sur votre NAS, avec affiches et synopsis, classement automatique, reprise de lecture et un profil par personne. Sur le téléviseur, le téléphone, l'ordinateur ou le navigateur.",
      ogTitle: 'IAM MEDIA — Les films de votre NAS, sur tous vos écrans',
      icon: 'iam-media-mark.svg'
    }
  : TRAFFIC
  ? {
      dir: 'site-traffic',
      out: 'out/site-traffic',
      assets: ['iam-traffic.svg', 'iam-traffic-mark.svg'],
      title: 'IAM TRAFFIC — Analyse du réseau : trafic, paquets, débit, appareils et alertes | IAM Technology',
      description: "IAM TRAFFIC : trafic entrant et sortant en direct, paquets reçus et émis, test de débit, liste des appareils avec leur adresse IP, programmes connectés, adresses douteuses et alertes. Pour les entreprises, cybercafés et écoles du Burkina Faso.",
      ogTitle: 'IAM TRAFFIC — Voyez ce qui passe sur votre réseau',
      icon: 'iam-traffic-mark.svg'
    }
  : LOCATION
  ? {
      dir: 'site-location',
      out: 'out/site-location',
      assets: ['iam-location.svg', 'iam-location-mark.svg'],
      title: 'IAM LOCATION — Gestion locative : loyers, quittances, baux et locataires | IAM Technology',
      description: "IAM LOCATION : biens et locataires, encaissement des loyers en espèces, Orange Money, Moov Money ou Wave, quittances PDF avec QR code, baux conformes à la loi n°103-2015/CNT, états des lieux, réparations et relances WhatsApp. Pour les propriétaires et les agences du Burkina Faso.",
      ogTitle: 'IAM LOCATION — Vos loyers encaissés, sans courir après',
      icon: 'iam-location-mark.svg'
    }
  : SANTE
  ? {
      dir: 'site-sante',
      out: 'out/site-sante',
      assets: ['iam-sante.svg', 'iam-sante-mark.svg'],
      title: 'IAM SANTÉ — Dossier patient électronique des formations sanitaires | IAM Technology',
      description: "IAM SANTÉ : identifiant national de santé (NNIS), accueil et file d'attente, consultations CIM-10, laboratoire, pharmacie, caisse CNAMU et gratuité, surveillance des MDO et rapport mensuel pour ENDOS. Pour les CSPS, CM, CMA, hôpitaux et cliniques du Burkina Faso.",
      ogTitle: 'IAM SANTÉ — Un patient, un dossier, dans toutes les structures',
      icon: 'iam-sante-mark.svg'
    }
  : CLOUD
  ? {
      dir: 'site-cloud',
      out: 'out/site-cloud',
      assets: ['iam-cloud.svg', 'iam-cloud-mark.svg'],
      title: 'IAM CLOUD — Fichiers, documents, discussions et tâches de votre équipe | IAM Technology',
      description: "IAM CLOUD : stockage et partage de fichiers chiffrés, documents rédigés à plusieurs en temps réel, discussions d'équipe, tâches en Kanban, notifications. Facturé en FCFA, pour les entreprises et administrations du Burkina Faso.",
      ogTitle: 'IAM CLOUD — Vos fichiers et votre équipe, au même endroit',
      icon: 'iam-cloud-mark.svg'
    }
  : EDU
  ? {
      dir: 'site-education',
      out: 'out/site-education',
      assets: ['iam-education.svg', 'iam-education-mark.svg'],
      title: 'IAM EDUCATION — Gestion scolaire complète : notes, bulletins, absences, frais | IAM Technology',
      description: "IAM EDUCATION : élèves et classes, saisie des notes et bulletins (moyennes, coefficients, rangs), appel et absences, discipline, frais de scolarité et paiements Orange Money, Moov Money, Wave, salaires, portail parent. Pour les écoles, collèges et lycées du Burkina Faso.",
      ogTitle: 'IAM EDUCATION — Toute votre école dans une seule application',
      icon: 'iam-education-mark.svg'
    }
  : REMINDER
  ? {
      dir: 'site-reminder',
      out: 'out/site-reminder',
      assets: ['iam-reminder.svg', 'iam-reminder-mark.svg'],
      title: 'IAM REMINDER — Vos commissions rappelées sur le chemin du retour | IAM Technology',
      description: "IAM REMINDER vous rappelle vos commissions (pain, pressing, pharmacie…) à 5 km de la maison, sur le trajet du retour du travail. Notification et lecture vocale, sans GPS en continu, vos données restent sur votre téléphone.",
      ogTitle: 'IAM REMINDER — N’oubliez plus rien en rentrant',
      icon: 'iam-reminder-mark.svg'
    }
  : ECOM
  ? {
      dir: 'site-ecommerce',
      out: 'out/site-ecommerce',
      assets: ['iam-ecommerce.svg', 'iam-ecommerce-mark.svg'],
      title: 'IAM E-COMMERCE — Votre boutique en ligne en 5 minutes | IAM Technology',
      description: 'IAM E-COMMERCE : créez votre boutique en ligne, partagez son lien sur WhatsApp et Facebook, recevez les commandes, gérez le stock et vos clients. Paiement à la livraison, Orange Money, Moov Money, Wave.',
      ogTitle: 'IAM E-COMMERCE — Votre boutique en ligne en 5 minutes',
      icon: 'iam-ecommerce-mark.svg'
    }
  : BTP
  ? {
      dir: 'site-btp',
      out: 'out/site-btp',
      assets: ['iam-btp.svg', 'iam-btp-mark.svg'],
      title: 'IAM BTP — Suivi de chantiers et gestion du parc de machines | IAM Technology',
      description: "IAM BTP : avancement des chantiers, rapports photo du jour, dépenses et budget, pointage et paie des ouvriers, parc d'engins (heures, carburant, entretien, locations). Pour les entreprises du BTP et ceux qui font construire.",
      ogTitle: 'IAM BTP — Vos chantiers et vos machines, sous contrôle',
      icon: 'iam-btp-mark.svg'
    }
  : MAILS
  ? {
      dir: 'site-mails',
      out: 'out/site-mails',
      assets: ['iam-mails.svg', 'iam-mails-mark.svg'],
      title: 'IAM MAILS — Toutes vos boîtes mail réunies, triées et résumées | IAM Technology',
      description: 'IAM MAILS réunit Gmail, Outlook, Yahoo, iCloud et votre messagerie pro : tableau de bord, désabonnement en un geste, réponses automatiques et synthèse quotidienne.',
      ogTitle: 'IAM MAILS — Toutes vos boîtes mail réunies',
      icon: 'iam-mails-mark.svg'
    }
  : {
      dir: 'site-entreprise',
      out: 'out/site-entreprise',
      assets: ['iam-technology.svg', 'iam-technology-mark.svg', 'iam-invoicer.svg', 'iam-mails.svg', 'iam-btp.svg', 'iam-ecommerce.svg', 'iam-reminder.svg', 'iam-education.svg', 'iam-cloud.svg', 'iam-sante.svg', 'iam-location.svg', 'iam-traffic.svg', 'iam-media.svg', 'iam-depense.svg', 'iam-sentinel.svg', 'iam-resto.svg', 'iam-replica.svg', 'faso-artisans.png'],
      title: 'IAM Technology — Solutions informatiques, domotique, sécurité et logiciels | Ouagadougou',
      description: "IAM Technology équipe les entreprises du Burkina Faso : solutions informatiques, domotique, sécurité et surveillance, logiciels de gestion (facturation et comptabilité, restaurant, école, santé, location, BTP, dépenses, boutique en ligne, messagerie, cloud, réseau et sécurité, sauvegarde des serveurs) et FASO ARTISANS. Ouagadougou, depuis 2021.",
      ogTitle: 'IAM Technology — Informatique, sécurité et logiciels à Ouagadougou depuis 2021',
      icon: 'iam-technology-mark.svg'
    }
const out = V.out
rmSync(out, { recursive: true, force: true })
mkdirSync(`${out}/assets`, { recursive: true })
for (const f of V.assets) cpSync(`assets/marques/${f}`, `${out}/assets/${f}`)
// Icône du logiciel (dessinée) : onglet du navigateur et écran d'accueil d'iOS
const slug = V.icon.replace(/-mark\.svg$/, '')
// … et image d'aperçu des liens partagés (WhatsApp, Facebook) : la même icône, 512 px
for (const f of [`${slug}-favicon.png`, `${slug}-apple-touch.png`, `${slug}-icone.png`]) cpSync(`assets/marques/${f}`, `${out}/assets/${f}`)
if (MAILS) cpSync('site-mails/captures', `${out}/assets/captures`, { recursive: true })
if (BTP) cpSync('site-btp/captures', `${out}/assets/captures`, { recursive: true })
if (ECOM) cpSync('site-ecommerce/captures', `${out}/assets/captures`, { recursive: true })
if (REMINDER) cpSync('site-reminder/captures', `${out}/assets/captures`, { recursive: true })
if (EDU) cpSync('site-education/captures', `${out}/assets/captures`, { recursive: true })
if (CLOUD) cpSync('site-cloud/captures', `${out}/assets/captures`, { recursive: true })
if (SANTE) cpSync('site-sante/captures', `${out}/assets/captures`, { recursive: true })
if (LOCATION) cpSync('site-location/captures', `${out}/assets/captures`, { recursive: true })
if (TRAFFIC) cpSync('site-traffic/captures', `${out}/assets/captures`, { recursive: true })
if (MEDIA) cpSync('site-media/captures', `${out}/assets/captures`, { recursive: true })
if (DEPENSE) cpSync('site-depense/captures', `${out}/assets/captures`, { recursive: true })
if (RESTO) cpSync('site-resto/captures', `${out}/assets/captures`, { recursive: true })
if (SENTINEL) cpSync('site-sentinel/captures', `${out}/assets/captures`, { recursive: true })
if (REPLICA) cpSync('site-replica/captures', `${out}/assets/captures`, { recursive: true })
// Animation des marques (page autonome, intégrée au site d'IAM Technology dans un cadre)
const ENTREPRISE = !MAILS && !BTP && !ECOM && !REMINDER && !EDU && !CLOUD && !SANTE && !LOCATION && !TRAFFIC && !MEDIA && !DEPENSE && !SENTINEL && !RESTO && !REPLICA
// Le site d'IAM Technology est servi tel quel par nginx : sa politique de contenu est dans la page,
// avec l'empreinte de chaque script intégré (les sites des logiciels la reçoivent de leur serveur ;
// celui d'IAM REPLICA, sans serveur, l'intègre aussi)
const STATIC = ENTREPRISE || REPLICA
// Boutique : le catalogue et les photos viennent de la base d'IAM Technology dans IAM INVOICER
const SHOP = 'https://invoice.iamtechnology.store'
function withCsp(page) {
  const hashes = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`)
  const csp = `default-src 'self'; script-src 'self' ${hashes.join(' ')}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: ${SHOP}; frame-src 'self'; connect-src 'self' ${SHOP} https://pilotage.iamtechnology.store; object-src 'none'; base-uri 'self'; form-action 'self'`
  return page.replace(/<meta charset="?utf-?8"?>/i, (m) => `${m}<meta http-equiv="Content-Security-Policy" content="${csp}">`)
}
if (ENTREPRISE) {
  writeFileSync(`${out}/marques.html`, withCsp(readFileSync('site-entreprise/marques.html', 'utf8').replace(/\r\n?/g, '\n')))
  for (const f of ['iam-technology-mark.svg']) cpSync(`assets/marques/${f}`, `${out}/assets/${f}`)
}

const src = readFileSync('site/index.html', 'utf8')
const cut = (from, to) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a < 0 || b < 0) throw new Error(`Repère introuvable dans site/index.html : ${from}`)
  return src.slice(a, b)
}

// Adresse publique du site (aperçu de l'application, adresse canonique, image de partage)
const host = V.host ?? (ENTREPRISE ? 'iamtechnology.store' : `${V.dir.replace('site-', '')}.iamtechnology.store`)
const head = src
  .slice(0, src.indexOf('</head>'))
  .replace(/<title>[^<]*<\/title>/, `<title>${V.title}</title>`)
  .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${V.description}">`)
  .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${V.ogTitle}">`)
  .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${V.description}">`)
  .replace(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="https://${host}/">`)
  .replace(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="https://${host}/${shareImage(out, ENTREPRISE ? 'technology' : V.dir.replace('site-', ''), slug)}">`)
  .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="https://${host}/">`)
  .replace(/<link rel="icon"[^>]*>(\s*<link rel="apple-touch-icon"[^>]*>)?/, `<link rel="icon" href="assets/${V.icon.replace(/-mark\.svg$/, '')}-favicon.png" type="image/png">
<link rel="apple-touch-icon" href="assets/${V.icon.replace(/-mark\.svg$/, '')}-apple-touch.png">`)

// Illustration d'accueil (Awa, avion, nuages) sans le sceau propre au logiciel
const heroArt = cut('<div class="hero-art" aria-hidden="true">', '<div class="seal">')
const tearTop = cut('<svg class="tear tear-top"', '</svg>') + '</svg>'
const tearBottom = cut('<svg class="tear tear-bottom"', '</svg>') + '</svg>'
// Illustration de la section contact (paysage, Awa)
const contactArt = cut('<div class="contact-art rv">', '<div class="contact-card')

// Version de CE dépôt, c'est-à-dire d'IAM INVOICER : elle ne vaut que pour le site d'IAM Technology. Un site de
// logiciel écrit la sienne en clair (le script des téléchargements la tient ensuite à jour) ; recevoir celle
// d'INVOICER lui ferait proposer des installateurs qui n'existent pas (tests/site-build.test.ts).
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
let body = readFileSync(`${V.dir}/body.html`, 'utf8')
if (!ENTREPRISE && body.includes('__VERSION__')) throw new Error(`${V.dir}/body.html : écrivez la version du logiciel en clair à la place de __VERSION__ (celle de ce dépôt est celle d'IAM INVOICER)`)
body = body
  .replace('{{HERO_ART}}', heroArt)
  .replaceAll('{{TEAR_TOP}}', tearTop)
  .replaceAll('{{TEAR_BOTTOM}}', tearBottom)
  .replace('{{CONTACT_ART}}', contactArt)
  .replaceAll('__VERSION__', version)

// Aperçu de l'application : les captures deviennent une vitrine (onglets + grande fenêtre de
// navigateur à l'adresse du logiciel), en HTML statique ; le script commun gère les onglets.
body = body.replace(/<div class="shots">([\s\S]*?)\n\s*<\/div>/, (whole, inner) => {
  const figs = [...inner.matchAll(/<figure[^>]*>\s*<img ([^>]*)>\s*<figcaption><b>([^<]*)<\/b>([^<]*)<\/figcaption>\s*<\/figure>/g)]
  if (figs.length < 2) return whole
  const tabs = figs.map(([, , title, text], i) => `<button type="button" role="tab" id="vit-t${i}" aria-controls="vit-p${i}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}"><b>${title}</b>${text}<i aria-hidden="true"></i></button>`)
  // Toutes les captures sont différées (la vitrine est loin sous le premier écran) et décodées hors du
  // fil principal ; le script commun charge l'écran affiché puis ses voisins quand on s'en approche
  const shots = figs.map(([, attrs], i) => `<img ${attrs.replace(/\s*(loading|decoding)="[^"]*"/g, '')} loading="lazy" decoding="async" id="vit-p${i}" role="tabpanel" aria-labelledby="vit-t${i}"${i ? '' : ' class="on"'}>`)
  return `<div class="vit rv" data-vit>
        <div class="vit-tabs" role="tablist" aria-label="Écrans de l’application">
          ${tabs.join('\n          ')}
        </div>
        <div class="vit-window">
          <div class="vit-bar" aria-hidden="true"><span></span><span></span><span></span><em>${V.bar ?? `${host}/app`}</em></div>
          <div class="vit-screens">
            ${shots.join('\n            ')}
          </div>
        </div>
      </div>`
})

// Tarifs : la liste « Formule : prix » devient des cartes (prix en grand, bouton d'essai ou de contact)
// Bouton des cartes : le premier bouton d'action du site, avec son propre libellé (« Essai gratuit » ou « Créer un compte »)
const essaiM = /<a class="btn btn-cta[^"]*" href="([^"]+)"[^>]*>([^<]*)</.exec(body)
const essai = essaiM?.[1] ?? '#contact'
const essaiLabel = essaiM?.[2].trim() || 'Essai gratuit'
body = body.replace(/(<section id="tarifs"[\s\S]*?)<ol class="feat-list">([\s\S]*?)<\/ol>/, (whole, before, inner) => {
  const items = [...inner.matchAll(/<b>([^<]*)<\/b><small>([^<]*)<\/small>/g)]
  if (items.length < 2) return whole
  const cards = items.map(([, label, desc], i) => {
    let [name, price] = label.includes(' : ') ? label.split(' : ') : [label, '']
    const asked = /^(Sur devis|Sur demande)\s*:\s*/i.exec(desc)
    if (!price && asked) [price, desc] = [asked[1], desc.slice(asked[0].length)]
    if (!price && /gratuit/i.test(name)) price = 'Gratuit'
    const m = /^(dès\s+)?([\d\s ]+)\s*(FCFA)?\s*(\/\s*\S+)?$/i.exec(price.trim())
    const amount = m
      ? `${m[1] ? `<small>${m[1].trim()}</small> ` : ''}${m[2].trim()}${m[3] ? ` <span>${m[3]}</span>` : ''}${m[4] ? ` <em>${m[4].replace(/\s+/g, ' ')}</em>` : ''}`
      : price.charAt(0).toUpperCase() + price.slice(1)
    const contact = /devis|demande/i.test(price)
    const cta = contact ? `<a class="btn btn-ghost sm" href="#contact">Nous contacter</a>` : `<a class="btn btn-cta sm" href="${essai}">${essaiLabel}</a>`
    // Commande directe par WhatsApp, message prérempli au nom du logiciel et de la formule (premium.js)
    const wa = /gratuit/i.test(price) ? '' : `<a class="prix-wa" href="${EDITEUR.whatsapp}" target="_blank" rel="noopener" data-wa="${name}">${contact ? 'Demander un devis sur WhatsApp' : 'Commander sur WhatsApp'}</a>`
    return `<article class="prix-card rv${i === 1 ? ' mis-en-avant' : ''}" role="listitem" style="--d:${i}"><h3>${name}</h3><p class="prix-montant">${amount}</p><p class="prix-desc">${desc.charAt(0).toUpperCase() + desc.slice(1)}</p>${cta}${wa}</article>`
  })
  return `${before}<div class="prix" role="list">\n        ${cards.join('\n        ')}\n      </div>`
})

// Rythme : une section de cartes numérotées sur deux devient un « fil » (en-tête à gauche qui reste à
// l'écran, étapes reliées en liste à droite), quand elle ne contient que son en-tête et ses étapes
let stepSections = 0
body = body.replace(/<section([^>]*)>([\s\S]*?)<\/section>/g, (whole, attrs, inner) => {
  if (!inner.includes('<div class="steps">')) return whole
  if (stepSections++ % 2 === 0) return whole
  const blocks = [...inner.matchAll(/^ {6}<\w+[^>]*class="([^" ]+)/gm)].map((m) => m[1])
  if (blocks[0] !== 'head' || blocks.slice(1).some((b) => b !== 'steps')) return whole
  const open = /class="([^"]*)"/.test(attrs) ? attrs.replace(/class="([^"]*)"/, 'class="$1 fil"') : `${attrs} class="fil"`
  return `<section${open}>${inner}</section>`
})

// Nouveautés communes à la gamme ({{NOUVEAUTES}} dans le corps de la page, texte dans premium.mjs) ; posées
// après le choix des sections en « fil », qui ne compte que l'en-tête et les étapes
body = injectNouveautes(body)

// Manuel d'utilisation par rôle (tools/manuels) : le PDF du dépôt du logiciel est publié avec le site, sous
// /docs/, et annoncé dans « Télécharger » et dans le pied de page. Sans PDF dans le dépôt, rien n'est ajouté.
const MANUELS = {
  mails: 'iam-mails/docs/IAM-MAILS-Manuel-utilisation.pdf',
  btp: 'iam-btp/docs/IAM-BTP-Manuel-utilisation.pdf',
  ecommerce: 'iam-ecommerce/docs/IAM-ECOMMERCE-Manuel-utilisation.pdf',
  reminder: 'iam-reminder/docs/IAM-REMINDER-Manuel-utilisation.pdf',
  education: 'iam-education/docs/IAM-EDUCATION-Manuel-utilisation.pdf',
  cloud: 'iam-cloud/docs/IAM-CLOUD-Manuel-utilisation.pdf',
  sante: 'iam-sante/docs/IAM-SANTE-Manuel-utilisation.pdf',
  location: 'iam-location/docs/IAM-LOCATION-Manuel-utilisation.pdf',
  traffic: 'iam-traffic/docs/IAM-TRAFFIC-Manuel-utilisation.pdf',
  depense: 'iam-depense/docs/IAM-DEPENSE-Manuel-utilisation.pdf',
  sentinel: 'iam-sentinel/docs/IAM-SENTINEL-Manuel-utilisation.pdf',
  resto: 'iam-resto/docs/IAM-RESTO-Manuel-utilisation.pdf'
}
const manuel = MANUELS[process.argv[2]] && `../${MANUELS[process.argv[2]]}`
if (manuel && existsSync(manuel)) {
  const pdf = manuel.split('/').pop()
  mkdirSync(`${out}/docs`, { recursive: true })
  cpSync(manuel, `${out}/docs/${pdf}`)
  // Les serveurs gardent les fichiers du site un an en cache (« immutable ») : l'empreinte change le lien à
  // chaque nouvelle édition du manuel
  const v = createHash('sha256').update(readFileSync(manuel)).digest('hex').slice(0, 10)
  const lien = `<a href="/docs/${pdf}?v=${v}" target="_blank" rel="noopener">`
  body = body.replace('<p class="dl-help', `<p class="dl-manuel rv">${lien}<i data-icon="BookOpenText" data-size="22"></i>Manuel d’utilisation par rôle (PDF)</a></p>\n      <p class="dl-help`)
  body = body.replace(/(<footer id="pied"[\s\S]*?<div><h4>[^<]*<\/h4>[\s\S]*?)(<\/div>)/, `$1${lien}Manuel d’utilisation</a>$2`)
}
if (body.includes('{{')) throw new Error('Repère non remplacé dans ' + V.dir + '/body.html : ' + /\{\{[^}]*\}\}/.exec(body)[0])

const script = `<script>
(function () {
  var $ = function (id) { return document.getElementById(id) }
  var all = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)) }
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  $('year').textContent = new Date().getFullYear()
  var io = 'IntersectionObserver' in window && !reduce ? new IntersectionObserver(function (es) {
    es.forEach(function (en) {
      if (!en.isIntersecting) return
      en.target.classList.add('in')
      Array.prototype.slice.call(en.target.querySelectorAll('[data-count]')).forEach(function (c) {
        var end = +c.dataset.count, t0 = performance.now()
        ;(function tick(t) { var k = Math.min((t - t0) / 1400, 1); c.textContent = Math.round(end * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(tick) })(t0)
      })
      io.unobserve(en.target)
    })
  }, { threshold: .14 }) : null
  all('.rv').forEach(function (el) { io ? io.observe(el) : el.classList.add('in') })
  var rot = all('#rot span'), ri = 0
  if (rot.length > 1 && !reduce) setInterval(function () {
    if (document.hidden) return
    var cur = rot[ri]; ri = (ri + 1) % rot.length
    cur.className = 'out'; rot[ri].className = 'on'
    setTimeout(function () { cur.className = '' }, 750)
  }, 2600)
  var nav = $('nav'), read = $('read'), top = $('to-top'), queued = false
  // Page sans bandeau sombre en haut (page 404 : data-claire) : la barre garde sa matière claire
  var claire = nav.hasAttribute('data-claire')
  function frame() {
    queued = false
    var y = scrollY, h = document.documentElement.scrollHeight - innerHeight
    read.style.transform = 'scaleX(' + (h > 0 ? Math.min(Math.max(y / h, 0), 1) : 0) + ')'
    nav.classList.toggle('solid', y > 40 || claire)
    top.classList.toggle('on', y > innerHeight * 1.2)
  }
  addEventListener('scroll', function () { if (!queued) { queued = true; requestAnimationFrame(frame) } }, { passive: true })
  top.addEventListener('click', function () { scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' }) })
  frame()
  // Vitrine de l'aperçu : onglets (clic, flèches du clavier) et avance automatique pilotée par la
  // fin du trait de progression (en pause au survol et hors écran), lancée quand la vitrine arrive à l'écran.
  // À la souris les écrans se fondent ; au doigt et sur écran étroit ils se suivent sur une bande
  // que l'on fait défiler (premium.css) : le défilement du système suit le doigt et garde son élan,
  // les onglets suivent l'écran arrêté sous les yeux. L'écran affiché et ses voisins sont chargés
  // d'avance, les autres attendent.
  all('[data-vit]').forEach(function (box) {
    var list = box.querySelector('[role="tablist"]')
    var tabs = Array.prototype.slice.call(box.querySelectorAll('[role="tab"]'))
    var strip = box.querySelector('.vit-screens')
    var imgs = Array.prototype.slice.call(strip.querySelectorAll('img'))
    var cur = 0, auto = !reduce, near = false, aim = -1, aimT = 0
    var band = function () { return getComputedStyle(strip).display === 'flex' }
    var at = function (k) { return imgs[k].offsetLeft - imgs[0].offsetLeft }
    var wasBand = band(), width = strip.clientWidth
    function warm(i) {
      if (!near) return
      ;[i, i + 1, i - 1].forEach(function (k) { var im = imgs[(k + imgs.length) % imgs.length]; im.classList.add('near'); im.loading = 'eager' })
    }
    function lit() { imgs.forEach(function (im, k) { im.classList.toggle('on', k === cur) }) }
    // Seul l'écran de l'onglet actif est annoncé aux lecteurs d'écran
    function tell() { imgs.forEach(function (im, k) { im.setAttribute('aria-hidden', String(k !== cur)) }) }
    tell()
    function mark(i, focus) {
      cur = (i + tabs.length) % tabs.length
      tabs.forEach(function (t, k) { var on = k === cur; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1 })
      tell()
      warm(cur)
      // L'onglet actif reste visible dans sa rangée, sans faire défiler la page
      if (list.scrollWidth > list.clientWidth + 1) {
        var a = tabs[cur].getBoundingClientRect(), b = list.getBoundingClientRect()
        list.scrollTo({ left: list.scrollLeft + a.left - b.left - (list.clientWidth - a.width) / 2, behavior: reduce ? 'auto' : 'smooth' })
      }
      if (focus) tabs[cur].focus()
      if (auto) { box.classList.remove('auto'); void box.offsetWidth; box.classList.add('auto') }
    }
    function show(i, focus) {
      var from = cur
      mark(i, focus)
      var im = imgs[cur]
      // L'onglet répond tout de suite ; l'écran, lui, n'arrive qu'une fois chargé : jamais de fenêtre vide
      var ready = function (then) { if (im.complete || !im.decode) then(); else im.decode().then(then, then) }
      if (band()) {
        lit()
        if (Math.abs(strip.scrollLeft - at(cur)) < 2) return
        // Écran voisin : on y va en défilant ; « aim » retient l'écran visé, pour que les onglets ne
        // suivent pas le trajet. Plus loin, ou animations réduites : on s'y pose, avec un fondu court.
        if (!reduce && Math.abs(cur - from) === 1) {
          aim = cur; clearTimeout(aimT); aimT = setTimeout(function () { aim = -1 }, 900)
          strip.scrollTo({ left: at(cur), behavior: 'smooth' })
          return
        }
        ready(function () {
          if (imgs[cur] !== im || !band()) return
          aim = -1
          strip.scrollLeft = at(cur)
          if (strip.animate) strip.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' })
        })
        return
      }
      // Fondu : l'écran suivant est posé (.near), puis apparaît en partant de zéro
      ready(function () { if (imgs[cur] !== im) return; void im.offsetWidth; lit() })
    }
    function stop() { auto = false; aim = -1; box.classList.remove('auto') }
    tabs.forEach(function (t, k) { t.addEventListener('click', function () { stop(); show(k) }) })
    list.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
      if (d) { e.preventDefault(); stop(); show(cur + d, true) }
    })
    // Bande : l'écran le plus proche du centre devient l'écran courant
    var waiting = false
    strip.addEventListener('scroll', function () {
      if (waiting) return
      waiting = true
      requestAnimationFrame(function () {
        waiting = false
        if (!band() || !strip.clientWidth) return
        if (aim >= 0) { if (Math.abs(strip.scrollLeft - at(aim)) < 2) aim = -1; return }
        var i = Math.max(0, Math.min(imgs.length - 1, Math.round(strip.scrollLeft / strip.clientWidth)))
        if (i === cur) return
        mark(i)
        lit()
      })
    }, { passive: true })
    // Un geste sur les écrans arrête l'avance automatique et rend la main tout de suite
    ;['touchstart', 'pointerdown'].forEach(function (type) { strip.addEventListener(type, stop, { passive: true }) })
    strip.addEventListener('wheel', function (e) { if (band() && Math.abs(e.deltaX) > Math.abs(e.deltaY)) stop() }, { passive: true })
    // Changement de largeur ou de mode (téléphone tourné) : la bande reste sur l'écran courant
    addEventListener('resize', function () {
      var b = band(), w = strip.clientWidth
      if (b && (!wasBand || w !== width)) strip.scrollLeft = at(cur)
      wasBand = b; width = w
    })
    box.addEventListener('animationend', function (e) { if (auto && e.animationName === 'vit-fill' && !document.hidden) show(cur + 1) })
    if ('IntersectionObserver' in window) {
      // Les captures voisines se chargent quand la vitrine approche de l'écran
      var soon = new IntersectionObserver(function (es) { if (es[0].isIntersecting) { soon.disconnect(); near = true; warm(cur) } }, { rootMargin: '600px 0px' })
      soon.observe(box)
      // L'avance automatique commence quand la vitrine arrive à l'écran et attend dès qu'elle en sort
      var began = false
      new IntersectionObserver(function (es) {
        var seen = es[0].isIntersecting
        box.classList.toggle('away', !seen)
        if (seen && auto && !began) { began = true; mark(cur) }
      }, { threshold: .35 }).observe(box)
    } else { near = true; warm(0); if (auto) mark(0) }
  })
  requestAnimationFrame(function () { document.body.classList.add('ready') })
})()
</script>`

// La finition (titres, boutons, barre d'accueil, grille des logiciels) ne concerne que le site de l'entreprise
const extra = readFileSync('site-entreprise/extra.css', 'utf8') + (ENTREPRISE ? readFileSync('site-entreprise/finition.css', 'utf8') + readFileSync('site-entreprise/boutique.css', 'utf8') : '')
let html = `${head}<style>
${extra}</style>
</head>
<body id="top">
<a class="skip" href="#contenu">Aller au contenu</a>
<div class="read" id="read" aria-hidden="true"></div>
${body}
${script}
${ENTREPRISE ? `<script>\n${readFileSync('site-entreprise/boutique.js', 'utf8').replace(/\r\n?/g, '\n')}</script>` : '<script src="socle-telechargements.js" defer></script>'}
</body>
</html>
`
const missing = new Set()
html = html.replace(/<i data-icon="([A-Za-z]+)"(?: data-size="(\d+)")?(?: data-weight="([a-z]+)")?><\/i>/g, (_, name, size, weight) => {
  const Icon = Icons[name]
  if (!Icon) {
    missing.add(name)
    return ''
  }
  return renderToStaticMarkup(createElement(Icon, { size: Number(size ?? 20), weight: weight ?? (size ? 'duotone' : 'bold'), 'aria-hidden': true }))
})
if (missing.size) throw new Error('Icônes inconnues : ' + [...missing].join(', '))
// Finition commune des sites et survol réservé à la souris (tools/site/premium.mjs)
html = await finishSite(html.replace(/\r\n?/g, '\n'), ENTREPRISE ? 'technology' : V.dir.replace('site-', ''))
await writeGammeIcons(out)
// Référencement : données structurées (logiciel, éditeur, fourchette des prix affichés), robots.txt et sitemap.txt
html = html.replace('</head>', `${jsonLd({
  host,
  name: ENTREPRISE ? '' : V.ogTitle.split(' — ')[0].trim(),
  description: V.description,
  image: `https://${host}/assets/${slug}-icone.png`,
  prices: pagePrices(html),
})}\n</head>`)
writeSeoFiles(out, host, ENTREPRISE ? ['', 'boutique.html'] : REPLICA ? ['', 'en/'] : [''])
// Pages légales communes (confidentialité, conditions, mentions légales, cookies) dans /legal/
const legalKey = ENTREPRISE ? 'technology' : V.dir.replace('site-', '')
const legalApp = ENTREPRISE ? 'IAM Technology' : (GAMME.find((g) => g.key === legalKey)?.name ?? V.title.split(' — ')[0])
writeLegalPages(out, { app: legalApp, host, icon: `/assets/${slug}-favicon.png` })
// Script des liens de téléchargement toujours à jour (base commune) : il fait partie du site construit, qui
// est recopié tel quel dans le dépôt de chaque logiciel et doit se suffire à lui-même (tests/site-build.test.ts)
if (!ENTREPRISE) cpSync('tools/socle/site/socle-telechargements.js', `${out}/socle-telechargements.js`)
// Empreinte dans l'adresse des images et des scripts, servis avec un cache d'un an
html = stampAssets(html, out)
// IAM REPLICA : page en anglais sur /en/ (tools/site/replica-en.mjs), annoncée par les deux pages
if (REPLICA) html = html.replace('</head>', `${hreflang(host)}\n</head>`)
writeFileSync(`${out}/index.html`, STATIC ? withCsp(html) : html)
if (REPLICA) {
  const en = englishPage(html, { host, dict: JSON.parse(readFileSync('site-replica/en.json', 'utf8')) })
  mkdirSync(`${out}/en`, { recursive: true })
  writeFileSync(`${out}/en/index.html`, withCsp(en.html))
  if (en.missing.length) console.warn(`Page anglaise : ${en.missing.length} texte(s) sans traduction dans site-replica/en.json :\n  ${en.missing.join('\n  ')}`)
}
// Vraie page 404, habillée comme le site (même en-tête, pied et gamme) : contenu principal remplacé,
// non indexée. Servie avec le statut 404 par le serveur (src/server/app.ts).
{
  const mStart = html.indexOf('>', html.indexOf('<main')) + 1
  const mEnd = html.lastIndexOf('</main>')
  if (mStart > 0 && mEnd > mStart) {
    const block = '\n<section class="wrap" style="min-height:52vh;display:grid;place-content:center;text-align:center;gap:14px;padding:12vh 0"><p style="font-size:clamp(3rem,12vw,5rem);font-weight:800;margin:0;line-height:1">404</p><h1 style="margin:0">Cette page est introuvable</h1><p>La page que vous cherchez a changé d’adresse ou n’existe plus.</p><p><a class="btn btn-cta" href="/">Retour à l’accueil</a></p></section>\n'
    // Pas de bandeau sombre sous la barre : elle est claire dès le haut de page (texte foncé sur fond clair)
    const page404 = (html.slice(0, mStart) + block + html.slice(mEnd))
      .replace('<header class="nav" id="nav">', '<header class="nav solid" id="nav" data-claire>')
      .replace(/<title>[^<]*<\/title>/, `<title>Page introuvable — ${legalApp}</title>`)
      .replace(/<meta name="robots"[^>]*>\s*/g, '')
      .replace('</title>', '</title>\n<meta name="robots" content="noindex">')
    writeFileSync(`${out}/404.html`, STATIC ? withCsp(page404) : page404)
  }
}
// Page de la boutique : même en-tête, même pied et mêmes scripts que l'accueil ; seul le contenu change,
// et les liens du menu renvoient aux sections de l'accueil
if (ENTREPRISE) {
  const shopDescription = 'La boutique d’IAM Technology : licences informatiques, matériel et services au prix affiché. Commande en ligne, paiement par Orange Money, Moov Money, virement ou à la livraison.'
  const from = html.indexOf('>', html.indexOf('<main')) + 1
  const to = html.lastIndexOf('</main>')
  const shopPage = `${html.slice(0, from)}\n${readFileSync('site-entreprise/boutique-page.html', 'utf8').replace(/\r\n?/g, '\n')}${html.slice(to)}`
    .replace(/href="#(?!top"|contenu"|boutique")([a-z-]+)"/g, 'href="./#$1"')
    .replace('href="boutique.html" data-shop-link hidden', 'href="boutique.html" aria-current="page"')
    .replace(/<title>[^<]*<\/title>/, '<title>Boutique — IAM Technology | Licences, matériel et services à Ouagadougou</title>')
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${shopDescription}">`)
    // Lien partagé : le titre, le texte et l'adresse de la boutique, pas ceux de l'accueil
    .replace(/<meta property="og:title"[^>]*>/, '<meta property="og:title" content="Boutique — IAM Technology">')
    .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${shopDescription}">`)
    .replace(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="https://${host}/boutique.html">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="https://${host}/boutique.html">`)
  writeFileSync(`${out}/boutique.html`, withCsp(shopPage))
}
console.log(`Site construit dans ${out}`)
