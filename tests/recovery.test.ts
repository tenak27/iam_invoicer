// « Mot de passe oublié ? » d'IAM INVOICER (serveur web, base commune tools/socle/server/recovery.ts) :
// e-mail de récupération choisi dans « Mon compte », code envoyé par la console d'IAM Technology (simulée
// ici), nouveau mot de passe, sessions fermées ; jamais dans la société de démonstration.
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDb, type Db } from '../src/main/db'
import { createHandler } from '../src/server/app'
import { recoveryConfig } from '../src/server/recovery'
import { RecoveryService } from '../tools/socle/server/recovery'

let db: Db
let server: Server
let consoleSrv: Server
let base = ''
const relayed: { channel: string; to: string; code: string; app: string; name: string }[] = []

const post = async (path: string, body: unknown, token?: string) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
  return { status: r.status, json: await r.json() }
}
const until = async (test: () => boolean) => {
  for (let i = 0; i < 100 && !test(); i++) await new Promise((r) => setTimeout(r, 30))
}

beforeAll(async () => {
  consoleSrv = createServer(async (rq, rs) => {
    let body = ''
    for await (const c of rq) body += c
    if (rq.method === 'POST') relayed.push(JSON.parse(body))
    rs.writeHead(200, { 'Content-Type': 'application/json' })
    rs.end(JSON.stringify({ ok: true, data: rq.method === 'GET' ? { email: true, whatsapp: true } : { sent: true } }))
  })
  await new Promise<void>((r) => consoleSrv.listen(0, '127.0.0.1', r))
  process.env.CONSOLE_URL = `http://127.0.0.1:${(consoleSrv.address() as { port: number }).port}`
  process.env.CONSOLE_TOKEN = 'jeton-console-de-test-0123456789abcdef'
  db = await openDb({ mode: 'local' })
  const webRoot = join(tmpdir(), `iam-recovery-web-${process.pid}`)
  mkdirSync(webRoot, { recursive: true })
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>IAM INVOICER</title>')
  server = createServer(createHandler({ db, version: 'test', webRoot }))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
})
afterAll(async () => {
  delete process.env.CONSOLE_URL
  delete process.env.CONSOLE_TOKEN
  await new Promise((r) => server?.close(r))
  await new Promise((r) => consoleSrv?.close(r))
  await db?.close()
})

describe('IAM INVOICER : mot de passe oublié', () => {
  it('e-mail de récupération choisi, code reçu, nouveau mot de passe, sessions fermées', async () => {
    const t = (await post('/api/setup', { company: { name: 'IAM Technology' }, username: 'admin', full_name: 'Awa Patronne', password: 'secret123' })).json.data.token
    // Aucune coordonnée : demande acceptée, mais rien n'est envoyé (l'administrateur reste le recours)
    expect((await post('/api/socle/recovery/request', { identifier: 'admin' })).json.data).toEqual({ sent: true })
    await new Promise((r) => setTimeout(r, 150))
    expect(relayed).toHaveLength(0)
    expect((await post('/api/socle/recovery/contacts', { email: 'awa@iamtechnology.store', phone: '', password: 'faux' }, t)).json.error).toMatch(/incorrect/)
    expect((await post('/api/socle/recovery/contacts', { email: 'awa@iamtechnology.store', phone: '+226 70 11 22 33', password: 'secret123' }, t)).json.data).toMatchObject({ email: 'awa@iamtechnology.store', demo: false })

    expect((await post('/api/socle/recovery/request', { identifier: 'ADMIN' })).json.data).toEqual({ sent: true })
    await until(() => relayed.length >= 2)
    expect(relayed.map((r) => [r.channel, r.to, r.app, r.name])).toEqual([
      ['email', 'awa@iamtechnology.store', 'IAM INVOICER', 'Awa Patronne'],
      ['whatsapp', '22670112233', 'IAM INVOICER', 'Awa Patronne']
    ])
    const code = relayed[0].code
    expect(relayed[1].code).toBe(code)
    expect((await post('/api/socle/recovery/reset', { identifier: 'admin', code, password: 'court' })).json.error).toMatch(/8 caractères/)
    expect((await post('/api/socle/recovery/reset', { identifier: 'admin', code, password: 'nouveau-secret-2026' })).json.data).toEqual({ reset: true })
    // Ancienne session fermée ; le nouveau mot de passe ouvre une session, l'ancien non
    expect((await post('/api/call', { name: 'settings.get' }, t)).status).toBe(401)
    expect((await post('/api/login', { username: 'admin', password: 'nouveau-secret-2026' })).json.ok).toBe(true)
    expect((await post('/api/login', { username: 'admin', password: 'secret123' })).json.ok).toBe(false)
    // Trace dans le journal d'audit, sans le code
    const audit = await db.query<{ details: string }>("SELECT details FROM audit_log WHERE action = 'recuperation' ORDER BY id")
    expect(audit.map((a) => a.details)).toContain('Mot de passe réinitialisé avec un code de récupération (sessions fermées)')
    expect(JSON.stringify(audit)).not.toContain(code)
  })

  it('dix essais de code envoyés en même temps ne dépassent pas les 5 permis ; le mot de passe des coordonnées ne se devine pas', async () => {
    relayed.length = 0
    expect((await post('/api/socle/recovery/request', { identifier: 'admin' })).json.data).toEqual({ sent: true })
    await until(() => relayed.length >= 2)
    const code = relayed[0].code
    const wrong = code === '000000' ? '111111' : '000000'
    const tries = await Promise.all(Array.from({ length: 10 }, () => post('/api/socle/recovery/reset', { identifier: 'admin', code: wrong, password: 'autre-secret-2026' })))
    expect(tries.map((t) => t.status)).toEqual(Array(10).fill(400))
    const rows = await db.query<{ attempts: number }>('SELECT attempts FROM socle_recovery_codes')
    expect(rows.every((r) => r.attempts <= 5)).toBe(true)
    // Essais épuisés : même le bon code ne passe plus, le mot de passe n'a pas changé
    expect((await post('/api/socle/recovery/reset', { identifier: 'admin', code, password: 'autre-secret-2026' })).json.ok).toBe(false)
    expect(await db.query('SELECT 1 FROM socle_recovery_codes')).toEqual([])
    const login = await post('/api/login', { username: 'admin', password: 'nouveau-secret-2026' })
    expect(login.json.ok).toBe(true)
    // Coordonnées de récupération : 5 essais de mot de passe par quart d'heure, puis refus même avec le bon
    const t = login.json.data.token
    const statuses: number[] = []
    for (let i = 0; i < 5; i++) statuses.push((await post('/api/socle/recovery/contacts', { email: '', phone: '', password: 'faux' }, t)).status)
    expect(statuses).toContain(429)
    const blocked = await post('/api/socle/recovery/contacts', { email: '', phone: '', password: 'nouveau-secret-2026' }, t)
    expect(blocked.status).toBe(429)
    expect(blocked.json.error).toMatch(/quart d’heure/)
  })

  it('code refusé : même réponse et mêmes instructions en base, que le compte existe ou non', async () => {
    const GENERIC = 'Code incorrect ou expiré : vérifiez-le, ou demandez-en un nouveau (5 essais par code).'
    // Base espionnée : les instructions lancées par chaque essai, sans leurs valeurs
    const seen: string[] = []
    const spy = new Proxy(db, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver)
        if (typeof v !== 'function') return v
        if (prop !== 'query' && prop !== 'one') return v.bind(target)
        return (sql: string, params?: unknown[]) => {
          seen.push(String(sql).replace(/\s+/g, ' ').trim())
          return v.call(target, sql, params)
        }
      }
    }) as Db
    const admin = (await db.one<{ id: number }>("SELECT id FROM users WHERE username = 'admin'"))!.id
    const config = recoveryConfig(spy)
    // Comme dans les applications où l'on se connecte avec son adresse : « chef@exemple.org » est un identifiant de connexion
    const findUser = async (identifier: string) => {
      const id = await config.findUser(identifier)
      return identifier === 'chef@exemple.org' ? admin : id
    }
    const service = new RecoveryService({ db: spy, app: 'IAM INVOICER', config: { ...config, findUser }, resolveUser: async () => null })
    let n = 0
    const attempt = async (identifier: string) => {
      seen.length = 0
      const error = await service.reset({ identifier, code: '123456', password: 'autre-secret-2026' }, `10.9.0.${++n}`).then(
        () => null,
        (e: Error) => e.message
      )
      return { error, sql: [...seen] }
    }
    await db.query('DELETE FROM socle_recovery_codes')
    // Premier appel du service : il crée ses tables (une fois), hors de la comparaison
    await attempt('premier appel')

    // Sans code en cours : un compte et un identifiant inconnu, sous chaque forme d'identifiant
    const pairs: [string, string][] = [
      ['admin', 'personne'],
      ['chef@exemple.org', 'personne@exemple.org'],
      ['awa@iamtechnology.store', 'autre@exemple.org'],
      ['70112233', '70998877']
    ]
    for (const [real, ghost] of pairs) {
      const known = await attempt(real)
      const unknown = await attempt(ghost)
      expect(known.error, real).toBe(GENERIC)
      expect(unknown.error, ghost).toBe(GENERIC)
      expect(unknown.sql, `${ghost} / ${real}`).toEqual(known.sql)
      expect(known.sql.filter((q) => q.startsWith('UPDATE socle_recovery_codes'))).toHaveLength(1)
    }

    // Code en cours et mauvais code : le même message du premier essai au dernier, puis après, et le
    // même travail qu'un identifiant inconnu
    await db.query("INSERT INTO socle_recovery_codes (user_id, code_hash, expires_at) VALUES ($1, $2, now() + interval '15 minutes')", [admin, 'ab'.repeat(32)])
    const ghost = await attempt('personne')
    for (let i = 0; i < 7; i++) {
      const r = await attempt('admin')
      expect(r.error, `essai ${i + 1}`).toBe(GENERIC)
      expect(r.sql, `essai ${i + 1}`).toEqual(ghost.sql)
    }
    // Le code épuisé est retiré dès le cinquième essai
    expect(await db.query('SELECT 1 FROM socle_recovery_codes')).toEqual([])
  })
})
