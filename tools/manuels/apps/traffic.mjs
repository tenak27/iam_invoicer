// Plan de captures du manuel d'IAM TRAFFIC : administrateur (revue) et utilisateur. L'espace de revue
// n'ouvre que « revue » (administrateur) : le compte « revue-utilisateur » est créé ici, sur l'instance
// locale jetable seulement, par l'API de l'équipe (team.save). Quelques diagnostics et une règle sont
// aussi préparés par l'API pour que les écrans Outils et Adresses aient des résultats.
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-traffic'
export const port = 8321
// La liste de l'équipe n'a pas de styles dans IAM TRAFFIC 0.3.0 (.team-list et .mavatar absents) :
// mise en forme reprise d'IAM BTP pour la capture seulement (défaut signalé).
const EQUIPE = '.team-list{list-style:none;padding:4px 18px}.team-list li{display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid rgba(255,255,255,.08);flex-wrap:wrap}' +
  '.team-list li:first-child{border-top:0}.team-list .grow b,.team-list .grow span{display:block}.mavatar{display:inline-grid;place-items:center;flex-shrink:0;border-radius:50%;color:#fff;font-weight:700}'
export const options = { navigateur: { cle: 'iam-traffic.token', css: EQUIPE } }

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

export async function plan({ nav, app, cliquer }) {
  // Préparation (instance locale) : un compte utilisateur, une règle, des diagnostics terminés
  const t = await jeton(app, 'revue')
  await appel(app, t, 'team.save', { role: 'utilisateur', full_name: 'Issa Ouédraogo', phone: '+226 70 11 22 33', username: 'revue-utilisateur', password: app.motDePasse })
  await appel(app, t, 'rules.save', { kind: 'bloquee', value: '198.51.100.23', note: 'Signalée par abuse.ch' })
  for (const [kind, target] of [['ports', '192.168.1.30'], ['dns', 'iamtechnology.store'], ['trace', 'google.com'], ['ping', '8.8.8.8']]) await appel(app, t, 'tools.run', { kind, target })

  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  const accueil = await nav.ouvrir(null, { adresse: 'https://traffic.iamtechnology.store/app/' })
  await nav.capture(accueil, 'connexion', null, 'input[type=password]')

  // Administrateur
  const a = await nav.ouvrir('revue')
  await nav.capture(a, 'tableau-de-bord', '/', '.tf-hero')
  await nav.capture(a, 'tableau-de-bord-suite', '/', '.tf-hero', defiler('.tf-stats'))
  await nav.capture(a, 'tableau-de-bord-alertes', '/', '.tf-hero', defiler('.tf-cols'))
  await nav.capture(a, 'recherche', '/', '.tf-hero', async (p) => {
    await p.locator('.search-btn').first().click()
    await p.waitForTimeout(400)
    await p.keyboard.type('updater')
  })
  await a.keyboard.press('Escape')
  await nav.capture(a, 'trafic', '/trafic', '.tf-stats')
  await nav.capture(a, 'trafic-protocoles', '/trafic', '.tf-stats', defiler('.tf-cols-2'))
  await nav.capture(a, 'connexions', '/connexions', 'table')
  await nav.capture(a, 'connexions-douteuses', '/connexions', 'table', cliquer('[role=tab]:has-text("Douteuses")'))
  await nav.capture(a, 'bloquer-adresse', null, 'table', cliquer('button[aria-label="Bloquer 203.0.113.66"]'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'ports-ecoute', '/connexions', 'table', cliquer('[role=tab]:has-text("Ports en écoute")'))
  await nav.capture(a, 'appareils', '/appareils', '.tf-device')
  await nav.capture(a, 'appareil-modifier', '/appareils', '.tf-device', cliquer('button[aria-label="Modifier Appareil sans nom"]'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'test-debit', '/debit', '.tf-speed')
  await nav.capture(a, 'outils', '/outils', '.tf-run')
  await nav.capture(a, 'outils-verifier', '/outils', '.tf-run', async (p) => {
    const champ = p.locator('input[aria-label="Nom ou adresse à vérifier"]')
    await champ.scrollIntoViewIfNeeded()
    await champ.fill('198.51.100.23')
    await p.locator('button:has-text("Vérifier")').click()
    await p.locator('.tf-checks b.tf-mono:has-text("198.51.100.23")').waitFor({ timeout: 15_000 })
    await defiler('section:has(input[aria-label="Nom ou adresse à vérifier"])')(p)
  })
  await nav.capture(a, 'outils-resultats', '/outils', '.tf-run', defiler('.tf-run', 2))
  await nav.capture(a, 'outils-calculs', '/outils', '.tf-run', defiler('.tf-cols-3'))
  await nav.capture(a, 'alertes', '/alertes', '.tf-alert')
  await nav.capture(a, 'adresses', '/adresses', 'table')
  await nav.capture(a, 'adresses-regles', '/adresses', 'table', defiler('.tf-rule-form'))
  await nav.capture(a, 'sondes', '/sondes', '.tf-probe')
  await nav.capture(a, 'sonde-ajouter', '/sondes', '.tf-probe', cliquer('button:has-text("Ajouter une sonde")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'equipe', '/equipe', '.team-list')
  await nav.capture(a, 'equipe-nouvel-acces', '/equipe', '.team-list', cliquer('button:has-text("Nouvel accès")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'parametres', '/parametres', 'form.form-card')
  await nav.capture(a, 'parametres-licence', '/parametres', 'form.form-card', defiler('h2:has-text("Licence")'))
  await nav.capture(a, 'parametres-securite', '/parametres', 'form.form-card', defiler('h2:has-text("Sécurité")'))

  // Utilisateur
  const u = await nav.ouvrir('revue-utilisateur')
  await nav.capture(u, 'utilisateur-tableau-de-bord', '/', '.tf-hero')
  await nav.capture(u, 'utilisateur-connexions', '/connexions', 'table')
  await nav.capture(u, 'utilisateur-alertes', '/alertes', '.tf-alert')
  await nav.capture(u, 'utilisateur-sondes', '/sondes', '.tf-probe')

  // Téléphone
  const ta = await nav.ouvrir('revue', { tel: true })
  await nav.capture(ta, 'tableau-de-bord', '/', '.tf-hero')
  await nav.capture(ta, 'alertes', '/alertes', '.tf-alert')
  const tu = await nav.ouvrir('revue-utilisateur', { tel: true })
  await nav.capture(tu, 'appareils', '/appareils', '.tf-device')
  await nav.capture(tu, 'test-debit', '/debit', '.tf-speed')
}

export const nom = 'IAM TRAFFIC'
export const pdf = 'IAM-TRAFFIC-Manuel-utilisation.pdf'
