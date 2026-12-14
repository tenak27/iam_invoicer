// Plan de captures du manuel de FASO ARTISANS : client, artisan et administration de la plateforme.
// L'espace de revue ouvre le client (+22600000001) et l'artisan (+22600000002) de la démonstration. L'administration
// n'y est pas ouverte et ses écrans ignorent les comptes de démonstration : sur l'instance locale jetable seulement,
// le plan crée donc le premier compte d'administration (/api/setup, comme à la première ouverture d'un serveur) et
// quelques comptes fictifs ordinaires (inscriptions, pièce d'identité « spécimen », demandes, devis, paiements,
// un litige) pour que les écrans d'administration aient de quoi montrer. Tout disparaît avec l'instance.
export const depot = 'C:/Users/konat/Documents/faso-artisans'
export const port = 8320
export const options = { navigateur: { cle: 'faso-artisans.token', champ: 'phone', pret: 'main, .content' } }
export const nom = 'FASO ARTISANS'
export const pdf = 'FASO-ARTISANS-Manuel-utilisation.pdf'

const CLIENT = '+22600000001'
const ARTISAN = '+22600000002'
const ADMIN = '+22600000010'

async function post(app, path, body, tok) {
  const r = await fetch(app.base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!j.ok) throw new Error(`${path} ${body?.name ?? ''} : ${j.error ?? r.status}`)
  return j.data
}
const appel = (app, tok, name, args = {}) => post(app, '/api/call', { name, args }, tok)

/** Image « spécimen » d'une pièce d'identité (aucune vraie pièce), en JPEG base64, par le navigateur de captures. */
async function specimen(nav) {
  const html = `<body style="margin:0;display:grid;place-items:center;height:100vh;background:#e8ecf3;font-family:sans-serif">
    <div style="width:560px;height:350px;border-radius:18px;background:linear-gradient(135deg,#f7f3e8,#e3ecf7);border:2px solid #9aa6bd;position:relative;overflow:hidden">
      <div style="position:absolute;left:28px;top:26px;font:700 20px sans-serif;color:#34405a">PIÈCE D'IDENTITÉ — EXEMPLE</div>
      <div style="position:absolute;left:28px;top:80px;width:130px;height:160px;border-radius:10px;background:#c9d2e2"></div>
      <div style="position:absolute;left:190px;top:92px;font:16px sans-serif;color:#4a556e;line-height:2">Nom : ————<br>Prénom : ————<br>Né(e) le : —— / —— / ————<br>N° : ————————</div>
      <div style="position:absolute;inset:0;display:grid;place-items:center;transform:rotate(-18deg);font:800 74px sans-serif;color:rgba(200,40,40,.28)">SPÉCIMEN</div>
    </div></body>`
  const p = await nav.ouvrir(null, { adresse: 'data:text/html;charset=utf-8,' + encodeURIComponent(html) })
  await p.setViewportSize({ width: 600, height: 390 })
  const image = 'data:image/jpeg;base64,' + (await p.screenshot({ type: 'jpeg', quality: 70 })).toString('base64')
  await p.setViewportSize({ width: 300, height: 195 })
  const thumb = 'data:image/jpeg;base64,' + (await p.screenshot({ type: 'jpeg', quality: 60 })).toString('base64')
  await p.close()
  return { image, thumb, caption: 'Recto' }
}

/** Administration et comptes ordinaires fictifs (instance locale seulement). */
async function preparer(app, nav) {
  const admin = (await post(app, '/api/setup', { phone: ADMIN, full_name: 'Salimata Ouédraogo', password: app.motDePasse, device: 'Manuel (instance locale)' })).token
  await appel(app, admin, 'admin.saveSettings', { orange_number: '00 00 00 50', moov_number: '00 00 00 51' })
  const inscrire = async (phone, full_name, role, city, district, trade) =>
    (await post(app, '/api/register', { phone, full_name, password: app.motDePasse, role, city, district, trade, device: 'Manuel (instance locale)' }))
  const piece = await specimen(nav)
  const a1 = await inscrire('+22600000021', 'Boukary Sawadogo', 'artisan', 'Ouagadougou', 'Gounghin', 'plombier')
  const a2 = await inscrire('+22600000022', 'Rasmata Kaboré', 'artisan', 'Ouagadougou', 'Tampouy', 'couturier')
  const a3 = await inscrire('+22600000023', 'Idrissa Traoré', 'artisan', 'Bobo-Dioulasso', 'Koko', 'electricien')
  const c1 = await inscrire('+22600000031', 'Mariam Zongo', 'client', 'Ouagadougou', 'Gounghin')
  const c2 = await inscrire('+22600000032', 'Paul Ilboudo', 'client', 'Ouagadougou', 'Tampouy')
  for (const [a, n] of [[a1, 'B10234567'], [a2, 'B10765432'], [a3, 'B20456789']])
    await appel(app, a.token, 'artisans.submitId', { id_type: 'cnib', id_number: n, photos: [piece] })
  await appel(app, admin, 'admin.decide', { id: a1.user.id, approve: true })
  const demain = new Date(Date.now() + 26 * 3600_000).toISOString()
  // Une prestation complète : devis, acceptation, fin, paiement déclaré (commission à confirmer)
  const r1 = await appel(app, c1.token, 'requests.create', { artisan_id: a1.user.id, kind: 'devis', description: 'Fuite d’eau sous l’évier de la cuisine, le robinet goutte aussi.', district: 'Gounghin' })
  await appel(app, a1.token, 'requests.respond', { id: r1.id, action: 'quote', amount: 15000, note: 'Remplacement du siphon et du robinet, pièces comprises.', slot_at: demain })
  await appel(app, c1.token, 'requests.decide', { id: r1.id, action: 'accept_quote' })
  await appel(app, a1.token, 'requests.complete', { id: r1.id, amount: 15000 })
  await appel(app, c1.token, 'requests.pay', { id: r1.id, method: 'orange_money', reference: 'PP241214.1530.A12345' })
  // Un rendez-vous accepté puis un litige
  const r2 = await appel(app, c2.token, 'requests.create', { artisan_id: a2.user.id, kind: 'rdv', description: 'Retouche d’une robe de cérémonie pour samedi.', district: 'Tampouy', wanted_at: demain })
  await appel(app, a2.token, 'requests.respond', { id: r2.id, action: 'accept', slot_at: demain })
  await appel(app, c2.token, 'requests.dispute', { id: r2.id, reason: 'L’artisane n’est pas venue au rendez-vous et ne répond plus au téléphone.' })
  // Paiements d'abonnement et de mise en avant, à confirmer
  await appel(app, a1.token, 'billing.order', { item: 'mensuel', method: 'orange_money', reference: 'PP241214.0930.B67890' })
  await appel(app, a3.token, 'billing.order', { item: 'sponsor', weeks: 2, method: 'moov_money', reference: 'MP241213.1745.C24680' })
}

export async function plan({ nav, app, cliquer }) {
  await preparer(app, nav)

  // Écrans de connexion et d'inscription : ceux du service en ligne (rien n'y est saisi)
  const enLigne = await nav.ouvrir(null, { adresse: 'https://artisans-bf.com/app/#/connexion' })
  await nav.capture(enLigne, 'connexion', null, 'input[type=password]')
  const inscription = await nav.ouvrir(null, { adresse: 'https://artisans-bf.com/app/#/inscription-artisan' })
  await nav.capture(inscription, 'inscription-artisan', null, 'input[type=password]')

  // Client
  const c = await nav.ouvrir(CLIENT)
  await nav.capture(c, 'accueil', '/', '.trade-tiles')
  await nav.capture(c, 'accueil-suite', '/', '.trade-tiles', async (p) => {
    await p.locator('.acard-grid').first().evaluate((e) => e.scrollIntoView({ block: 'start' }))
    await p.mouse.wheel(0, -120)
  })
  await nav.capture(c, 'recherche', '/recherche', '.acard')
  await nav.capture(c, 'carte', '/carte', '.map-page', async (p) => { await p.waitForTimeout(2500) })
  await nav.capture(c, 'fiche-artisan', '/recherche', '.acard', async (p) => {
    await p.locator('.acard').first().click()
    await p.locator('.artisan-page').waitFor()
    await p.waitForTimeout(1200)
  })
  await nav.capture(c, 'fiche-artisan-suite', null, '.artisan-page', async (p) => { await p.mouse.wheel(0, 700) })
  await nav.capture(c, 'demande-nouvelle', null, '.artisan-page', async (p) => {
    await p.locator('button:has-text("Demander un devis")').first().click()
    await p.waitForTimeout(600)
    await p.locator('.modal textarea').first().fill('Le robinet de la douche fuit et la chasse d’eau coule sans arrêt.')
  })
  await c.keyboard.press('Escape')
  await c.reload()
  await nav.capture(c, 'demandes', '/demandes', '.req-list')
  await nav.capture(c, 'demande-devis', '/demandes', '.req-list', async (p) => {
    await p.locator('.req-item:has-text("Fuite")').first().click()
    await p.locator('.request-page').waitFor()
    await p.waitForTimeout(1000)
  })
  await nav.capture(c, 'demande-acceptee', '/demandes', '.req-list', async (p) => {
    await p.locator('.req-item:has-text("climatiseur du salon")').first().click()
    await p.locator('.request-page').waitFor()
    await p.waitForTimeout(1000)
  })
  await nav.capture(c, 'demande-terminee', '/demandes', '.req-list', async (p) => {
    await p.locator('.req-item:has-text("moto")').first().click()
    await p.locator('.request-page').waitFor()
    await p.waitForTimeout(1000)
  })
  await nav.capture(c, 'favoris', '/favoris', '.acard')
  await nav.capture(c, 'compte', '/compte', '.form-card')

  // Artisan
  const a = await nav.ouvrir(ARTISAN)
  await nav.capture(a, 'artisan-tableau-de-bord', '/', '.kpi-tiles')
  await nav.capture(a, 'artisan-tableau-de-bord-suite', '/', '.kpi-tiles', async (p) => { await p.mouse.move(800, 500); await p.mouse.wheel(0, 650) })
  await nav.capture(a, 'artisan-demandes', '/demandes', '.req-list')
  await nav.capture(a, 'artisan-demande', '/demandes', '.req-list', async (p) => {
    const nouvelle = p.locator('.req-item:has-text("Nouvelle"):not(:has-text("Verrouillée"))')
    await ((await nouvelle.count()) ? nouvelle : p.locator('.req-item')).first().click()
    await p.locator('.request-page').waitFor()
    await p.waitForTimeout(1000)
  })
  await nav.capture(a, 'artisan-devis', null, '.request-page', async (p) => {
    await p.locator('button:has-text("Proposer un devis")').first().click()
    await p.waitForTimeout(600)
    await p.locator('.modal input[inputmode=numeric]').first().fill('18000')
    await p.locator('.modal textarea').first().fill('Contrôle du tableau électrique et remplacement du disjoncteur, pièce comprise.')
  })
  await a.keyboard.press('Escape')
  await a.reload()
  await nav.capture(a, 'artisan-profil', '/profil', '.form-card')
  await nav.capture(a, 'artisan-profil-suite', '/profil', '.form-card', async (p) => { await p.mouse.wheel(0, 1100) })
  await nav.capture(a, 'artisan-abonnement', '/abonnement', '.plans')
  await nav.capture(a, 'artisan-paiement', '/abonnement', '.plans', cliquer('.plan button:has-text("Choisir")'))
  await a.keyboard.press('Escape')

  // Administration de la plateforme
  const ad = await nav.ouvrir(ADMIN)
  await nav.capture(ad, 'admin-vue', '/', '.page-header')
  await nav.capture(ad, 'admin-verifications', '/verifications', '.page-header')
  await nav.capture(ad, 'admin-examiner', '/verifications', 'button:has-text("Examiner")', cliquer('button:has-text("Examiner")'))
  await ad.keyboard.press('Escape')
  await ad.reload()
  await nav.capture(ad, 'admin-litiges', '/litiges', 'button:has-text("Clore le litige")')
  await nav.capture(ad, 'admin-finances', '/finances', 'button:has-text("Confirmer")')
  await nav.capture(ad, 'admin-utilisateurs', '/utilisateurs', '.page-header')
  await nav.capture(ad, 'admin-reglages', '/reglages', '.page-header')

  // Téléphone
  const tc = await nav.ouvrir(CLIENT, { tel: true })
  await nav.capture(tc, 'client-accueil', '/', '.trade-tiles')
  await nav.capture(tc, 'client-demande', '/demandes', '.req-list', async (p) => {
    await p.locator('.req-item:has-text("climatiseur du salon")').first().click()
    await p.locator('.request-page').waitFor()
    await p.waitForTimeout(1000)
  })
  const ta = await nav.ouvrir(ARTISAN, { tel: true })
  await nav.capture(ta, 'artisan-tableau-de-bord', '/', '.kpi-tiles')
}
