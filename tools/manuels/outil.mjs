// Manuels d'utilisation par rôle : outils communs aux 14 logiciels.
// Une instance locale jetable du logiciel (base intégrée PGlite dans un dossier temporaire),
// son espace de démonstration permanent ouvert par un mot de passe aléatoire tiré ici
// (jamais affiché ni écrit, différent à chaque lancement), puis des captures sous chaque rôle.
// Aucune donnée réelle : tout vient des données fictives de la démonstration.
//
//   import { demarrer, navigateur } from './outil.mjs'
//   const app = await demarrer('C:/Users/konat/Documents/iam-btp', { port: 8301 })
//   const nav = await navigateur(app)
//   const page = await nav.ouvrir('revue-chef')          // connecté sous ce compte
//   await nav.capture(page, 'chantiers', '/chantiers', '.page-hero')
//   await nav.fermer(); await app.arreter()
import { spawn, execSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const { chromium } = createRequire(resolve(import.meta.dirname, '../../package.json'))('playwright')

// Bandeaux sans rapport avec l'écran expliqué : démonstration, licence, installation, notifications
export const CLEAN =
  '.toast,.toaster,.licence-bar,.offline-bar,.welcome,.socle-demo,.socle-demo-pill,.socle-demo-boot,.socle-stack,' +
  '.demo-bar,.demo-pill,.install-card,.socle-install,.cookie-bar,.socle-update,.socle-guide,.legal-banner,#iam-legal-banner' +
  '{display:none !important}'

/** Dernière date de modification d'un dossier source (pour savoir s'il faut recompiler). */
function newest(dir) {
  let t = 0
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs)
  }
  return t
}

/**
 * Démarre une instance locale du logiciel. Compile d'abord si la compilation est plus ancienne
 * que les sources (ou absente). Attend l'ouverture de l'espace de revue et rend ses comptes.
 */
export async function demarrer(appDir, { port = 8301, entree = 'out/server/server.cjs', compiler = 'npm run build', env = {}, attente = 120_000 } = {}) {
  const server = join(appDir, entree)
  const src = join(appDir, 'src')
  if (!existsSync(server) || newest(src) > statSync(server).mtimeMs) {
    console.log(`Compilation de ${appDir}…`)
    execSync(compiler, { cwd: appDir, stdio: 'inherit' })
  }
  const data = mkdtempSync(join(tmpdir(), 'iam-manuel-'))
  const motDePasse = randomBytes(18).toString('base64url')
  const proc = spawn(process.execPath, [server], {
    cwd: appDir,
    env: { ...process.env, ...env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: data, REVUE_PASSWORD: motDePasse, TRUST_PROXY: '0', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let journal = ''
  const comptes = await new Promise((ok, ko) => {
    const t = setTimeout(() => ko(new Error(`Espace de revue non ouvert après ${attente / 1000} s.\n${journal.slice(-2000)}`)), attente)
    const lire = (b) => {
      journal += b.toString()
      const m = /Espace de revue prêt : (.*)/.exec(journal)
      if (m) { clearTimeout(t); ok(m[1].split(',').map((s) => s.trim()).filter(Boolean)) }
    }
    proc.stdout.on('data', lire)
    proc.stderr.on('data', lire)
    proc.on('exit', (c) => { clearTimeout(t); ko(new Error(`Serveur arrêté (code ${c}).\n${journal.slice(-2000)}`)) })
  })
  const base = `http://127.0.0.1:${port}`
  const html = await (await fetch(base + '/app/')).text().catch(() => '')
  console.log(`Instance prête sur ${base} — comptes : ${comptes.join(', ')}`)
  return {
    base,
    app: html.includes('id="root"') ? `${base}/app/` : `${base}/`,
    comptes,
    motDePasse,
    async arreter() {
      proc.removeAllListeners('exit')
      proc.kill()
      await new Promise((r) => setTimeout(r, 1500))
      rmSync(data, { recursive: true, force: true })
    }
  }
}

/** Jeton de session par l'API commune des logiciels : POST /api/login { username, password }. */
export async function jeton(app, login, champ = 'username') {
  const r = await fetch(app.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [champ]: login, password: app.motDePasse, device: 'Manuel (instance locale)' }) })
  const j = await r.json().catch(() => ({}))
  if (!j.ok || !j.data?.token) throw new Error(`Connexion de ${login} refusée : ${j.error ?? r.status}`)
  return j.data.token
}

/**
 * Navigateur de captures. `dossier` : où écrire les images (créé au besoin).
 * `cle` : clé du jeton dans le stockage du navigateur (ex. iam-btp.token) ; `champ` : champ
 * d'identifiant de /api/login. `pret` : sélecteur visible une fois connecté.
 */
export async function navigateur(app, { dossier, cle, champ = 'username', pret = 'main, .content, .page', stockage = {}, css = '' } = {}) {
  mkdirSync(dossier, { recursive: true })
  const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chrome' })
  const style = CLEAN + css
  const contexte = (tel) => browser.newContext({
    viewport: tel ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    deviceScaleFactor: tel ? 2 : 1, isMobile: tel, hasTouch: tel,
    reducedMotion: 'reduce', colorScheme: 'light', locale: 'fr-FR', timezoneId: 'Africa/Ouagadougou'
  })
  const ouvertes = []
  return {
    /** Page connectée sous ce compte ; `adresse` : autre page à ouvrir sans connexion (écran de connexion en ligne). */
    async ouvrir(login, { tel = false, adresse } = {}) {
      const ctx = await contexte(tel)
      const s = { ...stockage }
      if (login) s[cle] = await jeton(app, login, champ)
      await ctx.addInitScript((s) => { try { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v) } catch {} }, s)
      const page = await ctx.newPage()
      page.tel = tel
      page.on('pageerror', (e) => console.log(`[${login}] erreur de page :`, String(e).slice(0, 200)))
      ouvertes.push(ctx)
      await page.goto(adresse ?? app.app)
      if (login) {
        await page.locator(pret).first().waitFor({ timeout: 30_000 })
        await page.waitForTimeout(1200)
      }
      return page
    },
    /** Va sur une route (#…), attend un sélecteur, joue `avant` puis enregistre la capture. */
    async capture(page, nom, route, attendre, avant) {
      if (route != null) await page.goto(`${app.app}#${route}`)
      await page.addStyleTag({ content: style }).catch(() => {})
      if (attendre) await page.locator(attendre).first().waitFor({ timeout: 20_000 })
      await page.waitForTimeout(1000)
      if (avant) { await avant(page); await page.waitForTimeout(700) }
      await page.addStyleTag({ content: style }).catch(() => {})
      const fichier = join(dossier, `${page.tel ? 'mobile-' : ''}${nom}.jpg`)
      await page.screenshot({ path: fichier, type: 'jpeg', quality: 82 })
      console.log('✓', fichier.split(/[\\/]/).slice(-1)[0])
    },
    async fermer() { for (const c of ouvertes) await c.close().catch(() => {}); await browser.close() }
  }
}

/** Clic puis petite pause (pour les onglets, les fiches). */
export const cliquer = (sel) => async (page) => { await page.locator(sel).first().click(); await page.waitForTimeout(700) }
