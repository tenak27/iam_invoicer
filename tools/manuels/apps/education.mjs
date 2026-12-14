// Plan de captures du manuel d'IAM EDUCATION : direction (revue), enseignant (revue-enseignant),
// comptabilité (revue-compta), parent (revue-parent) — comptes de l'espace de démonstration d'une
// instance locale jetable. Quelques données sont ajoutées sur cette instance seulement (livres et prêts
// de la bibliothèque, messages des discussions) pour que ces écrans ne soient pas vides.
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-education'
export const port = 8314
// Adresse de vérification des reçus et bulletins : celle de l'instance locale (127.0.0.1) ; masquée, le QR code reste
export const options = { navigateur: { cle: 'iam-education.token', css: '.verify-qr small{visibility:hidden}' } }

/** Appel de l'API de l'instance locale sous un compte. */
async function rpc(app, token, name, args = {}) {
  const r = await fetch(app.base + '/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ name, args }) })
  const j = await r.json().catch(() => ({}))
  if (!j.ok) throw new Error(`${name} : ${j.error ?? r.status}`)
  return j.data
}
async function moi(app, token) {
  const r = await fetch(app.base + '/api/status', { headers: { Authorization: `Bearer ${token}` } })
  return (await r.json()).data.user
}

/** Données d'appoint (instance locale seulement) : bibliothèque et discussions. */
async function preparer(app) {
  const [admin, prof, parent] = [await jeton(app, 'revue'), await jeton(app, 'revue-enseignant'), await jeton(app, 'revue-parent')]
  const eleves = await rpc(app, admin, 'students.list', {})
  const livres = [
    ['Le Pagne noir', 'Bernard Dadié', 'Roman africain', 4],
    ['Mathématiques 6e — Collection CIAM', 'Collectif CIAM', 'Manuel scolaire', 30],
    ['Une si longue lettre', 'Mariama Bâ', 'Roman africain', 3],
    ['Atlas du Burkina Faso', 'Éditions J.A.', 'Géographie', 2],
    ['Le Petit Prince', 'Antoine de Saint-Exupéry', 'Roman', 5]
  ]
  const ids = []
  for (const [title, author, category, copies] of livres) ids.push((await rpc(app, admin, 'library.save', { title, author, category, copies })).id)
  for (const [i, j] of [[0, 0], [2, 5], [1, 9]]) await rpc(app, admin, 'library.lend', { book_id: ids[i], student_id: eleves[j].id, days: 14 })
  // Discussions : salle des professeurs et échange entre un parent et l'enseignant de mathématiques
  await rpc(app, admin, 'chat.send', { channel: 'general', body: 'Rappel : conseil de classe du 1er trimestre jeudi à 15 h, salle des professeurs. Merci de terminer la saisie des notes avant mercredi soir.' })
  await rpc(app, prof, 'chat.send', { channel: 'general', body: 'Bien noté. Les notes de mathématiques de toutes mes classes seront saisies demain.' })
  const p = await moi(app, parent)
  const contacts = await rpc(app, parent, 'chat.contacts')
  const kabore = contacts.find((c) => /Kabor/.test(c.full_name))
  await rpc(app, parent, 'chat.send', { to: kabore.id, body: 'Bonjour Monsieur Kaboré, Wendkouni a eu 9,5 au devoir de mathématiques. Que nous conseillez-vous pour l’aider à la maison ?' })
  await rpc(app, prof, 'chat.send', { to: p.id, body: 'Bonjour Monsieur Bationo. Wendkouni comprend les leçons mais manque de méthode : 20 minutes d’exercices chaque soir l’aideront beaucoup. Je lui donne une fiche demain.' })
  await rpc(app, parent, 'chat.send', { to: kabore.id, body: 'Merci beaucoup, nous y veillerons.' })
}

export async function plan({ nav, app, cliquer }) {
  await preparer(app)
  const onglet = (t) => cliquer(`[role=tab]:has-text("${t}")`)
  const bouton = (t) => cliquer(`button:has-text("${t}")`)
  const fermer = async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(600) }

  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  const accueil = await nav.ouvrir(null, { adresse: 'https://education.iamtechnology.store/app/' })
  await nav.capture(accueil, 'connexion', null, 'input[type=password]')

  // Direction (administrateur)
  const a = await nav.ouvrir('revue')
  await nav.capture(a, 'tableau-de-bord', '/', 'main')
  await nav.capture(a, 'eleves', '/eleves', 'tbody tr')
  await nav.capture(a, 'eleve-nouveau', null, 'tbody tr', bouton('Inscrire un élève'))
  await fermer(a)
  await nav.capture(a, 'eleve', '/eleves', 'tbody tr', cliquer('tbody tr'))
  await nav.capture(a, 'classes', '/classes', '.class-card')
  await nav.capture(a, 'classe', '/classes', '.class-card', cliquer('.class-card:has-text("6e A")'))
  await nav.capture(a, 'programme', '/programme', 'main table')
  await nav.capture(a, 'calendrier', '/calendrier', 'main')
  await nav.capture(a, 'appel', '/appel', 'main')
  await nav.capture(a, 'vie-scolaire', '/vie-scolaire', 'tbody tr')
  await nav.capture(a, 'discipline', null, '[role=tab]', onglet('Discipline'))
  await nav.capture(a, 'notes', '/notes', '.link-row')
  await nav.capture(a, 'notes-saisie', null, '.link-row', cliquer('.link-row:has-text("Devoir n° 1")'))
  await nav.capture(a, 'bulletins', '/bulletins', 'tbody tr')
  await nav.capture(a, 'bulletin', null, '.seg', cliquer('.seg button:text-is("Bulletins")'))
  await nav.capture(a, 'rapports', '/rapports', 'tbody tr')
  await nav.capture(a, 'risques', '/risques', 'main')
  await nav.capture(a, 'arrieres', '/finances?onglet=arrieres', 'tbody tr')
  await nav.capture(a, 'encaisser', null, 'tbody tr', cliquer('tbody .btn-sm:has-text("Encaisser")'))
  await fermer(a)
  await nav.capture(a, 'frais', '/finances?onglet=frais', 'main')
  await nav.capture(a, 'recu', '/finances', 'tbody tr a', cliquer('tbody tr a'))
  await nav.capture(a, 'rapports-financiers', '/rapports-financiers', 'main')
  await nav.capture(a, 'personnel', '/personnel', 'tbody tr')
  await nav.capture(a, 'rh', '/rh', 'tbody tr')
  await nav.capture(a, 'cartes', '/cartes', 'main')
  // Le cadre des prêts au personnel s'affiche au-dessus de l'en-tête : la capture part du titre de la page
  await nav.capture(a, 'bibliotheque', '/bibliotheque', 'main h1', async (pg) => { await pg.locator('main h1:has-text("Bibliothèque")').first().evaluate((h) => h.scrollIntoView({ block: 'start' })); await pg.waitForTimeout(500) })
  await nav.capture(a, 'communication', '/communication', 'main')
  await nav.capture(a, 'annonces', '/messages', 'main')
  await nav.capture(a, 'equipe', '/equipe', 'main')
  await nav.capture(a, 'parametres-roles', '/parametres?onglet=roles', 'main')

  // Enseignant
  const e = await nav.ouvrir('revue-enseignant')
  await nav.capture(e, 'enseignant-tableau', '/tableau-enseignant', 'main')
  await nav.capture(e, 'enseignant-evaluation', '/notes', '.link-row', bouton('Évaluation'))
  await fermer(e)
  await nav.capture(e, 'enseignant-discussions', '/discussions', 'main', cliquer('button:has-text("Bationo"), a:has-text("Bationo")'))

  // Comptabilité
  const c = await nav.ouvrir('revue-compta')
  await nav.capture(c, 'compta-releve', '/eleves', 'tbody tr', async (pg) => { await cliquer('tbody tr')(pg); await pg.waitForTimeout(800); await cliquer('a:has-text("Facture / relevé")')(pg); await pg.waitForTimeout(800) })

  // Parent
  const p = await nav.ouvrir('revue-parent')
  await nav.capture(p, 'parent-tableau-de-bord', '/', '.kid-card')
  await nav.capture(p, 'parent-enfant', '/', '.kid-card', cliquer('.kid-card >> nth=1'))
  await nav.capture(p, 'parent-bulletin', null, '[role=tab]', onglet('Bulletins'))
  await nav.capture(p, 'parent-paiements', null, '[role=tab]', onglet('Paiements'))

  // Téléphone
  const tp = await nav.ouvrir('revue-parent', { tel: true })
  await nav.capture(tp, 'parent-tableau-de-bord', '/', '.kid-card')
  await nav.capture(tp, 'parent-enfant', '/', '.kid-card', cliquer('.kid-card >> nth=1'))
  const te = await nav.ouvrir('revue-enseignant', { tel: true })
  await nav.capture(te, 'enseignant-appel', '/appel', 'main')
}

export const nom = 'IAM EDUCATION'
export const pdf = 'IAM-EDUCATION-Manuel-utilisation.pdf'
