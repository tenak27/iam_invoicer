// Traductions des interfaces (anglais, espagnol) à partir des textes extraits par extract.mjs.
//
//   node tools/langue/traduire.mjs a-faire <dossier-app>
//     → complète en.json / es.json avec la mémoire commune (tools/langue/memoire.json), puis écrit
//       langues/a-traduire.txt : une ligne « n<TAB>texte français » par texte encore sans traduction.
//   node tools/langue/traduire.mjs appliquer <dossier-app>
//     → lit langues/traduit*.txt : une ligne « n<TAB>anglais<TAB>espagnol » (séparateur TAB ou « ‖ » ;
//       même n que a-traduire.txt),
//       vérifie que les parties variables {0}, {1}… sont toutes reprises, puis range les traductions dans
//       en.json / es.json et dans la mémoire commune.
// Dans les fichiers .txt, un retour à la ligne s'écrit \n et une tabulation \t.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const MEMOIRE = join(here, 'memoire.json')
const [cmd, appDir] = process.argv.slice(2)
if (!['a-faire', 'appliquer'].includes(cmd) || !appDir) {
  console.error('Usage : node tools/langue/traduire.mjs a-faire|appliquer <dossier-app>')
  process.exit(1)
}
const dir = join(appDir, 'src/renderer/src/langues')
const readJson = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d)
const writeJson = (p, o) => writeFileSync(p, JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b, 'fr'))), null, 1) + '\n')
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\r?\n/g, '\\n')
const unesc = (s) => s.replace(/\\(\\|t|n)/g, (_, c) => (c === 't' ? '\t' : c === 'n' ? '\n' : '\\'))
const vars = (s) => (s.match(/\{\d+\}/g) || []).sort().join(',')

const textes = readJson(join(dir, 'textes.json'), null)
if (!textes) { console.error(`Pas de ${join(dir, 'textes.json')} : lancer d'abord extract.mjs`); process.exit(1) }
const en = readJson(join(dir, 'en.json'), {})
const es = readJson(join(dir, 'es.json'), {})
const memoire = readJson(MEMOIRE, {})

if (cmd === 'a-faire') {
  let repris = 0
  const reste = []
  for (const fr of textes) {
    if (en[fr] && es[fr]) continue
    const m = memoire[fr]
    if (m) { en[fr] ??= m[0]; es[fr] ??= m[1]; repris++; continue }
    reste.push(fr)
  }
  // Les textes qui ne sont plus dans l'application quittent les dictionnaires
  const garde = new Set(textes)
  for (const d of [en, es]) for (const k of Object.keys(d)) if (!garde.has(k)) delete d[k]
  writeJson(join(dir, 'en.json'), en)
  writeJson(join(dir, 'es.json'), es)
  writeFileSync(join(dir, 'a-traduire.txt'), reste.map((fr, i) => `${i + 1}\t${esc(fr)}`).join('\n') + (reste.length ? '\n' : ''))
  const mots = reste.join(' ').split(/\s+/).filter(Boolean).length
  console.log(`${textes.length} textes ; ${repris} repris de la mémoire ; ${reste.length} à traduire (${mots} mots) → ${join(dir, 'a-traduire.txt')}`)
} else {
  const src = new Map(readFileSync(join(dir, 'a-traduire.txt'), 'utf8').split('\n').filter(Boolean).map((l) => {
    const t = l.indexOf('\t'); return [l.slice(0, t), unesc(l.slice(t + 1))]
  }))
  const parts = readdirSync(dir).filter((f) => /^traduit.*\.txt$/.test(f))
  const lignes = parts.flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n')).filter((l) => l.trim())
  let ok = 0
  const erreurs = []
  for (const l of lignes) {
    const [n, e, s] = l.split(/\t| ‖ /)
    const fr = src.get(n?.trim())
    if (fr === undefined) { erreurs.push(`${n} : numéro inconnu`); continue }
    if (!e || !s) { erreurs.push(`${n} : traduction manquante`); continue }
    const enT = unesc(e.trim()), esT = unesc(s.trim())
    if (vars(enT) !== vars(fr) || vars(esT) !== vars(fr)) { erreurs.push(`${n} : parties variables différentes (${vars(fr)} / ${vars(enT)} / ${vars(esT)})`); continue }
    // Sans espaces de bord : à l'affichage, ceux du texte d'origine sont gardés
    en[fr] = enT
    es[fr] = esT
    memoire[fr] = [en[fr], es[fr]]
    ok++
  }
  writeJson(join(dir, 'en.json'), en)
  writeJson(join(dir, 'es.json'), es)
  writeJson(MEMOIRE, memoire)
  const manque = textes.filter((fr) => !en[fr] || !es[fr]).length
  console.log(`${ok} traductions rangées ; ${manque} textes encore sans traduction ; mémoire : ${Object.keys(memoire).length} textes`)
  if (erreurs.length) { console.log(`${erreurs.length} lignes refusées :`); for (const x of erreurs.slice(0, 50)) console.log('  ' + x) }
}
