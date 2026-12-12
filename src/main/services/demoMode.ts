// Société de démonstration (site web, données fictives remises à neuf toutes les 3 heures) : réglage
// demo_mode posé à sa création par le serveur en ligne (server/demo.ts), jamais modifiable depuis
// l'application. Elle n'envoie rien (e-mails, SMS) et ne certifie qu'en simulation.
// Espace de revue des boutiques d'applications (server/review.ts) : même marque, plus demo_space = « revue ».
import type { Db } from '../db'
import { fail } from './context'

/** Valeur du réglage demo_space de l'espace de revue. */
export const REVIEW_SPACE = 'revue'

export async function isDemoDb(db: Db): Promise<boolean> {
  const r = await db.one<{ value: string }>("SELECT value FROM settings WHERE key = 'demo_mode'")
  return r?.value === '"1"'
}

/** Espace de revue (démonstration ouverte par mot de passe depuis l'application installée) ? */
export async function isReviewDb(db: Db): Promise<boolean> {
  const r = await db.one<{ value: string }>("SELECT value FROM settings WHERE key = 'demo_space'")
  return r?.value === JSON.stringify(REVIEW_SPACE) && (await isDemoDb(db))
}

/** Compte de l'espace de revue (« revue », « revue-<rôle> ») : identifiant, mot de passe, rôle et état fixes
 *  jusqu'à la remise à neuf de la nuit, pour qu'un examinateur n'en ferme pas l'accès au suivant. */
export async function isReviewAccount(db: Db, username: string | null | undefined): Promise<boolean> {
  return /^revue(-[a-z_]+)?$/.test(String(username ?? '')) && (await isReviewDb(db))
}

export async function refuseInDemo(db: Db, what: string): Promise<void> {
  if (await isDemoDb(db)) fail(`${what} : désactivé dans la version de démonstration. Créez votre compte pour l’utiliser avec vos vrais clients.`)
}
