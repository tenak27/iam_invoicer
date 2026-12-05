// Pont vers les données hors d'Electron : navigateur et applications iOS/Android
// (Capacitor). L'application parle en HTTPS au serveur IAM INVOICER du domaine.
// Le jeton de connexion est conservé sur l'appareil pour rester connecté.

import { Capacitor } from '@capacitor/core'
import { compareVersions, pickDownload, type DownloadFile } from '@shared/update'
import { createOfflineLayer } from '@shared/offline'
import { plainHttpAllowed } from '@shared/format'

const URL_KEY = 'iam.serverUrl'
const TOKEN_KEY = 'iam.token'
const USER_KEY = 'iam.lastUser'
const DEVICE_KEY = 'iam.device'
// Sociétés récemment ouvertes sur cet appareil (commun à toutes les adresses du domaine)
const RECENT_KEY = 'iam.recent'
export interface RecentCompany { url: string; name: string; at: string }

function readRecent(): RecentCompany[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(list) ? list.filter((r) => r && typeof r.url === 'string' && typeof r.name === 'string').slice(0, 6) : []
  } catch {
    return []
  }
}
function rememberRecent(url: string, name: string) {
  try {
    const list = [{ url, name: name.slice(0, 80), at: new Date().toISOString() }, ...readRecent().filter((r) => r.url !== url)].slice(0, 6)
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    /* stockage indisponible */
  }
}

// Plusieurs clients hébergés sur un même domaine (/t/<client>/) : données de l'appareil séparées par client.
const SCOPE = (() => {
  try {
    const m = /^\/t\/([a-z][a-z0-9_]{2,30})\//.exec(location.pathname)
    return m ? `t:${m[1]}:` : ''
  } catch {
    return ''
  }
})()

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(SCOPE + k)
    } catch {
      return null
    }
  },
  set: (k: string, v: string | null) => {
    try {
      if (v === null) localStorage.removeItem(SCOPE + k)
      else localStorage.setItem(SCOPE + k, v)
    } catch {
      /* stockage indisponible : la session durera le temps de la page */
    }
  }
}

type R<T = any> = { ok: true; data: T; offline?: boolean } | { ok: false; error: string; network?: boolean }

export function normalizeUrl(raw: string): string {
  let url = String(raw ?? '').trim()
  if (!url) throw new Error("Saisissez l'adresse du serveur (ex. facturation.iam.bf).")
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url
  const u = new URL(url)
  if (u.protocol === 'http:' && !plainHttpAllowed(u.hostname)) throw new Error("Adresse en http refusée : utilisez https (le http n'est accepté que sur le réseau local).")
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`
}

/** Adresse du serveur et jeton de la session (navigateur, iOS, Android) pour les panneaux de la base
 * commune (API et webhooks) ; null dans l'application de bureau, qui passe par Electron. */
let http: { server: () => string; token: () => string | null } | null = null
export const httpSession = () => http

function createHttpBridge(): ErpBridge {
  const native = Capacitor.isNativePlatform()
  // Sur le web, l'application est servie par le serveur lui-même : même origine par défaut.
  const servedByServer = !native && /^https?:$/.test(location.protocol) && !import.meta.env.DEV
  // Adresse du serveur qui sert l'application : racine du domaine, /app/ ou /t/<client>/
  const servedBase = () => location.origin + location.pathname.replace(/\/(index\.html)?$/, '').replace(/\/app$/, '')
  const baseUrl = () => (servedByServer ? servedBase() : store.get(URL_KEY))
  let token = store.get(TOKEN_KEY)
  http = { server: () => baseUrl() ?? '', token: () => token }
  // Identifiant de cet appareil : il compte pour un seul poste de la licence
  const deviceId = () => {
    let id = store.get(DEVICE_KEY)
    if (!id) {
      id = (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^A-Za-z0-9_-]/g, '')
      store.set(DEVICE_KEY, id)
    }
    return id
  }

  async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown, base = baseUrl()): Promise<R<T>> {
    if (!base) return { ok: false, error: 'Adresse du serveur non configurée.' }
    let res: Response
    try {
      res = await fetch(base + path, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
      })
    } catch {
      return { ok: false, error: `Serveur ${base} injoignable. Vérifiez votre connexion Internet.`, network: true }
    }
    let json: any
    try {
      json = await res.json()
    } catch {
      // 502/503/504 : le proxy répond mais le serveur est arrêté → traité comme une coupure.
      return { ok: false, error: `Réponse inattendue du serveur (HTTP ${res.status}).`, network: res.status >= 502 && res.status <= 504 }
    }
    if (res.status === 401) {
      token = null
      store.set(TOKEN_KEY, null)
    }
    return json
  }

  const keepToken = (r: R<{ token: string; user: any }>): R => {
    if (!r.ok) return r
    token = r.data.token
    store.set(TOKEN_KEY, token)
    store.set(USER_KEY, JSON.stringify(r.data.user))
    // Reconnecté : les saisies de ce compte restées en attente partent tout de suite
    setTimeout(() => autoSync(), 0)
    return { ok: true, data: r.data.user }
  }

  // Données hors ligne propres à chaque compte : sur un appareil partagé, le cache et les saisies en
  // attente d'un utilisateur ne sont jamais servis ni envoyés au nom d'un autre
  const owner = () => {
    try {
      return Number(JSON.parse(store.get(USER_KEY) ?? 'null')?.id) || 0
    } catch {
      return 0
    }
  }
  const mine = (k: string) => `u${owner()}:${k}`
  // Saisies laissées par une version précédente (sans compte dans la clé) : rattachées au compte de l'appareil
  if (owner())
    for (const k of ['iam.offline.queue', 'iam.offline.failed']) {
      const old = store.get(k)
      if (old && !store.get(mine(k))) store.set(mine(k), old)
      if (old) store.set(k, null)
    }
  // Efface du navigateur les lectures gardées pour la consultation hors ligne (pas les saisies en attente)
  const dropCache = (prefix: string) => {
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i)
        if (k?.startsWith(SCOPE + prefix + 'iam.cache.')) localStorage.removeItem(k)
      }
    } catch {
      /* stockage indisponible */
    }
  }
  dropCache('') // cache d'une version précédente, sans compte dans la clé
  // Session expirée pendant l'envoi de la file : les saisies restent en attente jusqu'à la reconnexion
  let syncing = false
  const offline = createOfflineLayer(
    { getItem: (k) => store.get(mine(k)), setItem: (k, v) => store.set(mine(k), v), removeItem: (k) => store.set(mine(k), null) },
    async (name, args, opId) => {
      if (syncing && !token) return { ok: false, error: 'Reconnectez-vous pour envoyer vos saisies.', network: true }
      const r = await request('POST', '/api/call', { name, args, opId })
      return !r.ok && syncing && !token ? { ...r, network: true } : r
    },
    () => window.dispatchEvent(new Event('iam-offline'))
  )
  const sync = async () => {
    syncing = true
    try {
      return await offline.sync()
    } finally {
      syncing = false
    }
  }
  const autoSync = () => {
    if (token && offline.pending().length) void sync()
  }
  window.addEventListener('online', autoSync)
  setInterval(autoSync, 30_000)

  const unavailable = (what: string): Promise<R> =>
    Promise.resolve({ ok: false, error: `${what} se fait sur le serveur (pg_dump) : demandez à votre administrateur.` })

  return {
    kind: native ? 'mobile' : 'web',
    call: (name, args) => offline.call(name, args),
    offline: {
      pending: () => offline.pending().length,
      failed: () => offline.failed(),
      sync,
      clearFailed: () => offline.clearFailed(),
      state: () => ({
        reachable: navigator.onLine,
        pending: offline.pending().length,
        failed: offline.failed(),
        lastSync: null,
        lastPrefetch: null,
        localBytes: 0,
        needsLogin: !token
      })
    },

    // Application web : nouvelle version déjà servie → recharger. Application mobile : installateur du serveur.
    async checkUpdate() {
      const base = baseUrl()
      if (!base) return null
      try {
        const origin = new URL(base).origin
        if (!native) {
          const r = await request<{ version: string }>('GET', '/api/status')
          return r.ok && compareVersions(r.data.version, __APP_VERSION__) > 0 ? { current: __APP_VERSION__, latest: r.data.version, url: null, reload: true } : null
        }
        const d = (await (await fetch(origin + '/api/downloads')).json())?.data
        if (!d?.version || compareVersions(d.version, __APP_VERSION__) <= 0) return null
        const file = pickDownload<DownloadFile>(d.files ?? [], { platform: Capacitor.getPlatform() })
        return { current: __APP_VERSION__, latest: d.version, url: file ? origin + file.url : origin + '/' }
      } catch {
        return null
      }
    },
    async openExternal(url) {
      if (native) {
        const { Browser } = await import('@capacitor/browser')
        await Browser.open({ url })
      } else window.open(url, '_blank', 'noopener')
    },

    async status() {
      const base = baseUrl()
      const st = { dbMode: 'remote' as const, serverUrl: base, version: '', platform: Capacitor.getPlatform() }
      if (!base) return { ...st, dbReady: false, dbError: null, user: null }
      const r = await request<any>('GET', '/api/status')
      if (!r.ok) {
        // Hors connexion avec une session déjà ouverte : on démarre sur les données de l'appareil.
        const last = store.get(USER_KEY)
        if (r.network && token && last) return { ...st, dbReady: true, dbError: null, user: JSON.parse(last), offline: true }
        return { ...st, dbReady: false, dbError: r.error, user: null }
      }
      if (r.data.user) store.set(USER_KEY, JSON.stringify(r.data.user))
      return { ...st, dbReady: true, dbError: null, version: r.data.version, user: r.data.user }
    },

    async login(username, password) {
      const r = keepToken(await request('POST', '/api/login', { username, password, device: `IAM INVOICER ${Capacitor.getPlatform()}`, device_id: deviceId() }))
      // Société retenue pour y revenir en un clic
      if (r.ok) void this.brand!().then((b) => b?.name && baseUrl() && rememberRecent(baseUrl()!, b.name))
      return r
    },
    /** Nom et logo de la société servie à cette adresse (connus avant la connexion). */
    async brand(url?: string) {
      const r = await request<{ name: string; logo: string; color: string; city: string }>('GET', '/api/brand', undefined, url ? normalizeUrl(url) : baseUrl())
      return r.ok && r.data?.name ? r.data : null
    },
    recent: () => readRecent().filter((r) => r.url !== baseUrl()),
    setup: async (input) => keepToken(await request('POST', '/api/setup', { ...(input as object), device: `IAM INVOICER ${Capacitor.getPlatform()}`, device_id: deviceId() })),
    async logout() {
      await request('POST', '/api/logout', {})
      dropCache(`u${owner()}:`)
      token = null
      store.set(TOKEN_KEY, null)
      store.set(USER_KEY, null)
      return { ok: true, data: true }
    },

    getDbConfig: async () => ({ mode: 'remote', url: baseUrl() ?? '' }),
    async testDbConfig(cfg: any) {
      try {
        const r = await request<any>('GET', '/api/status', undefined, normalizeUrl(cfg.url))
        if (!r.ok) return r
        if (r.data?.app !== 'IAM INVOICER') return { ok: false, error: "Ce serveur n'est pas un serveur IAM INVOICER." }
        return { ok: true, data: r.data.version }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    },
    async saveDbConfig(cfg: any) {
      const url = normalizeUrl(cfg.url)
      if (servedByServer) {
        // Navigateur : chaque serveur (et chaque société hébergée) sert sa propre application.
        // On s'y rend, au lieu de garder une adresse que cette page ne pourrait pas utiliser.
        if (url === baseUrl()) return void location.reload()
        const st = await request<{ web?: string }>('GET', '/api/status', undefined, url)
        const web = st.ok && typeof st.data?.web === 'string' && /^\/[A-Za-z0-9_\/-]{0,40}$/.test(st.data.web) ? st.data.web : '/'
        location.href = url + web + '?bienvenue=1'
        return
      }
      if (url !== baseUrl()) {
        token = null
        store.set(TOKEN_KEY, null)
      }
      store.set(URL_KEY, url)
      location.reload()
    },

    async pdf(id, _action, format = 'a4', opts) {
      // La fenêtre est ouverte tout de suite (clic de l'utilisateur) pour ne pas être bloquée.
      const win = native ? null : window.open('about:blank', '_blank')
      const r = await request<{ url: string }>('POST', '/api/print', { id, format, duplicata: !!opts?.duplicata })
      if (!r.ok) {
        win?.close()
        return r
      }
      const url = baseUrl() + r.data.url
      if (native) {
        const { Browser } = await import('@capacitor/browser')
        await Browser.open({ url })
      } else if (win) win.location.href = url
      else location.href = url
      return { ok: true, data: true }
    },

    sendDocumentEmail: (input) => request('POST', '/api/call', { name: 'messages.sendDocument', args: input }),

    async printHtml(html, filename) {
      if (native) {
        const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')])
        const file = await Filesystem.writeFile({ path: filename + '.html', data: html, directory: Directory.Cache, encoding: Encoding.UTF8 })
        await Share.share({ title: filename, files: [file.uri] })
        return { ok: true, data: true }
      }
      // Cadre caché imprimé par l'application : aucune fenêtre surgissante, aucun script dans la page.
      const frame = document.createElement('iframe')
      frame.setAttribute('aria-hidden', 'true')
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
      frame.srcdoc = html
      frame.onload = () => {
        frame.contentWindow?.focus()
        frame.contentWindow?.print()
        setTimeout(() => frame.remove(), 60_000)
      }
      document.body.appendChild(frame)
      return { ok: true, data: true }
    },

    async saveText(name, content) {
      if (native) {
        const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')])
        const file = await Filesystem.writeFile({ path: name, data: '﻿' + content, directory: Directory.Cache, encoding: Encoding.UTF8 })
        await Share.share({ title: name, files: [file.uri] })
        return { ok: true, data: name }
      }
      const blob = new Blob(['﻿' + content], { type: 'text/csv;charset=utf-8' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
      return { ok: true, data: name }
    },

    async saveBinary(name, base64) {
      if (native) {
        const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')])
        const file = await Filesystem.writeFile({ path: name, data: base64, directory: Directory.Cache })
        await Share.share({ title: name, files: [file.uri] })
        return { ok: true, data: name }
      }
      const bin = atob(base64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([bytes], { type: name.endsWith('.xlsx') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/octet-stream' }))
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
      return { ok: true, data: name }
    },

    pickImage: () =>
      new Promise<R<string | null>>((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = 'image/png,image/jpeg,image/svg+xml'
        input.onchange = () => {
          const file = input.files?.[0]
          if (!file) return resolve({ ok: true, data: null })
          if (file.size > 1_000_000) return resolve({ ok: false, error: 'Image trop lourde (1 Mo maximum).' })
          const reader = new FileReader()
          reader.onload = () => resolve({ ok: true, data: String(reader.result) })
          reader.onerror = () => resolve({ ok: false, error: "Lecture de l'image impossible." })
          reader.readAsDataURL(file)
        }
        input.click()
      }),

    backup: () => unavailable('La sauvegarde'),
    restore: () => unavailable('La restauration')
  }
}

/** Electron fournit window.erp via le preload ; ailleurs on installe le pont HTTP. */
export function installBridge(): void {
  if (!(window as any).erp) (window as any).erp = createHttpBridge()
}
