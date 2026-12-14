// Plan de captures du manuel d'IAM MAILS. Le logiciel n'a pas de rôles : chaque compte est personnel
// (ses boîtes, ses règles, ses brouillons). Le manuel suit donc des profils d'usage : le compte de
// l'espace de démonstration (revue, deux boîtes fictives) pour l'usage quotidien et avancé, et un
// compte neuf créé ici sur l'instance locale jetable pour les premiers pas (aucune boîte encore).
import { randomBytes } from 'node:crypto'
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-mails'
export const port = 8312
// SECRETS_KEY est obligatoire en production : clé jetable tirée ici pour l'instance locale (aucune boîte réelle)
export const options = { instance: { env: { SECRETS_KEY: randomBytes(32).toString('hex') } }, navigateur: { cle: 'iam-mails.token' } }

/** Appel de l'API de l'instance locale (POST /api/call { name, args }). */
async function appel(app, tok, name, args = {}) {
  const r = await fetch(app.base + '/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: JSON.stringify({ name, args }) })
  const j = await r.json().catch(() => ({}))
  if (!j.ok) throw new Error(`${name} : ${j.error ?? r.status}`)
  return j.data
}

/** Fait défiler jusqu'à un titre de section, en le laissant sous la barre du haut. */
const jusqua = (titre) => async (p) => {
  await p.locator(`h2:has-text("${titre}")`).first().evaluate((e) => {
    e.scrollIntoView({ block: 'start' })
    for (const s of [document.scrollingElement, document.querySelector('#main')]) if (s && s.scrollTop > 0) { s.scrollBy(0, -96); break }
  })
}

export async function plan({ nav, app, cliquer }) {
  const essai = async (nom, f) => { try { await f() } catch (e) { console.log(`✗ ${nom} :`, String(e?.message ?? e).split('\n')[0]) } }
  const tok = await jeton(app, 'revue')

  // Données de l'espace de démonstration : on retire le brouillon « préparé par l'IA » (IA non
  // connectée dans le manuel), on garde la réponse préparée au devis et on programme un message.
  const aValider = await appel(app, tok, 'drafts.list', { status: 'a_valider' })
  for (const d of aValider.filter((d) => d.source === 'ia')) await appel(app, tok, 'drafts.discard', { id: d.id })
  const devis = aValider.find((d) => d.source !== 'ia' && /devis/i.test(d.subject))
  const boites = await appel(app, tok, 'accounts.list')
  const prog = await appel(app, tok, 'drafts.compose', {})
  await appel(app, tok, 'drafts.save', { id: prog.id, account_id: boites[0].id, to_addresses: 'fatimata.compaore@cabinetaudit.exemple', cc_addresses: '', subject: 'Audit annuel : pièces transmises', body: 'Bonjour Madame Compaoré,<br><br>Vous trouverez ci-joint le grand livre et les relevés bancaires demandés pour l’audit annuel.<br><br>Cordialement,<br>Faso Commerce' })
  const lundi = new Date(); lundi.setDate(lundi.getDate() + ((8 - lundi.getDay()) % 7 || 7)); lundi.setHours(8, 0, 0, 0)
  await appel(app, tok, 'drafts.schedule', { id: prog.id, at: lundi.toISOString(), followUpDays: 3 })

  const ouvrir = (texte) => cliquer(`text=${texte}`)
  const recherche = 'input[aria-label="Rechercher dans les messages"]'

  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  await essai('connexion', async () => {
    const accueil = await nav.ouvrir(null, { adresse: 'https://mails.iamtechnology.store/app/' })
    await nav.capture(accueil, 'connexion', null, 'input[type=password]')
  })

  const a = await nav.ouvrir('revue')
  await essai('tableau-de-bord', () => nav.capture(a, 'tableau-de-bord', '/', '.hello-card'))
  await essai('palette', () => nav.capture(a, 'palette', '/', '.hello-card', async (p) => { await p.keyboard.press('Control+k'); await p.waitForTimeout(400); await p.keyboard.type('devis'); await p.waitForTimeout(900) }))
  await a.keyboard.press('Escape')

  // Brouillons d'abord (« Répondre » n'enregistre plus rien tant que la réponse n'est ni envoyée ni ouverte dans l'éditeur)
  await essai('a-valider', () => nav.capture(a, 'a-valider', '/drafts', '.rows'))
  if (devis) await essai('brouillon', () => nav.capture(a, 'brouillon', `/drafts/${devis.id}`, '.form-card'))
  await essai('brouillon-programmer', () => nav.capture(a, 'brouillon-programmer', null, '.form-card', cliquer('button:has-text("Programmer")')))
  await a.keyboard.press('Escape')
  await essai('programmes', () => nav.capture(a, 'programmes', '/drafts?status=programme', '.rows'))

  // Boîte unifiée et lecture
  await essai('boite', () => nav.capture(a, 'boite', '/inbox', recherche))
  await essai('message', () => nav.capture(a, 'message', '/inbox', recherche, ouvrir('Demande de devis')))
  await essai('message-reponse', () => nav.capture(a, 'message-reponse', '/inbox', recherche, async (p) => {
    await ouvrir('Réunion de chantier')(p)
    await p.locator('.reader button:has-text("Répondre")').first().click()
    await p.waitForTimeout(500)
  }))
  await essai('message-plus-tard', () => nav.capture(a, 'message-plus-tard', '/inbox', recherche, async (p) => {
    await ouvrir('Rapport des ventes')(p)
    await p.locator('.reader [title="Rappeler plus tard"]').first().click()
    await p.waitForTimeout(600)
  }))
  await essai('mise-de-cote', async () => { await a.locator('text=Demain matin').first().click(); await a.waitForTimeout(1200) })
  await essai('en-attente', () => nav.capture(a, 'en-attente', '/inbox?state=snoozed', 'main'))
  await essai('a-repondre', () => nav.capture(a, 'a-repondre', '/inbox?filter=needs_reply', recherche))
  await essai('selection', () => nav.capture(a, 'selection', '/inbox', 'input[aria-label^="Sélectionner"]', async (p) => {
    const cases = p.locator('input[aria-label^="Sélectionner"]')
    for (const i of [2, 3, 4]) { await cases.nth(i).click(); await p.waitForTimeout(250) }
  }))
  await essai('recherche', () => nav.capture(a, 'recherche', '/inbox', recherche, async (p) => {
    await p.locator(recherche).fill('facture')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(1200)
  }))
  await essai('raccourcis', () => nav.capture(a, 'raccourcis', '/inbox', 'input[aria-label^="Sélectionner"]', async (p) => { await p.locator('h1, .page-title').first().click().catch(() => {}); await p.keyboard.press('?') }))
  await a.keyboard.press('Escape')
  await essai('notifications', () => nav.capture(a, 'notifications', '/notifications', '.notices-groups'))
  await essai('nouveau-message', () => nav.capture(a, 'nouveau-message', '/', '.hello-card', async (p) => {
    await p.locator('[aria-label="Nouveau message"]').first().click()
    await p.locator('.form-card').first().waitFor()
    await p.locator('.form-card input:not([type])').nth(0).fill('clarisse.some@fasocommerce.exemple')
    await p.locator('.form-card input').nth(2).fill('Rapport des ventes d’octobre')
    await p.locator('.form-card [contenteditable="true"]').first().click()
    await p.keyboard.type('Bonjour Clarisse,\n\nMerci pour le rapport. Je le relis et te renvoie mes remarques jeudi.\n\nBonne journée')
    await p.waitForTimeout(400)
  }))

  // Expéditeurs, automatisation, réglages
  await essai('expediteurs-tous', () => nav.capture(a, 'expediteurs-tous', '/senders?filter=all', '.sender-list'))
  await essai('expediteur', () => nav.capture(a, 'expediteur', '/senders?filter=all', '.sender-list', cliquer('.sender-open:has-text("Mariam")')))
  await a.keyboard.press('Escape')
  await essai('regles', () => nav.capture(a, 'regles', '/rules', '.rule-list'))
  await essai('regle-nouvelle', () => nav.capture(a, 'regle-nouvelle', '/rules', '.rule-list', async (p) => {
    await p.locator('button:has-text("Nouvelle règle")').first().click()
    await p.waitForTimeout(800)
    await p.locator('.presets .chip').first().click().catch(() => {})
  }))
  await a.keyboard.press('Escape')
  await essai('syntheses', () => nav.capture(a, 'syntheses', '/digests', '.digest'))
  await essai('boites', () => nav.capture(a, 'boites', '/accounts', '.account-grid'))
  await essai('boite-dossiers', () => nav.capture(a, 'boite-dossiers', '/accounts', '.account-grid', cliquer('button:has-text("Dossiers")')))
  await a.keyboard.press('Escape')
  await essai('boite-ajout', () => nav.capture(a, 'boite-ajout', '/accounts?add=1', '.provider-grid'))
  await essai('boite-ajout-gmail', () => nav.capture(a, 'boite-ajout-gmail', null, '.provider-grid', cliquer('.provider:has-text("Gmail")')))
  await a.keyboard.press('Escape')
  await essai('parametres', () => nav.capture(a, 'parametres', '/settings', '.form-card'))
  await essai('parametres-licence', () => nav.capture(a, 'parametres-licence', '/settings', '.form-card', async (p) => {
    await p.locator('h2:has-text("Intelligence artificielle")').first().evaluate((e) => {
      const s = e.closest('section').nextElementSibling
      s?.scrollIntoView({ block: 'start' })
      for (const c of [document.scrollingElement, document.querySelector('#main')]) if (c && c.scrollTop > 0) { c.scrollBy(0, -96); break }
    })
  }))
  await essai('parametres-securite', () => nav.capture(a, 'parametres-securite', '/settings', '.form-card', jusqua('Sécurité')))

  // Premiers pas : sur un serveur neuf, le premier compte se crée par « Première ouverture »
  // (instance locale seulement) ; il n'a encore aucune boîte.
  await essai('premiers-pas', async () => {
    const login = 'awa.ouedraogo@exemple.bf'
    const r = await fetch(app.base + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: login, full_name: 'Awa Ouédraogo', password: app.motDePasse, device: 'Manuel (instance locale)' }) })
    const j = await r.json().catch(() => ({}))
    if (!j.ok) throw new Error('première ouverture : ' + (j.error ?? r.status))
    const n = await nav.ouvrir(login)
    await nav.capture(n, 'premiers-pas', '/', '.onboarding')
  })

  // Téléphone
  const t = await nav.ouvrir('revue', { tel: true })
  await essai('mobile-tableau-de-bord', () => nav.capture(t, 'tableau-de-bord', '/', '.hello-card'))
  await essai('mobile-boite', () => nav.capture(t, 'boite', '/inbox', recherche))
  await essai('mobile-message', () => nav.capture(t, 'message', '/inbox', recherche, ouvrir('Réunion de chantier')))
  await essai('mobile-notifications', () => nav.capture(t, 'notifications', '/notifications', '.notices-groups'))
}

export const nom = 'IAM MAILS'
export const pdf = 'IAM-MAILS-Manuel-utilisation.pdf'
