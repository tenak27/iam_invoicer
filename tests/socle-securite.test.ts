// Base commune (tools/socle) : corrections de l'audit de sécurité du 2026-12-05.
import { describe, expect, it } from 'vitest'
import { internalIp, publicLookup } from '../tools/socle/server/integrations'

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
