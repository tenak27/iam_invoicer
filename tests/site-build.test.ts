import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

// Le site d'un logiciel est construit ici (tools/site/build-entreprise.mjs) puis recopié tel quel dans le
// dépôt du logiciel, qui le sert : le dossier construit doit donc se suffire à lui-même. Un fichier demandé
// par la page et absent du dossier disparaît du site à la première recopie (c'est arrivé au script des liens
// de téléchargement, resté introuvable en ligne sans que rien ne le signale).
const out = join(process.cwd(), 'out', 'site-btp')

/** Fichiers du site demandés par la page : ni adresse externe, ni ancre, ni route servie par le serveur. */
function localFiles(html: string): string[] {
  const served = /^(?:[a-z][a-z0-9+.-]*:|#|\/app\/|\/telechargements\/|\/api\/)/i
  const paths = [...html.matchAll(/\b(?:src|href|poster)="([^"]+)"/g)]
    .map((m) => m[1].split(/[?#]/)[0])
    .filter((p) => p && !served.test(p))
    .map((p) => p.replace(/^\//, ''))
  return [...new Set(paths)]
}

describe('site construit d’un logiciel', () => {
  beforeAll(() => {
    execFileSync(process.execPath, ['tools/site/build-entreprise.mjs', 'btp'], { cwd: process.cwd(), stdio: 'pipe' })
  }, 120_000)

  it('contient chaque fichier local que sa page d’accueil demande', () => {
    const files = localFiles(readFileSync(join(out, 'index.html'), 'utf8'))
    // La page demande bien des fichiers du site (images, script des téléchargements, pages légales)
    expect(files).toContain('socle-telechargements.js')
    expect(files.length).toBeGreaterThan(10)
    expect(files.filter((f) => !existsSync(join(out, f)))).toEqual([])
  })

  it('contient chaque fichier local que sa page 404 demande', () => {
    const files = localFiles(readFileSync(join(out, '404.html'), 'utf8'))
    expect(files.filter((f) => !existsSync(join(out, f)))).toEqual([])
  })
})

// Les images sont servies avec un cache d'un an : leur adresse doit changer avec leur contenu. Un repère de
// version (?v=__VERSION__) ne change qu'à la sortie d'une version : la galerie d'INVOICER, refaite en 0.15.0,
// restait l'ancienne chez tout visiteur déjà venu.
describe('adresses des images du site d’IAM INVOICER', () => {
  it('ne portent pas de repère de version écrit dans le modèle (l’empreinte du contenu est posée à la construction)', () => {
    const template = readFileSync(join(process.cwd(), 'site', 'index.html'), 'utf8')
    expect(template.match(/assets\/[^"]+\?v=__VERSION__/g) ?? []).toEqual([])
  })
})

// Le numéro de version de ce dépôt est celui d'IAM INVOICER : un site de logiciel qui le reçoit propose des
// installateurs qui n'existent pas (c'est arrivé au site d'IAM RESTO : « IAM-RESTO-Setup-0.15.0.exe », en 404).
describe('liens de téléchargement d’un site de logiciel', () => {
  const resto = join(process.cwd(), 'out', 'site-resto')
  beforeAll(() => {
    execFileSync(process.execPath, ['tools/site/build-entreprise.mjs', 'resto'], { cwd: process.cwd(), stdio: 'pipe' })
  }, 120_000)

  it('ne portent jamais la version d’IAM INVOICER', () => {
    const { version } = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
    const links = [...readFileSync(join(resto, 'index.html'), 'utf8').matchAll(/href="(\/telechargements\/[^"]+)"/g)].map((m) => m[1])
    expect(links.length).toBeGreaterThan(0)
    expect(links.filter((l) => l.includes(version))).toEqual([])
  })
})

// IAM REPLICA s'installe chez le client (NAS, serveur) : son site n'a pas de serveur de logiciel derrière lui.
// C'est une page statique, qui doit porter sa propre politique de contenu (avec l'empreinte de chacun de ses
// scripts intégrés, sinon le navigateur les bloque) et ne jamais proposer d'« ouvrir l'application » hébergée.
describe('site d’IAM REPLICA', () => {
  const replica = join(process.cwd(), 'out', 'site-replica')
  let html = ''
  beforeAll(() => {
    execFileSync(process.execPath, ['tools/site/build-entreprise.mjs', 'replica'], { cwd: process.cwd(), stdio: 'pipe' })
    html = readFileSync(join(replica, 'index.html'), 'utf8')
  }, 120_000)

  it('contient chaque fichier local que sa page d’accueil demande', () => {
    const files = localFiles(html)
    expect(files.length).toBeGreaterThan(10)
    expect(files.filter((f) => !existsSync(join(replica, f)))).toEqual([])
  })

  it('autorise chacun de ses scripts intégrés dans sa politique de contenu', () => {
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? ''
    expect(csp).toContain("default-src 'self'")
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`)
    expect(scripts.length).toBeGreaterThan(0)
    expect(scripts.filter((h) => !csp.includes(h))).toEqual([])
  })

  it('ne promet pas d’essai gratuit : la licence se paie depuis la console', () => {
    // texte lu par le visiteur : sans les styles et les scripts communs (leurs commentaires ne s'affichent pas)
    const text = html.replace(/<(style|script)\b[\s\S]*?<\/\1>/g, '')
    expect(text).not.toMatch(/\bessai/i)
    expect(text).toContain('payée par carte bancaire')
  })

  it('figure dans la gamme sans lien vers une application hébergée', () => {
    expect(html).toContain('<b>IAM REPLICA</b>')
    expect(html).not.toMatch(/aria-label="Ouvrir l’application IAM REPLICA"/)
  })
})

describe('site d’IAM REPLICA en anglais (/en/)', () => {
  const replica = join(process.cwd(), 'out', 'site-replica')
  let fr = ''
  let en = ''
  beforeAll(() => {
    if (!existsSync(join(replica, 'en', 'index.html'))) execFileSync(process.execPath, ['tools/site/build-entreprise.mjs', 'replica'], { cwd: process.cwd(), stdio: 'pipe' })
    fr = readFileSync(join(replica, 'index.html'), 'utf8')
    en = readFileSync(join(replica, 'en', 'index.html'), 'utf8')
  }, 120_000)

  it('contient chaque fichier local que la page anglaise demande (adresses relatives au dossier en/)', () => {
    const files = [...new Set([...en.matchAll(/\b(?:src|href|poster)="([^"]+)"/g)].map((m) => m[1].split(/[?#]/)[0]))]
      .filter((p) => p && !/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(p))
    expect(files.length).toBeGreaterThan(10)
    expect(files.filter((f) => !existsSync(f.startsWith('/') ? join(replica, f) : join(replica, 'en', f)))).toEqual([])
  })

  it('autorise chacun de ses scripts intégrés dans sa politique de contenu', () => {
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(en)?.[1] ?? ''
    const scripts = [...en.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`)
    expect(scripts.length).toBeGreaterThan(0)
    expect(scripts.filter((h) => !csp.includes(h))).toEqual([])
  })

  it('est annoncée par les deux pages, chacune avec un lien vers l’autre langue', () => {
    expect(en).toMatch(/<html lang="en"/)
    expect(en).toContain('<link rel="canonical" href="https://replica.iamtechnology.store/en/">')
    for (const page of [fr, en]) {
      expect(page).toContain('<link rel="alternate" hreflang="en" href="https://replica.iamtechnology.store/en/">')
      expect(page).toContain('<link rel="alternate" hreflang="fr" href="https://replica.iamtechnology.store/">')
    }
    expect(fr).toContain('href="en/" hreflang="en"')
    expect(en).toContain('href="../" hreflang="fr"')
    expect(readFileSync(join(replica, 'sitemap.txt'), 'utf8')).toContain('https://replica.iamtechnology.store/en/')
  })

  it('traduit chaque texte de la page française (site-replica/en.json)', async () => {
    const { englishPage } = await import('../tools/site/replica-en.mjs')
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'site-replica', 'en.json'), 'utf8'))
    expect(englishPage(fr, { host: 'replica.iamtechnology.store', dict }).missing).toEqual([])
  })

  it('garde les prix en FCFA avec leur équivalent en euros, sans promettre d’essai', () => {
    const text = en.replace(/<(style|script)\b[\s\S]*?<\/\1>/g, '')
    expect(text).toContain('250,000 <span>FCFA</span>')
    expect(text).toContain('≈ €381 a year')
    expect(text).not.toMatch(/\btrial\b/i)
    expect(text).toContain('paid by bank card')
    expect(en).toContain('https://replica.iamtechnology.store/demo/?lang=en')
  })
})
