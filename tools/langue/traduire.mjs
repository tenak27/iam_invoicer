// Traductions anglaises des interfaces, à partir des textes extraits par extract.mjs.
//
//   node tools/langue/traduire.mjs a-faire <dossier-app>
//     → complète en.json avec la mémoire commune (tools/langue/memoire.json), retire les textes qui ne
//       sont plus dans l'application, puis écrit langues/a-traduire.txt : « n<TAB>texte français » par
//       texte encore sans traduction.
//   node tools/langue/traduire.mjs appliquer <dossier-app>
//     → lit langues/traduit*.txt : « n ‖ anglais » (ou n<TAB>anglais ; même n que a-traduire.txt), vérifie
//       que les parties variables {0}, {1}… sont toutes reprises, range dans en.json et dans la mémoire.
//   node tools/langue/traduire.mjs lots <dossier> <taille> <dossier-app>…
//     → textes sans traduction de plusieurs applications, sans doublon, en lots « lot-NN-<app>.txt »
//       (n<TAB>texte), à traduire dans « lot-NN-<app>.en.txt » (n ‖ anglais).
//   node tools/langue/traduire.mjs verifier <lot-NN-app.txt>
//     → contrôle un lot traduit sans rien enregistrer (numéros, parties variables, lignes manquantes).
//   node tools/langue/traduire.mjs appliquer-lots <dossier>
//     → range les lots traduits dans la mémoire (puis « a-faire » sur chaque application remplit en.json).
// Dans les fichiers .txt, un retour à la ligne s'écrit \n et une tabulation \t.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const MEMOIRE = join(here, 'memoire.json')
const [cmd, ...args] = process.argv.slice(2)
const USAGE = 'Usage : node tools/langue/traduire.mjs a-faire|appliquer <dossier-app> | lots <dossier> <taille> <app>… | appliquer-lots <dossier>'
if (!['a-faire', 'appliquer', 'lots', 'verifier', 'appliquer-lots'].includes(cmd) || !args[0]) { console.error(USAGE); process.exit(1) }

const readJson = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d)
const writeJson = (p, o) => writeFileSync(p, JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b, 'fr'))), null, 1) + '\n')
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\r?\n/g, '\\n')
const unesc = (s) => s.replace(/\\(\\|t|n)/g, (_, c) => (c === 't' ? '\t' : c === 'n' ? '\n' : '\\'))
const vars = (s) => (s.match(/\{\d+\}/g) || []).sort().join(',')
const mots = (list) => list.join(' ').split(/\s+/).filter(Boolean).length
// Mémoire : texte français → anglais (l'ancienne forme [anglais, espagnol] est relue)
const memoire = Object.fromEntries(Object.entries(readJson(MEMOIRE, {})).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]))
const langDir = (app) => join(app, 'src/renderer/src/langues')
const readList = (p) => new Map(readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => { const t = l.indexOf('\t'); return [l.slice(0, t).trim(), unesc(l.slice(t + 1))] }))

/** Lignes « n ‖ anglais » d'un ou plusieurs fichiers, vérifiées contre la liste française. */
function lire(src, fichiers, onOk) {
  let ok = 0
  const erreurs = []
  for (const l of fichiers.flatMap((f) => readFileSync(f, 'utf8').split('\n')).filter((x) => x.trim())) {
    const [n, e] = l.split(/\t| ‖ /)
    const fr = src.get(n?.trim())
    if (fr === undefined) { erreurs.push(`${n} : numéro inconnu`); continue }
    if (!e || !e.trim()) { erreurs.push(`${n} : traduction manquante`); continue }
    const enT = unesc(e.trim())
    if (vars(enT) !== vars(fr)) { erreurs.push(`${n} : parties variables différentes (${vars(fr)} / ${vars(enT)})`); continue }
    onOk(fr, enT)
    ok++
  }
  return { ok, erreurs }
}
const rapport = ({ erreurs }) => { if (erreurs.length) { console.log(`${erreurs.length} lignes refusées :`); for (const x of erreurs.slice(0, 50)) console.log('  ' + x) } }

if (cmd === 'a-faire' || cmd === 'appliquer') {
  const dir = langDir(args[0])
  const textes = readJson(join(dir, 'textes.json'), null)
  if (!textes) { console.error(`Pas de ${join(dir, 'textes.json')} : lancer d'abord extract.mjs`); process.exit(1) }
  const en = readJson(join(dir, 'en.json'), {})
  if (cmd === 'a-faire') {
    let repris = 0
    const reste = []
    for (const fr of textes) {
      if (en[fr]) continue
      if (memoire[fr]) { en[fr] = memoire[fr]; repris++ } else reste.push(fr)
    }
    const garde = new Set(textes)
    for (const k of Object.keys(en)) if (!garde.has(k)) delete en[k]
    writeJson(join(dir, 'en.json'), en)
    writeFileSync(join(dir, 'a-traduire.txt'), reste.map((fr, i) => `${i + 1}\t${esc(fr)}`).join('\n') + (reste.length ? '\n' : ''))
    console.log(`${textes.length} textes ; ${repris} repris de la mémoire ; ${reste.length} à traduire (${mots(reste)} mots)`)
  } else {
    const fichiers = readdirSync(dir).filter((f) => /^traduit.*\.txt$/.test(f)).map((f) => join(dir, f))
    const r = lire(readList(join(dir, 'a-traduire.txt')), fichiers, (fr, t) => { en[fr] = t; memoire[fr] = t })
    writeJson(join(dir, 'en.json'), en)
    writeJson(MEMOIRE, memoire)
    console.log(`${r.ok} traductions rangées ; ${textes.filter((fr) => !en[fr]).length} textes encore sans traduction ; mémoire : ${Object.keys(memoire).length} textes`)
    rapport(r)
  }
} else if (cmd === 'lots') {
  const [out, taille, ...apps] = args
  const max = Number(taille) || 1500
  mkdirSync(out, { recursive: true })
  const vu = new Set(Object.keys(memoire))
  let n = 0
  for (const app of apps) {
    const textes = readJson(join(langDir(app), 'textes.json'), null)
    if (!textes) { console.log(`${basename(app)} : pas de textes.json (lancer extract.mjs)`); continue }
    const neufs = textes.filter((t) => !vu.has(t))
    neufs.forEach((t) => vu.add(t))
    for (let i = 0; i < neufs.length; i += max) {
      const part = neufs.slice(i, i + max)
      const f = join(out, `lot-${String(++n).padStart(2, '0')}-${basename(app)}.txt`)
      writeFileSync(f, part.map((fr, k) => `${k + 1}\t${esc(fr)}`).join('\n') + '\n')
      console.log(`${basename(f)} : ${part.length} textes, ${mots(part)} mots`)
    }
  }
} else if (cmd === 'verifier') {
  const src = readList(args[0])
  const fait = args[0].replace(/\.txt$/, '.en.txt')
  if (!existsSync(fait)) { console.log(`Pas de ${fait}`); process.exit(1) }
  const vus = new Set()
  const r = lire(src, [fait], (fr) => vus.add(fr))
  const manquants = [...src].filter(([, fr]) => !vus.has(fr)).map(([n]) => n)
  console.log(`${r.ok}/${src.size} lignes valides ; ${manquants.length} numéros sans traduction valide${manquants.length ? ' : ' + manquants.slice(0, 40).join(', ') : ''}`)
  rapport(r)
  process.exit(manquants.length || r.erreurs.length ? 2 : 0)
} else {
  const dir = args[0]
  let total = 0
  for (const f of readdirSync(dir).filter((x) => /^lot-\d+-.+(?<!\.en)\.txt$/.test(x)).sort()) {
    const fait = join(dir, f.replace(/\.txt$/, '.en.txt'))
    if (!existsSync(fait)) { console.log(`${f} : pas encore traduit`); continue }
    const src = readList(join(dir, f))
    const r = lire(src, [fait], (fr, t) => { memoire[fr] = t })
    total += r.ok
    console.log(`${f} : ${r.ok}/${src.size} rangées`)
    rapport(r)
  }
  writeJson(MEMOIRE, memoire)
  console.log(`${total} traductions rangées ; mémoire : ${Object.keys(memoire).length} textes`)
}
