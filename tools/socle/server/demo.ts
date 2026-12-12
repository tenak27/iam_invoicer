// Version de démonstration (base commune des applications IAM : source iam-erp/tools/socle,
// recopiée par sync.mjs ; ne pas modifier ici).
// Chaque visiteur du site obtient, depuis le navigateur seulement, son propre espace de
// démonstration rempli de données fictives : marqué « démo », séparé des comptes réels, exclu des
// statistiques, effacé automatiquement après 24 heures. Les comptes réels ne reçoivent jamais de
// données de démonstration.
//
//   POST /api/socle/demo          nouvel espace de démonstration → { token, expires_at }
//   GET  /api/socle/demo/status   espace de démonstration ? (bandeau de l'interface)
//
// Espace de revue (examen des boutiques d'applications, Google Play) : une démonstration permanente,
// ouverte par identifiant et mot de passe depuis l'application installée. Mêmes données fictives,
// même marquage « démo » (séparée des comptes réels, exclue des statistiques), gardée par le
// nettoyage des 24 heures et recréée à neuf au démarrage du serveur puis chaque nuit (vers 3 h UTC).
// Comptes : « revue » (administrateur de l'espace) et « revue-<rôle> » (premier compte de chaque
// autre rôle), tous avec le mot de passe REVUE_PASSWORD de l'environnement du serveur (12 caractères
// au moins). Sans REVUE_PASSWORD, rien n'est créé. Les rôles qui verraient au-delà de l'espace ne
// sont jamais ouverts (DemoReview.exclude).
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { SocleDb } from './notify'

export interface DemoSeed {
  /** Crée un espace de démonstration rempli ; rend l'utilisateur à connecter. */
  create(): Promise<{ userId: number }>
  /** Supprime les espaces de démonstration créés avant cette date ; rend leur nombre. */
  purge(before: Date): Promise<number>
  /** L'utilisateur appartient-il à un espace de démonstration ? Rend sa date de création. */
  createdAt(userId: number): Promise<Date | null>
  /** Espace de revue : fourni par spaceDemo et userDemo. */
  review?: ReviewHooks
}

/** Espace de revue côté données : l'espace est désigné par l'utilisateur rendu par create(). */
export interface ReviewHooks {
  /** Marque l'espace de cet utilisateur comme espace de revue (gardé par le nettoyage des 24 heures). */
  keep(userId: number): Promise<void>
  /** Comptes de l'espace de cet utilisateur, dans l'ordre de création. */
  members(userId: number): Promise<{ id: number; role: string }[]>
  /** Date de création de l'espace de revue en place (null : aucun). */
  current(): Promise<Date | null>
  /** Efface les espaces de revue autres que celui de cet utilisateur ; rend leur nombre. */
  drop(userId: number): Promise<number>
}

/** Espace de revue côté application : chiffrement, colonne de connexion, rôles fermés. */
export interface DemoReview {
  /** Chiffre un mot de passe comme la connexion de l'application (services/auth.ts : hashPassword). */
  hash: (password: string) => string | Promise<string>
  /** Colonne de connexion de la table users : username (défaut), phone… */
  login?: string
  /** Identifiant d'un compte de l'espace ; null : compte fermé. Par défaut « revue » pour
   *  l'administrateur (admin : compte rendu par create) et « revue-<rôle> » pour les autres. */
  name?: (m: { id: number; role: string; admin: boolean }) => string | null
  /** Rôles jamais ouverts : ils verraient au-delà de l'espace de démonstration. */
  exclude?: string[]
  /** Réglages propres à l'application après ouverture des comptes. */
  after?: (opened: ReviewAccount[]) => Promise<void>
}

export interface ReviewAccount {
  id: number
  login: string
  role: string
}

export interface DemoOptions {
  seed: DemoSeed
  /** Jeton de session de l'application pour cet utilisateur (services/auth.ts : createToken). */
  token: (userId: number) => Promise<string>
  /** Utilisateur d'un jeton (services/auth.ts : resolveToken). */
  resolveUser: (token: string) => Promise<{ id: number } | null | undefined>
  hours?: number
  /** Espace de revue (avec REVUE_PASSWORD dans l'environnement). */
  review?: DemoReview
  db?: SocleDb
}

/** Longueur minimale de REVUE_PASSWORD. */
export const REVIEW_MIN_PASSWORD = 12

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** Limite simple : nombre d'événements par clé sur une fenêtre glissante. */
class Window {
  private hits = new Map<string, number[]>()
  constructor(private max: number, private ms: number) {}
  take(key: string): boolean {
    const now = Date.now()
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.ms)
    if (list.length >= this.max) {
      this.hits.set(key, list)
      return false
    }
    list.push(now)
    this.hits.set(key, list)
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((t) => now - t < this.ms)) this.hits.delete(k)
    return true
  }
}

export class DemoService {
  private perIp = new Window(6, 3600_000)
  private perDay = new Window(400, 24 * 3600_000)
  private hours: number

  /** Espace de revue (null sans REVUE_PASSWORD). */
  readonly review: ReviewSpace | null = null

  constructor(private opts: DemoOptions) {
    this.hours = opts.hours ?? 24
    // Nettoyage : au démarrage puis toutes les heures
    const purge = () => void this.opts.seed.purge(new Date(Date.now() - this.hours * 3600_000)).catch((e) => console.warn('Démonstrations :', e?.message ?? e))
    setTimeout(purge, 20_000).unref?.()
    setInterval(purge, 3600_000).unref?.()
    const password = process.env.REVUE_PASSWORD ?? ''
    if (opts.review && opts.db && opts.seed.review && password) {
      if (password.length < REVIEW_MIN_PASSWORD) console.warn(`Espace de revue non créé : REVUE_PASSWORD doit compter ${REVIEW_MIN_PASSWORD} caractères au moins.`)
      else {
        this.review = new ReviewSpace({ db: opts.db, seed: opts.seed, review: opts.review, password })
        this.review.start()
      }
    }
  }

  async handle(req: IncomingMessage, res: ServerResponse, path: string, ip: string): Promise<boolean> {
    if (path === '/api/socle/demo' && req.method === 'POST') {
      if (!this.perIp.take(ip) || !this.perDay.take('jour')) {
        json(res, 429, { ok: false, error: 'Trop de démonstrations ouvertes : réessayez dans une heure.' })
        return true
      }
      try {
        const { userId } = await this.opts.seed.create()
        const token = await this.opts.token(userId)
        json(res, 200, { ok: true, data: { token, expires_at: new Date(Date.now() + this.hours * 3600_000).toISOString() } })
      } catch (e: any) {
        console.error('[démonstration]', e)
        json(res, 500, { ok: false, error: 'Démonstration indisponible pour le moment.' })
      }
      return true
    }
    if (path === '/api/socle/demo/status' && req.method === 'GET') {
      const token = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? ''
      const user = token ? await this.opts.resolveUser(token) : null
      const at = user ? await this.opts.seed.createdAt(user.id) : null
      json(res, 200, { ok: true, data: { demo: !!at, expires_at: at ? new Date(at.getTime() + this.hours * 3600_000).toISOString() : null } })
      return true
    }
    return false
  }
}

interface ForeignKey {
  child: string
  ccols: string[]
  parent: string
  pcols: string[]
  /** a : aucune action, r : interdit, c : en cascade, n : mis à vide, d : valeur par défaut */
  action: string
}

const ident = (name: string) => '"' + name.replace(/"/g, '""') + '"'

async function foreignKeys(db: SocleDb): Promise<ForeignKey[]> {
  return db.query<ForeignKey>(
    `SELECT cl.relname::text AS child, pl.relname::text AS parent, c.confdeltype::text AS action,
       ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n, i) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n ORDER BY k.i) AS ccols,
       ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n, i) JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n ORDER BY k.i) AS pcols
     FROM pg_constraint c
     JOIN pg_class cl ON cl.oid = c.conrelid
     JOIN pg_class pl ON pl.oid = c.confrelid
     JOIN pg_namespace ns ON ns.oid = cl.relnamespace
     WHERE c.contype = 'f' AND ns.nspname = current_schema()`
  )
}

/**
 * Supprime des lignes (identifiants `ids` de `table`) et tout ce qui en dépend, en suivant les clés
 * étrangères déclarées : les lignes qui les référencent sont supprimées d'abord, à toute profondeur.
 * Les tables qui portent la colonne `spaceColumn` sans clé étrangère sont nettoyées aussi.
 * Réservé aux espaces de démonstration : rien n'atteint une ligne qui ne dépend pas de ces identifiants.
 */
export async function purgeRows(db: SocleDb, table: string, ids: number[], spaceColumn?: string): Promise<void> {
  const list = ids.map((n) => Math.trunc(Number(n))).filter((n) => Number.isFinite(n))
  if (!list.length) return
  const fks = await foreignKeys(db)
  const root = `id = ANY('{${list.join(',')}}'::bigint[])`
  const remove = async (t: string, where: string, path: string[]) => {
    if (path.length > 8) throw new Error(`Démonstrations : dépendances trop profondes depuis ${t}`)
    for (const fk of fks) {
      // Mis à vide ou par défaut : la base s'en charge. Référence d'une table à elle-même (dossier
      // parent…) ou boucle entre tables : les lignes partent dans la même instruction plus haut.
      if (fk.parent !== t || fk.action === 'n' || fk.action === 'd' || fk.child === t || path.includes(fk.child)) continue
      const cols = fk.ccols.map(ident).join(', ')
      const refs = fk.pcols.map(ident).join(', ')
      await remove(fk.child, `(${cols}) IN (SELECT ${refs} FROM ${ident(t)} WHERE ${where})`, [...path, t])
    }
    await db.query(`DELETE FROM ${ident(t)} WHERE ${where}`)
  }
  if (spaceColumn) {
    const loose = await db.query<{ t: string }>(
      `SELECT c.table_name::text AS t FROM information_schema.columns c
       WHERE c.table_schema = current_schema() AND c.column_name = $1 AND c.table_name <> $2
         AND EXISTS (SELECT 1 FROM information_schema.tables x WHERE x.table_schema = c.table_schema AND x.table_name = c.table_name AND x.table_type = 'BASE TABLE')`,
      [spaceColumn, table]
    )
    // Premier passage sans s'arrêter (une ligne encore référencée part avec l'espace lui-même)
    for (const { t } of loose) await remove(t, `${ident(spaceColumn)} = ANY('{${list.join(',')}}'::bigint[])`, [table]).catch(() => {})
  }
  await remove(table, root, [])
}

/**
 * Démonstration d'une application à espaces (entreprises, écoles, organisations…) : `create` ouvre un
 * espace marqué demo = TRUE et rend son administrateur ; nettoyage et reconnaissance sont communs.
 * `before` / `after` : travail propre à l'application pour chaque espace effacé (nettoyage des
 * 24 heures comme renouvellement de l'espace de revue) — lignes hors clés étrangères, fichiers.
 */
export function spaceDemo(o: {
  db: SocleDb
  create: () => Promise<{ userId: number }>
  spaces?: string
  userSpace?: string
  before?: (spaceId: number) => Promise<void>
  after?: (spaceId: number) => Promise<void>
}): DemoSeed {
  const spaces = o.spaces ?? 'companies'
  const col = o.userSpace ?? (spaces === 'orgs' ? 'org_id' : 'company_id')
  const marked = reviewColumn(o.db, spaces)
  const spaceOf = async (userId: number) => Number((await o.db.one<{ s: number }>(`SELECT ${ident(col)} AS s FROM users WHERE id = $1`, [userId]))?.s ?? 0)
  const remove = async (id: number) => {
    await o.before?.(id)
    await purgeRows(o.db, spaces, [id], col)
    await o.after?.(id)
  }
  return {
    create: o.create,
    async purge(before) {
      const kept = (await marked(false)) ? ' AND NOT revue' : ''
      const rows = await o.db.query<{ id: number }>(`SELECT id FROM ${ident(spaces)} WHERE demo${kept} AND created_at < $1`, [before])
      for (const r of rows) await remove(r.id)
      return rows.length
    },
    async createdAt(userId) {
      const r = await o.db.one<{ at: string | Date }>(`SELECT c.created_at AS at FROM users u JOIN ${ident(spaces)} c ON c.id = u.${ident(col)} WHERE u.id = $1 AND c.demo`, [userId])
      return r ? new Date(r.at) : null
    },
    review: {
      async keep(userId) {
        if (!(await marked())) throw new Error(`colonne revue indisponible (${spaces})`)
        await o.db.query(`UPDATE ${ident(spaces)} SET revue = TRUE WHERE id = $1 AND demo`, [await spaceOf(userId)])
      },
      async members(userId) {
        return o.db.query<{ id: number; role: string }>(`SELECT u.id, COALESCE(to_jsonb(u)->>'role', '') AS role FROM users u WHERE u.${ident(col)} = $1 ORDER BY u.id`, [await spaceOf(userId)])
      },
      async current() {
        if (!(await marked())) return null
        const r = await o.db.one<{ at: string | Date | null }>(`SELECT MAX(created_at) AS at FROM ${ident(spaces)} WHERE demo AND revue`)
        return r?.at ? new Date(r.at) : null
      },
      async drop(userId) {
        if (!(await marked())) return 0
        const rows = await o.db.query<{ id: number }>(`SELECT id FROM ${ident(spaces)} WHERE demo AND revue AND id <> $1`, [await spaceOf(userId)])
        for (const r of rows) await remove(r.id)
        return rows.length
      }
    }
  }
}

/**
 * Démonstration d'une application sans espaces (un compte = un utilisateur) : users.demo = TRUE.
 * `group` : colonne qui rassemble les comptes fictifs d'une même démonstration (demo_group…).
 */
export function userDemo(o: { db: SocleDb; create: () => Promise<{ userId: number }>; group?: string }): DemoSeed {
  const marked = reviewColumn(o.db, 'users')
  // Comptes d'une même démonstration : son groupe, sinon le visiteur seul
  const same = (alias: string) => (o.group ? `${alias}.${ident(o.group)} = (SELECT g.${ident(o.group)} FROM users g WHERE g.id = $1)` : `${alias}.id = $1`)
  return {
    create: o.create,
    async purge(before) {
      const kept = (await marked(false)) ? ' AND NOT revue' : ''
      const rows = await o.db.query<{ id: number }>(`SELECT id FROM users WHERE demo${kept} AND created_at < $1`, [before])
      for (const r of rows) await purgeRows(o.db, 'users', [r.id], 'user_id')
      return rows.length
    },
    async createdAt(userId) {
      const r = await o.db.one<{ at: string | Date }>('SELECT created_at AS at FROM users WHERE id = $1 AND demo', [userId])
      return r ? new Date(r.at) : null
    },
    review: {
      async keep(userId) {
        if (!(await marked())) throw new Error('colonne revue indisponible (users)')
        await o.db.query(`UPDATE users u SET revue = TRUE WHERE u.demo AND (u.id = $1 OR ${same('u')})`, [userId])
      },
      async members(userId) {
        return o.db.query<{ id: number; role: string }>(`SELECT u.id, COALESCE(to_jsonb(u)->>'role', '') AS role FROM users u WHERE u.demo AND (u.id = $1 OR ${same('u')}) ORDER BY u.id`, [userId])
      },
      async current() {
        if (!(await marked())) return null
        const r = await o.db.one<{ at: string | Date | null }>('SELECT MAX(created_at) AS at FROM users WHERE demo AND revue')
        return r?.at ? new Date(r.at) : null
      },
      async drop(userId) {
        if (!(await marked())) return 0
        const rows = await o.db.query<{ id: number }>(`SELECT u.id FROM users u WHERE u.demo AND u.revue AND u.id <> $1 AND NOT (${same('u')}) ORDER BY u.id DESC`, [userId])
        for (const r of rows) await purgeRows(o.db, 'users', [r.id], 'user_id')
        return rows.length
      }
    }
  }
}

/**
 * Colonne « revue » de la table des espaces : ajoutée (une fois) par l'espace de revue seulement ;
 * marked(false) regarde seulement si elle existe (nettoyage des applications sans espace de revue).
 */
function reviewColumn(db: SocleDb, table: string): (add?: boolean) => Promise<boolean> {
  let ready: Promise<boolean> | null = null
  return async (add = true) => {
    if (!add && !ready) {
      const r = await db.one('SELECT 1 AS x FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2', [table, 'revue'])
      return !!r
    }
    return (ready ??= db.query(`ALTER TABLE ${ident(table)} ADD COLUMN IF NOT EXISTS revue BOOLEAN NOT NULL DEFAULT FALSE`).then(
      () => true,
      (e) => {
        console.warn('Espace de revue : colonne revue indisponible :', e?.message ?? e)
        ready = null
        return false
      }
    ))
  }
}

/**
 * Espace de revue (voir l'en-tête) : recréé au démarrage puis chaque nuit vers 3 h UTC. reset() crée
 * un espace de démonstration neuf, le marque, efface l'ancien, puis ouvre ses comptes avec le mot de
 * passe de revue ; il rend les comptes ouverts (identifiants seulement).
 */
export class ReviewSpace {
  private running = false

  constructor(private o: { db: SocleDb; seed: DemoSeed; review: DemoReview; password: string }) {}

  start() {
    setTimeout(() => void this.tick(true), 15_000).unref?.()
    setInterval(() => void this.tick(false), 3600_000).unref?.()
  }

  private async tick(boot: boolean) {
    if (this.running) return
    try {
      const at = boot ? null : await this.o.seed.review!.current()
      const due = boot || !at || (new Date().getUTCHours() === 3 && Date.now() - at.getTime() > 20 * 3600_000)
      if (!due) return
      const opened = await this.reset()
      console.log(`Espace de revue prêt : ${opened.map((a) => a.login).join(', ') || 'aucun compte ouvert'}`)
    } catch (e: any) {
      console.warn('Espace de revue :', e?.message ?? e)
    }
  }

  async reset(): Promise<ReviewAccount[]> {
    if (this.running) throw new Error('Espace de revue déjà en préparation.')
    this.running = true
    try {
      const { db, seed, review } = this.o
      const hooks = seed.review
      if (!hooks) throw new Error('Cette démonstration ne prévoit pas d’espace de revue.')
      const { userId } = await seed.create()
      await hooks.keep(userId)
      await hooks.drop(userId)
      const hash = await review.hash(this.o.password)
      const col = ident(review.login ?? 'username')
      const exclude = new Set(review.exclude ?? [])
      const used = new Set<string>()
      const opened: ReviewAccount[] = []
      for (const m of await hooks.members(userId)) {
        if (exclude.has(m.role)) continue
        const admin = m.id === userId
        const login = review.name ? review.name({ ...m, admin }) : admin ? 'revue' : `revue-${m.role}`
        if (!login || used.has(login)) continue
        used.add(login)
        // Identifiant déjà pris par un compte réel : on ne le lui prend jamais
        if (await db.one(`SELECT 1 AS x FROM users WHERE ${col} = $1 AND id <> $2`, [login, m.id])) {
          console.warn(`Espace de revue : l’identifiant ${login} appartient déjà à un autre compte ; non ouvert.`)
          continue
        }
        await db.query(`UPDATE users SET ${col} = $1, password_hash = $2 WHERE id = $3`, [login, hash, m.id])
        opened.push({ id: m.id, login, role: m.role })
      }
      await review.after?.(opened)
      return opened
    } finally {
      this.running = false
    }
  }
}
