// Espace de revue d'IAM INVOICER (examen des boutiques d'applications, Google Play) : une
// démonstration permanente ouverte par identifiant et mot de passe depuis l'application installée.
//
// INVOICER n'utilise pas la démonstration commune (tools/socle/server/demo.ts : ReviewSpace suppose une
// seule base où les espaces sont des lignes) : chaque société hébergée est ici une base PostgreSQL.
// L'espace de revue est donc une société hébergée à part, à l'adresse /t/revue (identifiant réservé,
// RESERVED_SLUGS), remplie des mêmes données fictives que la démonstration du site (seedDemo) et
// marquée de la même façon (demo_mode : aucun e-mail ni SMS, certification simulée, pas de
// récupération de mot de passe, API et webhooks refusés), plus demo_space = « revue ».
//
// Comptes : « revue » (administrateur) et « revue-<rôle> » pour chaque autre rôle, sauf le rôle éditeur
// « licences » ; tous avec le mot de passe REVUE_PASSWORD de l'environnement du serveur (12 caractères
// au moins), haché comme à la connexion. Sans REVUE_PASSWORD, rien n'est créé. L'espace est recréé à
// neuf au démarrage du serveur puis chaque nuit vers 3 h UTC (l'examinateur peut tout y modifier) ;
// une base « revue » qui n'est pas l'espace de revue (marque absente) n'est jamais touchée.
import { ROLE_LABELS, type Role } from '@shared/domain'
import type { Db } from '../main/db'
import { hashPassword } from '../main/services/auth'
import { REVIEW_SPACE, isReviewDb } from '../main/services/demoMode'
import { seedDemo } from './demo'
import type { TenantManager } from './tenants'

export const REVIEW_SLUG = 'revue'
/** Longueur minimale de REVUE_PASSWORD. */
export const REVIEW_MIN_PASSWORD = 12
const REVIEW_NOTE = 'Espace de revue des boutiques d’applications (données fictives, recréé chaque nuit)'
/** Rôles jamais ouverts : le rôle éditeur (attribution des licences). */
const CLOSED: Role[] = ['licences']

/** Identifiant de connexion du compte de revue d'un rôle. */
export const reviewLogin = (role: Role) => (role === 'admin' ? REVIEW_SLUG : `${REVIEW_SLUG}-${role}`)

export interface ReviewAccount {
  login: string
  role: Role
}

/** Rôles ouverts dans l'espace de revue, administrateur en premier. */
export const reviewRoles = (): Role[] => (Object.keys(ROLE_LABELS) as Role[]).filter((r) => !CLOSED.includes(r))

/** Ouvre les comptes de l'espace : l'administrateur de seedDemo devient « revue », un compte par autre rôle. */
async function openAccounts(db: Db, adminId: number, password: string): Promise<ReviewAccount[]> {
  // Un seul hachage pour tous les comptes : ils partagent le même mot de passe
  const hash = hashPassword(password)
  const opened: ReviewAccount[] = []
  for (const role of reviewRoles()) {
    const login = reviewLogin(role)
    const name = `Examinateur — ${ROLE_LABELS[role]}`
    if (role === 'admin') await db.query('UPDATE users SET username = $1, full_name = $2, password_hash = $3, active = TRUE WHERE id = $4', [login, name, hash, adminId])
    else await db.query('INSERT INTO users (username, full_name, role, password_hash) VALUES ($1, $2, $3, $4)', [login, name, role, hash])
    opened.push({ login, role })
  }
  return opened
}

export class InvoicerReview {
  private busy: Promise<ReviewAccount[]> | null = null

  private constructor(private manager: TenantManager, private forget: (slug: string) => void, private password: string) {}

  /** Espace de revue avec ce mot de passe ; null (rien n'est créé) sans mot de passe ou s'il est trop court. */
  static create(manager: TenantManager, forget: (slug: string) => void, password: string | undefined): InvoicerReview | null {
    const p = String(password ?? '')
    if (!p) return null
    if (p.length < REVIEW_MIN_PASSWORD) {
      console.warn(`Espace de revue non créé : REVUE_PASSWORD doit compter ${REVIEW_MIN_PASSWORD} caractères au moins.`)
      return null
    }
    return new InvoicerReview(manager, forget, p)
  }

  /** Au démarrage, puis chaque heure : recréé vers 3 h UTC, ou s'il a disparu. */
  start() {
    setTimeout(() => void this.tick(true), 20_000).unref?.()
    setInterval(() => void this.tick(false), 3600_000).unref?.()
  }

  private async tick(boot: boolean) {
    try {
      const t = await this.manager.get(REVIEW_SLUG)
      const due = boot || !t || (new Date().getUTCHours() === 3 && Date.now() - new Date(t.created_at).getTime() > 20 * 3600_000)
      if (!due) return
      const opened = await this.reset()
      console.log(`Espace de revue prêt (/t/${REVIEW_SLUG}) : ${opened.map((a) => a.login).join(', ')}`)
    } catch (e: any) {
      console.warn('Espace de revue :', e?.message ?? e)
    }
  }

  /** La base « revue » est-elle bien l'espace de revue (marque du registre, demo_mode et demo_space) ? */
  private async isReviewTenant(): Promise<boolean> {
    const t = await this.manager.get(REVIEW_SLUG)
    if (!t || t.notes !== REVIEW_NOTE) return false
    return isReviewDb(await this.manager.db(t))
  }

  /** Recrée l'espace à neuf ; rend les comptes ouverts (identifiants seulement). */
  async reset(): Promise<ReviewAccount[]> {
    if (this.busy) return this.busy
    this.busy = (async () => {
      if (await this.manager.get(REVIEW_SLUG)) {
        if (!(await this.isReviewTenant())) throw new Error(`la base « ${REVIEW_SLUG} » n'est pas l'espace de revue : elle n'est pas touchée`)
        this.forget(REVIEW_SLUG)
        await this.manager.remove(REVIEW_SLUG)
      }
      await this.manager.create({ name: 'Faso Distribution SARL (espace de revue)', slug: REVIEW_SLUG, notes: REVIEW_NOTE })
      try {
        const db = await this.manager.db((await this.manager.get(REVIEW_SLUG))!)
        // Marque posée avant les données : dès que demo_mode existe, la base se sait espace de revue
        await db.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', ['demo_space', JSON.stringify(REVIEW_SPACE)])
        const admin = await seedDemo(db)
        const opened = await openAccounts(db, admin.id, this.password)
        await this.manager.consumeSetupCode(REVIEW_SLUG)
        return opened
      } catch (e) {
        this.forget(REVIEW_SLUG)
        await this.manager.remove(REVIEW_SLUG).catch(() => {})
        throw e
      }
    })().finally(() => {
      this.busy = null
    })
    return this.busy
  }
}
