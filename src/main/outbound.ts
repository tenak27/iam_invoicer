// Appels sortants paramétrés par une société (passerelle SMS, serveur SMTP, SECeF).
// Sur un serveur qui héberge plusieurs sociétés, ces adresses sont choisies par des tiers :
// elles ne doivent pas viser le réseau interne du serveur (base de données, console, autres sites).

import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { fail } from './services/context'

let restricted = false

/** Activé par le serveur multi-sociétés ; sans effet sur un poste ou un serveur d'entreprise. */
export function restrictOutbound(on: boolean) {
  restricted = on
}
export const outboundRestricted = () => restricted

/** Adresse IPv4 portée par une adresse IPv6 (::ffff:a.b.c.d, ::ffff:7f00:1, ::a.b.c.d, 64:ff9b::/96…), sinon null. */
function embeddedIPv4(v: string): string | null {
  let s = v
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (dotted) {
    if (isIP(dotted[1]) !== 4) return null
    const [a, b, c, d] = dotted[1].split('.').map(Number)
    s = s.slice(0, -dotted[1].length) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16)
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0
  if (fill < 0) return null
  const g = [...head, ...Array(fill).fill('0'), ...tail].map((x) => parseInt(x || '0', 16))
  if (g.length !== 8 || g.some((x) => !(x >= 0 && x <= 0xffff))) return null
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0)
  const mapped = (zero(0, 5) && (g[5] === 0xffff || g[5] === 0)) || (zero(0, 4) && g[4] === 0xffff && g[5] === 0) || (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6))
  if (!mapped || (zero(0, 7) && g[7] <= 1)) return null
  return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join('.')
}

export function isInternalAddress(ip: string): boolean {
  let v = ip.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  if (isIP(v) === 6) v = embeddedIPv4(v) ?? v
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  }
  return v === '::1' || v === '::' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v)
}

/**
 * Résolution faite au moment même de la connexion (option `lookup` de http/https) : un nom qui
 * change d'adresse entre la vérification et la connexion (« DNS rebinding ») est refusé.
 */
export function guardedLookup(hostname: string, options: LookupOptions, callback: (err: NodeJS.ErrnoException | null, address?: string | LookupAddress[], family?: number) => void): void {
  dnsLookup(hostname, { ...options, all: true }, (err, list) => {
    const addresses = (list ?? []) as LookupAddress[]
    if (err) return callback(err)
    if (!addresses.length || addresses.some((a) => isInternalAddress(a.address)))
      return callback(Object.assign(new Error('Adresse interne refusée sur ce serveur.'), { code: 'EINTERNAL' }))
    if ((options as { all?: boolean }).all) return callback(null, addresses)
    callback(null, addresses[0].address, addresses[0].family)
  })
}

const MAX_RESPONSE = 2 * 1024 * 1024

/**
 * fetch() des appels sortants paramétrés par une société : sur le serveur multi-sociétés, adresse
 * vérifiée à la connexion, aucune redirection suivie, réponse bornée à 2 Mo ; ailleurs, fetch() ordinaire.
 */
export function guardedFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  if (!restricted) return fetch(input, init)
  let u: URL
  try {
    u = new URL(String(input))
  } catch {
    return Promise.reject(new Error('Adresse invalide.'))
  }
  const send = u.protocol === 'https:' ? httpsRequest : u.protocol === 'http:' ? httpRequest : null
  if (!send) return Promise.reject(new Error('Seules les adresses http(s) sont acceptées.'))
  const literal = u.hostname.replace(/^\[|\]$/g, '')
  if (isIP(literal) && isInternalAddress(literal)) return Promise.reject(new Error('Adresse interne refusée sur ce serveur.'))
  const headers: Record<string, string> = {}
  new Headers(init.headers ?? {}).forEach((v, k) => (headers[k] = v))
  return new Promise<Response>((resolve, reject) => {
    const req = send(u, { method: init.method ?? 'GET', headers, lookup: guardedLookup as any }, (res) => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (c: Buffer) => {
        size += c.length
        if (size > MAX_RESPONSE) req.destroy(new Error('Réponse trop volumineuse.'))
        else chunks.push(c)
      })
      res.on('end', () => {
        const status = res.statusCode ?? 502
        const out = new Headers()
        for (const [k, v] of Object.entries(res.headers)) if (v != null) out.set(k, Array.isArray(v) ? v.join(', ') : String(v))
        resolve(new Response([101, 204, 205, 304].includes(status) ? null : Buffer.concat(chunks), { status: status < 200 ? 502 : status, headers: out }))
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    const signal = init.signal
    if (signal) {
      if (signal.aborted) req.destroy(new Error('Délai dépassé.'))
      else signal.addEventListener('abort', () => req.destroy(new Error('Délai dépassé.')), { once: true })
    }
    if (init.body != null) req.write(typeof init.body === 'string' ? init.body : Buffer.from(init.body as ArrayBuffer))
    req.end()
  })
}

/**
 * Refuse un hôte qui désigne (directement ou par son nom) une adresse interne. Rend l'adresse vérifiée
 * (à employer pour la connexion : SMTP), ou null hors du serveur multi-sociétés.
 */
export async function assertPublicHost(hostOrUrl: string, what: string): Promise<string | null> {
  if (!restricted) return null
  let host = String(hostOrUrl ?? '').trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(host)) {
    let u: URL
    try {
      u = new URL(host)
    } catch {
      fail(`${what} : adresse invalide.`)
    }
    if (!/^https?:$/.test(u.protocol)) fail(`${what} : seules les adresses http(s) sont acceptées.`)
    host = u.hostname
  }
  host = host.replace(/^\[|\]$/g, '')
  if (!host) fail(`${what} : adresse invalide.`)
  let addresses: string[]
  try {
    addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address)
  } catch {
    fail(`${what} : nom de serveur introuvable (${host}).`)
  }
  if (!addresses.length || addresses.some(isInternalAddress)) fail(`${what} : cette adresse désigne un réseau interne et n'est pas acceptée sur ce serveur.`)
  return addresses[0]
}
