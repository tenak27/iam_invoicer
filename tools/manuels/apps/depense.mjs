// Plan de captures du manuel d'IAM DÉPENSE : deux rôles, administrateur (« revue ») et utilisateur.
// DÉPENSE n'ouvre pas d'espace de revue (src/server/app.ts ne passe pas « review » à la démonstration) : l'instance
// locale démarre donc par ce fichier (options.instance.entree), qui lance le serveur compilé, ouvre un espace de
// démonstration (/api/socle/demo, données fictives) et y crée le compte « revue » (administrateur) avec le mot de
// passe aléatoire de l'instance. Le compte utilisateur est créé ensuite par le plan (Équipe → Nouvel accès).
// Tout reste sur l'instance locale jetable.
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-depense'
export const port = 8319
export const options = { instance: { entree: '../iam-erp/tools/manuels/apps/depense.mjs' }, navigateur: { cle: 'iam-depense.token' } }
export const nom = 'IAM DÉPENSE'
export const pdf = 'IAM-DEPENSE-Manuel-utilisation.pdf'

async function appel(app, tok, name, args = {}) {
  const r = await fetch(app.base + '/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: JSON.stringify({ name, args }) })
  const j = await r.json()
  if (!j.ok) throw new Error(`${name} : ${j.error}`)
  return j.data
}

/** Instance locale (lancée par demarrer() avec ce fichier pour entrée) : serveur, espace fictif, compte « revue ». */
async function instance() {
  createRequire(import.meta.url)(join(depot, 'out/server/server.cjs'))
  const base = `http://127.0.0.1:${process.env.PORT}`
  let demo = null
  for (let i = 0; i < 90 && !demo; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    const r = await fetch(base + '/api/socle/demo', { method: 'POST' }).catch(() => null)
    if (!r) continue
    const j = await r.json()
    if (!j.ok) throw new Error(`Démonstration refusée : ${j.error}`)
    demo = j.data.token
  }
  if (!demo) throw new Error('Serveur injoignable.')
  const app = { base }
  const moi = await appel(app, demo, 'auth.me')
  await appel(app, demo, 'team.save', { id: moi.id, role: 'admin', full_name: 'Salif Zongo', phone: '' })
  await appel(app, demo, 'team.save', { role: 'admin', full_name: 'Awa Ouédraogo', username: 'revue', password: process.env.REVUE_PASSWORD, phone: '' })
  try {
    const c = await appel(app, demo, 'company.get')
    await appel(app, demo, 'company.save', { ...c, manager_name: 'Awa Ouédraogo' })
  } catch (e) { console.log('Responsable inchangé :', e.message) }
  console.log('Espace de revue prêt : revue')
}

/** Remplit un champ d'une fenêtre par son libellé (composant Field : <label> qui contient le champ). */
const champ = (p, libelle) => p.locator(`.modal label.field:has(.field-label:text-is("${libelle}"))`).locator('input, select').first()

export async function plan({ nav, app, cliquer }) {
  // Préparation : le compte utilisateur de l'espace (instance locale seulement)
  const admin = await jeton(app, 'revue')
  await appel(app, admin, 'team.save', { role: 'utilisateur', full_name: 'Mariam Traoré', username: 'revue-utilisateur', password: app.motDePasse, phone: '' })
  // Deux transferts entre portefeuilles (la démonstration n'en contient pas)
  const porte = await appel(app, admin, 'wallets.list')
  const id = (nom) => (Array.isArray(porte) ? porte : porte.items ?? []).find((w) => w.name === nom)?.id
  const jour = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
  await appel(app, admin, 'transactions.save', { kind: 'transfert', amount: 50000, wallet_id: id('Compte BOA'), to_wallet_id: id('Orange Money'), date: jour(6), label: 'Recharge Orange Money', method: 'virement' })
  await appel(app, admin, 'transactions.save', { kind: 'transfert', amount: 25000, wallet_id: id('Espèces'), to_wallet_id: id('Épargne'), date: jour(2), label: 'Mise de côté du mois', method: 'especes' })

  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  const accueil = await nav.ouvrir(null, { adresse: 'https://depense.iamtechnology.store/app/' })
  await nav.capture(accueil, 'connexion', null, 'input[type=password]')

  // Administrateur
  const a = await nav.ouvrir('revue')
  await nav.capture(a, 'tableau-de-bord', '/', '.kpi-strip, main h2')
  await nav.capture(a, 'tableau-de-bord-suite', '/', 'main h2', async (p) => {
    await p.locator('h2:has-text("Budgets du mois")').evaluate((h) => h.closest('.card, section, div')?.scrollIntoView({ block: 'start' }))
  })
  await nav.capture(a, 'recherche', '/', 'main h2', async (p) => {
    await p.locator('button[aria-label="Rechercher (Ctrl+K)"]').click()
    await p.waitForTimeout(400)
    await p.keyboard.type('Orange')
  })
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'portefeuilles', '/portefeuilles', '.wallet-card')
  await nav.capture(a, 'portefeuille-nouveau', '/portefeuilles', '.wallet-card', cliquer('.page-actions button:has-text("Portefeuille")'))
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'portefeuille-ajuster', '/portefeuilles', '.wallet-card', cliquer('.wallet-card:has-text("Orange Money") button[aria-label="Ajuster le solde"]'))
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'transactions', '/transactions', '.tx-list')
  await nav.capture(a, 'operation-nouvelle', '/transactions', '.tx-list', async (p) => {
    await p.locator('.page-actions button:has-text("Opération")').click()
    await p.waitForTimeout(600)
    await champ(p, 'Montant').fill('12500')
    await champ(p, 'Catégorie').selectOption({ label: 'Alimentation' })
    await champ(p, 'Moyen').selectOption({ label: 'Mobile Money' })
    await champ(p, 'Libellé').fill('Courses au marché de Nabi-Yaar')
  })
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'transferts', '/transferts', 'main h1')
  await nav.capture(a, 'transfert-nouveau', '/transferts', 'main h1', async (p) => {
    await p.locator('.page-actions button:has-text("Transfert")').click()
    await p.waitForTimeout(600)
    await champ(p, 'Montant').fill('50000')
    await champ(p, 'Depuis').selectOption({ label: 'Compte BOA' })
    await champ(p, 'Vers').selectOption({ label: 'Orange Money' })
    await champ(p, 'Libellé').fill('Recharge Orange Money')
  })
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'projets', '/projets', '.project-card')
  await nav.capture(a, 'projet-detail', '/projets', '.project-card', cliquer('.project-card:has-text("Rénovation") button[aria-label="Détails"]'))
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'projet-nouveau', '/projets', '.project-card', cliquer('.page-actions button:has-text("Projet")'))
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'recurrences', '/recurrences', '.rows')
  await nav.capture(a, 'recurrence-nouvelle', '/recurrences', '.rows', cliquer('.page-actions button:has-text("Récurrence")'))
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'budgets', '/budgets', '.budget-list')
  await nav.capture(a, 'rapports', '/rapports', '.card-head')
  await nav.capture(a, 'rapports-suite', '/rapports', '.card-head', async (p) => {
    await p.locator('h2:has-text("Par portefeuille")').evaluate((h) => h.closest('.grid-2')?.scrollIntoView({ block: 'start' }))
  })
  await nav.capture(a, 'categories', '/categories', '.cat-list')
  await nav.capture(a, 'categorie-nouvelle', '/categories', '.cat-list', cliquer('.page-actions button:has-text("Catégorie")'))
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'equipe', '/equipe', '.team-list')
  await nav.capture(a, 'equipe-acces', '/equipe', '.team-list', cliquer('.page-actions button:has-text("Nouvel accès")'))
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'parametres', '/parametres', 'main h2')
  await nav.capture(a, 'parametres-securite', '/parametres', 'main h2', async (p) => {
    await p.locator('h2:has-text("Sécurité")').evaluate((h) => h.closest('section')?.scrollIntoView({ block: 'start' }))
  })

  // Utilisateur
  const u = await nav.ouvrir('revue-utilisateur')
  await nav.capture(u, 'utilisateur-tableau-de-bord', '/', 'main h2')
  await nav.capture(u, 'utilisateur-parametres', '/parametres', 'main h2')

  // Téléphone
  const tu = await nav.ouvrir('revue-utilisateur', { tel: true })
  await nav.capture(tu, 'utilisateur-tableau-de-bord', '/', 'main h2')
  await nav.capture(tu, 'utilisateur-operation', '/transactions', '.tx-list', async (p) => {
    await p.locator('.page-actions button:has-text("Opération")').click()
    await p.waitForTimeout(600)
    await champ(p, 'Montant').fill('2500')
    await champ(p, 'Catégorie').selectOption({ label: 'Transport' })
    await champ(p, 'Libellé').fill('Taxi pour le bureau')
  })
  await tu.keyboard.press('Escape')
  await tu.reload()
  await nav.capture(tu, 'utilisateur-budgets', '/budgets', '.budget-list')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await instance()
