// Plan de captures du manuel d'IAM CLOUD : administrateur (revue@demo.invalid), membre
// (revue-membre@demo.invalid), puis le même compte passé lecteur et invité externe — sur l'instance
// locale jetable seulement (admin.setRole), pour montrer ce que voit chaque rôle de l'organisation.
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-cloud'
export const port = 8315
// Défaut de l'application contourné pour la capture : la liste des notifications est écrasée sur une colonne
// étroite (règles .notif-list de cloud.css et d'invoicer.css en conflit) ; signalé dans le rapport.
const CORRECTIF = '.notif-list{max-height:none!important;overflow:visible!important}.notif-list li>a{flex:1 1 0!important;min-width:0!important;display:block!important}.notif-list li>button{width:auto!important;flex:none!important;padding:6px!important}'
export const options = { navigateur: { cle: 'iam-cloud.token', css: CORRECTIF } }

const ADMIN = 'revue@demo.invalid'
const MEMBRE = 'revue-membre@demo.invalid'

/** Appel de l'API de l'instance locale (POST /api/call { name, args }). */
async function appel(app, token, name, args = {}) {
  const r = await fetch(app.base + '/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ name, args }) })
  const j = await r.json()
  if (!j.ok) throw new Error(`${name} : ${j.error}`)
  return j.data
}

export async function plan({ nav, app, cliquer }) {
  // ── Repères dans l'organisation fictive (identifiants de l'instance locale) ──
  const ta = await jeton(app, ADMIN)
  const api = (name, args) => appel(app, ta, name, args)
  const ws = Object.fromEntries((await api('workspaces.list')).map((w) => [w.name, w.id]))
  const general = ws['Général'], compta = ws['Comptabilité'], projets = ws['Projets clients'], comm = ws['Communication']
  const dossier = async (w, nom) => (await api('files.list', { workspace_id: w, folder_id: null })).folders.find((f) => f.name === nom).id
  const fichier = async (w, d, debut) => (await api('files.list', { workspace_id: w, folder_id: d })).files.find((f) => f.name.startsWith(debut)).id
  const koudougou = await dossier(projets, 'Mairie de Koudougou')
  const ca = await dossier(general, 'Conseil d’administration')
  const budget = await dossier(compta, 'Budget 2027')
  const logos = await dossier(comm, 'Logos et visuels')
  const offre = await fichier(projets, koudougou, 'Proposition commerciale')
  const budgetCsv = await fichier(compta, budget, 'Budget prévisionnel')
  const canaux = await api('chat.channels')
  const canalGeneral = canaux.find((c) => c.kind !== 'direct' && c.workspace_name === 'Général').id
  const taches = await api('tasks.list', { workspace_id: projets })
  const restitution = taches.find((t) => t.title.startsWith('Préparer la restitution')).id
  const moussa = (await api('admin.users')).find((u) => u.email === MEMBRE).id

  // ── Préparation (instance locale) : partages vers le membre, une version nommée, une corbeille ──
  await api('shares.add', { type: 'file', id: offre, user_id: moussa, permission: 'commentaire' })
  await api('shares.add', { type: 'folder', id: logos, user_id: moussa, permission: 'lecture' })
  await api('docs.snapshot', { file_id: offre, name: 'Version envoyée au maire', html: '<h1>Proposition commerciale</h1><p>Version envoyée au maire de Koudougou.</p>' })
  const brouillon = await api('docs.create', { workspace_id: general, folder_id: null, name: 'Note de cadrage (brouillon)' })
  await api('files.remove', { type: 'file', id: brouillon.id })
  const archives = await api('folders.create', { workspace_id: general, parent_id: null, name: 'Archives 2025' })
  await api('files.remove', { type: 'folder', id: archives.id ?? archives })

  const onglet = (t) => cliquer(`.tab:has-text("${t}")`)

  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  const accueil = await nav.ouvrir(null, { adresse: 'https://cloud.iamtechnology.store/app/' })
  await nav.capture(accueil, 'connexion', null, 'input[type=password]')

  // ── Administrateur ──
  const a = await nav.ouvrir(ADMIN)
  await nav.capture(a, 'accueil', '/', '.hello-card')
  await nav.capture(a, 'espace', `/espace/${general}`, '.drive-table')
  await nav.capture(a, 'dossier', `/espace/${projets}?dossier=${koudougou}`, '.drive-table')
  await nav.capture(a, 'partage', `/espace/${projets}?dossier=${koudougou}`, '.drive-table', cliquer('tr:has-text("Proposition commerciale") .dt-link'))
  await a.keyboard.press('Escape')
  await a.waitForTimeout(500)
  await nav.capture(a, 'nouveau', `/espace/${projets}?dossier=${koudougou}`, '.drive-table', cliquer('.new-btn'))
  await nav.capture(a, 'fichier', `/fichier/${budgetCsv}`, '.file-page')
  await nav.capture(a, 'document', `/fichier/${offre}`, '.doc-wrap', cliquer('.doc-top button:has-text("Commentaires")'))
  await nav.capture(a, 'document-versions', null, '.doc-wrap', cliquer('.doc-top button:has-text("Versions")'))
  await nav.capture(a, 'discussions', `/discussions/${canalGeneral}`, '.chat-main')
  await nav.capture(a, 'message-direct', `/discussions/${canalGeneral}`, '.chat-main', cliquer('button[title="Nouveau message direct"]'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'taches', `/espace/${projets}?onglet=taches`, '.kanban')
  await nav.capture(a, 'taches-calendrier', `/espace/${projets}?onglet=taches`, '.kanban', cliquer('.seg button:has-text("Calendrier")'))
  await nav.capture(a, 'tache', `/espace/${projets}?onglet=taches&tache=${restitution}`, '.task-drawer')
  await a.keyboard.press('Escape')
  await nav.capture(a, 'mes-taches', '/taches', '.my-tasks')
  await nav.capture(a, 'notifications', '/notifications', '.notif-list')
  await nav.capture(a, 'recherche', '/recherche?q=Koudougou', '.rows')
  await nav.capture(a, 'corbeille', '/corbeille', 'table')
  await nav.capture(a, 'membres', `/espace/${general}?onglet=membres`, '.rows')
  await nav.capture(a, 'espace-nouveau', '/', '.hello-card', cliquer('.drive-square'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'admin', '/admin', '.grid-2')
  await nav.capture(a, 'admin-utilisateurs', '/admin', '.grid-2', onglet('Utilisateurs'))
  await nav.capture(a, 'admin-inviter', null, 'table', cliquer('button:has-text("Inviter")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'admin-politiques', '/admin', '.tab', onglet('Politiques'))
  await nav.capture(a, 'admin-journal', '/admin', '.tab', onglet('Journal'))
  await nav.capture(a, 'admin-abonnement', '/admin', '.tab', onglet('Abonnement'))
  await nav.capture(a, 'parametres', '/parametres', '.form-card')

  // ── Membre (responsable de l'espace Comptabilité) ──
  const m = await nav.ouvrir(MEMBRE)
  await nav.capture(m, 'membre-accueil', '/', '.hello-card')
  await nav.capture(m, 'membre-espace', `/espace/${compta}?dossier=${budget}`, '.drive-table')
  await nav.capture(m, 'membre-partages', '/partages', 'table')
  await nav.capture(m, 'membre-document', `/fichier/${offre}`, '.doc-wrap', cliquer('.doc-top button:has-text("Commentaires")'))

  // ── Téléphone (membre) ──
  const t = await nav.ouvrir(MEMBRE, { tel: true })
  await nav.capture(t, 'membre-accueil', '/', '.hello-card')
  await nav.capture(t, 'membre-discussion', `/discussions/${canalGeneral}`, '.chat-main')
  await nav.capture(t, 'membre-taches', '/taches', '.my-tasks')

  // ── Lecteur : le même compte passé en lecture seule (instance locale) ──
  await api('admin.setRole', { id: moussa, role: 'lecteur' })
  const l = await nav.ouvrir(MEMBRE)
  await nav.capture(l, 'lecteur-accueil', '/', '.hello-card')
  await nav.capture(l, 'lecteur-espace', `/espace/${general}?dossier=${ca}`, '.drive-table')

  // ── Invité externe : sorti des espaces, il ne garde que ce qui lui est partagé ──
  await api('workspaces.setMember', { workspace_id: general, user_id: moussa, role: null })
  await api('workspaces.setMember', { workspace_id: compta, user_id: moussa, role: null })
  await api('admin.setRole', { id: moussa, role: 'invite' })
  const i = await nav.ouvrir(MEMBRE)
  await nav.capture(i, 'invite-accueil', '/', '.hello-card')
  await nav.capture(i, 'invite-partages', '/partages', 'table')
}

export const nom = 'IAM CLOUD'
export const pdf = 'IAM-CLOUD-Manuel-utilisation.pdf'
