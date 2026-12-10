// Version anglaise du site d'IAM REPLICA (replica.iamtechnology.store/en/) : la page française déjà construite,
// traduite texte par texte d'après site-replica/en.json. Rien d'autre ne change (mise en page, scripts, images) :
// une phrase française modifiée ou ajoutée reste en français sur la page anglaise jusqu'à sa traduction, et la
// construction la signale (« textes sans traduction »).
//
// en.json : « texte » (textes affichés et attributs aria-label, title, alt, placeholder, content, data-wa : clé = texte
// français aux espaces simples), « scripts » (chaînes des scripts intégrés, guillemets compris).

const EUR = 655.957 // 1 € = 655,957 FCFA (parité fixe)
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: '\u00a0' }
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m, e) => ENTITIES[e])
/** Clé d'un texte : entités décodées, espaces insécables et suites d'espaces ramenées à une espace */
export const keyOf = (s) => decode(s).replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim()
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s) => escText(s).replace(/"/g, '&quot;')
const letters = (s) => /[A-Za-zÀ-ÿ]{2,}/.test(s)

/**
 * @param {string} html page française finale (avant la politique de contenu, posée ensuite par l'appelant)
 * @param {{ host: string, dict: { texte: Record<string,string>, scripts: Record<string,string> } }} opts
 * @returns {{ html: string, missing: string[] }}
 */
export function englishPage(html, { host, dict }) {
  const T = dict.texte, S = dict.scripts
  const missing = new Set()
  const tr = (raw, report = true) => {
    const k = keyOf(raw)
    if (!k) return null
    if (Object.hasOwn(T, k)) return T[k]
    if (report && letters(k)) missing.add(k)
    return null
  }
  const site = `https://${host}/`
  const parts = html.split(/(<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>)/)
  const out = parts.map((part, i) => {
    if (i % 2) {
      if (part.startsWith('<style')) return part.replace(/url\((['"]?)assets\//g, 'url($1../assets/')
      if (part.startsWith('<script type="application/ld+json">')) {
        const json = JSON.parse(part.slice(part.indexOf('>') + 1, part.lastIndexOf('</script>')))
        if (json.inLanguage) json.inLanguage = 'en'
        if (json.url === site) json.url = `${site}en/`
        if (json.description) json.description = tr(json.description) ?? json.description
        return `<script type="application/ld+json">${JSON.stringify(json).replace(/</g, '\\u003c')}</script>`
      }
      // Script externe (adresse relative) : il est un dossier plus haut
      if (/^<script [^>]*\bsrc="/.test(part)) return part.replace(/\bsrc="(?![a-z][a-z0-9+.-]*:|\/)/i, 'src="../')
      if (part.startsWith('<script>')) {
        let js = part
        for (const [fr, en] of Object.entries(S)) js = js.split(fr).join(en)
        return js
      }
      return part
    }
    // Balisage : textes, attributs lus par les lecteurs d'écran et les moteurs, adresses relatives
    let m = part
      .replace(/>([^<]+)</g, (whole, text) => {
        const en = tr(text)
        if (en == null) return whole
        const lead = /^\s*/.exec(text)[0], trail = /\s*$/.exec(text)[0]
        return `>${lead}${escText(en)}${trail}<`
      })
      .replace(/\b(aria-label|title|alt|placeholder|content|data-wa)="([^"]*)"/g, (whole, attr, value) => {
        // content : seules les balises meta décrites dans en.json (description, titres de partage) changent
        const en = tr(value, attr !== 'content')
        return en == null ? whole : `${attr}="${escAttr(en)}"`
      })
    m = m
      .replace(/\b(src|href|poster)="(assets\/|legal\/|socle-telechargements\.js)/g, '$1="../$2')
      .replace(/\bsrcset="([^"]*)"/g, (whole, set) => `srcset="${set.replace(/(^|,\s*)assets\//g, '$1../assets/')}"`)
      .replace(/<html lang="fr"/, '<html lang="en"')
      .replace(/(<link rel="canonical" href=")[^"]*"/, `$1${site}en/"`)
      .replace(/(<meta property="og:url" content=")[^"]*"/, `$1${site}en/"`)
      // Démo et commande en anglais
      .replace(new RegExp(`href="${site.replace(/[.]/g, '\\.')}demo/"`, 'g'), `href="${site}demo/?lang=en"`)
      .replace(/href="(https:\/\/pilotage\.iamtechnology\.store\/replica\/inscription)"/g, 'href="$1?lang=en"')
      // Changement de langue : la page anglaise renvoie vers la française
      .replace(/<a class="([^"]*)" href="en\/" hreflang="en" lang="en"([^>]*)>EN<\/a>/g, '<a class="$1" href="../" hreflang="fr" lang="fr" aria-label="Version française" title="Version française">FR</a>')
      // Tarifs : montants à l'anglaise, et leur équivalent en euros sous le prix en FCFA
      .replace(/<p class="prix-montant">([\s\S]*?)<\/p>/g, (whole, inner) => {
        const n = /([\d][\d\s\u00a0\u202f]*\d|\d)(?=\s*<span>FCFA<\/span>)/.exec(inner)
        if (!n) return whole
        const fcfa = Number(n[1].replace(/\D/g, ''))
        const amount = inner.replace(n[1], fcfa.toLocaleString('en-GB'))
        const eur = Math.round(fcfa / EUR).toLocaleString('en-GB')
        return `<p class="prix-montant">${amount}</p><p class="prix-eur" style="margin:-6px 0 10px;font-size:.85rem;opacity:.75">≈ €${eur} a year</p>`
      })
    return m
  })
  return { html: out.join(''), missing: [...missing] }
}

/** Liens vers chaque langue, posés dans l'en-tête des deux pages */
export const hreflang = (host) => [
  `<link rel="alternate" hreflang="fr" href="https://${host}/">`,
  `<link rel="alternate" hreflang="en" href="https://${host}/en/">`,
  `<link rel="alternate" hreflang="x-default" href="https://${host}/">`,
].join('\n')
