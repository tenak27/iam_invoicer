// Relève les textes affichés d'une application IAM (écrans, messages renvoyés par le serveur) pour
// les dictionnaires des langues de l'interface (tools/socle/renderer/langue.ts).
// Usage : node tools/langue/extract.mjs <dossier de l'application> [--print]
// Écrit <application>/src/renderer/src/langues/textes.json : textes français triés, les parties
// variables d'un texte composé (`${n} chantiers`) notées {0}, {1}…
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parse } from '@babel/parser'
import traverseModule from '@babel/traverse'

const traverse = traverseModule.default ?? traverseModule

// Dossiers lus : écrans, puis serveur (messages d'erreur affichés tels quels par l'application)
const DIRS = ['src/renderer/src', 'src/server', 'src/main', 'src/shared']
const SKIP_DIRS = new Set(['langues', 'node_modules', '__tests__', 'public'])
// Données de démonstration (noms, lieux) et descriptions destinées aux programmes qui appellent l'API
const SKIP_FILE = /(^|[\\/])(demo|seed|mcp|agent|catalog)\.(ts|mjs)$/
// Attributs JSX qui ne portent jamais de texte affiché
const NOT_TEXT_ATTR = new Set(['className', 'class', 'style', 'key', 'id', 'href', 'src', 'srcSet', 'type', 'name', 'to', 'role', 'rel',
  'target', 'method', 'action', 'autoComplete', 'inputMode', 'pattern', 'accept', 'htmlFor', 'd', 'fill', 'stroke', 'viewBox', 'xmlns',
  'value', 'defaultValue', 'icon', 'weight', 'variant', 'size', 'tone', 'kind', 'path', 'mode', 'lang', 'dir', 'form', 'capture',
  'transform', 'points', 'strokeLinecap', 'strokeLinejoin', 'textAnchor', 'dominantBaseline', 'fontFamily', 'fontWeight', 'preserveAspectRatio'])
// Fonctions dont les arguments ne s'affichent pas (journal du serveur, requêtes, sélecteurs)
const NOT_TEXT_CALL = /^(console\.\w+|log|debug|logger\.\w+|query|exec|run|prepare|db\.\w+|sql|querySelector(All)?|getElementById|matchMedia|addEventListener|removeEventListener|require|import|createElement|setAttribute|getAttribute|getItem|setItem|removeItem|startsWith|endsWith|includes|split|join|replace|replaceAll|match|test|padStart|padEnd|toLocaleString|Intl\.\w+|new Intl\.\w+)$/

const SQL = /\b(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|FROM|WHERE|JOIN|VALUES|RETURNING|COALESCE|PRIMARY KEY|ON CONFLICT|I?LIKE|AND|OR|NOT NULL|ORDER BY|GROUP BY)\b|\blower\(/
// Tracés SVG, politiques de sécurité du contenu, en-têtes HTTP
const SVG_PATH = /^[MmLlHhVvCcSsQqTtAaZz][MmLlHhVvCcSsQqTtAaZz0-9 .,\-]*$/
const HEADERY = /'self'|'none'|-src\b|^(Bearer|Basic)$|charset=|max-age|filename\*?=/
const MEDIA = /\((hover|pointer|prefers-[a-z-]+|(max|min)-(width|height)|orientation|display-mode)\s*:/
// En-têtes HTTP, sélecteurs, courbes et transformations CSS, requêtes d'exemple, alias SQL, fuseaux, noms de code
const TECH = /^(X-[\w-]+|[A-Z][a-z]+(-[A-Z][a-z]+)+)(:.*)?$|^(Connection|Vary|Mon|Tue|Wed|Thu|Fri|Sat|Sun)$|\[role=|cubic-bezier|translate[XY]?\(|scale\(|^(GET|POST|PUT|PATCH|DELETE|LOCK) |^bytes |^claude mcp |^[A-Z][a-z]+\/[A-Z][a-z_]+$|^[a-z]\.\w+|^[\w-]+\/\d|\s==\s|^[A-Z][a-z]+[A-Z]\w*$|=\(|^(Authorization|transform), /
const CODEY = /=>|var\(|rgba?\(|hsla?\(|\bpx\b|^#[0-9a-f]{3,8}$|^[.#][\w-]+|\\n|<\/?[a-z]+[ >]|[{}]|[\w-]+\s*:\s*[^;]+;\s*([\w-]+\s*:|$)/i
// Typographie française d'un texte composé (« {0} : {1} », « {0} % ») : à traduire même sans mot
const FR_PATTERN = / :( |$)| %|\bFCFA\b|^\(\p{L}[\p{L} ]*\)$/u

/** Le texte ressemble-t-il à une phrase ou à un libellé destiné à quelqu'un ? */
export function looksText(raw) {
  const t = raw.replace(/\{\d+\}/g, '').replace(/\s+/g, ' ').trim()
  if (t.length < 2 || !/\p{L}/u.test(t)) return false
  if (/^(https?:|mailto:|tel:|data:|blob:|wss?:|\/|\.\/|\.\.\/)/.test(t)) return false
  if (SQL.test(t) || CODEY.test(t) || SVG_PATH.test(t) || HEADERY.test(t) || MEDIA.test(t) || TECH.test(t)) return false
  // Identifiants, clés, classes, types MIME, routes d'API : minuscules sans espace
  if (/^[a-z0-9_\-.:/@*+]+$/.test(t)) return false
  // Constantes (FCFA, PDF, CSV) : identiques dans toutes les langues
  if (/^[A-Z0-9_\-.]+$/.test(t)) return false
  // Suites de classes ou de jetons techniques (« btn btn-cta », « row gap-2 »)
  const words = t.split(' ')
  if (words.length > 1 && words.every(w => /^[a-z0-9_\-:/.]+$/.test(w)) && words.some(w => /[-_:/]/.test(w))) return false
  const accent = /[À-ÿŒœ]/.test(t)
  const capitalized = /^[\p{Lu}]/u.test(t) && /\p{Ll}/u.test(t)
  const sentence = words.length > 1 && /\p{Ll}{2,}/u.test(t)
  return accent || capitalized || sentence
}

/** Texte composé ({0}, {1}…) : même règle, ou typographie française. */
export function looksPattern(p) {
  if (looksText(p)) return true
  const t = p.replace(/\{\d+\}/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t || !FR_PATTERN.test(p)) return false
  return !(SQL.test(t) || CODEY.test(t) || HEADERY.test(t) || TECH.test(t) || /^(https?:|\/)/.test(t))
}

/** Texte entre balises JSX : affiché par définition, seuls le code et les nombres seuls sont écartés. */
function looksJsxText(t) {
  if (!/\p{L}/u.test(t) || t.length < 2) return looksText(t)
  return !(CODEY.test(t) || SQL.test(t) || TECH.test(t))
}

const norm = s => s.replace(/\s+/g, ' ').trim()
// Morceaux de texte d'un fragment HTML (« <div class="x">Préparation…</div> »)
const htmlText = s => s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').split(/<[^>]*>/).map(x => x.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'))
const HTML = /<\/?[a-z][^>]*>/i

function files(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    const st = statSync(p)
    if (st.isDirectory()) { if (!SKIP_DIRS.has(f)) files(p, out) }
    else if (/\.(tsx?|mjs|js)$/.test(f) && !/\.(d|test|spec)\.ts$/.test(f) && !(dir.includes('server') && SKIP_FILE.test(p)) && !/[\\/]socle[\\/]langue\.ts$/.test(p)) out.push(p)
  }
  return out
}

function calleeName(node) {
  if (!node) return ''
  if (node.type === 'Identifier') return node.name
  if (node.type === 'MemberExpression' && !node.computed) {
    const o = calleeName(node.object)
    return o ? `${o}.${node.property.name}` : node.property.name
  }
  return ''
}

/** Textes d'un fichier source. */
export function extractSource(code, file = 'x.tsx') {
  const found = new Set()
  let ast
  try {
    ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: true })
  } catch (e) {
    console.warn(`  illisible : ${file} (${e.message})`)
    return found
  }
  const add = s => {
    if (HTML.test(s)) { for (const x of htmlText(s)) { const t = norm(x); if (looksText(t)) found.add(t) } return }
    const t = norm(s); if (looksText(t)) found.add(t)
  }
  const skipped = path => {
    const p = path.parentPath
    if (!p) return false
    if (p.isImportDeclaration() || p.isExportAllDeclaration() || p.isExportNamedDeclaration()) return true
    if (p.isObjectProperty() && p.node.key === path.node && !p.node.computed) return true
    if (p.isObjectMethod() || p.isClassProperty?.() && p.node.key === path.node) return true
    if (p.isTSLiteralType() || p.isTSEnumMember() || p.isTSImportType?.()) return true
    if (p.isMemberExpression() && p.node.property === path.node) return true
    if (p.isBinaryExpression() && ['===', '!==', '==', '!='].includes(p.node.operator)) return true
    if (p.isSwitchCase()) return true
    if (p.isTaggedTemplateExpression?.()) return true
    // run(() => api(…), 'Enregistré.') : message de réussite affiché (à ne pas confondre avec run('SQL'))
    const toast = p.isCallExpression() && calleeName(p.node.callee) === 'run' && path.key > 0 && /Function/.test(p.node.arguments[0]?.type ?? '')
    if (!toast && p.isCallExpression() && NOT_TEXT_CALL.test(calleeName(p.node.callee))) return true
    if (p.isNewExpression() && /^(RegExp|URL|Intl\.\w+|Date)$/.test(calleeName(p.node.callee))) return true
    if (p.isJSXAttribute()) {
      const n = p.node.name.name
      const name = typeof n === 'string' ? n : n?.name
      if (NOT_TEXT_ATTR.has(name) || /^(data-|on[A-Z]|aria-(hidden|controls|describedby|labelledby|current|expanded|live|selected|checked|haspopup|pressed|valuenow|valuemin|valuemax))/.test(name)) return true
    }
    return false
  }
  traverse(ast, {
    JSXText(path) { const t = norm(path.node.value); if (looksJsxText(t)) found.add(t) },
    StringLiteral(path) { if (!skipped(path)) add(path.node.value) },
    // Mots accordés au nombre : plural(n, 'couvert', 'couverts') ou n > 1 ? 'classes' : 'classe'.
    // Un mot seul en minuscules est écarté par looksText ; ici il s'affiche toujours après un nombre.
    CallExpression(path) {
      if (!/^(plural|pluriel)$/.test(calleeName(path.node.callee))) return
      for (const a of path.node.arguments) if (a.type === 'StringLiteral' && /^\p{L}[\p{L}'’\- ]+$/u.test(a.value.trim())) found.add(norm(a.value))
    },
    ConditionalExpression(path) {
      const { test, consequent: c, alternate: a } = path.node
      if (test.type !== 'BinaryExpression' || !['>', '>=', '===', '!==', '<', '<='].includes(test.operator)) return
      if (![test.left, test.right].some(x => x.type === 'NumericLiteral' && x.value <= 2)) return
      if (c.type !== 'StringLiteral' || a.type !== 'StringLiteral') return
      // Seulement une paire singulier/pluriel (classe/classes, journal/journaux) ou des mots accentués :
      // pas les noms de classes ni les états (« good » : « bad », « text-warn »)
      const [x, y] = [c.value.trim(), a.value.trim()]
      const pair = (u, v) => v === u + 's' || v === u + 'x' || (u.endsWith('al') && v === u.slice(0, -2) + 'aux')
      if (!/^\p{L}[\p{L}'’ ]{2,}$/u.test(x) || !/^\p{L}[\p{L}'’ ]{2,}$/u.test(y)) return
      if (pair(x, y) || pair(y, x) || (/[À-ÿŒœ]/.test(x) && /[À-ÿŒœ]/.test(y))) { found.add(norm(x)); found.add(norm(y)) }
    },
    // Texte collé à des valeurs : 'Avancement ' + p + ' %' → « Avancement {0} % »
    BinaryExpression(path) {
      if (path.node.operator !== '+' || (path.parentPath.isBinaryExpression() && path.parent.operator === '+')) return
      if (skipped(path)) return
      const parts = []
      const walk = n => {
        if (n.type === 'BinaryExpression' && n.operator === '+') { walk(n.left); walk(n.right) }
        else if (n.type === 'StringLiteral') parts.push({ s: n.value })
        else if (n.type === 'TemplateLiteral') n.quasis.forEach((q, i) => { parts.push({ s: q.value.cooked ?? q.value.raw }); if (i < n.quasis.length - 1) parts.push({ v: true }) })
        else parts.push({ v: true })
      }
      walk(path.node)
      if (!parts.some(x => x.v) || !parts.some(x => x.s && /\p{L}/u.test(x.s))) return
      let k = 0
      const pattern = norm(parts.map(x => (x.v ? `{${k++}}` : x.s)).join(''))
      if (!HTML.test(pattern) && looksPattern(pattern)) found.add(pattern)
    },
    TemplateLiteral(path) {
      if (skipped(path)) return
      // Attribut ou expression JSX dont le contenu est un gabarit : même règle
      const { quasis } = path.node
      let pattern = ''
      quasis.forEach((q, i) => { pattern += q.value.cooked ?? q.value.raw; if (i < quasis.length - 1) pattern += `{${i}}` })
      if (quasis.length === 1 || HTML.test(pattern)) add(pattern)
      else if (looksPattern(norm(pattern))) found.add(norm(pattern))
    }
  })
  return found
}

/** Textes d'une application (dossier racine). */
export function extractApp(appDir) {
  const all = new Set()
  for (const d of DIRS) for (const f of files(join(appDir, d))) for (const t of extractSource(readFileSync(f, 'utf8'), relative(appDir, f))) all.add(t)
  // Page d'accueil de l'application (écran de chargement affiché avant les écrans)
  const index = join(appDir, 'src/renderer/index.html')
  if (existsSync(index)) {
    const body = readFileSync(index, 'utf8').replace(/<head>[\s\S]*?<\/head>/i, ' ')
    const attrs = [...body.matchAll(/\b(?:aria-label|title|alt|placeholder)="([^"]+)"/g)].map(m => m[1])
    for (const x of [...htmlText(body), ...attrs]) { const t = norm(x); if (looksText(t)) all.add(t) }
  }
  // Textes de la base commune (tools/langue/ajouts.txt), gardés si le code de l'application les contient
  const communs = readFileSync(new URL('./ajouts.txt', import.meta.url), 'utf8').split('\n').map(norm).filter(l => l && !l.startsWith('#'))
  const sources = DIRS.flatMap(d => files(join(appDir, d))).map(f => readFileSync(f, 'utf8'))
  for (const t of communs) if (sources.some(s => s.includes(t))) all.add(t)
  // Textes ajoutés à la main (relevés à l'écran, mots seuls que l'extraction ne peut pas distinguer d'un identifiant)
  const ajouts = join(appDir, 'src/renderer/src/langues/ajouts.txt')
  if (existsSync(ajouts)) for (const l of readFileSync(ajouts, 'utf8').split('\n')) { const t = norm(l); if (t && !t.startsWith('#')) all.add(t) }
  return [...all].sort((a, b) => a.localeCompare(b, 'fr'))
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))) {
  const appDir = resolve(process.argv[2] ?? '.')
  const textes = extractApp(appDir)
  if (process.argv.includes('--print')) console.log(textes.join('\n'))
  const out = join(appDir, 'src/renderer/src/langues')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'textes.json'), JSON.stringify(textes, null, 1) + '\n')
  console.log(`${textes.length} textes → ${relative(process.cwd(), join(out, 'textes.json'))}`)
}
