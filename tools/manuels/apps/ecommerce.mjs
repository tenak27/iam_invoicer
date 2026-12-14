// Plan de captures du manuel d'IAM E-COMMERCE : administrateur (revue), vendeur (revue-vendeur) et
// client final sur la vitrine publique de la boutique de démonstration — instance locale jetable.
// Le compte client de la vitrine et ses commandes sont créés ici, sur l'instance locale seulement.
import { randomBytes } from 'node:crypto'
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-ecommerce'
export const port = 8313
export const options = { navigateur: { cle: 'iam-ecommerce.token' } }
export const nom = 'IAM E-COMMERCE'
export const pdf = 'IAM-ECOMMERCE-Manuel-utilisation.pdf'

/** Appel de l'API de l'instance locale (POST /api/call). */
async function appel(app, token, name, args = {}) {
  const r = await fetch(app.base + '/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ name, args }) })
  const j = await r.json()
  if (!j.ok) throw new Error(`${name} : ${j.error}`)
  return j.data
}

/** Vitrine publique de l'instance locale (/api/public/…). */
async function vitrine(app, path, body, token) {
  const r = await fetch(app.base + '/api/public/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
  const j = await r.json()
  if (!j.ok) throw new Error(`${path} : ${j.error}`)
  return j.data
}

const pause = (page, ms = 700) => page.waitForTimeout(ms)
// Fait défiler jusqu'à un bloc ; « marge » le garde sous la barre du haut
const defiler = (sel, block = 'start', marge = 0) => async (page) => {
  await page.locator(sel).first().evaluate((e, [b, m]) => {
    e.scrollIntoView({ block: b })
    let s = e.parentElement
    while (s && s.scrollHeight <= s.clientHeight + 1) s = s.parentElement
    if (m) (s ?? document.scrollingElement).scrollBy(0, -m)
  }, [block, marge])
  await pause(page)
}
const bouton = (nom) => async (page) => { await page.getByRole('button', { name: nom, exact: true }).first().click(); await pause(page) }

export async function plan({ nav, app, cliquer }) {
  const enLigne = (page) => page.evaluate((base) => {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n; (n = w.nextNode());) if (n.nodeValue.includes(base)) n.nodeValue = n.nodeValue.replaceAll(base, 'https://ecommerce.iamtechnology.store')
  }, app.base)
  const puis = (...etapes) => async (page) => { for (const e of etapes) await e(page) }
  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  const accueil = await nav.ouvrir(null, { adresse: 'https://ecommerce.iamtechnology.store/app/' })
  await nav.capture(accueil, 'connexion', null, 'input[type=password]')

  // Données de la démonstration : boutique, commandes et produits à montrer
  const ta = await jeton(app, 'revue')
  const { slug } = await appel(app, ta, 'auth.me')
  const commandes = await appel(app, ta, 'orders.list', { status: 'all' })
  const cmd = (client, etat) => commandes.find((o) => o.customer_name === client && o.status === etat)
  const enLivraison = cmd('Mariam Traoré', 'expediee')
  const nouvelle = cmd('Clarisse Zongo', 'nouvelle')
  const produits = await appel(app, ta, 'products.list', { filter: 'all' })
  const prod = (debut) => produits.find((p) => p.name.startsWith(debut))
  const karite = prod('Beurre de karité')

  // ── Administrateur ──
  const a = await nav.ouvrir('revue')
  await nav.capture(a, 'tableau-de-bord', '/', '.kpi-tiles')
  // Recherche (Ctrl+K) : un nom cherché dans les commandes, les produits ou les clients
  await nav.capture(a, 'recherche', '/', '.kpi-tiles', async (p) => {
    await p.keyboard.press('Control+k')
    await p.locator('.palette input').fill('Mariam')
    await pause(p)
  })
  await a.keyboard.press('Escape')
  await nav.capture(a, 'tableau-de-bord-suite', '/', '.kpi-tiles', puis(defiler('.share-card', 'start', 90), enLigne))
  await nav.capture(a, 'commandes', '/commandes', 'table.orders-table')
  await nav.capture(a, 'commande-nouvelle', '/commandes', 'table.orders-table', async (p) => {
    await p.locator('.btn-primary:has-text("Nouvelle commande")').click()
    await p.locator('.pick-products li').first().waitFor()
    for (const n of ['Miel pur', 'Lampe solaire']) await p.locator(`.pick-products li:has-text("${n}") button:has-text("Ajouter")`).click()
    const champs = p.locator('.new-order .form-grid input')
    await champs.nth(0).fill('Salamata Ouédraogo')
    await champs.nth(1).fill('76 54 32 10')
    await pause(p)
  })
  await nav.capture(a, 'commande', `/commandes/${enLivraison.id}`, '.steps-bar')
  await nav.capture(a, 'commande-paiement', null, '.steps-bar', bouton('Paiement reçu'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'commande-recu', `/commandes/${enLivraison.id}`, '.steps-bar', async (p) => { await bouton('Reçu')(p); await p.locator('.doc-share').waitFor() })
  await nav.capture(a, 'produits', '/produits', '.product-grid .product-card')
  await nav.capture(a, 'produit-nouveau', '/produits', '.product-grid', cliquer('.btn-primary:has-text("Produit")'))
  await nav.capture(a, 'produit', `/produits/${karite.id}`, '.kpis')
  await nav.capture(a, 'produit-stock', null, '.kpis', bouton('Stock'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'clients', '/clients', 'table')
  await nav.capture(a, 'codes-promo', '/codes-promo', 'table')
  await nav.capture(a, 'code-promo-nouveau', '/codes-promo', 'table', cliquer('.btn-primary:has-text("Nouveau code")'))
  await nav.capture(a, 'whatsapp-essai', '/whatsapp', '.wa-sim', async (p) => {
    for (const q of ['Bonjour', 'Vous avez des promotions ?', 'Livraison et paiement']) {
      await p.locator(`.wa-quick .fchip:text-is("${q}")`).click()
      await pause(p, 1200)
    }
  })
  await nav.capture(a, 'whatsapp-reglages', '/whatsapp', '[role=tab]', cliquer('[role=tab]:has-text("Réglages")'))
  await nav.capture(a, 'boutique', '/boutique', '.form-card', enLigne)
  await nav.capture(a, 'boutique-livraison', '/boutique', '.form-card', defiler('.form-card:has(h2:text-is("Livraison"))', 'center'))
  await nav.capture(a, 'equipe', '/equipe', '.team-list')
  await nav.capture(a, 'equipe-acces', '/equipe', '.team-list', cliquer('.btn-primary:has-text("Accès")'))
  await nav.capture(a, 'parametres', '/parametres', '.form-card')

  // ── Vendeur ──
  const v = await nav.ouvrir('revue-vendeur')
  await nav.capture(v, 'vendeur-tableau-de-bord', '/', '.kpi-tiles')
  await nav.capture(v, 'vendeur-commande', `/commandes/${nouvelle.id}`, '.steps-bar')
  await nav.capture(v, 'vendeur-codes-promo', '/codes-promo', 'table')

  // ── Client de la boutique : un compte client et deux commandes passées sur la vitrine (instance locale) ──
  const client = await vitrine(app, `shop/${slug}/account/register`, { name: 'Aminata Sanou', phone: '70 44 55 66', password: randomBytes(12).toString('base64url'), address: 'Cissin, près du marché' })
  const passer = (items, delivery, payment_method) =>
    vitrine(app, `shop/${slug}/order`, { items, customer_name: 'Aminata Sanou', customer_phone: '70 44 55 66', address: 'Cissin, près du marché', delivery, payment_method }, client.token)
  const livree = await passer([{ product_id: karite.id, qty: 2 }, { product_id: prod('Huile de baobab').id, qty: 1 }], 'livraison', 'orange_money')
  await passer([{ product_id: prod('Pagne').id, qty: 1 }], 'retrait', 'livraison')
  const mesCommandes = await appel(app, ta, 'orders.list', { status: 'all', q: 'Aminata' })
  for (const o of mesCommandes) {
    const etapes = o.number === livree.number ? ['confirmee', 'preparee', 'expediee', 'livree'] : ['confirmee']
    for (const status of etapes) await appel(app, ta, 'orders.setStatus', { id: o.id, status })
    if (o.number === livree.number) await appel(app, ta, 'orders.setPaid', { id: o.id, paid: true, payment_method: 'orange_money', payment_ref: 'PP204417' })
  }
  const suivi = (await appel(app, ta, 'orders.get', { id: enLivraison.id })).public_key

  const boutique = `/boutique/${slug}`
  const k = await nav.ouvrir(null, { adresse: `${app.app}#${boutique}` })
  await nav.capture(k, 'vitrine', null, '.sf-head')
  await nav.capture(k, 'vitrine-produits', null, '.sf-grid .sf-card', defiler('.sf-tools'))
  await nav.capture(k, 'vitrine-produit', `${boutique}/p/${karite.id}`, '.pd-body')
  await nav.capture(k, 'vitrine-panier', boutique, '.sf-head', async (p) => {
    await p.evaluate(([s, panier]) => {
      localStorage.setItem(`iam-ecommerce.cart.${s}`, JSON.stringify(panier))
      localStorage.setItem('iam-ecommerce.client', JSON.stringify({ name: 'Salif Ouattara', phone: '70 88 77 66', address: 'Gounghin, rue 9.12' }))
    }, [slug, { [karite.id]: 2, [prod('Miel pur').id]: 1, [prod('Bissap').id]: 2 }])
    await p.reload()
    await p.locator('.sf-head').waitFor()
    await pause(p, 1000)
    await p.locator('.sf-cart-btn').click()
    await p.locator('.sf-lines').waitFor()
  })
  await nav.capture(k, 'vitrine-coordonnees', null, '.sf-drawer', async (p) => {
    await p.locator('.sf-drawer .sf-add.big').click()
    await p.locator('.sf-pay label:has-text("Orange Money")').click()
    await p.locator('#sf-coupon-code').fill('BIENVENUE')
    await p.locator('.sf-coupon-apply').click()
    await p.locator('.sf-coupon-ok').waitFor()
    await p.locator('.sf-drawer .sf-coupon').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  })
  await nav.capture(k, 'vitrine-confirmation', null, '.sf-drawer', async (p) => {
    await p.locator('.sf-drawer .sf-add.big').click()
    await p.locator('.sf-done-card').waitFor()
    await enLigne(p)
  })
  await nav.capture(k, 'vitrine-suivi', `/suivi/${suivi}`, '.sf-steps')
  await nav.capture(k, 'vitrine-compte', boutique, '.sf-head', async (p) => {
    await p.evaluate(([s, v]) => localStorage.setItem(`iam-ecommerce.customer.${s}`, JSON.stringify(v)), [slug, { token: client.token, customer: client.customer }])
    await p.reload()
    await p.locator('.sf-head').waitFor()
    await pause(p, 800)
    await p.locator('.sf-head .sf-icon').click()
    await p.locator('.sf-order').first().waitFor()
  })

  // ── Téléphone ──
  const tv = await nav.ouvrir('revue-vendeur', { tel: true })
  await nav.capture(tv, 'vendeur-commandes', '/commandes', '.orders-table')
  const tk = await nav.ouvrir(null, { tel: true, adresse: `${app.app}#${boutique}` })
  await nav.capture(tk, 'vitrine', null, '.sf-head')
  await nav.capture(tk, 'vitrine-produit', `${boutique}/p/${karite.id}`, '.pd-body')
}
