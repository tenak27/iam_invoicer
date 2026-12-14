// Plan de captures du manuel d'IAM RESTO. L'espace de revue n'ouvre que « revue » (administrateur) : les autres
// postes (manager, caissier, cuisinier, serveur, comptable) sont créés ici, sur l'instance locale jetable seulement,
// par l'API de l'application (Équipe → Nouvel accès), avec le mot de passe aléatoire de l'instance. Le client
// attablé n'a pas de compte : il ouvre la carte par le QR de sa table (#/t/<jeton>).
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-resto'
export const port = 8318
export const options = { navigateur: { cle: 'iam-resto.token' } }
export const nom = 'IAM RESTO'
export const pdf = 'IAM-RESTO-Manuel-utilisation.pdf'

const POSTES = [
  ['manager', 'Moussa Ouédraogo'],
  ['caissier', 'Aïcha Sawadogo'],
  ['cuisinier', 'Issouf Kaboré'],
  ['serveur', 'Fatimata Zongo'],
  ['comptable', 'Paul Compaoré']
]

/** Appel de l'API de l'instance locale : POST /api/call { name, args }. */
async function appel(app, tok, name, args = {}) {
  const r = await fetch(app.base + '/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: JSON.stringify({ name, args }) })
  const j = await r.json()
  if (!j.ok) throw new Error(`${name} : ${j.error}`)
  return j.data
}

export async function plan({ nav, app, cliquer }) {
  // ── Préparation de l'instance locale : comptes des postes, présences, planning, une commande à cuire ──
  const admin = await jeton(app, 'revue')
  for (const [role, full_name] of POSTES)
    await appel(app, admin, 'team.save', { role, full_name, username: `revue-${role}`, password: app.motDePasse, phone: '' })
  const membres = await appel(app, admin, 'staff.members')
  const idDe = (role) => membres.find((m) => m.role === role)?.id
  for (const role of ['manager', 'caissier', 'cuisinier', 'serveur']) await appel(app, admin, 'staff.clock', { user_id: idDe(role), kind: 'in' })
  const jour = new Date().toISOString().slice(0, 10)
  for (const [role, start_time, end_time, note] of [
    ['manager', '09:00', '17:00', 'Ouverture et commandes fournisseurs'],
    ['cuisinier', '10:00', '22:00', 'Cuisine'],
    ['caissier', '11:00', '23:00', 'Caisse, service du midi et du soir'],
    ['serveur', '17:30', '23:30', 'Service du soir, terrasse'],
    ['comptable', '08:00', '12:00', 'Pièces de la semaine']
  ]) await appel(app, admin, 'staff.saveShift', { user_id: idDe(role), date: jour, start_time, end_time, note })

  const salles = await appel(app, admin, 'floor.list')
  const tables = salles.flatMap((s) => s.tables.map((t) => ({ ...t, salle: s.name })))
  const table = (salle, label) => tables.find((t) => t.salle === salle && t.label === label)
  const plats = (await appel(app, admin, 'menu.list')).flatMap((c) => c.dishes)
  const plat = (n) => plats.find((d) => d.name === n).id
  // Commande prise par la serveuse en terrasse, validée par la caisse : elle attend la cuisson à l'écran cuisine
  const serveur = await jeton(app, 'revue-serveur')
  const cmd = await appel(app, serveur, 'orders.place', { table_id: table('Terrasse', 'T3').id, items: [{ dish_id: plat('Tô sauce gombo'), qty: 2, option_ids: [], comment: 'Sauce à part' }, { dish_id: plat('Bissap'), qty: 2, option_ids: [], comment: '' }] })
  await appel(app, await jeton(app, 'revue-caissier'), 'orders.advance', { id: cmd.order_id, to: 'validee' })

  // ── Écran de connexion : celui du service en ligne (rien n'y est saisi) ──
  const accueil = await nav.ouvrir(null, { adresse: 'https://restaurant.iamtechnology.store/app/' })
  await nav.capture(accueil, 'connexion', null, 'input[type=password]')

  // ── Le client attablé : carte par le QR de la table Intérieur 1, sur son téléphone ──
  const qr = table('Intérieur', '1').token
  const cl = await nav.ouvrir(null, { tel: true, adresse: `${app.app}#/t/${qr}` })
  await nav.capture(cl, 'client-carte', null, '.pub-dish')
  await nav.capture(cl, 'client-plat', null, '.pub-dish', async (p) => {
    await p.locator('.pub-dish:has-text("Brochettes")').click()
    await p.locator('.pub-opt:has-text("À point")').click()
    await p.locator('.pub-opt:has-text("Frites")').click()
  })
  await cl.locator('.pub-sheet .pub-btn').click()
  await cl.waitForTimeout(500)
  await cl.locator('.pub-dish:has-text("Bissap")').click()
  await cl.locator('.pub-qty button:has-text("+")').click()
  await cl.locator('.pub-sheet .pub-btn').click()
  await nav.capture(cl, 'client-panier', null, '.pub-cartbar', cliquer('.pub-cartbar'))
  await cl.locator('.pub-sheet .pub-btn:has-text("Envoyer")').click()
  await nav.capture(cl, 'client-suivi', null, '.pub-track')

  // ── Administrateur ──
  const a = await nav.ouvrir('revue')
  await nav.capture(a, 'tableau-de-bord', '/', '.salle-grid')
  await nav.capture(a, 'tableau-de-bord-salle', '/', '.salle-grid', async (p) => { await p.locator('.occupancy-counts').evaluate((e) => e.scrollIntoView({ block: 'start' })) })
  await nav.capture(a, 'carte', '/carte', '.menu-dish')
  await nav.capture(a, 'carte-plat', '/carte', '.menu-dish', cliquer('.menu-dish:has-text("Brochettes") button[aria-label="Modifier"]'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'fiche-technique', '/carte', '.menu-dish', cliquer('.menu-dish:has-text("Riz gras") button[aria-label="Fiche technique"]'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'salle', '/salle', 'button[aria-label="QR code"]')
  await nav.capture(a, 'salle-qr', '/salle', 'button[aria-label="QR code"]', cliquer('button[aria-label="QR code"]'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'addition-ligne', '/caisse', '.table-chip.asks-bill', async (p) => {
    await p.locator('.table-chip.asks-bill').click()
    await p.waitForTimeout(900)
    await p.locator('.pay-more').first().click()
  })
  await a.keyboard.press('Escape')
  await a.keyboard.press('Escape')
  await nav.capture(a, 'reservations', '/reservations', '.rs-resa-list')
  await nav.capture(a, 'reservation-nouvelle', '/reservations', '.rs-resa-list', cliquer('.page-actions button:has-text("Réservation")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'fournisseurs', '/fournisseurs', '.rows')
  await nav.capture(a, 'stock', '/stock', '.rows')
  await nav.capture(a, 'achats', '/achats', '.rows')
  await nav.capture(a, 'achat', '/achats', '.rows', cliquer('li:has-text("N°2") button[aria-label="Voir / modifier"]'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'personnel', '/personnel', '.rows')
  await nav.capture(a, 'clotures', '/clotures', '.reg-item')
  await nav.capture(a, 'cloture', '/clotures', '.reg-item', cliquer('.reg-item:has-text("Caisse n°2")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'comptabilite', '/comptabilite', 'main h2')
  await nav.capture(a, 'rapports', '/rapports', 'main h2')
  await nav.capture(a, 'rapports-marge', '/rapports', 'main h2', async (p) => {
    await p.locator('h2:has-text("Coût matière et marge")').evaluate((h) => h.closest('section, .card')?.scrollIntoView({ block: 'start' }))
  })
  await nav.capture(a, 'plat-du-jour', '/plat-du-jour', 'main h2')
  await nav.capture(a, 'equipe', '/equipe', 'main')
  await nav.capture(a, 'parametres', '/parametres', 'main h2')

  // ── Manager ──
  const m = await nav.ouvrir('revue-manager')
  await nav.capture(m, 'manager-parametres', '/parametres', 'main h2')

  // ── Caissier ──
  const k = await nav.ouvrir('revue-caissier')
  await nav.capture(k, 'caissier-caisse', '/caisse', '.reg-bar')
  await nav.capture(k, 'caissier-addition', '/caisse', '.table-chip.asks-bill', cliquer('.table-chip.asks-bill'))
  await k.keyboard.press('Escape')
  await nav.capture(k, 'caissier-sortie', '/caisse', '.reg-bar', cliquer('.reg-actions button:has-text("Entrée / sortie")'))
  await k.keyboard.press('Escape')
  await nav.capture(k, 'caissier-cloture', '/caisse', '.reg-bar', cliquer('.reg-actions button:has-text("Clôturer")'))
  await k.keyboard.press('Escape')

  // ── Cuisinier ──
  const c = await nav.ouvrir('revue-cuisinier')
  await nav.capture(c, 'cuisine', '/cuisine', '.kds-card')
  await nav.capture(c, 'cuisinier-carte', '/carte', '.menu-dish')

  // ── Serveur ──
  const s = await nav.ouvrir('revue-serveur')
  await nav.capture(s, 'service', '/service', '.kds-card')
  await nav.capture(s, 'serveur-commande', '/service', '.kds-card', async (p) => {
    await p.locator('.page-actions button:has-text("Prendre une commande")').click()
    await p.waitForTimeout(800)
    await p.locator('.modal select').selectOption({ label: 'Intérieur · 2' })
    for (const n of ['Riz gras', 'Riz gras', 'Eau minérale']) { await p.locator(`.dish-pick:has-text("${n}")`).click(); await p.waitForTimeout(200) }
    await p.locator('.modal-body').evaluate((e) => { e.scrollTop = 0 })
  })
  await s.keyboard.press('Escape')

  // ── Comptable ──
  const co = await nav.ouvrir('revue-comptable')
  await nav.capture(co, 'comptable-tableau-de-bord', '/', '.salle-grid')

  // ── Téléphone (personnel) ──
  const ts = await nav.ouvrir('revue-serveur', { tel: true })
  await nav.capture(ts, 'serveur-service', '/service', '.kds-card')
  const tc = await nav.ouvrir('revue-cuisinier', { tel: true })
  await nav.capture(tc, 'cuisine', '/cuisine', '.kds-card')
  const tk = await nav.ouvrir('revue-caissier', { tel: true })
  await nav.capture(tk, 'caissier-caisse', '/caisse', '.reg-bar')
}
