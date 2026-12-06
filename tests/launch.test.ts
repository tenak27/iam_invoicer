import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { applyLaunch, defaultPalette, LAUNCH_VERSION, launchLogo, withLaunch } from '../tools/socle/launch.mjs'

// Écran de lancement des applications (base commune) : page d'entrée, feuille, thème posé d'avance.

const PUBLIC = join(__dirname, '../tools/socle/renderer/public/socle')
const CSS = readFileSync(join(PUBLIC, 'launch.css'), 'utf8')
const BOOT = readFileSync(join(PUBLIC, 'theme-boot.js'), 'utf8')

const PAGE = [
  '<!doctype html>',
  '<html lang="fr">',
  '  <head>',
  '    <meta charset="UTF-8" />',
  '    <title>IAM ESSAI</title>',
  '  </head>',
  '  <body>',
  '    <div id="root"></div>',
  '    <script type="module" src="/src/main.tsx"></script>',
  '  </body>',
  '</html>',
  ''
].join('\n')

describe('Écran de lancement : page d’entrée', () => {
  it('charge le thème et la feuille dans l’en-tête, et pose le lancement juste après #root', () => {
    const out = withLaunch(PAGE, { logo: 'logo.svg', palette: 'ciel' })
    expect(out).toContain(`<script src="/socle/theme-boot.js?v=${LAUNCH_VERSION}" data-palette="ciel"></script>`)
    expect(out).toContain(`<link rel="stylesheet" href="/socle/launch.css?v=${LAUNCH_VERSION}" />`)
    expect(out).toContain('<img src="./logo.svg" width="76" height="76" alt="" />')
    // Dans l'en-tête, avant sa fermeture (Vite y ajoute ensuite la feuille et le script de l'application)
    expect(out.indexOf('theme-boot.js')).toBeLessThan(out.indexOf('launch.css'))
    expect(out.indexOf('launch.css')).toBeLessThan(out.indexOf('</head>'))
    // Le lancement est le voisin immédiat de #root (c'est ce que lit la feuille de style)
    expect(out).toMatch(/<div id="root"><\/div>\n\s*<!-- lancement[^>]*-->\n\s*<div id="launch" hidden /)
    expect(out.indexOf('<div id="launch"')).toBeLessThan(out.indexOf('src="/src/main.tsx"'))
    // #root reste vide : React y rend l'application
    expect(out).toContain('<div id="root"></div>')
  })

  it('ni script ni feuille de style écrits dans la page', () => {
    const out = withLaunch(PAGE, { logo: 'logo.svg', palette: 'ciel' })
    const inline = [...out.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].filter((m) => m[1].trim())
    expect(inline).toHaveLength(0)
    expect(out).not.toContain('<style')
    expect(out).not.toMatch(/\sstyle="/)
  })

  it('rejouée, la page ne change plus ; une version précédente du bloc est remplacée', () => {
    const once = withLaunch(PAGE, { logo: 'logo.svg', palette: 'ciel' })
    expect(withLaunch(once, { logo: 'logo.svg', palette: 'ciel' })).toBe(once)
    const other = withLaunch(once, { logo: 'favicon.png', palette: 'lavande' })
    expect(other).toContain('data-palette="lavande"')
    expect(other).toContain('./favicon.png')
    expect(other).not.toContain('./logo.svg')
    expect(other.match(/<div id="launch"/g)).toHaveLength(1)
    expect(other.match(/launch\.css/g)).toHaveLength(1)
    // Le reste de la page est intact : en retirant le bloc, on retrouve la page d'origine
    const bare = other.replace(/[ \t]*<!-- lancement \(base commune[^>]*-->[\s\S]*?<!-- \/lancement -->[ \t]*\r?\n?/g, '')
    expect(bare).toBe(PAGE)
  })

  it('application sans thèmes ni logo : ni script de thème, ni image', () => {
    const out = withLaunch(PAGE)
    expect(out).not.toContain('theme-boot.js')
    expect(out).not.toContain('<img')
    expect(out).toContain('<div id="launch"')
    expect(out).toContain('launch.css')
  })

  it('garde les fins de ligne de la page (Windows)', () => {
    const out = withLaunch(PAGE.replace(/\n/g, '\r\n'), { logo: 'logo.svg', palette: 'ciel' })
    expect(out.replace(/\r\n/g, '')).not.toContain('\n')
    expect(out.replace(/\r\n/g, '\n')).toBe(withLaunch(PAGE, { logo: 'logo.svg', palette: 'ciel' }))
  })

  it('refuse une page sans #root vide ou sans en-tête plutôt que de l’abîmer', () => {
    expect(() => withLaunch(PAGE.replace('<div id="root"></div>', '<div id="app"></div>'))).toThrow(/introuvable/)
    expect(() => withLaunch('<div id="root"></div>')).toThrow(/introuvable/)
  })
})

describe('Écran de lancement : feuille de style', () => {
  it('s’efface dès que l’application a rendu quelque chose, sauf son attente de connexion', () => {
    const hide = CSS.indexOf('#root:not(:empty) + #launch { opacity: 0; visibility: hidden; pointer-events: none; --l-off: none; }')
    const hold = CSS.indexOf('#root:has(> .boot, .startup-card:not([data-slow])) + #launch { opacity: 1; visibility: visible; pointer-events: auto; --l-off: initial; }')
    expect(hide).toBeGreaterThan(0)
    // Le maintien vient après l'effacement (il l'emporte), à l'abri des navigateurs qui ignorent :has
    expect(hold).toBeGreaterThan(hide)
    expect(CSS.lastIndexOf('@supports selector(:has(*))', hold)).toBeGreaterThan(hide)
  })

  it('plus rien ne tourne une fois effacé : chaque animation passe par l’interrupteur --l-off', () => {
    const animations = [...CSS.matchAll(/animation: ([^;]+);/g)].map((m) => m[1])
    expect(animations.length).toBeGreaterThanOrEqual(4)
    for (const a of animations) expect(a.startsWith('var(--l-off, launch-')).toBe(true)
  })

  it('les délais tiennent quand l’application ramène toutes les animations à zéro (mouvement réduit)', () => {
    expect(CSS).toContain('animation-delay: .7s !important')
    expect(CSS).toContain('animation-delay: 10s !important')
    const reduced = CSS.slice(CSS.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toContain('launch-pulse')
    expect(reduced).toContain('animation-duration: 1.4s !important')
    // Pas de déplacement dans la variante « mouvement réduit »
    expect(reduced.slice(0, reduced.indexOf('}\n}'))).not.toContain('launch-run')
  })

  it('visible malgré l’attribut hidden de la balise, jamais imprimé', () => {
    expect(CSS).toContain('display: grid !important')
    expect(CSS).toContain('@media print { #launch { display: none !important; } }')
  })
})

describe('Écran de lancement : thème posé avant le premier affichage', () => {
  function boot({ stored = {}, systemDark = false, fallback = 'ciel' as string | null, refuse = false }: { stored?: Record<string, string>; systemDark?: boolean; fallback?: string | null; refuse?: boolean } = {}) {
    const attrs: Record<string, string> = {}
    const keys = Object.keys(stored)
    const localStorage = {
      get length() {
        if (refuse) throw new Error('refusé')
        return keys.length
      },
      key: (i: number) => keys[i] ?? null,
      getItem: (k: string) => stored[k] ?? null
    }
    runInNewContext(BOOT, {
      document: {
        documentElement: { setAttribute: (k: string, v: string) => void (attrs[k] = v) },
        currentScript: fallback === null ? null : { getAttribute: (k: string) => (k === 'data-palette' ? fallback : null) }
      },
      localStorage,
      window: { matchMedia: (q: string) => ({ matches: systemDark && q.includes('dark') }) }
    })
    return attrs
  }

  it('sans choix gardé : le réglage de l’appareil et la palette par défaut de l’application', () => {
    expect(boot()).toEqual({ 'data-theme': 'light', 'data-palette': 'ciel' })
    expect(boot({ systemDark: true, fallback: 'kente' })).toEqual({ 'data-theme': 'dark', 'data-palette': 'kente' })
  })

  it('le choix gardé l’emporte sur l’appareil, quel que soit le nom de l’application', () => {
    expect(boot({ stored: { 'iam.theme': 'dark' } })['data-theme']).toBe('dark')
    expect(boot({ stored: { 'iam-sante.theme': 'light' }, systemDark: true })['data-theme']).toBe('light')
    expect(boot({ stored: { 'traore-depenses.theme': 'dark', 'traore-depenses.palette': 'amethyste' } })).toEqual({ 'data-theme': 'dark', 'data-palette': 'amethyste' })
  })

  it('une valeur inattendue ne passe pas : palette par défaut, thème de l’appareil', () => {
    expect(boot({ stored: { 'iam.palette': '"><script>', 'iam.theme': 'rose' } })).toEqual({ 'data-theme': 'light', 'data-palette': 'ciel' })
    expect(boot({ stored: { 'iam.palette': 'X' }, systemDark: true })).toEqual({ 'data-theme': 'dark', 'data-palette': 'ciel' })
  })

  it('les autres clés de l’appareil sont ignorées', () => {
    expect(boot({ stored: { 'iam.session': 'dark', 'iam.editeur.theme': 'dark', theme: 'dark' } })['data-theme']).toBe('light')
  })

  it('stockage refusé (navigation privée stricte) : pas d’erreur, réglages de l’appareil', () => {
    expect(boot({ refuse: true, systemDark: true })).toEqual({ 'data-theme': 'dark', 'data-palette': 'ciel' })
  })

  it('application sans palette : seul le thème est posé', () => {
    expect(boot({ fallback: null })).toEqual({ 'data-theme': 'light' })
  })
})

describe('Écran de lancement : logo et palette de l’application', () => {
  it('prend l’icône du produit (celle de l’écran d’accueil), sinon le logo affiché dans l’application', () => {
    const dir = mkdtempSync(join(tmpdir(), 'iam-launch-'))
    expect(launchLogo(dir)).toBeNull()
    writeFileSync(join(dir, 'favicon.png'), Buffer.alloc(9000))
    writeFileSync(join(dir, 'apple-touch-icon.png'), Buffer.alloc(30000))
    // L'icône d'onglet passe avant celle d'iOS, pleine et sans coins arrondis
    expect(launchLogo(dir)).toBe('favicon.png')
    writeFileSync(join(dir, 'logo.svg'), Buffer.alloc(40000))
    expect(launchLogo(dir)).toBe('logo.svg')
    writeFileSync(join(dir, 'icon-192.png'), Buffer.alloc(35000))
    expect(launchLogo(dir)).toBe('icon-192.png')
    // Icône trop lourde : le suivant de la liste
    writeFileSync(join(dir, 'icon-192.png'), Buffer.alloc(500000))
    expect(launchLogo(dir)).toBe('logo.svg')
  })

  it('tous trop lourds : le plus léger', () => {
    const dir = mkdtempSync(join(tmpdir(), 'iam-launch-'))
    writeFileSync(join(dir, 'logo.svg'), Buffer.alloc(500000))
    writeFileSync(join(dir, 'favicon.svg'), Buffer.alloc(90000))
    expect(launchLogo(dir)).toBe('favicon.svg')
  })

  it('lit la palette par défaut de theme.ts', () => {
    expect(defaultPalette("const DEFAULT_PALETTE: Palette = 'ciel'")).toBe('ciel')
    expect(defaultPalette("const DEFAULT_PALETTE = 'kente'")).toBe('kente')
    expect(defaultPalette('export const rien = 1')).toBeNull()
    expect(defaultPalette(null)).toBeNull()
  })

  it('écrit la page de l’application une fois, puis la laisse', () => {
    const app = mkdtempSync(join(tmpdir(), 'iam-launch-app-'))
    mkdirSync(join(app, 'src/renderer/src'), { recursive: true })
    mkdirSync(join(app, 'src/renderer/public'), { recursive: true })
    writeFileSync(join(app, 'src/renderer/index.html'), PAGE)
    writeFileSync(join(app, 'src/renderer/src/theme.ts'), "const DEFAULT_PALETTE: Palette = 'lavande'\n")
    writeFileSync(join(app, 'src/renderer/public/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    expect(applyLaunch(app)).toBe(true)
    const written = readFileSync(join(app, 'src/renderer/index.html'), 'utf8')
    expect(written).toContain('data-palette="lavande"')
    expect(written).toContain('<img src="./logo.svg"')
    expect(applyLaunch(app)).toBe(false)
    // Dépôt sans interface : rien à faire
    expect(applyLaunch(mkdtempSync(join(tmpdir(), 'iam-launch-vide-')))).toBe(false)
  })
})
