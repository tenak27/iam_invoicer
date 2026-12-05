// Base commune (tools/socle) : corrections de l'audit de sécurité du 2026-12-05.
import { describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { IntegrationLock, internalIp, publicLookup } from '../tools/socle/server/integrations'
import { visitorIp } from '../tools/socle/server/licence'
import { sameOriginUrl } from '../tools/socle/renderer/versions'
import { configureCoffreKey, seal, unseal } from '../tools/socle/server/coffre'
import { ExportService } from '../tools/socle/server/exports'

describe('exports : un compte ne peut pas évincer les fichiers des autres', () => {
  it('5 fichiers au plus par compte, ceux des autres comptes restent', async () => {
    const svc = new ExportService(async () => ({ id: 1 }))
    const other = svc.keep('autre.csv', 'a;b', 2)
    const mine = Array.from({ length: 7 }, (_, i) => svc.keep(`l-${i}.csv`, 'x', 1))
    const status = async (url: string) => {
      let code = 0
      const res: any = { writeHead: (c: number) => (code = c), setHeader() {}, end() {} }
      await svc.handle({ method: 'HEAD' } as any, res, url)
      return code
    }
    expect(await status(other)).toBe(200)
    expect(await status(mine[0])).toBe(404)
    expect(await status(mine[1])).toBe(404)
    expect(await status(mine[2])).toBe(200)
    expect(await status(mine[6])).toBe(200)
  })
})

describe('coffre des clés', () => {
  it('refuse une étiquette d’authentification tronquée', () => {
    configureCoffreKey('a'.repeat(64))
    try {
      const v = seal('secret-webhook')
      expect(unseal(v)).toBe('secret-webhook')
      const [iv, tag, body] = v.slice('enc:v1:'.length).split('.')
      const short = 'enc:v1:' + [iv, Buffer.from(tag, 'base64url').subarray(0, 4).toString('base64url'), body].join('.')
      expect(() => unseal(short)).toThrow(/illisible/)
    } finally {
      configureCoffreKey(null)
    }
  })
})

describe('mise à jour : installateur seulement depuis le serveur de l’application', () => {
  it('chemin relatif ou même origine acceptés, autre origine refusée', () => {
    expect(sameOriginUrl('/telechargements/app.exe', 'https://app.example.com')).toBe('https://app.example.com/telechargements/app.exe')
    expect(sameOriginUrl('https://app.example.com/x.apk', 'https://app.example.com/')).toBe('https://app.example.com/x.apk')
    expect(sameOriginUrl('https://evil.example.net/x.exe', 'https://app.example.com')).toBeNull()
    expect(sameOriginUrl('//evil.example.net/x.exe', 'https://app.example.com')).toBeNull()
    expect(sameOriginUrl('http://app.example.com/x.exe', 'https://app.example.com')).toBeNull()
  })
})

const reqFrom = (peer: string, xff?: string) => ({ socket: { remoteAddress: peer }, headers: xff ? { 'x-forwarded-for': xff } : {} }) as any

describe('adresse du visiteur', () => {
  it('derrière nginx (TRUST_PROXY absent) : la dernière adresse ajoutée par le mandataire', () => {
    delete process.env.TRUST_PROXY
    expect(visitorIp(reqFrom('127.0.0.1', '1.1.1.1, 203.0.113.9'))).toBe('203.0.113.9')
    expect(visitorIp(reqFrom('203.0.113.50', '9.9.9.9'))).toBe('203.0.113.50')
  })
  it('TRUST_PROXY=0 (NAS, Windows) : X-Forwarded-For jamais cru, même depuis le réseau local', () => {
    process.env.TRUST_PROXY = '0'
    try {
      expect(visitorIp(reqFrom('192.168.1.20', '203.0.113.9'))).toBe('192.168.1.20')
    } finally {
      delete process.env.TRUST_PROXY
    }
  })
})

const resolve = (host: string, options: object) =>
  new Promise<{ err: NodeJS.ErrnoException | null; address?: unknown }>((done) => publicLookup(host, options as any, (err: any, address?: unknown) => done({ err, address })))

describe('webhooks : jamais de relais vers le réseau interne', () => {
  it('plages oubliées : 192.0.0.0/24, 198.18.0.0/15, 6to4 (2002::/16), site-local IPv6', () => {
    expect(internalIp('192.0.0.8')).toBe(true)
    expect(internalIp('198.18.0.1')).toBe(true)
    expect(internalIp('198.19.255.254')).toBe(true)
    expect(internalIp('2002:7f00:1::1')).toBe(true)
    expect(internalIp('fec0::1')).toBe(true)
    expect(internalIp('198.20.0.1')).toBe(false)
    expect(internalIp('8.8.8.8')).toBe(false)
  })

  it('la résolution faite au moment de la connexion refuse un nom qui pointe vers une adresse interne (pas de « DNS rebinding »)', async () => {
    for (const options of [{}, { all: true }, { family: 4 }]) {
      const r = await resolve('localhost', options)
      expect(r.err?.message).toMatch(/interne/)
      expect(r.address).toBeUndefined()
    }
  })
})

describe('intégrations : le déverrouillage ne vaut que pour l’administrateur qui l’a fait', () => {
  it('un autre administrateur du même espace trouve toujours le verrou fermé', async () => {
    const pg = new PGlite()
    const db = {
      query: async <T = any>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params as any[])).rows,
      one: async <T = any>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params as any[])).rows[0]
    }
    const lock = new IntegrationLock(db as any)
    await lock.lock(1, '7')
    expect(await lock.unlock(1, '7', async () => true)).toBe('ok')
    expect(await lock.editable('7', 1)).toBe(true)
    expect(await lock.editable('7', 2)).toBe(false)
    expect((await lock.state('7', 2)).unlocked_until).toBeNull()
    await pg.close()
  })
})
