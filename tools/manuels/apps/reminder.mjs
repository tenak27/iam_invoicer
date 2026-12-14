// Plan de captures du manuel d'IAM REMINDER (rappels géolocalisés, surtout sur Android).
// Un seul type de compte : chacun a ses lieux, ses tâches et son historique. Le compte de revue de
// l'instance locale (« revue », mot de passe aléatoire de l'outil commun) porte les exemples.
// La session n'est pas un jeton brut : le navigateur la garde sous « iam-reminder.account », en JSON
// ({ token, username, full_name, lastSync }). Elle est donc posée ici, puis la page est rechargée.
// L'application n'a pas de routes : les onglets se choisissent par la barre du bas.

export const depot = 'C:/Users/konat/Documents/iam-reminder'
export const port = 8323
export const options = { navigateur: { cle: 'iam-reminder.account' } }

/** Écran de connexion du service en ligne : lecture seule, rien n'y est saisi. */
const EN_LIGNE = 'https://reminder.iamtechnology.store/app/'
/** Position simulée loin des lieux d'exemple (Bobo-Dioulasso) : aucun rappel ne sonne pendant les captures. */
const LOIN = { latitude: 11.1771, longitude: -4.2979 }

async function session(app) {
  const r = await fetch(app.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'revue', password: app.motDePasse, device: 'Manuel (instance locale)' }) })
  const j = await r.json().catch(() => ({}))
  if (!j.ok || !j.data?.token) throw new Error(`Connexion de revue refusée : ${j.error ?? r.status}`)
  return { token: j.data.token, username: j.data.user?.username ?? 'revue', full_name: j.data.user?.full_name ?? '', lastSync: null }
}

/** Page de l'instance locale, avec localisation et notifications accordées ; connectée si `connecte`. */
async function ouvrir(nav, app, { tel = true, connecte = true } = {}) {
  const page = await nav.ouvrir(null, { tel, adresse: app.app })
  const ctx = page.context()
  await ctx.grantPermissions(['geolocation', 'notifications'], { origin: app.base })
  await ctx.setGeolocation(LOIN)
  if (connecte) {
    const s = await session(app)
    await page.evaluate((s) => {
      localStorage.setItem('iam-reminder.account', JSON.stringify(s))
      localStorage.setItem('iam-reminder.lastUser', s.username)
    }, s)
  }
  await page.reload()
  if (connecte) {
    await page.locator('.r-app').waitFor({ timeout: 30_000 })
    // Première synchronisation : les tâches du compte arrivent
    await page.locator('.task-list li').first().waitFor({ timeout: 30_000 })
    await page.waitForTimeout(1500)
  }
  return page
}

const onglet = (nom) => async (page) => {
  await page.locator(`.r-tabs button:has-text("${nom}")`).first().click()
  await page.waitForTimeout(900)
}

/** Fait défiler jusqu'à l'élément (sous la barre du haut). */
const vers = (sel, marge = 90) => async (page) => {
  await page.locator(sel).first().evaluate((el, marge) => {
    el.scrollIntoView({ block: 'start' })
    let p = el.parentElement
    while (p && p !== document.body && !(p.scrollHeight > p.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(p).overflowY))) p = p.parentElement
    ;(p && p !== document.body ? p : window).scrollBy(0, -marge)
  }, marge)
  await page.waitForTimeout(500)
}

/** Remonte en haut de la page et de ses zones qui défilent. */
async function enHaut(page) {
  await page.evaluate(() => {
    window.scrollTo(0, 0)
    for (const el of document.querySelectorAll('main, .r-main, .page-r, .modal-body')) el.scrollTop = 0
  })
  await page.waitForTimeout(300)
}

async function fermer(page) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(700)
}

/** Ouvre une tâche de la liste par son texte. */
const tache = (texte) => async (page) => {
  await page.locator('.task-list .task-text', { hasText: texte }).first().click()
  await page.locator('.modal').first().waitFor()
  await page.waitForTimeout(800)
}

export async function plan({ nav, app, cliquer }) {
  // ── Écran de connexion du service en ligne (lecture seule) ─────────────────────────────────
  let p = await nav.ouvrir(null, { adresse: EN_LIGNE })
  await nav.capture(p, 'connexion', null, '.r-welcome-account')
  p = await nav.ouvrir(null, { tel: true, adresse: EN_LIGNE })
  await nav.capture(p, 'connexion', null, '.r-welcome-account')

  // ── Instance locale, sans compte : connexion et démonstration ───────────
  p = await ouvrir(nav, app, { connecte: false })
  await nav.capture(p, 'compte-connexion', null, '.r-welcome-account', async (pg) => {
    await cliquer('.r-welcome-account button.link:has-text("J’ai déjà un compte")')(pg)
    await vers('#compte', 20)(pg)
  })
  // Pas de capture de « Mot de passe oublié » : l'instance locale n'a aucun moyen d'envoi du code
  // (e-mail, WhatsApp) et affiche « La réinitialisation en ligne n'est pas encore activée ».
  p = await ouvrir(nav, app, { connecte: false })
  await p.locator('.r-welcome-demo').first().click()
  await p.locator('.r-app').waitFor({ timeout: 30_000 })
  await p.waitForTimeout(1500)
  await nav.capture(p, 'demo', null, '.r-app')

  // ── Téléphone, connecté : l'usage principal ─────────────────────────────────────────────────
  p = await ouvrir(nav, app)
  await nav.capture(p, 'taches', null, '.task-list')
  await nav.capture(p, 'taches-liste', null, '.task-list', vers('h2.list-title'))
  await nav.capture(p, 'taches-faites', null, '.task-list.done', vers('h2.list-title.done', 200))
  await enHaut(p)
  await nav.capture(p, 'ajout-saisie', null, '.quick-add', async (pg) => {
    await pg.locator('.quick-add input').fill('lundi en quittant la maison prendre les chargeurs')
  })
  await nav.capture(p, 'ajout-fait', null, '.quick-add', async (pg) => {
    await pg.locator('.quick-add input').press('Enter')
    await pg.waitForTimeout(600)
  })
  await p.waitForTimeout(4000)
  await nav.capture(p, 'tache-lieu', null, '.task-list', tache('Acheter des fruits pour le goûter'))
  await nav.capture(p, 'tache-lieu-suite', null, '.modal', async (pg) => {
    await pg.locator('.modal-body').evaluate((el) => { el.scrollTop = el.scrollHeight })
    await pg.waitForTimeout(400)
  })
  await fermer(p)
  await nav.capture(p, 'tache-heure', null, '.task-list', tache('Payer la facture SONABEL'))
  await fermer(p)

  await nav.capture(p, 'historique', null, '.r-tabs', onglet('Historique'))
  await nav.capture(p, 'historique-rappels', null, '.r-tabs', cliquer('.seg-big button:has-text("Rappels")'))

  await nav.capture(p, 'lieux', null, '.r-tabs', onglet('Lieux'))
  await nav.capture(p, 'lieu', null, '.tile-grid', async (pg) => {
    await pg.locator('.tile', { hasText: 'Marché de Rood Woko' }).first().click()
    await pg.locator('.modal').first().waitFor()
    await pg.waitForTimeout(3500)
  })
  await nav.capture(p, 'lieu-carte', null, '.modal', async (pg) => {
    await pg.locator('.modal-body').evaluate((el) => { el.scrollTop = el.scrollHeight })
    await pg.waitForTimeout(1500)
  })
  await fermer(p)
  await nav.capture(p, 'lieu-nouveau', null, '.tile-grid', async (pg) => {
    await pg.locator('.tile.add').first().click()
    await pg.locator('.modal').first().waitFor()
    await pg.waitForTimeout(3000)
  })
  await fermer(p)

  await nav.capture(p, 'reglages', null, '.r-tabs', async (pg) => { await onglet('Réglages')(pg); await enHaut(pg) })
  await nav.capture(p, 'reglages-compte', null, '.card-r', vers('.danger-link', 520))
  await nav.capture(p, 'reglages-autorisations', null, '.card-r', vers('h2:has-text("Pour que le rappel fonctionne")'))
  // « Le rappel » exactement : has-text trouverait d'abord « Pour que le rappel fonctionne »
  await nav.capture(p, 'reglages-rappel', null, '.card-r', vers('h2:text-is("Le rappel")'))
  // Bas de la page : tâches faites, langue et confidentialité
  await nav.capture(p, 'reglages-langue', null, '.card-r', vers('h2:has-text("Tâches faites")'))
  await enHaut(p)
  await nav.capture(p, 'deconnexion', null, '.card-r', cliquer('.card-r button:has-text("Se déconnecter")'))
  await fermer(p)
  await nav.capture(p, 'supprimer-compte', null, '.card-r', async (pg) => {
    await vers('.danger-link', 300)(pg)
    await pg.locator('.danger-link').first().click()
    await pg.waitForTimeout(800)
  })
  await fermer(p)

  // ── Ordinateur (navigateur) ──────────────────────────────────────────────────────────────────
  p = await ouvrir(nav, app, { tel: false })
  await nav.capture(p, 'ordinateur-taches', null, '.task-list')
  await nav.capture(p, 'ordinateur-lieu', null, '.r-tabs', async (pg) => {
    await onglet('Lieux')(pg)
    await pg.locator('.tile', { hasText: 'Maison' }).first().click()
    await pg.locator('.modal').first().waitFor()
    await pg.waitForTimeout(3500)
  })
  await fermer(p)
  await nav.capture(p, 'ordinateur-reglages', null, '.r-tabs', async (pg) => { await onglet('Réglages')(pg); await enHaut(pg) })
}

export const nom = 'IAM REMINDER'
export const pdf = 'IAM-REMINDER-Manuel-utilisation.pdf'
