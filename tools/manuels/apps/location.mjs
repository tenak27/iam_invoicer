// Plan de captures du manuel d'IAM LOCATION, sur une instance locale jetable seulement.
// L'espace de revue n'a qu'un compte (revue, administrateur). Le plan crée dans cette agence fictive un
// accès « utilisateur » (team.save) et ouvre Mon Espace à un locataire (tenants.portal), avec le mot de passe
// de l'instance jetable, pour montrer ce que voit chaque rôle.
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-location'
export const port = 8317
export const options = { navigateur: { cle: 'iam-location.token' } }
export const nom = 'IAM LOCATION'
export const pdf = 'IAM-LOCATION-Manuel-utilisation.pdf'

async function appel(app, token, name, args = {}) {
  const r = await fetch(app.base + '/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ name, args }) })
  const j = await r.json().catch(() => ({}))
  if (!j.ok) throw new Error(`${name} : ${j.error ?? r.status}`)
  return j.data
}

export async function plan({ nav, app, cliquer }) {
  const cap = async (page, nom, route, attendre, avant) => {
    try { await nav.capture(page, nom, route, attendre, avant) } catch (e) { console.log('✗', nom, String(e).split('\n')[0].slice(0, 200)) }
  }
  const onglet = (t) => cliquer(`.tab:has-text("${t}")`)
  const ta = await jeton(app, 'revue')
  const api = (name, args) => appel(app, ta, name, args)

  const biens = await api('properties.list', {})
  const villa = biens.find((b) => /Villa F4/.test(b.title)) ?? biens[0]
  const locataires = await api('tenants.list', { filter: 'tous' })
  const boukary = locataires.find((t) => /Boukary/.test(t.full_name)) ?? locataires[0]
  const baux = await api('contracts.list', {})
  const bail = baux.find((c) => c.tenant_id === boukary.id) ?? baux[0]
  const edl = await api('inspections.list', {})
  console.log('ids', villa?.id, boukary?.id, bail?.id, edl[0]?.id)

  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  const ext = await nav.ouvrir(null, { adresse: 'https://location.iamtechnology.store/app/' })
  await cap(ext, 'connexion', null, 'input[type=password]')

  // Administrateur
  const a = await nav.ouvrir('revue')
  await cap(a, 'tableau-de-bord', '/', 'main')
  await cap(a, 'biens', '/biens', 'main')
  await cap(a, 'bien-nouveau', '/biens', 'main', cliquer('button:has-text("Nouveau bien")'))
  await a.keyboard.press('Escape')
  await cap(a, 'bien', `/biens/${villa.id}`, '.tab')
  for (const [t, n] of [['Loyers', 'bien-loyers'], ['Baux', 'bien-baux'], ['Réparations', 'bien-reparations'], ['États des lieux', 'bien-edl']]) await cap(a, n, null, '.tab', onglet(t))
  await cap(a, 'locataires', '/locataires', 'main')
  await cap(a, 'locataire-nouveau', '/locataires', 'main', cliquer('button:has-text("Nouveau locataire")'))
  await a.keyboard.press('Escape')
  await cap(a, 'locataire', `/locataires/${boukary.id}`, 'main')
  await cap(a, 'locataire-mon-espace', `/locataires/${boukary.id}`, '.portal-box', cliquer('.portal-box button'))
  await a.keyboard.press('Escape')
  await cap(a, 'paiements', '/paiements', 'main')
  await cap(a, 'paiements-retard', '/paiements?vue=retard', 'main')
  await cap(a, 'paiements-journal', '/paiements?vue=journal', 'main')
  await cap(a, 'encaisser', '/paiements', 'main', cliquer('button:has-text("Encaisser")'))
  await a.keyboard.press('Escape')
  await cap(a, 'baux', '/baux', 'main')
  await cap(a, 'bail', `/baux/${bail.id}`, '.tab')
  for (const [t, n] of [['Paiements', 'bail-paiements'], ['Texte du bail', 'bail-texte']]) await cap(a, n, null, '.tab', onglet(t))
  await cap(a, 'generateur', '/generateur', 'main')
  await cap(a, 'etats-des-lieux', '/etats-des-lieux', 'main')
  if (edl[0]) await cap(a, 'etat-des-lieux', `/etats-des-lieux/${edl[0].id}`, 'main')
  await cap(a, 'reparations', '/reparations', 'main')
  await cap(a, 'reparation', '/reparations', 'main', cliquer('main table tbody tr, main .repair-card, main .card-list > *'))
  await a.keyboard.press('Escape')
  await cap(a, 'alertes', '/alertes', '.tab')
  await cap(a, 'equipe', '/equipe', 'main')
  await cap(a, 'equipe-acces', '/equipe', 'main', cliquer('button:has-text("Nouvel accès")'))
  await a.keyboard.press('Escape')
  await cap(a, 'parametres', '/parametres', 'main')

  // Utilisateur (gestion au quotidien) et locataire : créés sur l'instance jetable
  await api('team.save', { username: 'gestion', full_name: 'Aminata Zongo', phone: '70 45 12 36', role: 'utilisateur', password: app.motDePasse })
  const acces = await api('tenants.portal', { id: boukary.id, password: app.motDePasse })
  const u = await nav.ouvrir('gestion')
  await cap(u, 'utilisateur-tableau', '/', 'main')
  await cap(u, 'utilisateur-parametres', '/parametres', 'main')
  const l = await nav.ouvrir(acces.username)
  await cap(l, 'mon-espace', '/mon-espace', 'main')
  await cap(l, 'mon-espace-panne', '/mon-espace', 'main', cliquer('button:has-text("Signaler")'))
  await l.keyboard.press('Escape')
  await cap(l, 'mon-compte', '/parametres', 'main')

  // Téléphone
  const t = await nav.ouvrir('gestion', { tel: true })
  await cap(t, 'tableau-de-bord', '/', 'main')
  await cap(t, 'paiements', '/paiements?vue=retard', 'main')
  const tl = await nav.ouvrir(acces.username, { tel: true })
  await cap(tl, 'mon-espace', '/mon-espace', 'main')
}
