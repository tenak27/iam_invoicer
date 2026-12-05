// Sauvegardes chiffrées par mot de passe (facultatif) : AES-256-GCM, clé de 256 bits dérivée du mot
// de passe par scrypt. Sans le mot de passe, une sauvegarde chiffrée ne peut pas être restaurée.
//
// Format, reconnaissable à ses 8 premiers octets :
//   « IAMSAUV1 » (8) | log2(N) (1) | r (1) | p (1) | sel (16) | IV (12) | étiquette GCM (16) | données chiffrées
// Tout ce qui précède l'étiquette est authentifié avec les données (AAD) : un en-tête modifié est refusé.
// Les sauvegardes en clair (archive .tar.gz de la base) restent reconnues et restaurables telles quelles.

import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { AppError } from './services/context'

export const BACKUP_MAGIC = Buffer.from('IAMSAUV1', 'ascii')
/** Suffixe ajouté au nom d'une sauvegarde chiffrée : iam-invoicer-AAAAMMJJ-HHMM.tar.gz.enc */
export const ENCRYPTED_SUFFIX = '.enc'
export const MIN_BACKUP_PASSWORD = 8

const SALT = 16
const IV = 12
const TAG = 16
const PARAMS_AT = BACKUP_MAGIC.length // 8
const SALT_AT = PARAMS_AT + 3 // 11
const IV_AT = SALT_AT + SALT // 27
const TAG_AT = IV_AT + IV // 39 : fin de la partie authentifiée de l'en-tête
const BODY_AT = TAG_AT + TAG // 55
/** N = 2^15, r = 8, p = 1 : environ 32 Mo de mémoire et une fraction de seconde par dérivation. */
const DEFAULT_PARAMS = { logN: 15, r: 8, p: 1 }
/** Mémoire maximale acceptée pour lire l'en-tête d'un fichier (un en-tête forgé ne doit pas épuiser la machine). */
const MAX_MEMORY = 256 * 1024 * 1024

export class BackupPasswordError extends AppError {}

const asBuffer = (data: Uint8Array) => Buffer.from(data.buffer, data.byteOffset, data.byteLength)

/** Mot de passe acceptable pour chiffrer les sauvegardes. */
export function checkBackupPassword(password: unknown): string {
  const pw = typeof password === 'string' ? password : ''
  if (pw.length < MIN_BACKUP_PASSWORD) throw new AppError(`Le mot de passe des sauvegardes doit compter au moins ${MIN_BACKUP_PASSWORD} caractères.`)
  if (pw.length > 256) throw new AppError('Mot de passe des sauvegardes trop long (256 caractères au plus).')
  return pw
}

function deriveKey(password: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFC'), salt, 32, { N: 2 ** logN, r, p, maxmem: 2 * MAX_MEMORY }, (e, key) => (e ? reject(e) : resolve(key)))
  )
}

/** Fichier de sauvegarde chiffré (reconnu à son en-tête, pas à son nom). */
export function isEncryptedBackup(data: Uint8Array): boolean {
  return data.byteLength >= BACKUP_MAGIC.length && asBuffer(data).subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)
}

export async function encryptBackup(plain: Uint8Array, password: string): Promise<Buffer> {
  const pw = checkBackupPassword(password)
  const { logN, r, p } = DEFAULT_PARAMS
  const salt = randomBytes(SALT)
  const iv = randomBytes(IV)
  const head = Buffer.concat([BACKUP_MAGIC, Buffer.from([logN, r, p]), salt, iv])
  const key = await deriveKey(pw, salt, logN, r, p)
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG })
  cipher.setAAD(head)
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([head, cipher.getAuthTag(), body])
}

export async function decryptBackup(data: Uint8Array, password: string): Promise<Buffer> {
  const buf = asBuffer(data)
  if (!isEncryptedBackup(buf)) throw new AppError("Ce fichier n'est pas une sauvegarde chiffrée.")
  if (buf.length < BODY_AT) throw new AppError('Sauvegarde chiffrée incomplète ou endommagée.')
  const [logN, r, p] = buf.subarray(PARAMS_AT, SALT_AT)
  if (logN < 10 || logN > 22 || r < 1 || r > 32 || p < 1 || p > 16 || 128 * 2 ** logN * r > MAX_MEMORY)
    throw new AppError('Sauvegarde chiffrée illisible : format inconnu.')
  if (typeof password !== 'string' || !password) throw new BackupPasswordError('Saisissez le mot de passe des sauvegardes.')
  const key = await deriveKey(password, buf.subarray(SALT_AT, IV_AT), logN, r, p)
  const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(IV_AT, TAG_AT), { authTagLength: TAG })
  decipher.setAAD(buf.subarray(0, TAG_AT))
  decipher.setAuthTag(buf.subarray(TAG_AT, BODY_AT))
  try {
    return Buffer.concat([decipher.update(buf.subarray(BODY_AT)), decipher.final()])
  } catch {
    throw new BackupPasswordError('Mot de passe incorrect, ou sauvegarde endommagée.')
  }
}

/** Archive de la base contenue dans un fichier de sauvegarde : telle quelle si elle est en clair, déchiffrée sinon. */
export async function openBackup(data: Uint8Array, password?: string | null): Promise<Buffer> {
  return isEncryptedBackup(data) ? decryptBackup(data, password ?? '') : asBuffer(data)
}
