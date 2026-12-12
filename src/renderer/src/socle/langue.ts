// Langues de l'interface : français (langue d'écriture des écrans) et anglais.
//
// Les écrans sont écrits en français. Ce module traduit l'affichage en place, à partir du dictionnaire de
// l'application (src/renderer/src/langues/en.json : texte français → traduction anglaise ; {0}, {1}…
// pour les parties variables d'un texte composé). Il traduit les textes, les attributs title, placeholder,
// aria-label et alt, le titre de la page, et affiche les dates dans la langue choisie. Ce que l'on saisit
// (champs, zones de texte, zones éditables) n'est jamais touché, ni ce qui porte translate="no".
//
// À importer EN PREMIER dans main.tsx : les dates se règlent à l'import, avant que les écrans créent
// leurs formats de date. Puis attendre startLangue(…) avant le premier affichage.
// Choix : ?lang=en dans l'adresse, puis le choix enregistré ; sans choix, français.

export type Langue = 'fr' | 'en'
export type Dictionnaire = Record<string, string>
export const LANGUES: { code: Langue; nom: string }[] = [
  { code: 'fr', nom: 'Français' },
  { code: 'en', nom: 'English' }
]
const KEY = 'iam.langue'
const LOCALE: Record<Langue, string> = { fr: 'fr-FR', en: 'en-GB' }
const isLangue = (v: unknown): v is Langue => v === 'fr' || v === 'en'

function choisie(): Langue {
  try {
    const hashQuery = location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?') + 1) : ''
    const asked = new URLSearchParams(location.search).get('lang') ?? new URLSearchParams(hashQuery).get('lang')
    if (isLangue(asked)) { localStorage.setItem(KEY, asked); return asked }
    const saved = localStorage.getItem(KEY)
    if (isLangue(saved)) return saved
  } catch { /* stockage indisponible : français */ }
  return 'fr'
}

const current: Langue = typeof window === 'undefined' ? 'fr' : choisie()
export const langue = (): Langue => current
export const locale = (): string => LOCALE[current]

/** Change de langue : enregistrée sur l'appareil, puis la page est rechargée dans la nouvelle langue. */
export function setLangue(l: Langue): void {
  try { localStorage.setItem(KEY, l) } catch { /* rien */ }
  location.reload()
}

// ── Dates dans la langue choisie ────────────────────────────────────────────────────────────────────
// Les écrans demandent « fr-FR » : la demande est redirigée vers la langue choisie (dates seulement ;
// les nombres gardent l'écriture française, que certains écrans relisent).
function patchDates(target: string): void {
  const swap = (l?: string | string[]) => {
    if (l === undefined) return target
    const list = Array.isArray(l) ? l : [l]
    return list.some(x => /^fr\b/i.test(String(x))) ? target : l
  }
  const DTF = Intl.DateTimeFormat
  const Patched = function (this: unknown, l?: string | string[], o?: Intl.DateTimeFormatOptions) { return new DTF(swap(l), o) } as unknown as typeof Intl.DateTimeFormat
  Object.defineProperty(Patched, 'prototype', { value: DTF.prototype })
  Object.defineProperty(Patched, 'supportedLocalesOf', { value: DTF.supportedLocalesOf.bind(DTF) })
  ;(Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = Patched
  if (typeof Intl.RelativeTimeFormat === 'function') {
    const RTF = Intl.RelativeTimeFormat
    const PatchedR = function (this: unknown, l?: string | string[], o?: Intl.RelativeTimeFormatOptions) { return new RTF(swap(l), o) } as unknown as typeof Intl.RelativeTimeFormat
    Object.defineProperty(PatchedR, 'prototype', { value: RTF.prototype })
    Object.defineProperty(PatchedR, 'supportedLocalesOf', { value: RTF.supportedLocalesOf.bind(RTF) })
    ;(Intl as { RelativeTimeFormat: typeof Intl.RelativeTimeFormat }).RelativeTimeFormat = PatchedR
  }
  for (const m of ['toLocaleDateString', 'toLocaleTimeString', 'toLocaleString'] as const) {
    const orig = Date.prototype[m]
    Date.prototype[m] = function (this: Date, l?: string | string[], o?: Intl.DateTimeFormatOptions) { return orig.call(this, swap(l), o) }
  }
}
if (current !== 'fr') {
  patchDates(LOCALE[current])
  document.documentElement.lang = current
}

// ── Dictionnaire ────────────────────────────────────────────────────────────────────────────────────
const exact = new Map<string, string>()
type Motif = { re: RegExp; order: number[]; to: string; anchor: string; lits: string[] }
let motifs: Motif[] = []
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

// Base commune à toutes les applications, après le dictionnaire de l'application (qui l'emporte) :
// mois et jours écrits par le code, mots de la base commune, découpages génériques dont les morceaux
// sont traduits à leur tour (« décembre 2026 (acompte) », « 443 (Web sécurisé) », « A · B »).
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function baseEn(): Dictionnaire {
  const d: Dictionnaire = {
    graphique: 'chart', Graphique: 'Chart', utilisateur: 'user', utilisateurs: 'users',
    Visiteur: 'Visitor', 'Visiteur Démo': 'Demo visitor', vous: 'you', '(vous)': '(you)', 'par {0}': 'by {0}',
    "aujourd'hui": 'today', "Aujourd'hui": 'Today', hier: 'yesterday', Hier: 'Yesterday', demain: 'tomorrow', Demain: 'Tomorrow',
    '{0} ({1})': '{0} ({1})', '{0} : {1}': '{0}: {1}'
  }
  MOIS.forEach((m, i) => {
    const M = MONTHS[i]
    for (const f of [m, cap(m)]) Object.assign(d, { [f]: M, [`${f} {0}`]: `${M} {0}`, [`{0} ${f} {1}`]: `{0} ${M} {1}`, [`{0} ${f}`]: `{0} ${M}` })
    const c = MOIS_COURTS[i], C = M.slice(0, 3)
    if (c !== m) for (const f of [c, cap(c)]) Object.assign(d, { [f]: C, [`${f} {0}`]: `${C} {0}`, [`{0} ${f} {1}`]: `{0} ${C} {1}`, [`{0} ${f}`]: `{0} ${C}` })
  })
  JOURS.forEach((j, i) => { for (const f of [j, cap(j)]) Object.assign(d, { [f]: DAYS[i], [`${f} {0}`]: `${DAYS[i]} {0}` }) })
  return d
}

function motifsOf(d: Dictionnaire): Motif[] {
  const list: Motif[] = []
  for (const [k, v] of Object.entries(d)) {
    if (!v) continue
    const key = squash(k)
    if (!/\{\d+\}/.test(key)) { exact.set(key, v); continue }
    const parts = key.split(/(\{\d+\})/)
    const order: number[] = []
    const re = parts.map(p => { const m = /^\{(\d+)\}$/.exec(p); if (m) { order.push(Number(m[1])); return '([\\s\\S]*?)' } return escapeRe(p) }).join('')
    const anchor = parts.filter(p => !/^\{\d+\}$/.test(p)).sort((a, b) => b.length - a.length)[0] ?? ''
    const lits = anchor.trim().length >= 3 ? [anchor.trim()] : []
    list.push({ re: new RegExp(`^${re}$`), order, to: v, anchor, lits })
  }
  // Les motifs les plus longs d'abord : ils sont plus précis
  return list.sort((a, b) => b.anchor.length - a.anchor.length)
}

/** Charge un dictionnaire : la base commune d'abord, puis celui de l'application qui la remplace. */
export function compile(d: Dictionnaire): void {
  exact.clear()
  const base = motifsOf(baseEn())
  motifs = [...motifsOf(d), ...base]
}

const manque = new Set<string>()
const noter = typeof localStorage !== 'undefined' && (() => { try { return localStorage.getItem('iam.langue.manque') === '1' } catch { return false } })()

// Une partie variable qui déborde sur le texte voisin (liste « A (1/2 occupés), B (2/2 occupés) » prise pour
// un seul texte) a des parenthèses déséquilibrées ou contient le plus long texte fixe du motif : la correspondance
// est écartée.
function balanced(v: string): boolean {
  let n = 0
  for (const ch of v) { if (ch === '(') n++; else if (ch === ')' && --n < 0) return false }
  return n === 0
}

// Texte (sans espaces de bord) → traduction ; les parties variables d'un texte composé sont traduites à leur
// tour (« {0} : {1} » avec « Entretien dans 22 h »), sur deux niveaux au plus.
function lookup(core: string, depth: number): string | undefined {
  const e = exact.get(core)
  if (e !== undefined || depth > 2) return e
  for (const m of motifs) {
    if (m.anchor && !core.includes(m.anchor)) continue
    const hit = m.re.exec(core)
    if (!hit || !hit.slice(1).every(v => balanced(v) && !m.lits.some(l => v.includes(l)))) continue
    return m.to.replace(/\{(\d+)\}/g, (_, i) => {
      const v = hit[m.order.indexOf(Number(i)) + 1] ?? ''
      const c = squash(v)
      if (!c || !/\p{L}/u.test(c)) return v
      const t = lookup(c, depth + 1)
      return t === undefined ? v : v.replace(c, t)
    })
  }
  // Puce en tête (« · 2 groupes d’options ») : la suite est traduite
  const puce = /^([·•—–]\s+)(\p{L}[\s\S]*|\d[\s\S]*)$/u.exec(core)
  if (puce) {
    const t = lookup(puce[2], depth + 1)
    if (t !== undefined) return puce[1] + t
  }
  // Listes (« A, B, C », « A · B ») : chaque élément est traduit à plat, quelle que soit la longueur
  for (const sep of [' · ', ', ', ' — ', ' / ']) {
    if (!core.includes(sep)) continue
    let changed = false
    const out = core.split(sep).map(p => {
      const t = /\p{L}/u.test(p) ? lookup(p, depth + 1) : undefined
      if (t === undefined) return p
      changed = true
      return t
    })
    if (changed) return out.join(sep)
  }
  // « 2 couverts », « 1 000 paquets/s » : le nombre reste, le texte qui le suit est traduit
  const num = /^([-+−]?\d[\d\s  .,]*?)(\s+)(\p{L}[\s\S]*)$/u.exec(core)
  if (num) {
    const t = lookup(num[3], depth + 1)
    if (t !== undefined) return num[1] + num[2] + t
  }
  return undefined
}

/** Traduction anglaise d'un texte, quelle que soit la langue choisie (contrôles et tests). */
export const traduction = (s: string): string | undefined => lookup(squash(s), 0)

/** Traduction d'un texte français (le texte tel quel s'il n'est pas au dictionnaire). */
export function traduire(s: string): string {
  if (current === 'fr' || !s || !/\p{L}/u.test(s)) return s
  const core = squash(s)
  const t = lookup(core, 0)
  if (t === undefined) {
    if (noter && core.length > 1) manque.add(core)
    return s
  }
  const lead = /^\s*/.exec(s)![0]
  const trail = /\s*$/.exec(s)![0]
  return lead + t + trail
}

// ── Traduction de l'affichage ──────────────────────────────────────────────────────────────────────
const ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'aria-placeholder', 'aria-roledescription']
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT', 'svg:style'])
const textDone = new WeakMap<Node, string>()
const attrDone = new WeakMap<Element, Record<string, string>>()

function untouchable(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    if (SKIP_TAGS.has(e.nodeName)) return true
    if (e.getAttribute('translate') === 'no' || e.classList.contains('notranslate')) return true
    if ((e as HTMLElement).isContentEditable) return true
  }
  return false
}

function doText(n: Node): void {
  const v = n.nodeValue
  if (!v || textDone.get(n) === v || !/\p{L}/u.test(v)) return
  if (untouchable(n.parentElement)) return
  const t = traduire(v)
  if (t !== v) { textDone.set(n, t); n.nodeValue = t }
}

function doAttrs(el: Element): void {
  let mine = attrDone.get(el)
  for (const a of ATTRS) {
    const v = el.getAttribute(a)
    if (!v || mine?.[a] === v) continue
    const t = traduire(v)
    if (t !== v) {
      if (!mine) { mine = {}; attrDone.set(el, mine) }
      mine[a] = t
      el.setAttribute(a, t)
    }
  }
}

function walk(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) { doText(root); return }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return
  if (root.nodeType === Node.ELEMENT_NODE) {
    if (untouchable(root as Element)) return
    doAttrs(root as Element)
  }
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.nodeType === Node.ELEMENT_NODE && SKIP_TAGS.has(n.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  })
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) doText(n)
    else doAttrs(n as Element)
  }
}

let started = false
/**
 * Charge le dictionnaire de la langue choisie et traduit l'affichage, maintenant et à chaque changement.
 * Sans effet en français. À attendre avant le premier affichage (pas de clignotement en français).
 */
export async function startLangue(load: Partial<Record<Exclude<Langue, 'fr'>, () => Promise<{ default: Dictionnaire } | Dictionnaire>>>): Promise<void> {
  if (current === 'fr' || started || typeof document === 'undefined') return
  started = true
  try {
    const mod = await load[current]?.()
    if (!mod) return
    compile(('default' in mod && typeof mod.default === 'object' ? mod.default : mod) as Dictionnaire)
  } catch (e) {
    console.warn('Dictionnaire de langue indisponible :', e)
    return
  }
  walk(document.documentElement)
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'characterData') doText(m.target)
      else if (m.type === 'attributes') { if (m.target.nodeType === Node.ELEMENT_NODE && !untouchable(m.target as Element)) doAttrs(m.target as Element) }
      else m.addedNodes.forEach(walk)
    }
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS })
  // Contrôle des traductions : localStorage['iam.langue.manque'] = '1', puis window.__langueManque()
  ;(window as unknown as { __langueManque: () => string[] }).__langueManque = () => [...manque].sort()
}
