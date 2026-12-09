// Finition commune des sites (tools/site/premium.css et premium.js) et survol réservé à la souris,
// appliqués à la construction : appelé par build.mjs (site d'IAM INVOICER) et build-entreprise.mjs
// (IAM Technology et les sites des logiciels). Le greffon est celui des applications (tools/socle/build).
import { createHash } from 'node:crypto'
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { WhatsappLogo } from '@phosphor-icons/react'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'
import config from '../socle/build/postcss.config.mjs'
import { injectGamme } from './gamme.mjs'
import { injectLegal } from './legal.mjs'

const premium = readFileSync(new URL('./premium.css', import.meta.url), 'utf8')
const behaviours = readFileSync(new URL('./premium.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')

// Mesure d'audience first-party : chaque page vue est signalée à la console d'IAM Technology (pilotage),
// sur notre propre infrastructure, sans cookie ni traceur ni donnée personnelle (hôte et chemin seuls).
const beacon = `<script>
(function () {
  try {
    var body = JSON.stringify({ host: location.host, path: location.pathname })
    var url = 'https://pilotage.iamtechnology.store/api/public/hit'
    if (navigator.sendBeacon) navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' }))
    else fetch(url, { method: 'POST', body: body, keepalive: true, mode: 'no-cors' })
  } catch (e) {}
})()
</script>`

// Coordonnées de vente publiques d'IAM Technology (les mêmes que la console sert sur /api/socle/vendor) :
// éditeur des données structurées et numéro WhatsApp par défaut des sites.
export const EDITEUR = {
  name: 'IAM Technology',
  url: 'https://iamtechnology.store',
  email: 'info@iamtechnology.store',
  telephone: '+226 05 14 23 23',
  whatsapp: 'https://wa.me/22605142323',
  city: 'Ouagadougou',
  country: 'BF',
}
const editeurLd = () => ({
  '@type': 'Organization',
  name: EDITEUR.name,
  url: EDITEUR.url,
  email: EDITEUR.email,
  telephone: EDITEUR.telephone,
  address: { '@type': 'PostalAddress', addressLocality: EDITEUR.city, addressCountry: EDITEUR.country },
})

/** Référencement : robots.txt (l'application et son API restent hors index) et sitemap.txt (une adresse
 *  par ligne, format accepté par Google et Bing ; les serveurs des logiciels servent déjà le .txt). */
export function writeSeoFiles(outDir, host, pages = ['']) {
  writeFileSync(`${outDir}/robots.txt`, `User-agent: *\nAllow: /\nDisallow: /app/\nDisallow: /api/\n\nSitemap: https://${host}/sitemap.txt\n`)
  writeFileSync(`${outDir}/sitemap.txt`, pages.map((p) => `https://${host}/${p}`).join('\n') + '\n')
}

/** Données structurées (schema.org, JSON-LD) d'un logiciel : nom, description, adresse, image, éditeur
 *  et, quand la page affiche des prix en FCFA, la fourchette de prix. Sans nom : le portail (l'organisation). */
export function jsonLd({ host, name, description, image, prices = [] }) {
  const data = name
    ? {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name,
        description,
        url: `https://${host}/`,
        image,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        inLanguage: 'fr',
        publisher: editeurLd(),
        ...(prices.length
          ? { offers: { '@type': 'AggregateOffer', priceCurrency: 'XOF', lowPrice: Math.min(...prices), highPrice: Math.max(...prices), offerCount: prices.length } }
          : {}),
      }
    : { '@context': 'https://schema.org', ...editeurLd(), description, image, areaServed: 'BF' }
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`
}

/** Image d'aperçu des liens partagés (assets/partage/<clé>.jpg, tools/site/partage.mjs) copiée dans le site ;
 *  renvoie son chemin avec l'empreinte du contenu (les images sont gardées un an par les navigateurs). */
export function shareImage(outDir, key, slug) {
  const file = `assets/${slug}-partage.jpg`
  cpSync(fileURLToPath(new URL(`../../assets/partage/${key}.jpg`, import.meta.url)), `${outDir}/${file}`)
  return `${file}?v=${digest(readFileSync(`${outDir}/${file}`))}`
}

/** Prix en FCFA affichés par les cartes de tarifs d'une page (« 15 000 FCFA »), pour les données structurées. */
export const pagePrices = (html) => [...html.matchAll(/class="prix-montant">(?:<small>[^<]*<\/small> )?([\d\s\u00a0\u202f]+) <span>FCFA<\/span>/g)]
  .map((m) => Number(m[1].replace(/\D/g, '')))
  .filter((n) => n > 0)

const waIcon = renderToStaticMarkup(createElement(WhatsappLogo, { size: 28, weight: 'fill', 'aria-hidden': true }))
/** Bouton WhatsApp flottant (premium.js complète le message) ; produit vide : le portail. */
// coord : le serveur du site sert les coordonnées de vente de la console (/api/socle/vendor) ; ni INVOICER
// (pas de base commune), ni REMINDER (API réservée aux comptes), ni REPLICA (site statique) ne les servent
const waButton = (produit, coord) =>
  `<a class="wa-cta" id="wa-cta" href="${EDITEUR.whatsapp}" target="_blank" rel="noopener" data-wa="" data-produit="${produit}"${coord ? ' data-coord="1"' : ''} aria-label="${produit ? `Commander ${produit} sur WhatsApp` : 'Écrire à IAM Technology sur WhatsApp'}">${waIcon}<span>${produit ? 'Commander' : 'Nous écrire'}</span></a>`

// Nouveautés communes à la gamme, posées dans la section des fonctions de chaque logiciel à la place de
// {{NOUVEAUTES}} (les deux cartes) ou de {{NOUVEAUTES_GESTES}} (les gestes seuls, sans le menu : pour un
// logiciel sans tableau de bord ni menu en tiroir). Un seul texte pour tous les sites : il se corrige ici.
// Les icônes (<i data-icon>) sont rendues ensuite par chaque chaîne de fabrication.
const NOUVEAUTES = {
  graphique: ['ChartLineUp', 'Tableau de bord en direct', 'Sur le tableau de bord, un graphique en direct suit l’activité au moment où elle se passe.'],
  gestes: ['HandSwipeRight', 'Gestes naturels sur téléphone', 'Tirez une fenêtre vers le bas pour la fermer, repoussez le menu, chassez une notification du doigt.'],
  gestesSeuls: ['HandSwipeRight', 'Gestes naturels sur téléphone', 'Tirez une fenêtre vers le bas pour la fermer, chassez une notification du doigt.'],
}
const nouveautes = (keys) => `<div class="nouv rv">
        <p class="nouv-t">Nouveau</p>
        <div class="nouv-grid">
${keys.map((k) => NOUVEAUTES[k]).map(([icon, title, text]) => `          <div class="nouv-card"><span class="nouv-ic"><i data-icon="${icon}" data-size="24"></i></span><div><h3>${title}</h3><p>${text}</p></div></div>`).join('\n')}
        </div>
      </div>`
/** Remplace les repères des nouveautés dans le corps d'une page (avant le rendu des icônes). */
export const injectNouveautes = (html) => html
  .replace('{{NOUVEAUTES}}', () => nouveautes(['graphique', 'gestes']))
  .replace('{{NOUVEAUTES_GESTES}}', () => nouveautes(['gestesSeuls']))

// Les serveurs des logiciels servent les images et les scripts des sites avec un cache d'un an : une
// adresse qui ne change pas resterait un an chez le visiteur. Chaque fichier porte donc l'empreinte de
// son contenu dans son adresse (?v=…), qui ne change que lorsque le fichier change.
const digest = (data) => createHash('sha1').update(data).digest('hex').slice(0, 8)
/** Empreinte de toutes les poses de la mascotte (premium.js en déduit l'adresse de chaque pose). */
const MASCOTTE = fileURLToPath(new URL('../../assets/mascotte/', import.meta.url))
const mascotteVersion = digest(readdirSync(MASCOTTE).sort().map((f) => `${f}:${digest(readFileSync(MASCOTTE + f))}`).join('|'))

/** Ajoute ?v=<empreinte> aux images et aux scripts du site (src et href vers assets/… ou vers un script
 *  à la racine) présents dans outDir.
 *  Les adresses qui portent déjà un numéro et le contenu des scripts et des styles ne sont pas touchés. */
export function stampAssets(html, outDir) {
  const seen = new Map()
  const version = (path) => {
    if (!seen.has(path)) {
      const file = `${outDir}/${path}`
      seen.set(path, existsSync(file) && statSync(file).isFile() ? digest(readFileSync(file)) : '')
    }
    return seen.get(path)
  }
  return html
    .split(/(<script(?![^>]*\ssrc=)[\s\S]*?<\/script>|<style[\s\S]*?<\/style>)/)
    .map((part, i) => (i % 2 ? part : part.replace(/\b(src|href)="(assets\/[^"?#]+|[\w-]+\.js)"/g, (m, attr, path) => {
      const v = version(path)
      return v ? `${attr}="${path}?v=${v}"` : m
    })))
    .join('')
}

/** Ajoute la gamme d'IAM Technology (gamme.mjs ; key : le site visité), la finition à la fin du dernier
 *  <style> de l'en-tête et les comportements communs (premium.js) en fin de page, puis conditionne les
 *  survols de chaque <style>. */
export async function finishSite(html, key) {
  if (!key) throw new Error('finishSite : clé du site attendue (invoicer, btp…, technology)')
  html = injectGamme(html, key)
  // Liens légaux au pied de page et bandeau cookies (tools/site/legal.mjs), communs à tous les sites
  html = injectLegal(html)
  // Mascotte : le personnage dessiné (SVG) laisse la place au personnage en image, animé par premium.js
  for (const cls of ['hero-awa', 'contact-awa']) {
    const from = html.indexOf(`<svg class="${cls}"`)
    const to = html.indexOf('</svg>', from)
    // Celle du bloc contact est loin sous le premier écran : elle se charge à l'approche (premium.js la
    // met en scène à ce moment-là) ; celle de l'accueil est vue tout de suite
    const lazy = cls === 'contact-awa' ? ' loading="lazy"' : ''
    if (from >= 0 && to > from) html = `${html.slice(0, from)}<img class="${cls} mascotte" src="assets/mascotte/f-salut.webp?v=${mascotteVersion}" width="717" height="960" alt=""${lazy} decoding="async">${html.slice(to + 6)}`
  }
  const head = html.indexOf('</head>')
  const last = html.lastIndexOf('</style>', head)
  if (last < 0) throw new Error('Aucun <style> dans l’en-tête du site')
  html = `${html.slice(0, last)}\n${premium}${html.slice(last)}`
  const end = html.lastIndexOf('</body>')
  if (end < 0) throw new Error('Pas de </body> dans le site')
  // Nom du logiciel tiré du titre de partage (« IAM BTP — … ») ; le portail n'en a pas
  const produit = key === 'technology' ? '' : (/<meta property="og:title" content="([^"—]+?)\s*—/.exec(html)?.[1] ?? '').trim()
  html = `${html.slice(0, end)}${waButton(produit, !['technology', 'invoicer', 'reminder', 'replica'].includes(key))}\n<script>\n${behaviours}</script>\n${beacon}\n${html.slice(end)}`
  html = frenchSpacing(html)
  let out = ''
  let at = 0
  for (const m of html.matchAll(/<style>([\s\S]*?)<\/style>/g)) {
    const { css } = await postcss(config.plugins).process(m[1], { from: undefined })
    out += `${html.slice(at, m.index)}<style>${css}</style>`
    at = m.index + m[0].length
  }
  return out + html.slice(at)
}

/** Typographie française dans les textes (jamais dans les scripts ni les styles) : espace insécable
 *  avant « : ; ! ? » et à l'intérieur des guillemets, entre les groupes de chiffres (15 000,
 *  05 14 23 23) et avant les unités, pour qu'aucune ligne ne commence par une ponctuation ou ne
 *  coupe un nombre. */
function frenchSpacing(html) {
  const fix = (text) => text
    .replace(/ ([:;!?»])/g, ' $1')
    .replace(/« /g, '« ')
    .replace(/(\d) (?=\d)/g, '$1 ')
    .replace(/(\d) (FCFA|h|min|km|%|Go|Mo|To|ans|jours|mois)(?![\p{L}\d])/gu, '$1 $2')
  return html
    .split(/(<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>)/)
    .map((part, i) => (i % 2 ? part : part.replace(/>([^<]+)</g, (m, text) => `>${fix(text)}<`)))
    .join('')
}
