// Plan de captures du manuel d'IAM SANTÉ, sur une instance locale jetable seulement.
// Structure de santé : comptes de l'espace de revue (revue, revue-medecin, revue-infirmier, revue-sagefemme,
// revue-labo, revue-pharmacie, revue-accueil, revue-caisse), dans le serveur de démonstration (données fictives).
// Niveau national : l'espace de revue n'a pas de profil national. Le plan tentait de créer dans ce même serveur de
// démonstration une administration nationale (première ouverture), puis des comptes DGSP, DPSP et CORUS avec leur
// double authentification. Cette ouverture est désormais refusée par la démonstration : voir la fin du plan.
import { createHmac } from 'node:crypto'
import { jeton } from '../outil.mjs'

export const depot = 'C:/Users/konat/Documents/iam-sante'
export const port = 8371
const CLE = 'iam-sante.token'
const STOCKAGE = {}
export const options = { navigateur: { cle: CLE, stockage: STOCKAGE } }
export const nom = 'IAM SANTÉ'
export const pdf = 'IAM-SANTE-Manuel-utilisation.pdf'

// Requêtes vers le serveur de démonstration : le serveur principal lui transmet celles qui portent un jeton « demo. »
const DEMO = 'Bearer demo.manuel'

async function post(app, chemin, corps, auth = DEMO) {
  const r = await fetch(app.base + chemin, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: auth }, body: JSON.stringify(corps) })
  const j = await r.json().catch(() => ({}))
  if (!j.ok) throw new Error(`${chemin} ${corps?.name ?? ''} : ${j.error ?? r.status}`)
  return j.data
}
const appel = (app, token, name, args = {}) => post(app, '/api/call', { name, args }, 'Bearer ' + token)

// Code à 6 chiffres (RFC 6238), comme une application d'authentification
function totp(secret) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0, value = 0
  const out = []
  for (const c of secret.replace(/[^A-Z2-7]/g, '')) {
    value = (value << 5) | A.indexOf(c); bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const h = createHmac('sha1', Buffer.from(out)).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
async function doubleAuth(app, token) {
  const { secret } = await appel(app, token, 'twofa.setup')
  await appel(app, token, 'twofa.enable', { code: totp(secret) })
}

const jour = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }

export async function plan({ nav, app, cliquer }) {
  const cap = async (page, nom, route, attendre, avant) => {
    try { await nav.capture(page, nom, route, attendre, avant) } catch (e) { console.log('✗', nom, String(e).split('\n')[0].slice(0, 200)) }
  }
  const onglet = (t) => cliquer(`.tab:has-text("${t}")`)

  // Données du jour, préparées comme le feraient l'accueil et le médecin (serveur de démonstration de l'instance locale)
  const ta = await jeton(app, 'revue')
  const chercher = async (q) => (await appel(app, ta, 'patients.search', { q })).patients
  const kabore = (await chercher('Kaboré Boukary'))[0]
  const awa = (await chercher('Ouédraogo Awa'))[0]
  const tm = await jeton(app, 'revue-medecin')
  const tr = await jeton(app, 'revue-accueil')
  const file = await appel(app, tm, 'visits.list', {})
  const passage = file.find((v) => v.patient_id === kabore.id && v.status === 'attente')
  const autre = file.find((v) => v.patient_id !== kabore.id && v.status === 'attente')
  if (autre) await appel(app, tr, 'visits.setStatus', { id: autre.id, status: 'appele' })
  const enc = await appel(app, tm, 'encounters.start', passage ? { visit_id: passage.id } : { patient_id: kabore.id })
  await appel(app, tm, 'encounters.save', {
    id: enc.id, type: 'consultation', motif: 'Céphalées, contrôle de la tension',
    anamnesis: 'Céphalées occipitales depuis 3 jours. Traitement par amlodipine pris de façon irrégulière depuis un mois.',
    vitals: { temp: 36.8, sys: 164, dia: 98, pulse: 84, weight: 78 },
    exam: 'Tension élevée aux deux bras, auscultation cardiaque normale, pas de signe neurologique.',
    conduct: 'Reprise régulière du traitement, réduction du sel, bilan rénal. Contrôle de la tension dans 2 semaines.',
    followup_date: jour(14), diagnoses: [{ code: 'I10', principal: true, certainty: 'confirme' }]
  })
  await appel(app, tm, 'encounters.prescribe', { encounter_id: enc.id, lines: [{ dci: 'Amlodipine', form: 'Comprimé', dosage: '5 mg', posology: '1 cp le matin', duration: '30 jours', qty: 30 }] })
  const examen = await appel(app, tm, 'encounters.orderExams', { encounter_id: enc.id, exams: ['CREA', 'GLY'], clinical: 'HTA mal équilibrée, bilan rénal' })
  console.log('patients', kabore?.id, awa?.id, 'consultation', enc.id, 'examen', examen?.id)

  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  const ext = await nav.ouvrir(null, { adresse: 'https://sante.iamtechnology.store/app/' })
  await cap(ext, 'connexion', null, 'input[type=password]')

  // Administrateur de la structure
  const a = await nav.ouvrir('revue')
  await cap(a, 'tableau-de-bord', '/', 'main')
  await cap(a, 'equipe', '/equipe', 'main')
  await cap(a, 'rapports', '/rapports', 'main')
  await cap(a, 'surveillance', '/surveillance', 'main')
  await cap(a, 'parametres', '/parametres', '.tab')
  for (const [t, n] of [['Matrice des droits', 'parametres-matrice'], ['Tarifs', 'parametres-tarifs'], ['SMS aux patients', 'parametres-sms'], ['Mon compte', 'parametres-compte']]) await cap(a, n, null, '.tab', onglet(t))
  // Journal d'audit ouvert par l'administrateur : la matrice le réserve à l'auditeur (R20), la page le dit
  await cap(a, 'audit-refuse', '/audit', 'main [role=alert]')

  // Accueil
  const r = await nav.ouvrir('revue-accueil')
  await cap(r, 'accueil-tableau', '/', 'main .md-kpis')
  await cap(r, 'patients', '/patients', 'main')
  await cap(r, 'patient-nouveau', '/patients', 'main', cliquer('button:has-text("Nouveau patient")'))
  await r.keyboard.press('Escape')
  await cap(r, 'patient-accueil', `/patients/${kabore.id}`, '.tab')
  await cap(r, 'passage', `/patients/${awa.id}`, '.tab', cliquer('button:has-text("Enregistrer le passage")'))
  await r.keyboard.press('Escape')
  await cap(r, 'file', '/accueil', '.queue-row')
  await cap(r, 'rendez-vous', '/rendez-vous', 'main')
  await cap(r, 'ecran-appel', '/ecran-appel', '.call-board')

  // Médecin
  const m = await nav.ouvrir('revue-medecin')
  await cap(m, 'medecin-tableau', '/', 'main .md-kpis')
  await cap(m, 'consultations', '/consultations', '.queue-row')
  await cap(m, 'consultation', `/consultations/${enc.id}`, '.card-head')
  await cap(m, 'ordonnance', null, '.card-head', cliquer('button:has-text("Prescrire")'))
  await m.keyboard.press('Escape')
  await cap(m, 'examens-demande', null, '.card-head', cliquer('button:has-text("Demander")'))
  await m.keyboard.press('Escape')
  await cap(m, 'patient', `/patients/${kabore.id}`, '.tab')
  for (const [t, n] of [['Consultations', 'patient-consultations'], ['Examens', 'patient-examens'], ['Historique', 'patient-historique']]) await cap(m, n, null, '.tab', onglet(t))
  await cap(m, 'surveillance-medecin', '/surveillance', 'main', cliquer('button:has-text("Déclarer un cas")'))
  await m.keyboard.press('Escape')

  // Sage-femme, infirmier
  const s = await nav.ouvrir('revue-sagefemme')
  await cap(s, 'sagefemme-tableau', '/', 'main .md-kpis')
  await cap(s, 'sagefemme-patiente', `/patients/${awa.id}`, '.tab')
  const i = await nav.ouvrir('revue-infirmier')
  await cap(i, 'infirmier-file', '/accueil', '.queue-row')

  // Laboratoire
  const l = await nav.ouvrir('revue-labo')
  await cap(l, 'laboratoire-tableau', '/', 'main .md-kpis')
  await cap(l, 'laboratoire', '/laboratoire', '.queue-row')
  await cap(l, 'laboratoire-demande', `/laboratoire/${examen.id}`, '.card-head')
  await cap(l, 'laboratoire-fiche', null, '.card-head', cliquer('button:has-text("Remplir la fiche")'))
  await l.keyboard.press('Escape')
  await cap(l, 'laboratoire-valide', '/laboratoire', '.queue-row', cliquer('.queue-row:has-text("Validé")'))

  // Pharmacie
  const p = await nav.ouvrir('revue-pharmacie')
  await cap(p, 'pharmacie', '/pharmacie', '.tab')
  await cap(p, 'pharmacie-delivrer', null, '.tab', cliquer('button.queue-row:has-text("Kaboré")'))
  await p.keyboard.press('Escape')
  for (const [t, n] of [['Stock', 'pharmacie-stock'], ['Alertes', 'pharmacie-alertes'], ['Mouvements', 'pharmacie-mouvements']]) await cap(p, n, null, '.tab', onglet(t))

  // Caisse
  const c = await nav.ouvrir('revue-caisse')
  await cap(c, 'caisse', '/caisse', 'main table tbody tr')
  await cap(c, 'facture', '/caisse', 'main table tbody tr', cliquer('main table tbody tr a'))
  await cap(c, 'caisse-jour', '/caisse', '.tab', onglet('Caisse du jour'))

  // Téléphone
  const t = await nav.ouvrir('revue-medecin', { tel: true })
  await cap(t, 'medecin-tableau', '/', 'main .md-kpis')
  await cap(t, 'file', '/accueil', '.queue-row')
  await cap(t, 'patient', `/patients/${kabore.id}`, '.tab')

  // Niveau national (serveur de démonstration de l'instance locale). Depuis iam-sante 80d8091, le serveur de
  // démonstration refuse toute première ouverture : les captures nationales déjà au dépôt sont gardées telles quelles.
  // Pour les refaire, il faudra des comptes nationaux fournis par l'espace de revue lui-même.
  let nat
  try {
    nat = await post(app, '/api/setup', { scope: 'national', company: 'Ministère de la Santé et de l’Hygiène Publique', username: 'admin.national', full_name: 'Administration nationale', password: app.motDePasse, device: 'Manuel' })
  } catch (e) {
    console.log('niveau national non capturé (captures existantes gardées) :', e.message)
    return
  }
  await doubleAuth(app, nat.token)
  const comptes = {}
  for (const [role, username, full_name] of [['dgsp', 'dgsp.directeur', 'Dr Alassane Sawadogo'], ['dpsp', 'dpsp.surveillance', 'Dr Rasmata Ouédraogo'], ['corus', 'corus.veille', 'Dr Hamidou Kaboré']]) {
    await appel(app, nat.token, 'console.saveAccount', { company_id: nat.user.company_id, username, full_name, role, password: app.motDePasse })
    const lg = await post(app, '/api/login', { username, password: app.motDePasse, device: 'Manuel' })
    await doubleAuth(app, lg.token)
    comptes[role] = lg.token
  }
  // Un événement de santé publique ouvert par le CORUS sur le cas suspect de rougeole de la démonstration
  const fs = (await appel(app, nat.token, 'console.structures', {})).find?.((x) => x.type === 'csps') ?? null
  try {
    const ev = await appel(app, comptes.corus, 'events.save', {
      disease_key: 'rougeole', region_code: fs?.region_code ?? '', district: fs?.district ?? 'District sanitaire de Baskuy', level: 1, source: 'alerte_auto', cases: 1, deaths: 0,
      emerged_on: jour(-6), detected_on: jour(-1), notified_on: jour(0), lead: 'Équipe cadre du district de Baskuy',
      summary: 'Cas suspect de rougeole notifié par le CSPS de Kalgondin. Prélèvement envoyé pour confirmation, enquête autour du cas en cours.'
    })
    await appel(app, comptes.corus, 'events.setStatus', { id: ev.id, status: 'investigation', note: 'Investigation lancée par l’équipe cadre de district.' })
  } catch (e) { console.log('événement :', e.message) }
  const ouvrirNational = async (token) => { STOCKAGE[CLE] = token; const pg = await nav.ouvrir(null); delete STOCKAGE[CLE]; return pg }

  const g = await ouvrirNational(comptes.dgsp)
  await cap(g, 'national', '/national', '.md-kpis, main .card, main table')
  await cap(g, 'national-paludisme', '/national/paludisme', '.md-kpis, main .card, main table')
  await cap(g, 'national-famille', '/national/famille', '.md-kpis, main .card, main table')
  await cap(g, 'national-medicaments', '/national/medicaments', '.md-kpis, main .card, main table')
  await cap(g, 'national-laboratoires', '/national/laboratoires', '.md-kpis, main .card, main table')
  await cap(g, 'national-offre', '/national/offre', '.md-kpis, main .card, main table')
  await cap(g, 'national-snis', '/national/snis', '.md-kpis, main .card, main table')
  const d = await ouvrirNational(comptes.dpsp)
  await cap(d, 'national-surveillance', '/national/surveillance', '.md-kpis, main .card, main table')
  const k = await ouvrirNational(comptes.corus)
  await cap(k, 'evenements', '/national/evenements', '.md-kpis, main .card, main table')
  const n = await ouvrirNational(nat.token)
  await cap(n, 'structures', '/national/structures', 'main .card')
  await cap(n, 'comptes', '/national/comptes', 'main .card')
}
