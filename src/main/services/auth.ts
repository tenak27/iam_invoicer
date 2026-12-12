import { randomBytes, scrypt, scryptSync, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import type { Role } from '@shared/domain'
import { permissionsOf, ROLE_LABELS } from '@shared/domain'
import { VENDOR_ADMIN } from '@shared/licence'
import type { Db } from '../db'
import { audit, fail, str, type Ctx, type SessionUser } from './context'
import { isReviewAccount } from './demoMode'
import { checkUserQuota, forgetLicenceStatus } from './licence'
import { saveSettings, type CompanySettings } from './settings'
import { revokeOthers, revokeUser } from './tokens'
import { verifyAssertion } from './webauthn'

// Mots de passe hachés par scrypt, N = 2^15, r = 8, p = 1 (32 Mo par calcul), paramètres inscrits avec le
// hachage : « scrypt$N$r$p$sel$empreinte ». Les hachages plus anciens « sel:empreinte » (N = 2^14) restent
// valables et sont refaits avec les paramètres actuels à la prochaine connexion réussie.
const SCRYPT = { N: 2 ** 15, r: 8, p: 1 }
const KEY_LENGTH = 64
const LEGACY = { N: 2 ** 14, r: 8, p: 1 }
/** Mémoire accordée au calcul (le plafond par défaut de Node, 32 Mo, est juste trop court pour N = 2^15). */
const options = (h: { N: number; r: number; p: number }): ScryptOptions => ({ N: h.N, r: h.r, p: h.p, maxmem: 256 * h.N * h.r + 1024 * 1024 })

interface StoredHash { salt: string; hash: Buffer; N: number; r: number; p: number; legacy: boolean }

function parseHash(stored: unknown): StoredHash | null {
  const s = String(stored ?? '')
  if (s.startsWith('scrypt$')) {
    const [, n, r, p, salt, hex] = s.split('$')
    const h = { N: Number(n), r: Number(r), p: Number(p) }
    // Paramètres bornés (64 Mo au plus) : un hachage altéré en base ne doit pas immobiliser le serveur
    const sane = Number.isInteger(h.N) && h.N >= 2 ** 14 && (h.N & (h.N - 1)) === 0 && Number.isInteger(h.r) && h.r >= 1 && Number.isInteger(h.p) && h.p >= 1 && h.p <= 4 && 128 * h.N * h.r <= 64 * 1024 * 1024
    const hash = Buffer.from(hex ?? '', 'hex')
    if (!sane || !salt || !hash.length || hash.length > 128) return null
    return { salt, hash, ...h, legacy: false }
  }
  const [salt, hex] = s.split(':')
  const hash = Buffer.from(hex ?? '', 'hex')
  if (!salt || !hash.length || hash.length > 128) return null
  return { salt, hash, ...LEGACY, legacy: true }
}

/** Hachage plus faible que les paramètres actuels : à refaire. */
const outdated = (h: StoredHash) => h.legacy || h.N !== SCRYPT.N || h.r !== SCRYPT.r || h.p !== SCRYPT.p || h.hash.length !== KEY_LENGTH

const format = (salt: string, key: Buffer) => `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt}$${key.toString('hex')}`

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  return format(salt, scryptSync(password, salt, KEY_LENGTH, options(SCRYPT)))
}

/** Même hachage sans bloquer le serveur pendant le calcul. */
function hashPasswordAsync(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  return new Promise((resolve, reject) => scrypt(password, salt, KEY_LENGTH, options(SCRYPT), (err, key) => (err ? reject(err) : resolve(format(salt, key)))))
}

/** Vérification sans bloquer le serveur pendant le calcul (connexions simultanées). */
function verifyPasswordAsync(password: string, stored: string): Promise<boolean> {
  const h = parseHash(stored)
  if (!h || typeof password !== 'string') return Promise.resolve(false)
  return new Promise((resolve) => scrypt(password, h.salt, h.hash.length, options(h), (err, actual) => resolve(!err && timingSafeEqual(h.hash, actual))))
}

/** Mot de passe tout juste vérifié, hachage ancien : refait avec les paramètres actuels (sans gêner la connexion). */
async function upgradeHash(db: Db, userId: number, password: string, stored: string): Promise<void> {
  const h = parseHash(stored)
  if (!h || !outdated(h)) return
  try {
    // Seulement si le hachage n'a pas changé entre-temps (mot de passe modifié pendant la connexion)
    await db.query('UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3', [await hashPasswordAsync(password), userId, stored])
  } catch (e: any) {
    console.warn('[comptes] hachage du mot de passe non mis à jour :', e?.message ?? e)
  }
}

// Identifiant inconnu : on calcule quand même, pour que le temps de réponse ne révèle pas quels comptes existent
const DUMMY_HASH = hashPassword(randomBytes(12).toString('hex'))
const COMMON = new Set(['password', 'motdepasse', '12345678', '123456789', '1234567890', 'azertyui', 'azertyuiop', 'qwertyui', 'qwertyuiop', '00000000', '11111111', 'admin123', 'admin1234', 'iaminvoicer'])

export function checkPassword(p: string): void {
  if (typeof p !== 'string' || p.length < 8) fail('Le mot de passe doit contenir au moins 8 caractères.')
  if (p.length > 200) fail('Mot de passe trop long (200 caractères au plus).')
  if (COMMON.has(p.toLowerCase())) fail('Ce mot de passe est trop courant : choisissez-en un autre.')
}

const REVIEW_FIXED = 'Compte de l’espace de revue : identifiant, mot de passe, rôle et état restent fixes jusqu’à la remise à neuf de la nuit.'

function checkRole(role: string): asserts role is Role {
  if (!(role in ROLE_LABELS)) fail('Rôle inconnu.')
}

// Confirmations par mot de passe (actions sensibles, clé d'API, changement de mot de passe) :
// 5 échecs par quart d'heure et par compte (chaque base a ses propres comptes), remis à zéro au succès.
const CONFIRM_TRIES = 5
const CONFIRM_WINDOW_MS = 15 * 60_000
const confirmFailures = new WeakMap<object, Map<number, number[]>>()

/** Vérifie un mot de passe saisi pour un compte connecté, avec la limite d'essais. */
async function guardedVerify(db: Db, userId: number, password: unknown, stored: string | undefined, upgrade = true): Promise<boolean> {
  let byUser = confirmFailures.get(db)
  if (!byUser) confirmFailures.set(db, (byUser = new Map()))
  const now = Date.now()
  const recent = (byUser.get(userId) ?? []).filter((t) => now - t < CONFIRM_WINDOW_MS)
  if (recent.length >= CONFIRM_TRIES) fail('Trop d’essais de mot de passe : réessayez dans un quart d’heure.')
  const given = String(password ?? '').slice(0, 1000)
  const good = await verifyPasswordAsync(given, stored ?? DUMMY_HASH)
  if (good && stored) {
    byUser.delete(userId)
    if (upgrade) await upgradeHash(db, userId, given, stored)
  } else byUser.set(userId, [...recent, now])
  return good && !!stored
}

/** Vérifie le mot de passe d'un compte actif (confirmation d'une opération sensible). */
export async function checkUserPassword(db: Db, userId: number, password: string): Promise<boolean> {
  const row = await db.one<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1 AND active', [userId])
  return guardedVerify(db, userId, password, row?.password_hash)
}

export async function needsSetup(db: Db): Promise<boolean> {
  const row = await db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM users')
  return (row?.n ?? 0) === 0
}

/** Première ouverture : informations société et compte administrateur. */
export async function setup(
  ctx: Ctx,
  input: { company: Partial<CompanySettings>; username: string; full_name: string; password: string }
): Promise<SessionUser> {
  if (!(await needsSetup(ctx.db))) fail("L'application est déjà configurée.")
  checkPassword(input.password)
  const username = str(input.username).toLowerCase()
  if (!username) fail("Nom d'utilisateur obligatoire.")
  if (ctx.client && username === VENDOR_ADMIN) fail('Cet identifiant est réservé.')
  const passwordHash = await hashPasswordAsync(input.password)
  // Deux configurations simultanées ne créent jamais deux administrateurs : la seconde attend la première
  // sous verrou, puis trouve le compte créé. Société et compte sont enregistrés ensemble, ou pas du tout.
  const user = await ctx.db.tx(async (db) => {
    await db.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE')
    if (!(await needsSetup(db))) fail("L'application est déjà configurée.")
    const created = (await db.one<SessionUser>(
      `INSERT INTO users (username, full_name, role, password_hash) VALUES ($1, $2, 'admin', $3)
       RETURNING id, username, full_name, role`,
      [username, str(input.full_name) || username, passwordHash]
    ))!
    await saveSettings({ ...ctx, db, user: created }, input.company)
    return created
  })
  forgetLicenceStatus(ctx.db)
  return user
}

export async function login(db: Db, username: string, password: string): Promise<SessionUser> {
  const row = await db.one(
    'SELECT id, username, full_name, role, password_hash, active FROM users WHERE username = $1',
    [str(username).toLowerCase()]
  )
  const given = String(password ?? '').slice(0, 1000)
  const good = await verifyPasswordAsync(given, row?.password_hash ?? DUMMY_HASH)
  if (!row || !good) fail('Identifiant ou mot de passe incorrect.')
  if (!row.active) fail('Ce compte est désactivé.')
  await upgradeHash(db, row.id, given, row.password_hash)
  await audit(db, { db, user: row }, 'connexion', 'utilisateur', row.id)
  return { id: row.id, username: row.username, full_name: row.full_name, role: row.role }
}

export async function listUsers(ctx: Ctx) {
  return ctx.db.query('SELECT id, username, full_name, role, active, avatar, created_at FROM users ORDER BY username')
}

/** Profil de l'utilisateur connecté (photo comprise). */
export async function getProfile(ctx: Ctx) {
  if (!ctx.user) fail('Session expirée, veuillez vous reconnecter.')
  return ctx.db.one('SELECT id, username, full_name, role, avatar FROM users WHERE id = $1', [ctx.user.id])
}

const AVATAR_RE = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/

/** Photo de profil : chaque utilisateur choisit la sienne (image réduite par l'application). */
export async function setAvatar(ctx: Ctx, input: { avatar: string }) {
  if (!ctx.user) fail('Session expirée, veuillez vous reconnecter.')
  const avatar = String(input?.avatar ?? '')
  if (avatar && !AVATAR_RE.test(avatar)) fail('Photo invalide : choisissez une image PNG, JPG ou WebP.')
  if (avatar.length > 400_000) fail('Photo trop lourde.')
  await ctx.db.query('UPDATE users SET avatar = $1 WHERE id = $2', [avatar, ctx.user.id])
  await audit(ctx.db, ctx, 'modification', 'photo_profil', ctx.user.id)
  return { avatar }
}

export async function saveUser(
  ctx: Ctx,
  input: { id?: number; username: string; full_name: string; role: string; password?: string; active?: boolean }
) {
  const username = str(input.username).toLowerCase()
  // L'adresse e-mail sert d'identifiant aux sociétés inscrites en ligne : « @ » et « + » admis
  if (!/^[a-z0-9._@+-]{2,80}$/.test(username)) fail("Nom d'utilisateur invalide (lettres, chiffres, . _ - @ ; 2 caractères minimum, sans espace).")
  checkRole(input.role)
  // Base d'une société cliente : l'identifiant du compte de l'éditeur ne peut pas y être pris
  if (ctx.client && username === VENDOR_ADMIN) fail('Cet identifiant est réservé.')
  const isAdmin = ctx.user?.role === 'admin'
  if (!isAdmin && (input.role === 'admin' || input.role === 'licences')) fail('Seul un administrateur peut attribuer ce rôle.')
  // Sans être administrateur, on n'attribue pas un rôle qui ouvre plus de droits que les siens
  const mine = new Set(ctx.user ? permissionsOf(ctx.user.role as Role) : [])
  const within = (role: string) => permissionsOf(role as Role).every((m) => mine.has(m))
  if (ctx.user && !isAdmin && !within(input.role)) fail('Vous ne pouvez pas attribuer un rôle qui a plus de droits que le vôtre.')
  // Licence : nombre d'utilisateurs actifs
  if (input.active !== false) await checkUserQuota(ctx.db, input.id)
  if (input.id) {
    if (input.id === ctx.user?.id && (input.role !== 'admin' || input.active === false))
      fail('Vous ne pouvez pas retirer vos propres droits administrateur.')
    // Compte de l'éditeur (attribution des licences) : modifiable par lui seul, identifiant fixe
    const target = await ctx.db.one<{ username: string; role: string; active: boolean }>('SELECT username, role, active FROM users WHERE id = $1', [input.id])
    if (!target) fail('Utilisateur introuvable.')
    if (!isAdmin && (target.role === 'admin' || target.role === 'licences')) fail('Seul un administrateur peut modifier ce compte.')
    // Espace de revue : un examinateur ne ferme pas l'accès d'un compte de revue au suivant
    if ((input.password || username !== target.username || input.role !== target.role || input.active === false) && (await isReviewAccount(ctx.db, target.username))) fail(REVIEW_FIXED)
    if (ctx.user && !isAdmin && input.id !== ctx.user.id && !within(target.role)) fail('Vous ne pouvez pas modifier un compte qui a plus de droits que le vôtre.')
    if (target?.username === VENDOR_ADMIN) {
      if (input.id !== ctx.user?.id) fail(`Le compte « ${VENDOR_ADMIN} » ne peut être modifié que par son titulaire.`)
      if (username !== VENDOR_ADMIN) fail(`L'identifiant du compte « ${VENDOR_ADMIN} » ne peut pas être changé.`)
    }
    // Mot de passe vérifié avant toute écriture : un refus ne laisse pas le compte à moitié modifié
    if (input.password) checkPassword(input.password)
    await ctx.db.query('UPDATE users SET username = $1, full_name = $2, role = $3, active = $4 WHERE id = $5', [
      username, str(input.full_name), input.role, input.active ?? target.active, input.id
    ])
    if (input.password) await ctx.db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPasswordAsync(input.password), input.id])
    // Compte désactivé ou mot de passe réinitialisé : déconnexion de ses appareils.
    // … et retrait de ses clés d'accès (Face ID / empreinte) : une clé ajoutée par un intrus ne survit pas
    if ((input.active === false || input.password) && input.id !== ctx.user?.id) {
      await revokeUser(ctx.db, input.id)
      await ctx.db.query('DELETE FROM webauthn_credentials WHERE user_id = $1', [input.id])
    }
    await audit(ctx.db, ctx, 'modification', 'utilisateur', input.id, username)
    return { id: input.id }
  }
  if (!input.password) fail('Mot de passe obligatoire pour un nouvel utilisateur.')
  checkPassword(input.password)
  const exists = await ctx.db.one('SELECT 1 FROM users WHERE username = $1', [username])
  if (exists) fail("Ce nom d'utilisateur existe déjà.")
  const row = await ctx.db.one<{ id: number }>(
    'INSERT INTO users (username, full_name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id',
    [username, str(input.full_name) || username, input.role, await hashPasswordAsync(input.password)]
  )
  await audit(ctx.db, ctx, 'creation', 'utilisateur', row!.id, username)
  return row!
}

export async function changeOwnPassword(ctx: Ctx, input: { current: string; next: string }) {
  if (await isReviewAccount(ctx.db, ctx.user!.username)) fail(REVIEW_FIXED)
  const row = await ctx.db.one('SELECT password_hash FROM users WHERE id = $1', [ctx.user!.id])
  // Pas de remise à niveau de l'ancien hachage : il est remplacé juste après
  if (!(await guardedVerify(ctx.db, ctx.user!.id, input?.current, row?.password_hash, false))) fail('Mot de passe actuel incorrect.')
  checkPassword(input.next)
  await ctx.db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPasswordAsync(input.next), ctx.user!.id])
  // Un mot de passe changé parce qu'il a fuité doit fermer les sessions ouvertes ailleurs
  await revokeOthers(ctx.db, ctx.user!.id, ctx.token)
  // Les clés d'accès aussi : elles seront réactivées sur les appareils de confiance (Mon compte)
  await ctx.db.query('DELETE FROM webauthn_credentials WHERE user_id = $1', [ctx.user!.id])
  await audit(ctx.db, ctx, 'modification', 'mot_de_passe', ctx.user!.id)
  return true
}

/** Ferme les sessions ouvertes sur les autres appareils (garde le poste courant). */
export async function revokeOtherSessions(ctx: Ctx) {
  await revokeOthers(ctx.db, ctx.user!.id, ctx.token)
  return true
}

/**
 * Confirme une action sensible (annulation ou suppression d'une facture, remboursement) :
 * assertion biométrique (Face ID / empreinte / Windows Hello, serveur web) ou, à défaut,
 * mot de passe du compte. Échoue si aucune confirmation valide n'est fournie.
 */
export async function requireConfirm(ctx: Ctx, input: { password?: string; assertion?: any } | string): Promise<void> {
  if (!ctx.user) fail('Session expirée, veuillez vous reconnecter.')
  const data = typeof input === 'string' ? { password: input, assertion: undefined } : (input ?? {})
  if (data.assertion && (await verifyAssertion(ctx, data.assertion))) return
  if (data.password && (await checkUserPassword(ctx.db, ctx.user.id, data.password))) return
  fail('Confirmez cette action par Face ID / empreinte ou votre mot de passe.')
}
