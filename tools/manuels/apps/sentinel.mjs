// Plan de captures du manuel d'IAM SENTINEL : administrateur (revue) et utilisateur. L'espace de revue
// n'ouvre que « revue » (administrateur) : le compte « revue-utilisateur » est créé ici, sur l'instance
// locale jetable seulement, par l'API de l'équipe (team.save). Une règle d'adresse est aussi ajoutée
// pour que les écrans Sites contactés et Autorisations aient des deux sortes de règles.
// Outil de détection : le plan ne lance que des lectures et des réglages de l'espace de démonstration.
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-sentinel'
export const port = 8322

// La liste de l'équipe n'a pas de styles dans IAM SENTINEL 0.3.0 (.team-list et .mavatar absents) :
// mise en forme reprise d'IAM BTP pour la capture seulement (défaut signalé). Les valeurs aléatoires
// de la page Auto-hébergement (code, mots de passe générés à chaque visite) sont floutées.
const CSS = '.team-list{list-style:none;padding:4px 18px}.team-list li{display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid rgba(255,255,255,.08);flex-wrap:wrap}' +
  '.team-list li:first-child{border-top:0}.team-list .grow b,.team-list .grow span{display:block}.mavatar{display:inline-grid;place-items:center;flex-shrink:0;border-radius:50%;color:#fff;font-weight:700}' +
  '.ins-code-val,.ins-term{filter:blur(5px)}'
export const options = { navigateur: { cle: 'iam-sentinel.token', css: CSS } }

/** Appel de l'API de l'application (POST /api/call) sous un jeton. */
async function appel(app, token, name, args = {}) {
  const r = await fetch(app.base + '/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ name, args }) })
  const j = await r.json().catch(() => ({}))
  if (!j.ok) throw new Error(`${name} : ${j.error ?? r.status}`)
  return j.data
}

/** Fait défiler jusqu'à un élément, en laissant la place de la barre du haut (flottante). */
const defiler = (sel, nth = 0) => async (page) => {
  await page.locator(sel).nth(nth).evaluate((el) => {
    el.scrollIntoView({ block: 'start' })
    let s = el.parentElement
    while (s && !(s.scrollHeight > s.clientHeight && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement
    ;(s ?? document.scrollingElement).scrollBy(0, -96)
  })
  await page.waitForTimeout(600)
}

/** Touche un nœud de la carte en araignée (cytoscape) d'après son libellé. */
const noeud = (label) => async (page) => {
  await page.waitForTimeout(2500)
  const pos = await page.evaluate((label) => {
    const el = document.querySelector('.sp-canvas')
    const cy = el?._cyreg?.cy
    const n = cy?.nodes().filter((x) => x.data('label') === label)[0]
    if (!n) return null
    const r = el.getBoundingClientRect()
    const p = n.renderedPosition()
    return { x: r.left + p.x, y: r.top + p.y }
  }, label)
  if (!pos) throw new Error(`Nœud introuvable sur la carte : ${label}`)
  await page.mouse.click(pos.x, pos.y)
  await page.waitForTimeout(800)
}

/** Remet en haut toutes les zones qui défilent (la position est gardée d'un écran à l'autre). */
async function enHaut(page) {
  await page.evaluate(() => {
    window.scrollTo(0, 0)
    for (const el of document.querySelectorAll('main, .content, .main-col, .page, .route-view')) el.scrollTop = 0
  })
  await page.waitForTimeout(300)
}

export async function plan({ nav: base, app, cliquer }) {
  // Chaque capture part du haut de l'écran, puis joue son action éventuelle
  const nav = { ...base, capture: (page, nom, route, attendre, avant) => base.capture(page, nom, route, attendre, async (p) => { await enHaut(p); if (avant) await avant(p) }) }
  // Préparation (instance locale) : un compte utilisateur et une adresse bloquée
  const t = await jeton(app, 'revue')
  await appel(app, t, 'team.save', { role: 'utilisateur', full_name: 'Issa Ouédraogo', phone: '+226 70 11 22 33', username: 'revue-utilisateur', password: app.motDePasse })
  await appel(app, t, 'rules.save', { kind: 'bloquee', value: '198.51.100.23', note: 'Signalée par abuse.ch' })
  const appareils = await appel(app, t, 'devices.list')
  const camera = appareils.find((d) => d.ip === '192.168.1.41')
  const inconnu = appareils.find((d) => d.ip === '192.168.1.77')
  if (!camera || !inconnu) throw new Error('Appareils de démonstration introuvables')

  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  const accueil = await nav.ouvrir(null, { adresse: 'https://sentinel.iamtechnology.store/app/' })
  await nav.capture(accueil, 'connexion', null, 'input[type=password]')

  // Administrateur
  const a = await nav.ouvrir('revue')
  await nav.capture(a, 'posture', '/', '.po-hero')
  await nav.capture(a, 'posture-indicateurs', '/', '.po-hero', defiler('.po-kpis'))
  await nav.capture(a, 'posture-repartition', '/', '.po-hero', defiler('.po-actions'))
  await nav.capture(a, 'recherche', '/', '.po-hero', async (p) => {
    await p.locator('.search-btn').first().click()
    await p.waitForTimeout(400)
    await p.keyboard.type('vul')
  })
  await a.keyboard.press('Escape')
  await nav.capture(a, 'araignee', '/araignee', '.sp-canvas', async (p) => { await p.waitForTimeout(2500) })
  await nav.capture(a, 'araignee-fiche', '/araignee', '.sp-canvas', noeud('Caméra de l’entrée'))
  await nav.capture(a, 'appareils', '/appareils', '.tf-device')
  await nav.capture(a, 'appareil-fiche', `/appareil/${camera.id}`, '.ds-identity')
  await nav.capture(a, 'appareil-fiche-activite', `/appareil/${camera.id}`, '.ds-identity', defiler('.ds-activity'))
  await nav.capture(a, 'appareil-modifier', `/appareil/${inconnu.id}`, '.ds-identity', cliquer('.ds-topbar button:has-text("Modifier")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'alertes', '/alertes', '.tf-alert')
  await nav.capture(a, 'sites', '/sites', 'table')
  await nav.capture(a, 'sites-regles', '/sites', 'table', defiler('.tf-rule-form'))
  await nav.capture(a, 'vulnerabilites', '/vulnerabilites', '.vuln-bar')
  await nav.capture(a, 'vulnerabilites-suite', '/vulnerabilites', '.vuln-bar', defiler('.vuln-item', 3))
  await nav.capture(a, 'autorisations', '/autorisations', '.aut-wrap')
  await nav.capture(a, 'autorisations-regles', '/autorisations', '.aut-wrap', defiler('.aut-rules'))
  await nav.capture(a, 'sondes', '/sondes', '.tf-probe')
  await nav.capture(a, 'sondes-dns', '/sondes', '.tf-probe', defiler('h2:has-text("Résolveur DNS")'))
  await nav.capture(a, 'sonde-ajouter', '/sondes', '.tf-probe', cliquer('button:has-text("Ajouter une sonde")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'organisation', '/organisation', '.st-org')
  await nav.capture(a, 'installation', '/installation', '.ins-wrap')
  await nav.capture(a, 'equipe', '/equipe', '.team-list')
  await nav.capture(a, 'equipe-nouvel-acces', '/equipe', '.team-list', cliquer('button:has-text("Nouvel accès")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'parametres', '/parametres', 'form.form-card')
  await nav.capture(a, 'parametres-securite', '/parametres', 'form.form-card', defiler('h2:has-text("Sécurité")'))

  // Utilisateur
  const u = await nav.ouvrir('revue-utilisateur')
  await nav.capture(u, 'utilisateur-posture', '/', '.po-hero')
  await nav.capture(u, 'utilisateur-sites', '/sites', 'table')
  await nav.capture(u, 'utilisateur-fiche', `/appareil/${camera.id}`, '.ds-identity', defiler('h3:has-text("Sites visités")'))
  await nav.capture(u, 'utilisateur-sondes', '/sondes', '.tf-probe')

  // Téléphone
  const ta = await nav.ouvrir('revue', { tel: true })
  await nav.capture(ta, 'posture', '/', '.po-hero')
  await nav.capture(ta, 'araignee', '/araignee', '.sp-canvas', async (p) => { await p.waitForTimeout(2500) })
  const tu = await nav.ouvrir('revue-utilisateur', { tel: true })
  await nav.capture(tu, 'alertes', '/alertes', '.tf-alert')
  await nav.capture(tu, 'appareil-fiche', `/appareil/${camera.id}`, '.ds-identity')
}

export const nom = 'IAM SENTINEL'
export const pdf = 'IAM-SENTINEL-Manuel-utilisation.pdf'
