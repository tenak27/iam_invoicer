// Plan de captures du manuel d'IAM DÉPENSE : deux rôles, administrateur (« revue ») et utilisateur.
// L'espace de revue de l'instance locale (option review de la démonstration) ouvre « revue », l'administratrice
// fictive Awa Ouédraogo, sur les données de démonstration (portefeuilles, récurrences, transferts, opérations
// prévues). Le compte utilisateur est créé par le plan (Équipe → Nouvel accès), avec le mot de passe aléatoire de
// l'instance, et un reçu fictif est joint à une dépense pour montrer les justificatifs. Tout reste sur l'instance
// locale jetable.
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-depense'
export const port = 8319
export const options = { navigateur: { cle: 'iam-depense.token' } }
export const nom = 'IAM DÉPENSE'
export const pdf = 'IAM-DEPENSE-Manuel-utilisation.pdf'

async function appel(app, tok, name, args = {}) {
  const r = await fetch(app.base + '/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: JSON.stringify({ name, args }) })
  const j = await r.json()
  if (!j.ok) throw new Error(`${name} : ${j.error}`)
  return j.data
}

/** Remplit un champ d'une fenêtre par son libellé (composant Field : <label> qui contient le champ). */
const champ = (p, libelle) => p.locator(`.modal label.field:has(.field-label:text-is("${libelle}"))`).locator('input, select').first()

/** Ticket de caisse fictif dessiné dans la page (JPEG) : image et vignette, en data URL. */
const ticket = (page, montant) => page.evaluate((montant) => {
  const fcfa = (n) => n.toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ') + ' FCFA'
  const lignes = [['Riz parfumé 5 kg', 0.46], ['Huile 1 L', 0.14], ['Tomates', 0.12], ['Oignons', 0.1], ['Savon', 0.08]]
  const prix = lignes.map(([, part]) => Math.round((montant * part) / 50) * 50)
  prix.push(montant - prix.reduce((a, b) => a + b, 0))
  lignes.push(['Divers', 0])
  const c = document.createElement('canvas')
  c.width = 560; c.height = 820
  const g = c.getContext('2d')
  g.fillStyle = '#efe9dd'; g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#fffdf8'; g.fillRect(40, 30, 480, 760)
  g.fillStyle = '#222'; g.textAlign = 'center'
  g.font = 'bold 30px Courier New, monospace'; g.fillText('ALIMENTATION', 280, 100)
  g.font = '22px Courier New, monospace'; g.fillText('Ouagadougou', 280, 136)
  g.fillText(new Date().toLocaleDateString('fr-FR'), 280, 168)
  g.textAlign = 'left'; g.font = '22px Courier New, monospace'
  let y = 230
  lignes.forEach(([libelle], i) => {
    g.fillText(libelle, 70, y)
    g.textAlign = 'right'; g.fillText(fcfa(prix[i]), 490, y); g.textAlign = 'left'
    y += 46
  })
  g.fillText('-'.repeat(32), 70, y); y += 52
  g.font = 'bold 26px Courier New, monospace'; g.fillText('TOTAL', 70, y)
  g.textAlign = 'right'; g.fillText(fcfa(montant), 490, y)
  g.textAlign = 'center'; g.font = '20px Courier New, monospace'; g.fillText('Merci de votre visite', 280, y + 90)
  const image = c.toDataURL('image/jpeg', 0.85)
  const v = document.createElement('canvas')
  v.width = 160; v.height = Math.round((160 * c.height) / c.width)
  v.getContext('2d').drawImage(c, 0, 0, v.width, v.height)
  return { image, thumb: v.toDataURL('image/jpeg', 0.7) }
}, montant)

export async function plan({ nav, app, cliquer }) {
  // Préparation : le compte utilisateur de l'espace (instance locale seulement)
  const admin = await jeton(app, 'revue')
  await appel(app, admin, 'team.save', { role: 'utilisateur', full_name: 'Mariam Traoré', username: 'revue-utilisateur', password: app.motDePasse, phone: '' })

  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  const accueil = await nav.ouvrir(null, { adresse: 'https://depense.iamtechnology.store/app/' })
  await nav.capture(accueil, 'connexion', null, 'input[type=password]')

  // Administrateur
  const a = await nav.ouvrir('revue')

  // Un reçu fictif joint à la dernière dépense d'alimentation du mois (justificatifs)
  const debut = new Date().toISOString().slice(0, 8) + '01'
  const { rows } = await appel(app, admin, 'transactions.list', { kind: 'depense', planned: false, from: debut })
  const achat = rows.find((t) => t.category_name === 'Alimentation') ?? rows[0]
  await appel(app, admin, 'media.add', { owner: 'transaction', owner_id: achat.id, photos: [await ticket(a, Number(achat.amount))] })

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
    await champ(p, 'Portefeuille').selectOption({ label: 'Espèces' })
    await champ(p, 'Catégorie').selectOption({ label: 'Alimentation' })
    await champ(p, 'Moyen').selectOption({ label: 'Espèces' })
    await champ(p, 'Libellé').fill('Courses au marché de Nabi-Yaar')
  })
  await a.keyboard.press('Escape')
  await a.reload()
  // Opération prévue : le bouton Valider (coche verte) la fait compter dans le solde ; la dernière ligne
  // planifiée, pour que l'infobulle ne soit pas coupée par le haut de la liste
  await nav.capture(a, 'operation-valider', '/transactions', '.tx-list', async (p) => {
    await p.locator('.tx-list li:has-text("planifiée") button[aria-label="Valider"]').last().hover()
  })
  // Justificatifs : la fenêtre de l'opération qui porte le reçu
  await nav.capture(a, 'operation-justificatifs', '/transactions', '.tx-list', async (p) => {
    await p.locator(`.tx-list li:has-text("1 justificatif") button[aria-label="Modifier"]`).first().click()
    await p.locator('.modal .receipts .thumb-open img').first().waitFor({ timeout: 10_000 })
    await p.locator('.modal .receipts').scrollIntoViewIfNeeded()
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
  await nav.capture(a, 'recurrences', '/recurrences', '.rec-list')
  await nav.capture(a, 'recurrence-nouvelle', '/recurrences', '.rec-list', cliquer('.page-actions button:has-text("Récurrence")'))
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
    await champ(p, 'Portefeuille').selectOption({ label: 'Orange Money' })
    await champ(p, 'Catégorie').selectOption({ label: 'Transport' })
    await champ(p, 'Moyen').selectOption({ label: 'Mobile Money' })
    await champ(p, 'Libellé').fill('Taxi pour le bureau')
  })
  await tu.keyboard.press('Escape')
  await tu.reload()
  await nav.capture(tu, 'utilisateur-budgets', '/budgets', '.budget-list')
}
