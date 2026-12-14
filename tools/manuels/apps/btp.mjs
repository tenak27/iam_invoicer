// Plan de captures du manuel d'IAM BTP : administrateur (revue), chef de chantier (revue-chef),
// client (revue-client) — comptes de l'espace de démonstration d'une instance locale jetable.
export const depot = 'C:/Users/konat/Documents/iam-btp'
export const port = 8311
export const options = { navigateur: { cle: 'iam-btp.token' } }

export async function plan({ nav, cliquer }) {
  const premierChantier = async (page) => { await page.locator('.site-card:has-text("Villa")').first().click(); await page.waitForTimeout(1500) }
  const onglet = (t) => cliquer(`[role=tab]:has-text("${t}")`)

  // Écran de connexion : celui du service en ligne (rien n'y est saisi)
  const accueil = await nav.ouvrir(null, { adresse: 'https://btp.iamtechnology.store/app/' })
  await nav.capture(accueil, 'connexion', null, 'input[type=password]')

  // Administrateur
  const a = await nav.ouvrir('revue')
  await nav.capture(a, 'tableau-de-bord', '/', 'main')
  await nav.capture(a, 'chantiers', '/chantiers', '.site-card')
  await nav.capture(a, 'planning', '/chantiers', '.site-card', cliquer('button:has-text("Planning")'))
  await nav.capture(a, 'chantier-nouveau', '/chantiers', '.site-card', cliquer('button:has-text("Nouveau chantier")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'chantier', '/chantiers', '.site-card', premierChantier)
  for (const [t, n] of [['Journal', 'chantier-journal'], ['Photos', 'chantier-photos'], ['Dépenses', 'chantier-depenses'], ['Matériaux', 'chantier-materiaux'], ['Pointage', 'chantier-pointage'], ['Paiements client', 'chantier-paiements']]) {
    await nav.capture(a, n, null, '[role=tab]', onglet(t))
  }
  await nav.capture(a, 'rapport', null, '[role=tab]', cliquer('button:has-text("Rapport du jour")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'ouvriers', '/ouvriers', 'main')
  await nav.capture(a, 'machines', '/machines', '.machine-card')
  await nav.capture(a, 'machine', '/machines', '.machine-card', cliquer('.machine-card:has-text("Pelle")'))
  await nav.capture(a, 'machine-releve', null, 'main', cliquer('button:has-text("Relevé du jour")'))
  await a.keyboard.press('Escape')
  await nav.capture(a, 'locations', '/locations', 'main')
  await nav.capture(a, 'equipe', '/equipe', 'main')
  await nav.capture(a, 'parametres', '/parametres', 'main')

  // Chef de chantier
  const c = await nav.ouvrir('revue-chef')
  await nav.capture(c, 'chef-tableau-de-bord', '/', 'main')
  await nav.capture(c, 'chef-chantier', '/chantiers', '.site-card', premierChantier)
  await nav.capture(c, 'chef-rapport', null, '[role=tab]', cliquer('button:has-text("Rapport du jour")'))
  await c.keyboard.press('Escape')
  await nav.capture(c, 'chef-pointage', null, '[role=tab]', onglet('Pointage'))

  // Client
  const k = await nav.ouvrir('revue-client')
  await nav.capture(k, 'client-tableau-de-bord', '/', 'main')
  await nav.capture(k, 'client-chantier', '/chantiers', '.site-card', premierChantier)
  await nav.capture(k, 'client-journal', null, '[role=tab]', onglet('Journal'))
  await nav.capture(k, 'client-paiements', null, '[role=tab]', onglet('Paiements'))

  // Téléphone
  const tc = await nav.ouvrir('revue-chef', { tel: true })
  await nav.capture(tc, 'chef-chantier', '/chantiers', '.site-card', premierChantier)
  await nav.capture(tc, 'chef-rapport', null, '[role=tab]', cliquer('button:has-text("Rapport du jour")'))
  const tk = await nav.ouvrir('revue-client', { tel: true })
  await nav.capture(tk, 'client-tableau-de-bord', '/', 'main')
}

export const nom = 'IAM BTP'
export const pdf = 'IAM-BTP-Manuel-utilisation.pdf'
