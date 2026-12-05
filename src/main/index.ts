import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, safeStorage, shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { setSecretKeyProvider } from './secretbox'
import { homedir, hostname } from 'node:os'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { configureVendorKey } from './services/licensing'
import { normalizeServerUrl, openBackend, RemoteBackend, type AppConfig, type Backend, type SavedLogin, type SessionVault } from './backend'
import { openDb, restoreLocal } from './db'
import { backupBytes, backupDue, listBackups, readBackupConfig, runBackup, writeBackupConfig, type BackupConfig } from './autoBackup'
import { checkBackupPassword, isEncryptedBackup, openBackup } from './backupCrypto'
import type { PrintFormat, PrintOptions } from './printing'
import { AppError, type SessionUser } from './services/context'
import { diag, diagInit, errText } from './diag'
import { Enterprise } from './enterprise'
import { compareVersions, pickDownload, releaseFiles, RELEASES_API, type DownloadFile, type UpdateInfo } from '../shared/update'

const configPath = () => join(app.getPath('userData'), 'config.json')
const localDataDir = () => join(app.getPath('userData'), 'data')
const backupConfigPath = () => join(app.getPath('userData'), 'sauvegardes.json')
const defaultBackupDir = () => join(app.getPath('documents'), 'IAM INVOICER', 'Sauvegardes')

const enterprisePath = () => join(app.getPath('userData'), 'serveur-entreprise.json')
let enterprise: Enterprise | null = null

/** Identité de ce poste auprès d'un serveur : compte pour un seul poste de la licence. */
function deviceIdentity(): { id: string; name: string } {
  const file = join(app.getPath('userData'), 'poste.json')
  try {
    const d = JSON.parse(readFileSync(file, 'utf8'))
    if (/^[A-Za-z0-9_-]{8,64}$/.test(d.id)) return { id: d.id, name: `${hostname()} (bureau)` }
  } catch {
    /* premier lancement */
  }
  const id = randomBytes(18).toString('base64url')
  try {
    writeFileSync(file, JSON.stringify({ id }))
  } catch {
    /* disque en lecture seule : identité valable pour cette session */
  }
  return { id, name: `${hostname()} (bureau)` }
}

/** Sauvegarde automatique de la base de ce poste si elle est due. */
async function autoBackupIfDue(force = false) {
  const db = backend?.db
  if (!db?.dump || readConfig().mode !== 'local') return null
  const cfg = readBackupConfig(backupConfigPath(), defaultBackupDir())
  if (!force && !backupDue(cfg)) return null
  try {
    const r = await runBackup(db, cfg, backupPassword(cfg))
    writeBackupConfig(backupConfigPath(), { ...cfg, last: new Date().toISOString(), lastError: null })
    return r
  } catch (e) {
    writeBackupConfig(backupConfigPath(), { ...cfg, lastError: e instanceof Error ? e.message : String(e) })
    if (force) throw e
    return null
  }
}

/** Base locale de travail du mode « serveur en ligne » (données consultées, saisies en attente). */
const syncDir = () => join(app.getPath('userData'), 'sync')

/**
 * Connexions mémorisées pour se reconnecter sans réseau, chiffrées par le système
 * (DPAPI sous Windows, Trousseau sous macOS). Sans chiffrement disponible, rien n'est mémorisé.
 * Le trousseau n'est consulté qu'au moment d'une connexion en ligne : sur macOS, l'interroger
 * au démarrage peut afficher une demande de mot de passe avant même l'ouverture de la fenêtre.
 */
function createVault(): SessionVault {
  let available: boolean | null = null
  const ok = () => {
    if (available === null) {
      try {
        available = safeStorage.isEncryptionAvailable()
      } catch {
        available = false
      }
      diag(`Trousseau du système : ${available ? 'disponible' : 'indisponible'}`)
    }
    return available
  }
  const file = () => join(syncDir(), 'sessions.bin')
  const readAll = (): Record<string, SavedLogin> => {
    try {
      return JSON.parse(safeStorage.decryptString(readFileSync(file())))
    } catch {
      return {}
    }
  }
  const key = (url: string, username: string) => `${url}|${username.trim().toLowerCase()}`
  return {
    get: (url, username) => (ok() ? readAll()[key(url, username)] ?? null : null),
    put: (login) => {
      if (!ok()) return
      const all = readAll()
      all[key(login.url, login.username)] = login
      mkdirSync(syncDir(), { recursive: true })
      writeFileSync(file() + '.tmp', safeStorage.encryptString(JSON.stringify(all)))
      renameSync(file() + '.tmp', file())
    }
  }
}

/** Prévient la fenêtre que l'état de synchronisation a changé. */
function pushSyncState() {
  if (backend instanceof RemoteBackend && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('offline.changed', backend.state())
}

/**
 * Secrets écrits sur le disque de ce poste (mot de passe du serveur du bureau, clé de
 * synchronisation, clé de chiffrement des secrets de la base) : chiffrés par le système
 * (DPAPI sous Windows, Trousseau sous macOS). Sans chiffrement disponible, ils restent en clair.
 */
const OS_PREFIX = 'os:v1:'
const osVault = {
  protect(plain: string): string {
    try {
      if (plain && safeStorage.isEncryptionAvailable()) return OS_PREFIX + safeStorage.encryptString(plain).toString('base64')
    } catch {}
    return plain
  },
  reveal(stored: string): string {
    if (!stored?.startsWith(OS_PREFIX)) return stored ?? ''
    try {
      return safeStorage.decryptString(Buffer.from(stored.slice(OS_PREFIX.length), 'base64'))
    } catch {
      diag('Secret illisible sur ce poste (session Windows ou trousseau différent) : à ressaisir.')
      return ''
    }
  }
}

/** Clé de chiffrement des secrets de la base locale : tirée au hasard, gardée par le système. */
function localSecretKey(): Buffer | null {
  const file = join(app.getPath('userData'), 'secrets.key')
  try {
    if (!safeStorage.isEncryptionAvailable()) return null
    if (existsSync(file)) {
      const hex = osVault.reveal(readFileSync(file, 'utf8').trim())
      return /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null
    }
    const key = randomBytes(32)
    writeFileSync(file, osVault.protect(key.toString('hex')), { mode: 0o600 })
    return key
  } catch (e) {
    diag(`Clé de chiffrement des secrets indisponible : ${e instanceof Error ? e.message : e}`)
    return null
  }
}
setSecretKeyProvider(localSecretKey)

/**
 * Mot de passe des sauvegardes, conservé pour les sauvegardes automatiques : uniquement chiffré par
 * le système. Sans chiffrement du système disponible, il n'est pas conservé (jamais en clair).
 */
function protectBackupPassword(password: string): string {
  let available = false
  try {
    available = safeStorage.isEncryptionAvailable()
  } catch {}
  if (!available) throw new AppError("Le chiffrement du système n'est pas disponible sur ce poste : le mot de passe des sauvegardes ne peut pas y être conservé.")
  return OS_PREFIX + safeStorage.encryptString(password).toString('base64')
}

/** Mot de passe des sauvegardes (null : sauvegardes en clair). Illisible sur ce poste : refus plutôt qu'une sauvegarde en clair. */
function backupPassword(cfg: BackupConfig): string | null {
  if (!cfg.passwordEnc) return null
  const pw = cfg.passwordEnc.startsWith(OS_PREFIX) ? osVault.reveal(cfg.passwordEnc) : ''
  if (!pw) throw new AppError('Mot de passe des sauvegardes illisible sur ce poste (autre session Windows ?) : saisissez-le de nouveau dans les réglages des sauvegardes.')
  return pw
}

/** Restauration en deux temps (sauvegarde chiffrée) : fichier choisi, puis mot de passe saisi dans la fenêtre. */
let pendingRestore: { token: string; path: string } | null = null

function readConfig(): AppConfig {
  try {
    const db = JSON.parse(readFileSync(configPath(), 'utf8')).db
    return db?.mode === 'server' && db.password ? { ...db, password: osVault.reveal(db.password) } : db
  } catch {
    return { mode: 'local' }
  }
}

/** Serveur du bureau sans mot de passe saisi (formulaire prérempli sans lui) : celui enregistré pour le même serveur. */
function withStoredPassword(cfg: AppConfig): AppConfig {
  if (cfg?.mode !== 'server' || cfg.password) return cfg
  const saved = readConfig()
  const same = saved.mode === 'server' && saved.host === cfg.host && Number(saved.port) === Number(cfg.port) && saved.database === cfg.database && saved.user === cfg.user
  return same ? { ...cfg, password: saved.password } : cfg
}

/** Changer de base : avant connexion (premier lancement, écran d'accueil) ou par un administrateur. */
function requireConfigRights() {
  const user = backend?.user()
  if (user && user.role !== 'admin') throw new AppError("Seul l'administrateur peut changer la base de données.")
}

/** Nom de fichier PDF sûr (il vient du serveur) : sans dossier ni caractère réservé, toujours en .pdf. */
function pdfName(raw: unknown): string {
  const clean = Array.from(String(raw ?? ''), (c) => (c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? '-' : c)).join('')
  const base = clean.replace(/\.pdf$/i, '').replace(/^[.\s-]+/, '').trim().slice(0, 120)
  return (base || 'document') + '.pdf'
}

let backend: Backend | null = null
/** Ouverture de la base en cours : les appels de l'interface l'attendent. */
let markConnected: () => void = () => {}
const connecting = new Promise<void>((ok) => (markConnected = ok))
let backendError: string | null = null
let mainWindow: BrowserWindow | null = null

/** Ouverture de la base trop longue : la fenêtre s'ouvre quand même et affiche l'erreur. */
const CONNECT_TIMEOUT = 60_000

async function connect(): Promise<void> {
  const cfg = readConfig()
  const t0 = Date.now()
  diag(`Ouverture de la base (mode ${cfg.mode})…`)
  try {
    if (cfg.mode === 'local') mkdirSync(localDataDir(), { recursive: true })
    const opening = openBackend(cfg.mode === 'local' ? { mode: 'local', dataDir: localDataDir() } : cfg, {
      dataDir: syncDir(),
      vault: cfg.mode === 'remote' ? createVault() : undefined,
      onChange: pushSyncState,
      deviceId: deviceIdentity().id,
      deviceName: deviceIdentity().name
    })
    let timer: NodeJS.Timeout | undefined
    let timedOut = false
    const late = new Promise<never>((_, ko) => {
      timer = setTimeout(() => (timedOut = true, ko(new Error(`la base ne répond pas après ${CONNECT_TIMEOUT / 1000} s`))), CONNECT_TIMEOUT)
    })
    // Ouverture qui aboutit après le délai : on la garde
    opening.then((b) => {
      if (!backend && timedOut) {
        backend = b
        backendError = null
        diag('Base ouverte après le délai.')
      }
    }).catch(() => {})
    try {
      backend = await Promise.race([opening, late])
    } finally {
      clearTimeout(timer)
    }
    backendError = null
    diag(`Base ouverte en ${Date.now() - t0} ms.`)
    // Serveur de l'entreprise et copie en ligne : seulement quand ce poste détient la base
    await enterprise?.stop().catch(() => {})
    enterprise = backend?.db
      ? new Enterprise({
          configPath: enterprisePath(), db: () => backend?.db ?? null, version: app.getVersion(), webRoot: join(__dirname, '../renderer'), codec: osVault,
          onChange: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.send('enterprise.changed')
        })
      : null
    void enterprise?.start().catch((e) => diag(`Serveur de l'entreprise : ${errText(e)}`))
  } catch (e) {
    backend = null
    backendError = e instanceof Error ? e.message : String(e)
    diag(`ÉCHEC de l'ouverture de la base : ${errText(e)}`)
  }
}

type Result = { ok: true; data?: unknown } | { ok: false; error: string }
async function guard(fn: () => Promise<unknown>): Promise<Result> {
  try {
    return { ok: true, data: await fn() }
  } catch (e) {
    if (!(e instanceof AppError)) console.error(e)
    return { ok: false, error: e instanceof AppError ? e.message : `Erreur : ${e instanceof Error ? e.message : e}` }
  }
}

function requireBackend(): Backend {
  if (!backend) throw new AppError('Base de données indisponible.')
  return backend
}

function requireSession(): SessionUser {
  const user = backend?.user()
  if (!user) throw new AppError('Session expirée, veuillez vous reconnecter.')
  return user
}

/** HTML → PDF. Les marges viennent du document (@page) ; sans footerTemplate, le pied de page CSS du document est utilisé. */
async function renderPdf(html: string, footerTemplate: string | null, format: PrintFormat): Promise<Buffer> {
  const win = new BrowserWindow({ show: false, webPreferences: { javascript: false } })
  try {
    await win.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(html).toString('base64'))
    if (format === 'ticket') return await win.webContents.printToPDF({ pageSize: { width: 3.15, height: 11.7 }, printBackground: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } })
    return await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      ...(footerTemplate ? { displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate } : {})
    })
  } finally {
    win.destroy()
  }
}

function registerIpc(): void {
  ipcMain.handle('api', async (_e, name: string, args: unknown) => {
    await connecting
    if (!backend) return { ok: false, error: 'Base de données indisponible.' }
    return backend.call(name, args)
  })

  ipcMain.handle('app.status', async () => (await connecting, {
    dbReady: !!backend,
    dbError: backendError,
    dbMode: readConfig().mode,
    serverUrl: backend instanceof RemoteBackend ? backend.url : null,
    version: app.getVersion(),
    platform: process.platform,
    user: backend?.user() ?? null,
    offline: backend instanceof RemoteBackend ? !backend.reachable : false
  }))

  // Mise à jour disponible : serveur de la société (mode en ligne), sinon dernière publication de l'éditeur.
  // Aucune installation automatique : l'application propose seulement de télécharger l'installateur.
  ipcMain.handle('app.checkUpdate', async (): Promise<UpdateInfo | null> => {
    try {
      const current = app.getVersion()
      const device = { platform: process.platform, arch: process.arch, legacy: process.platform === 'darwin' && Number(process.versions.electron.split('.')[0]) < 40 }
      const get = async (url: string) => {
        const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'iam-invoicer' }, signal: AbortSignal.timeout(12_000) })
        return r.ok ? r.json() : null
      }
      let latest = ''
      let files: DownloadFile[] = []
      if (backend instanceof RemoteBackend) {
        const origin = new URL(backend.url).origin
        const d = (await get(origin + '/api/downloads'))?.data
        latest = d?.version ?? ''
        // Chemins du serveur seulement (« /telechargements/… ») : jamais une adresse ailleurs (« @autre-site », « //autre-site »)
        files = (d?.files ?? [])
          .filter((f: DownloadFile) => typeof f?.url === 'string' && /^\/(?![\/\\])/.test(f.url) && new URL(f.url, origin).origin === origin)
          .map((f: DownloadFile) => ({ ...f, url: new URL(f.url, origin).href }))
      }
      if (!latest || compareVersions(latest, current) <= 0) {
        const rel = await get(RELEASES_API)
        if (rel?.tag_name && compareVersions(rel.tag_name, latest || current) > 0) {
          latest = String(rel.tag_name).replace(/^v/i, '')
          files = releaseFiles(rel.assets)
        }
      }
      if (!latest || compareVersions(latest, current) <= 0) return null
      return { current, latest, url: pickDownload(files, device)?.url ?? null }
    } catch {
      return null // sans réseau : on réessaiera
    }
  })
  ipcMain.handle('app.openExternal', (_e, url: string) => {
    if (/^https:\/\//.test(String(url))) void shell.openExternal(url)
    return true
  })

  // Synchronisation avec le serveur en ligne (base locale de travail)
  const remote = () => (backend instanceof RemoteBackend ? backend : null)
  ipcMain.handle('offline.state', () => remote()?.state() ?? null)
  ipcMain.handle('offline.sync', async () => (await remote()?.sync()) ?? { sent: 0, failed: 0 })
  ipcMain.handle('offline.clearFailed', () => {
    remote()?.clearFailed()
    return true
  })
  ipcMain.handle('offline.prefetch', () => guard(async () => {
    const b = remote()
    if (!b) return 0
    if (!b.reachable) await b.ping()
    return b.prefetch()
  }))
  ipcMain.handle('offline.clearCache', () => {
    remote()?.clearCache()
    return true
  })

  ipcMain.handle('session.login', (_e, username: string, password: string) =>
    guard(() => requireBackend().login(username, password))
  )
  ipcMain.handle('session.setup', (_e, input: unknown) => guard(() => requireBackend().setup(input)))
  ipcMain.handle('session.logout', async () => {
    await backend?.logout()
    return { ok: true }
  })

  // Le mot de passe du serveur du bureau ne revient jamais à l'interface : laissé vide, l'enregistré est repris
  ipcMain.handle('db.getConfig', () => {
    const cfg = readConfig()
    return cfg.mode === 'server' ? { ...cfg, password: '' } : cfg
  })
  ipcMain.handle('db.testConfig', (_e, raw: AppConfig) =>
    guard(async () => {
      requireConfigRights()
      const cfg = withStoredPassword(raw)
      if (cfg.mode === 'local') return true
      if (cfg.mode === 'remote') return (await new RemoteBackend(cfg.url).ping()).version
      const test = await openDb(cfg)
      await test.close()
      return true
    })
  )
  // Nom et logo de la société d'un serveur (avant connexion) : écran de bienvenue, test d'une adresse
  ipcMain.handle('app.brand', async (_e, url?: string) => {
    try {
      const cfg = readConfig()
      const base = url ? normalizeServerUrl(url) : cfg.mode === 'remote' ? cfg.url : null
      if (!base) return null
      const r = await fetch(base + '/api/brand', { signal: AbortSignal.timeout(8_000) })
      const j: any = await r.json()
      return j?.ok && j.data?.name ? { name: String(j.data.name), logo: /^data:image\//.test(j.data.logo ?? '') ? j.data.logo : '', color: /^#[0-9a-fA-F]{6}$/.test(j.data.color ?? '') ? j.data.color : '', city: String(j.data.city ?? '') } : null
    } catch {
      return null
    }
  })
  ipcMain.handle('db.saveConfig', async (_e, raw: AppConfig) => {
    requireConfigRights()
    const cfg = withStoredPassword(raw)
    // Mot de passe du serveur du bureau : chiffré par le système avant d'être écrit
    const stored = cfg.mode === 'server' && cfg.password ? { ...cfg, password: osVault.protect(cfg.password) } : cfg
    writeFileSync(configPath(), JSON.stringify({ db: stored }, null, 2), { mode: 0o600 })
    app.relaunch()
    app.exit(0)
  })

  ipcMain.handle('pdf.document', (_e, id: number, action: 'open' | 'save' | 'print', format: PrintFormat = 'a4', opts: PrintOptions = {}) =>
    guard(async () => {
      requireSession()
      const options: PrintOptions = { duplicata: !!opts?.duplicata }
      if (action === 'print') {
        // Impression directe : version HTML avec pied de page et numéros de page dans les marges.
        const doc = await requireBackend().printable(id, format, false, options)
        // Document venu du serveur : affiché sans script, fenêtre isolée et toujours refermée
        const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } })
        try {
          await win.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(doc.html).toString('base64'))
          win.webContents.print({ printBackground: true }, () => win.destroy())
        } catch (e) {
          win.destroy()
          throw e
        }
        return true
      }
      const doc = await requireBackend().printable(id, format, true, options)
      const pdf = await renderPdf(doc.html, doc.footer, format)
      if (action === 'save') {
        const r = await dialog.showSaveDialog(mainWindow!, {
          defaultPath: join(app.getPath('documents'), pdfName(doc.filename)),
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        if (r.canceled || !r.filePath) return false
        writeFileSync(r.filePath, pdf)
        shell.showItemInFolder(r.filePath)
        return r.filePath
      }
      const tmp = process.env.IAM_ERP_PDF_DIR ?? join(app.getPath('temp'), 'iam-invoicer')
      mkdirSync(tmp, { recursive: true })
      const file = join(tmp, pdfName(doc.filename))
      writeFileSync(file, pdf)
      if (process.env.IAM_ERP_PDF_DIR) return file
      const err = await shell.openPath(file)
      if (err) throw new AppError(`Impossible d'ouvrir le PDF : ${err}`)
      return file
    })
  )

  // Aperçu avant impression : le PDF exact (pages, marges, numérotation), affiché dans l'application.
  ipcMain.handle('pdf.preview', (_e, id: number, format: PrintFormat = 'a4', opts: PrintOptions = {}) =>
    guard(async () => {
      requireSession()
      const doc = await requireBackend().printable(id, format, true, { duplicata: !!opts?.duplicata })
      return (await renderPdf(doc.html, doc.footer, format)).toString('base64')
    })
  )

  // Impression d'un HTML quelconque (bulletins de paie, états) : PDF ouvert dans le lecteur.
  ipcMain.handle('print.html', (_e, html: string, filename: string) =>
    guard(async () => {
      requireSession()
      const pdf = await renderPdf(html, null, 'a4')
      const dir = process.env.IAM_ERP_PDF_DIR ?? join(app.getPath('temp'), 'iam-invoicer')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, pdfName(filename))
      writeFileSync(file, pdf)
      if (process.env.IAM_ERP_PDF_DIR) return file
      const err = await shell.openPath(file)
      if (err) throw new AppError(`Impossible d'ouvrir le PDF : ${err}`)
      return file
    })
  )

  // E-mail d'un document : le PDF est fabriqué ici puis joint au message.
  ipcMain.handle('mail.sendDocument', (_e, input: { documentId: number; to: string; subject: string; body: string }) =>
    guard(async () => {
      requireSession()
      const doc = await requireBackend().printable(input.documentId, 'a4')
      const pdf = await renderPdf(doc.html, doc.footer, 'a4')
      const r = await requireBackend().call('messages.sendDocument', { ...input, pdf: pdf.toString('base64') })
      if (!r.ok) throw new AppError(r.error)
      return true
    })
  )

  ipcMain.handle('file.saveText', (_e, defaultName: string, content: string) =>
    guard(async () => {
      requireSession()
      const r = await dialog.showSaveDialog(mainWindow!, {
        defaultPath: join(app.getPath('documents'), defaultName),
        filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }]
      })
      if (r.canceled || !r.filePath) return false
      // BOM UTF-8 pour qu'Excel reconnaisse les accents.
      writeFileSync(r.filePath, '﻿' + content, 'utf8')
      shell.showItemInFolder(r.filePath)
      return r.filePath
    })
  )

  ipcMain.handle('file.saveBinary', (_e, defaultName: string, base64: string) =>
    guard(async () => {
      requireSession()
      const ext = (defaultName.split('.').pop() ?? 'bin').toLowerCase()
      const r = await dialog.showSaveDialog(mainWindow!, {
        defaultPath: join(app.getPath('documents'), defaultName),
        filters: [{ name: ext === 'xlsx' ? 'Classeur Excel' : ext.toUpperCase(), extensions: [ext] }]
      })
      if (r.canceled || !r.filePath) return false
      writeFileSync(r.filePath, Buffer.from(base64, 'base64'))
      shell.showItemInFolder(r.filePath)
      return r.filePath
    })
  )

  ipcMain.handle('file.pickImage', () =>
    guard(async () => {
      const r = await dialog.showOpenDialog(mainWindow!, { filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'svg'] }] })
      if (r.canceled || !r.filePaths[0]) return null
      const file = r.filePaths[0]
      const buf = readFileSync(file)
      if (buf.length > 1_000_000) throw new AppError('Image trop lourde (1 Mo maximum).')
      const ext = file.split('.').pop()!.toLowerCase()
      const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'png' ? 'image/png' : 'image/jpeg'
      return `data:${mime};base64,${buf.toString('base64')}`
    })
  )

  // Serveur de l'entreprise (réseau local) et copie en ligne : réservés à l'administrateur du poste qui détient la base
  const requireAdmin = () => {
    requireSession()
    if (backend?.user()?.role !== 'admin') throw new AppError("Réservé à l'administrateur.")
  }
  ipcMain.handle('enterprise.get', () => guard(async () => (requireAdmin(), enterprise ? { available: true, ...enterprise.state() } : { available: false })))
  ipcMain.handle('enterprise.save', (_e, input: any) =>
    guard(async () => {
      requireAdmin()
      if (!enterprise) throw new AppError("Disponible seulement sur le poste qui détient la base (mode « Ce poste » ou « Serveur du bureau »).")
      return { available: true, ...(await enterprise.save(input ?? {})) }
    })
  )
  ipcMain.handle('enterprise.push', () =>
    guard(async () => {
      requireAdmin()
      if (!enterprise) throw new AppError("Disponible seulement sur le poste qui détient la base.")
      return enterprise.pushNow()
    })
  )

  // Sauvegardes automatiques (base de ce poste)
  ipcMain.handle('backup.auto.get', () =>
    guard(async () => {
      requireSession()
      const { passwordEnc, ...cfg } = readBackupConfig(backupConfigPath(), defaultBackupDir())
      return { ...cfg, encrypted: !!passwordEnc, available: readConfig().mode === 'local', files: listBackups(cfg.dir).slice(0, 30) }
    })
  )
  // Mot de passe des sauvegardes : vide = ne plus chiffrer les prochaines sauvegardes
  ipcMain.handle('backup.auto.setPassword', (_e, input: { password?: string }) =>
    guard(async () => {
      if (requireSession().role !== 'admin') throw new AppError('Réservé aux administrateurs.')
      const cfg = readBackupConfig(backupConfigPath(), defaultBackupDir())
      const password = typeof input?.password === 'string' ? input.password : ''
      if (!password) {
        const { passwordEnc: _removed, ...rest } = cfg
        writeBackupConfig(backupConfigPath(), rest)
        return false
      }
      writeBackupConfig(backupConfigPath(), { ...cfg, passwordEnc: protectBackupPassword(checkBackupPassword(password)) })
      return true
    })
  )
  ipcMain.handle('backup.auto.set', (_e, input: { enabled?: boolean; keep?: number }) =>
    guard(async () => {
      if (requireSession().role !== 'admin') throw new AppError('Réservé aux administrateurs.')
      const cfg = readBackupConfig(backupConfigPath(), defaultBackupDir())
      const keep = Math.min(365, Math.max(1, Math.round(Number(input.keep ?? cfg.keep)) || 14))
      writeBackupConfig(backupConfigPath(), { ...cfg, enabled: input.enabled ?? cfg.enabled, keep })
      return true
    })
  )
  ipcMain.handle('backup.auto.chooseDir', () =>
    guard(async () => {
      if (requireSession().role !== 'admin') throw new AppError('Réservé aux administrateurs.')
      const cfg = readBackupConfig(backupConfigPath(), defaultBackupDir())
      const r = await dialog.showOpenDialog(mainWindow!, { title: 'Dossier des sauvegardes automatiques', defaultPath: cfg.dir, properties: ['openDirectory', 'createDirectory'] })
      if (r.canceled || !r.filePaths[0]) return null
      writeBackupConfig(backupConfigPath(), { ...cfg, dir: r.filePaths[0] })
      return r.filePaths[0]
    })
  )
  ipcMain.handle('backup.auto.now', () =>
    guard(async () => {
      if (requireSession().role !== 'admin') throw new AppError('Réservé aux administrateurs.')
      return (await autoBackupIfDue(true))?.file ?? null
    })
  )

  ipcMain.handle('backup.create', () =>
    guard(async () => {
      if (requireSession().role !== 'admin') throw new AppError('Réservé aux administrateurs.')
      const d = requireBackend().db
      if (!d?.dump) throw new AppError('Avec un serveur, la sauvegarde se fait sur le serveur PostgreSQL (pg_dump).')
      // Mot de passe défini dans les réglages des sauvegardes : cette sauvegarde est chiffrée aussi
      const password = backupPassword(readBackupConfig(backupConfigPath(), defaultBackupDir()))
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
      const ext = password ? 'tar.gz.enc' : 'tar.gz'
      const r = await dialog.showSaveDialog(mainWindow!, {
        defaultPath: join(app.getPath('documents'), `iam-invoicer-sauvegarde-${stamp}.${ext}`),
        filters: [{ name: password ? 'Sauvegarde chiffrée IAM INVOICER' : 'Sauvegarde IAM INVOICER', extensions: [password ? 'enc' : 'gz'] }]
      })
      if (r.canceled || !r.filePath) return false
      const { data } = await backupBytes(d, password)
      writeFileSync(r.filePath, data)
      return r.filePath
    })
  )

  // Sauvegarde chiffrée : premier appel sans mot de passe → { needPassword, token } ; la fenêtre demande
  // le mot de passe puis rappelle avec { token, password } (le chemin du fichier reste dans ce processus).
  ipcMain.handle('backup.restore', (_e, input?: { token?: string; password?: string }) =>
    guard(async () => {
      if (requireSession().role !== 'admin') throw new AppError('Réservé aux administrateurs.')
      if (readConfig().mode !== 'local') throw new AppError('Avec un serveur, la restauration se fait sur le serveur PostgreSQL.')
      let path: string
      if (input?.token) {
        if (!pendingRestore || pendingRestore.token !== input.token) throw new AppError('Choisissez de nouveau la sauvegarde à restaurer.')
        path = pendingRestore.path
      } else {
        pendingRestore = null
        const r = await dialog.showOpenDialog(mainWindow!, { filters: [{ name: 'Sauvegarde IAM INVOICER', extensions: ['gz', 'enc'] }] })
        if (r.canceled || !r.filePaths[0]) return false
        path = r.filePaths[0]
      }
      const file = readFileSync(path)
      if (isEncryptedBackup(file) && !input?.password) {
        pendingRestore = { token: randomBytes(18).toString('base64url'), path }
        return { needPassword: true, token: pendingRestore.token, name: path.split(/[\\/]/).pop() }
      }
      // Mauvais mot de passe : erreur affichée, le fichier reste choisi pour un nouvel essai
      const content = await openBackup(file, input?.password)
      pendingRestore = null
      const confirm = await dialog.showMessageBox(mainWindow!, {
        type: 'warning',
        buttons: ['Annuler', 'Restaurer'],
        defaultId: 0,
        cancelId: 0,
        message: 'Remplacer toutes les données actuelles par cette sauvegarde ?',
        detail: "Les données actuelles seront conservées dans un dossier « data-avant-restauration ». L'application va redémarrer."
      })
      if (confirm.response !== 1) return false
      const archive = new Blob([new Uint8Array(content)])
      const staging = localDataDir() + '-restauration'
      rmSync(staging, { recursive: true, force: true })
      await restoreLocal(archive, staging) // vérifie que l'archive est lisible avant de toucher aux données
      await backend?.close()
      backend = null
      const previous = localDataDir() + '-avant-restauration'
      rmSync(previous, { recursive: true, force: true })
      const moved = existsSync(localDataDir())
      if (moved) renameSync(localDataDir(), previous)
      try {
        renameSync(staging, localDataDir())
      } catch (e) {
        // Données restaurées non mises en place (fichier verrouillé…) : les données actuelles reviennent
        if (moved) renameSync(previous, localDataDir())
        app.relaunch()
        app.exit(0)
        throw e
      }
      app.relaunch()
      app.exit(0)
      return true
    })
  )
}

function appIcon() {
  const file = app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../../resources/icon.png')
  return existsSync(file) ? nativeImage.createFromPath(file) : undefined
}

/** Fenêtre affichée (ou 5 s au plus), avant de lancer le travail lourd. */
function windowShown(): Promise<void> {
  return new Promise((ok) => {
    const t = setTimeout(ok, 5000)
    const done = () => { clearTimeout(t); setTimeout(ok, 150) }
    if (mainWindow?.isVisible()) return done()
    mainWindow?.once('show', done)
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 380,
    minHeight: 560,
    show: false,
    title: 'IAM INVOICER',
    icon: appIcon(),
    backgroundColor: '#f3f5f8',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })
  // La fenêtre n'affiche que l'application : aucune navigation vers une autre page, aucune
  // autorisation (caméra, micro, position, notifications) accordée à son contenu.
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url !== mainWindow?.webContents.getURL()) e.preventDefault()
  })
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'clipboard-sanitized-write'))
  mainWindow.webContents.on('will-attach-webview', (e) => e.preventDefault())
  mainWindow.once('ready-to-show', () => {
    diag('Fenêtre prête.')
    mainWindow?.maximize()
  })
  mainWindow.on('ready-to-show', () => mainWindow?.show())
  // Filet de sécurité : si « ready-to-show » n'arrive jamais, la fenêtre s'affiche quand même
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      diag("Fenêtre affichée d'office (contenu toujours en chargement).")
      mainWindow.show()
    }
  }, 15_000).unref()
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => diag(`ÉCHEC du chargement de l'interface : ${code} ${desc} ${url}`))
  mainWindow.webContents.on('render-process-gone', (_e, d) => diag(`Interface arrêtée : ${d.reason} (code ${d.exitCode})`))
  mainWindow.webContents.on('console-message', (e: any) => {
    const level = e.level ?? e.params?.level
    if (level === 'error' || level === 3) diag(`Console (erreur) : ${e.message ?? e.params?.message}`)
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env['ELECTRON_RENDERER_URL']) mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
}

// Dossier de données alternatif (tests automatisés, plusieurs sociétés).
if (process.env.IAM_ERP_DATA) app.setPath('userData', process.env.IAM_ERP_DATA)
else {
  // Installations antérieures au nom « IAM INVOICER » : on garde le dossier existant.
  const legacy = ['IAM ERP', 'iam-erp'].map((n) => join(app.getPath('appData'), n)).find((d) => existsSync(join(d, 'data')))
  if (legacy && !existsSync(join(app.getPath('userData'), 'data'))) app.setPath('userData', legacy)
}

/**
 * Toutes les 30 s : retente le serveur s'il était injoignable et envoie les saisies en attente.
 * Toutes les 10 min : rafraîchit la base locale avec les données des autres postes.
 */
function startBackupLoop() {
  // Premier contrôle une minute après le démarrage (sans ralentir l'ouverture), puis toutes les heures.
  setTimeout(() => void autoBackupIfDue(), 60_000).unref()
  setInterval(() => void autoBackupIfDue(), 3600_000).unref()
}

function startSyncLoop() {
  let ticks = 0
  setInterval(async () => {
    const b = backend instanceof RemoteBackend ? backend : null
    if (!b?.user()) return
    ticks++
    try {
      if (!b.reachable) await b.ping()
      if (b.state().pending) await b.sync()
      if (b.reachable && ticks % 20 === 0) await b.prefetch()
    } catch {
      /* toujours hors connexion : nouvel essai au prochain passage */
    }
  }, 30_000).unref()
}

// Erreurs inattendues : notées dans le journal de démarrage plutôt que perdues
process.on('uncaughtException', (e) => diag(`ERREUR non gérée : ${errText(e)}`))
process.on('unhandledRejection', (e) => diag(`Promesse rejetée non gérée : ${errText(e)}`))

app.whenReady().then(async () => {
  diagInit()
  // Poste de l'éditeur : clé privée de licence présente → émission de licences ouverte au compte de l'éditeur
  configureVendorKey(process.env.IAM_LICENCE_KEY ?? join(homedir(), '.iam-invoicer', 'licence-private.pem'))
  if (app.isPackaged && process.platform !== 'darwin') Menu.setApplicationMenu(null)
  registerIpc()
  // La fenêtre s'affiche d'abord (écran « Préparation… ») : la première création de la base
  // peut prendre du temps sur un Mac ancien et occupe le processus principal pendant ce temps.
  createWindow()
  await windowShown()
  await connect()
  markConnected()
  if (process.env.IAM_SELFTEST) return void selfTest(process.env.IAM_SELFTEST)
  startSyncLoop()
  startBackupLoop()
  // macOS : rouvrir la fenêtre quand on clique sur l'icône du Dock.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', async () => {
  if (process.platform === 'darwin' && backend) return
  await backend?.close().catch(() => {})
  app.quit()
})

app.on('before-quit', () => {
  void enterprise?.stop().catch(() => {})
  backend?.close().catch(() => {})
})

/**
 * Auto-contrôle de l'application installée (IAM_SELFTEST=<dossier>) : base, interface, création
 * d'une société et d'un client, export PDF. Résultat dans <dossier>/selftest.json et capture de
 * la fenêtre dans <dossier>/fenetre.png. Lancé par la fabrication macOS sur GitHub.
 */
async function selfTest(dir: string) {
  const steps: { step: string; ok: boolean; detail?: string; ms: number }[] = []
  const t0 = Date.now()
  const step = async (name: string, fn: () => Promise<string | void>, timeout = 60_000) => {
    const t = Date.now()
    let timer: NodeJS.Timeout | undefined
    try {
      const detail = await Promise.race([
        fn(),
        new Promise<never>((_, ko) => {
          timer = setTimeout(() => ko(new Error(`délai de ${timeout / 1000} s dépassé`)), timeout)
        })
      ])
      steps.push({ step: name, ok: true, detail: detail || undefined, ms: Date.now() - t })
      diag(`AUTO-CONTRÔLE ✓ ${name}${detail ? ' : ' + detail : ''}`)
    } catch (e) {
      steps.push({ step: name, ok: false, detail: errText(e), ms: Date.now() - t })
      diag(`AUTO-CONTRÔLE ✗ ${name} : ${errText(e)}`)
    } finally {
      clearTimeout(timer)
    }
  }
  mkdirSync(dir, { recursive: true })
  await step('Base de données', async () => {
    if (!backend) throw new Error(backendError ?? 'aucune base')
    return readConfig().mode
  })
  await step("Chargement de l'interface", () => new Promise<string>((ok, ko) => {
    const wc = mainWindow?.webContents
    if (!wc) return ko(new Error('pas de fenêtre'))
    if (!wc.isLoading()) return ok('déjà chargée')
    wc.once('did-finish-load', () => ok('chargée'))
    wc.once('did-fail-load', (_e, code, desc) => ko(new Error(`${code} ${desc}`)))
  }))
  await step("Affichage de l'interface", async () => {
    for (let i = 0; i < 40; i++) {
      const text: string = await mainWindow!.webContents.executeJavaScript("(document.getElementById('root')?.innerText || '').trim().slice(0, 160)")
      if (text.length > 20 && !/Démarrage…|Préparation de la base/.test(text)) return text.replace(/\s+/g, ' ')
      await new Promise((r) => setTimeout(r, 500))
    }
    throw new Error('écran vide après 20 s')
  })
  await step('Capture de la fenêtre', async () => {
    const img = await mainWindow!.webContents.capturePage()
    writeFileSync(join(dir, 'fenetre.png'), img.toPNG())
    return `${img.getSize().width}×${img.getSize().height}`
  })
  await step('Création de la société', async () => {
    const u = await requireBackend().setup({ company: { name: 'Contrôle macOS SARL', country_code: 'BF' }, username: 'admin', full_name: 'Contrôle', password: 'secret123' })
    return u.username
  })
  await step('Enregistrement et lecture', async () => {
    const r = await requireBackend().call('parties.save', { kind: 'client', name: 'Client contrôle' })
    if (!r.ok) throw new Error(r.error)
    const l = await requireBackend().call('parties.list', { kind: 'client' })
    if (!l.ok) throw new Error(l.error)
    return `${(l.data as unknown[]).length} client(s)`
  })
  await step('Export PDF', async () => {
    const pdf = await renderPdf('<!doctype html><html><body><h1>IAM INVOICER</h1><p>Contrôle PDF</p></body></html>', null, 'a4')
    if (pdf.length < 500) throw new Error('PDF vide')
    return `${pdf.length} octets`
  })
  const ok = steps.every((s) => s.ok)
  writeFileSync(join(dir, 'selftest.json'), JSON.stringify({ ok, version: app.getVersion(), platform: process.platform, arch: process.arch, electron: process.versions.electron, ms: Date.now() - t0, steps }, null, 2))
  diag(`AUTO-CONTRÔLE ${ok ? 'RÉUSSI' : 'ÉCHOUÉ'} en ${Date.now() - t0} ms`)
  await backend?.close().catch(() => {})
  app.exit(ok ? 0 : 1)
}
