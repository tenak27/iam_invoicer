// Base commune des applications IAM (tools/socle) : installateurs proposés, envoi avec reprise,
// choix de la mise à jour pour l'appareil.
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { classify, compareVersions, listDownloads } from '../tools/socle/server/downloads'
import { PGlite } from '@electric-sql/pglite'
import { createSocle, spaceDemo } from '../tools/socle/server'
import { pickFile } from '../tools/socle/renderer/versions'
import { excelDate, excelDateTime, phoneText, toCsv } from '../tools/socle/renderer/csv'
import { Notifier } from '../tools/socle/server/notify'
import { ConsoleAgent } from '../tools/socle/server/agent'
import { ExportService } from '../tools/socle/server/exports'
import { internalIp } from '../tools/socle/server/integrations'
import { openDb, type Db } from '../src/main/db'

describe('installateurs', () => {
  it('classement par plateforme, type, processeur et version', () => {
    expect(classify('IAM-BTP-Setup-0.2.3.exe')).toMatchObject({ platform: 'windows', kind: 'installer', version: '0.2.3' })
    expect(classify('Faso-Artisans-0.1.0-windows.zip')).toMatchObject({ platform: 'windows', kind: 'portable' })
    expect(classify('IAM-BTP-0.2.3-arm64.dmg')).toMatchObject({ platform: 'macos', arch: 'arm64' })
    expect(classify('IAM-BTP-0.2.3-android.apk')).toMatchObject({ platform: 'android', kind: 'apk' })
    expect(classify('IAM-BTP-0.2.3-ios-unsigned.ipa')).toMatchObject({ platform: 'ios', signed: false })
    expect(classify('notes.txt')).toBeNull()
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0)
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0)
  })

  it('mise à jour choisie pour l’appareil : la plus récente, installateur plutôt que portable', () => {
    const f = (name: string) => ({ ...classify(name)!, size: 1, url: '/telechargements/' + name })
    const files = [f('A-Setup-0.2.2.exe'), f('A-0.2.3-windows.zip'), f('A-Setup-0.2.3.exe'), f('A-0.2.3-arm64.dmg'), f('A-0.2.3-x64.dmg'), f('A-0.2.3-android.apk')]
    expect(pickFile(files, 'windows', 'x64')?.url).toBe('/telechargements/A-Setup-0.2.3.exe')
    expect(pickFile(files, 'macos', 'arm64')?.url).toBe('/telechargements/A-0.2.3-arm64.dmg')
    expect(pickFile(files, 'android', null)?.version).toBe('0.2.3')
    expect(pickFile(files, 'linux', 'x64')).toBeNull()
  })
})

describe('serveur : /api/downloads et /telechargements/', () => {
  let server: Server
  let base = ''
  const dir = mkdtempSync(join(tmpdir(), 'socle-'))
  beforeAll(async () => {
    writeFileSync(join(dir, 'App-Setup-1.0.0.exe'), 'ancien')
    writeFileSync(join(dir, 'App-Setup-1.1.0.exe'), '0123456789')
    writeFileSync(join(dir, 'lisez-moi.txt'), 'x')
    const socle = createSocle({ app: 'Test', version: '1.1.0', downloadsDir: dir })
    server = createServer(async (req, res) => {
      const path = new URL(req.url ?? '/', 'http://x').pathname
      if (!(await socle(req, res, path))) {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  })
  afterAll(() => new Promise((r) => server.close(r)))

  it('liste : version du serveur, fichiers reconnus, le plus récent d’abord, empreinte', async () => {
    const r = await (await fetch(base + '/api/downloads')).json()
    expect(r.data.version).toBe('1.1.0')
    expect(r.data.files.map((f: any) => f.name)).toEqual(['App-Setup-1.1.0.exe', 'App-Setup-1.0.0.exe'])
    expect(r.data.files[0].sha256).toMatch(/^[0-9a-f]{64}$/)
    expect((await listDownloads(join(dir, 'absent'))).length).toBe(0)
  })

  it('téléchargement complet, reprise (Range) et noms refusés', async () => {
    const full = await fetch(base + '/telechargements/App-Setup-1.1.0.exe')
    expect(full.status).toBe(200)
    expect(full.headers.get('content-disposition')).toContain('App-Setup-1.1.0.exe')
    expect(await full.text()).toBe('0123456789')
    const part = await fetch(base + '/telechargements/App-Setup-1.1.0.exe', { headers: { Range: 'bytes=4-' } })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 4-9/10')
    expect(await part.text()).toBe('456789')
    // Reprise d'un fichier remplacé entre-temps (If-Range ne correspond plus) : le fichier entier, pas un mélange
    const stale = await fetch(base + '/telechargements/App-Setup-1.1.0.exe', { headers: { Range: 'bytes=4-', 'If-Range': 'Thu, 01 Jan 2015 00:00:00 GMT' } })
    expect(stale.status).toBe(200)
    expect(await stale.text()).toBe('0123456789')
    const fresh = await fetch(base + '/telechargements/App-Setup-1.1.0.exe', { headers: { Range: 'bytes=4-', 'If-Range': full.headers.get('last-modified')! } })
    expect(fresh.status).toBe(206)
    expect(await fresh.text()).toBe('456789')
    expect((await fetch(base + '/telechargements/lisez-moi.txt')).status).toBe(404)
    expect((await fetch(base + '/telechargements/..%2F..%2Fetc%2Fpasswd')).status).toBe(404)
  })
})

describe('export vers Excel : contenu du fichier CSV', () => {
  it('accents, virgule décimale, formules neutralisées, numéros longs ou à zéro de tête gardés en texte', () => {
    const csv = toCsv([
      ['Nom', 'Montant', 'Note', 'N° CNAMU', 'Compte', 'Petit'],
      ['Ouédraogo; Awa', 1234.5, '=SOMME(A1)', '000123', '123456789012345', '12345'],
      ['Sawadogo', -12, '-5', '0', true, null]
    ])
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    const [head, a, b] = csv.slice(1).split('\r\n')
    expect(head).toBe('Nom;Montant;Note;N° CNAMU;Compte;Petit')
    expect(a).toBe(`"Ouédraogo; Awa";1234,5;'=SOMME(A1);"=""000123""";"=""123456789012345""";12345`)
    expect(b).toBe('Sawadogo;-12;-5;0;oui;')
  })
  it('dates et téléphones lisibles par Excel', () => {
    expect(excelDate('2026-10-24')).toBe('24/10/2026')
    expect(excelDate(null)).toBe('')
    expect(excelDateTime('2026-10-24T07:05:00')).toBe('24/10/2026 07:05')
    expect(phoneText('+22676990011')).toBe('(+226) 76 99 00 11')
    expect(phoneText('76990011')).toBe('76 99 00 11')
    expect(phoneText('+33 6 12 34 56 78')).toBe('+33 6 12 34 56 78')
  })
})

describe('export d’une liste vers l’application téléphone : fichier gardé 10 minutes', () => {
  let server: Server
  let base = ''
  beforeAll(async () => {
    const socle = createSocle({ app: 'Test', version: '1.0.0', resolveUser: async (t) => (t === 'jeton' ? { id: 1 } : null) })
    server = createServer(async (req, res) => {
      const path = new URL(req.url ?? '/', 'http://x').pathname
      if (!(await socle(req, res, path))) {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  })
  afterAll(() => new Promise((r) => server.close(r)))

  it('compte connecté exigé ; fichier servi avec son nom (accents compris), adresse imprévisible', async () => {
    const send = (body: unknown, token?: string) =>
      fetch(base + '/api/socle/export', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    const content = String.fromCharCode(0xfeff) + 'Client;Total\r\nAwa Ouédraogo;15000'
    expect((await send({ name: 'clients.csv', content })).status).toBe(401)
    expect((await (await send({ name: 'vide.csv', content: '' }, 'jeton')).json()).ok).toBe(false)
    const r = await (await send({ name: 'loyers réglés/../2026.csv', content }, 'jeton')).json()
    expect(r.data.url).toMatch(/^\/api\/socle\/export\/[A-Za-z0-9_-]{32}$/)
    const file = await fetch(base + r.data.url)
    expect(file.status).toBe(200)
    expect(file.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(file.headers.get('content-disposition')).toContain("filename*=UTF-8''loyers%20r%C3%A9gl%C3%A9s-..-2026.csv")
    // Octets bruts : text() retirerait la marque UTF-8 (BOM) qu'Excel attend pour les accents
    expect(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(content, 'utf8'))).toBe(true)
    expect((await fetch(base + '/api/socle/export/inconnu')).status).toBe(404)
  })

  it('fichier ENDOS (.json) et document Word (.doc) : type imposé, toujours en pièce jointe ; autre extension → .csv', async () => {
    const keep = async (name: string, content: string) => {
      const r = await (await fetch(base + '/api/socle/export', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer jeton' }, body: JSON.stringify({ name, content }) })).json()
      return fetch(base + r.data.url)
    }
    const json = await keep('endos-2026-10.json', '{"dataValues":[]}')
    expect(json.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(json.headers.get('content-disposition')).toMatch(/^attachment; filename="endos-2026-10\.json"/)
    expect(json.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await json.text()).toBe('{"dataValues":[]}')
    const doc = await keep('Compte rendu.doc', '<html><body>Bonjour</body></html>')
    expect(doc.headers.get('content-type')).toBe('application/msword')
    expect(doc.headers.get('content-disposition')).toMatch(/^attachment; filename="Compte rendu\.doc"/)
    const page = await keep('piege.html', '<script>alert(1)</script>')
    expect(page.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(page.headers.get('content-disposition')).toMatch(/^attachment; filename="piege\.html\.csv"/)
  })
})

describe('notifications : fil des applications installées et abonnements Web Push', () => {
  let db: Db
  let server: Server
  let base = ''
  let uid = 0
  let other = 0
  let notifier: Notifier
  const get = (path: string, token = 'jeton') => fetch(base + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} }).then(async (r) => ({ status: r.status, json: await r.json() }))
  const post = (path: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { Authorization: 'Bearer jeton', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }))

  beforeAll(async () => {
    db = await openDb({ mode: 'local' })
    uid = (await db.one<{ id: number }>("INSERT INTO users (username, full_name, role, password_hash) VALUES ('awa', 'Awa', 'admin', 'x') RETURNING id"))!.id
    other = (await db.one<{ id: number }>("INSERT INTO users (username, full_name, role, password_hash) VALUES ('issa', 'Issa', 'caissier', 'x') RETURNING id"))!.id
    notifier = new Notifier({ db, app: 'Test', resolveUser: async (t) => (t === 'jeton' ? { id: uid } : null) })
    server = createServer(async (req, res) => {
      const path = new URL(req.url ?? '/', 'http://x').pathname
      if (!(await notifier.handle(req, res, path))) {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  })
  afterAll(async () => {
    await new Promise((r) => server.close(r))
    await db.close()
  })

  it('clé publique VAPID créée une fois, session exigée pour le reste', async () => {
    const k = await get('/api/socle/push/key', '')
    expect(k.json.data.key).toMatch(/^[A-Za-z0-9_-]{80,}$/)
    expect((await get('/api/socle/push/key', '')).json.data.key).toBe(k.json.data.key)
    expect((await get('/api/socle/notifications?since=0', '')).status).toBe(401)
  })

  it('fil : rien d’ancien au premier passage, puis les nouveautés de l’utilisateur seulement', async () => {
    await notifier.notify([uid], { title: 'Ancienne', body: 'déjà vue' })
    const first = await get('/api/socle/notifications?since=-1')
    expect(first.json.data.items).toEqual([])
    await notifier.notify([uid, other], { title: 'Nouvelle commande', body: 'Commande n° 12 : 45 000 F', url: '/commandes/12', tag: 'commande-12' })
    await notifier.notify([other], { title: 'Pour Issa' })
    const next = await get(`/api/socle/notifications?since=${first.json.data.last}`)
    expect(next.json.data.items.map((i: any) => [i.title, i.body, i.url, i.tag])).toEqual([['Nouvelle commande', 'Commande n° 12 : 45 000 F', '/commandes/12', 'commande-12']])
    expect((await get(`/api/socle/notifications?since=${next.json.data.last}`)).json.data.items).toEqual([])
  })

  it('abonnement Web Push : enregistré pour l’utilisateur, refusé s’il est incomplet, retiré', async () => {
    const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'BOr' + 'a'.repeat(84), auth: 'b'.repeat(22) } }
    expect((await post('/api/socle/push/subscribe', { subscription: { endpoint: 'http://non-securise' } })).status).toBe(400)
    expect((await post('/api/socle/push/subscribe', { subscription, device: 'Chrome Android' })).json.data).toBe(true)
    expect(await db.query('SELECT user_id, device FROM socle_push')).toEqual([{ user_id: uid, device: 'Chrome Android' }])
    await post('/api/socle/push/unsubscribe', { endpoint: subscription.endpoint })
    expect(await db.query('SELECT 1 FROM socle_push')).toEqual([])
  })
})

describe('agent de la console : jeton exigé, mesures, journal, espaces, licences', () => {
  let db: Db
  let server: Server
  let base = ''
  const TOKEN = 'c'.repeat(48)
  const req = (path: string, init: RequestInit = {}, token = TOKEN) =>
    fetch(base + path, { ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' } }).then(async (r) => ({ status: r.status, json: await r.json() }))

  beforeAll(async () => {
    db = await openDb({ mode: 'local' })
    const uid = (await db.one<{ id: number }>("INSERT INTO users (username, full_name, role, password_hash) VALUES ('mariam', 'Mariam Traoré', 'admin', 'x') RETURNING id"))!.id
    await db.query('CREATE TABLE activity (id BIGSERIAL PRIMARY KEY, user_id INT, kind TEXT NOT NULL, details TEXT NOT NULL DEFAULT \'\', created_at TIMESTAMPTZ NOT NULL DEFAULT now())')
    await db.query("INSERT INTO activity (user_id, kind, details) VALUES ($1, 'connexion', 'Connexion'), ($1, 'facture', 'Facture F-0001 créée')", [uid])
    const agent = new ConsoleAgent({ db, app: 'Test', version: '1.2.3', token: TOKEN })
    server = createServer(async (rq, rs) => {
      agent.watch(rs)
      const path = new URL(rq.url ?? '/', 'http://x').pathname
      if (!(await agent.handle(rq, rs, path))) {
        rs.writeHead(204)
        rs.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  })
  afterAll(async () => {
    await new Promise((r) => server.close(r))
    await db.close()
  })

  it('sans le bon jeton, ces routes n’existent pas', async () => {
    expect((await req('/api/socle/console/metrics', {}, '')).status).toBe(404)
    expect((await req('/api/socle/console/metrics', {}, 'd'.repeat(48))).status).toBe(404)
  })

  it('mesures : version, mémoire, requêtes comptées, base et comptes', async () => {
    await fetch(base + '/autre')
    const m = (await req('/api/socle/console/metrics')).json.data
    expect(m).toMatchObject({ app: 'Test', version: '1.2.3', users: 1, spaces: 1 })
    expect(m.http.requests).toBeGreaterThanOrEqual(1)
    expect(m.db.size_mb).toBeGreaterThan(0)
    expect(m.mem_mb).toBeGreaterThan(0)
  })

  it('journal à partir d’un numéro, espaces clients, licence décidée par la console', async () => {
    const a = (await req('/api/socle/console/activity?since=0')).json.data
    expect(a.map((x: any) => [x.kind, x.details, x.user_name])).toEqual([['connexion', 'Connexion', 'Mariam Traoré'], ['facture', 'Facture F-0001 créée', 'Mariam Traoré']])
    expect((await req(`/api/socle/console/activity?since=${a[0].id}`)).json.data).toHaveLength(1)
    const spaces = (await req('/api/socle/console/spaces')).json.data
    expect(spaces.map((s: any) => s.name)).toContain('Mariam Traoré')
    await req('/api/socle/console/licence', { method: 'POST', body: JSON.stringify({ space_id: '1', plan: 'pro', status: 'active', limits: { users: 10 }, ends_on: '2027-10-31' }) })
    const lic = (await req('/api/socle/console/licences')).json.data
    expect(lic[0]).toMatchObject({ space_id: '1', plan: 'pro', status: 'active', limits: { users: 10 } })
  })
})

describe('version de démonstration : espaces séparés, nettoyage complet, jamais comptés', () => {
  const pg = new PGlite()
  const db = {
    query: async <T = any>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params as any[])).rows,
    one: async <T = any>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params as any[])).rows[0]
  }
  const TOKEN = 'k'.repeat(48)
  let server: Server
  let base = ''
  let seed: ReturnType<typeof spaceDemo>
  const count = async (sql: string) => Number((await db.one<{ n: number }>(sql))!.n)
  const realToken = async () => {
    const t = 'reel-' + randomBytes(8).toString('hex')
    await db.query('INSERT INTO auth_sessions (token_hash, user_id) VALUES ($1, 1)', [t])
    return t
  }

  beforeAll(async () => {
    await pg.exec(`
      CREATE TABLE companies (id SERIAL PRIMARY KEY, name TEXT NOT NULL, demo BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE users (id SERIAL PRIMARY KEY, company_id INT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, username TEXT NOT NULL, full_name TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE sites (id SERIAL PRIMARY KEY, company_id INT NOT NULL REFERENCES companies(id), name TEXT NOT NULL, parent_id INT REFERENCES sites(id), manager_id INT REFERENCES users(id));
      CREATE TABLE reports (id SERIAL PRIMARY KEY, site_id INT NOT NULL REFERENCES sites(id), author_id INT REFERENCES users(id) ON DELETE SET NULL, body TEXT);
      CREATE TABLE activity (id BIGSERIAL PRIMARY KEY, company_id INT, user_id INT, kind TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
    `)
    // Un client réel, avec ses données
    await pg.exec(`
      INSERT INTO companies (name) VALUES ('Entreprise réelle');
      INSERT INTO users (company_id, username, full_name) VALUES (1, 'reel', 'Client Réel');
      INSERT INTO sites (company_id, name, manager_id) VALUES (1, 'Chantier réel', 1);
      INSERT INTO reports (site_id, author_id, body) VALUES (1, 1, 'Rapport réel');
      INSERT INTO activity (company_id, user_id, kind, details) VALUES (1, 1, 'connexion', 'Connexion réelle');
    `)
    seed = spaceDemo({
      db,
      async create() {
        const c = (await db.one<{ id: number }>("INSERT INTO companies (name, demo) VALUES ('Démo BTP', TRUE) RETURNING id"))!.id
        const u = (await db.one<{ id: number }>("INSERT INTO users (company_id, username, full_name) VALUES ($1, $2, 'Visiteur') RETURNING id", [c, 'demo-' + c]))!.id
        const s = (await db.one<{ id: number }>("INSERT INTO sites (company_id, name, manager_id) VALUES ($1, 'Chantier fictif', $2) RETURNING id", [c, u]))!.id
        await db.query("INSERT INTO sites (company_id, name, parent_id) VALUES ($1, 'Lot fictif', $2)", [c, s])
        await db.query("INSERT INTO reports (site_id, author_id, body) VALUES ($1, $2, 'Rapport fictif')", [s, u])
        await db.query("INSERT INTO activity (company_id, user_id, kind, details) VALUES ($1, $2, 'connexion', 'Connexion de démonstration')", [c, u])
        return { userId: u }
      }
    })
    const token = async (userId: number) => {
      const t = randomBytes(24).toString('hex')
      await db.query('INSERT INTO auth_sessions (token_hash, user_id) VALUES ($1, $2)', [t, userId])
      return t
    }
    const resolveUser = async (t: string) => db.one<{ id: number }>('SELECT user_id AS id FROM auth_sessions WHERE token_hash = $1', [t])
    process.env.CONSOLE_TOKEN = TOKEN
    const socle = createSocle({ app: 'Test', version: '1.0.0', db, resolveUser, webPush: false, demo: { seed, token } })
    delete process.env.CONSOLE_TOKEN
    server = createServer(async (rq, rs) => {
      const path = new URL(rq.url ?? '/', 'http://x').pathname
      if (!(await socle(rq, rs, path))) {
        rs.writeHead(404)
        rs.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  })
  afterAll(async () => {
    await new Promise((r) => server.close(r))
    await pg.close()
  })

  it('chaque visiteur reçoit son propre espace fictif, reconnu comme tel', async () => {
    const a = await (await fetch(base + '/api/socle/demo', { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.1' } })).json()
    const b = await (await fetch(base + '/api/socle/demo', { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.2' } })).json()
    expect([a, b]).toMatchObject([{ ok: true }, { ok: true }])
    expect(a.data.token).not.toBe(b.data.token)
    expect(await count('SELECT COUNT(*) AS n FROM companies WHERE demo')).toBe(2)
    const st = await (await fetch(base + '/api/socle/demo/status', { headers: { Authorization: `Bearer ${a.data.token}` } })).json()
    expect(st.data.demo).toBe(true)
    expect(new Date(st.data.expires_at).getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000)
    const st2 = await (await fetch(base + '/api/socle/demo/status', { headers: { Authorization: `Bearer ${await realToken()}` } })).json()
    expect(st2.data.demo).toBe(false)
  })

  it('trop de démonstrations depuis la même adresse : refusées', async () => {
    let last = 0
    for (let i = 0; i < 7; i++) last = (await fetch(base + '/api/socle/demo', { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.9' } })).status
    expect(last).toBe(429)
  })

  it('console : comptes, espaces et journal réels seulement', async () => {
    const h = { headers: { Authorization: `Bearer ${TOKEN}` } }
    const m = (await (await fetch(base + '/api/socle/console/metrics', h)).json()).data
    expect(m).toMatchObject({ users: 1, spaces: 1 })
    const spaces = (await (await fetch(base + '/api/socle/console/spaces', h)).json()).data
    expect(spaces.map((s: any) => s.name)).toEqual(['Entreprise réelle'])
    const act = (await (await fetch(base + '/api/socle/console/activity?since=0', h)).json()).data
    expect(act.map((x: any) => x.details)).toEqual(['Connexion réelle'])
  })

  it('nettoyage : tout l’espace fictif disparaît, rien du client réel ne bouge', async () => {
    expect(await seed.purge(new Date(Date.now() - 3600_000))).toBe(0)
    expect(await seed.purge(new Date(Date.now() + 1000))).toBeGreaterThanOrEqual(2)
    expect(await count('SELECT COUNT(*) AS n FROM companies')).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM users')).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM sites')).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM reports')).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM activity')).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id <> 1')).toBe(0)
  })
})

describe('licences : essai, version gratuite, formule payée, limites appliquées', () => {
  const pg = new PGlite()
  const db = {
    query: async <T = any>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params as any[])).rows,
    one: async <T = any>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params as any[])).rows[0]
  }
  class AppError extends Error {}
  let server: Server
  let base = ''
  let socle: ReturnType<typeof createSocle>
  const users: Record<string, { id: number; company_id: number; role: string }> = {}

  beforeAll(async () => {
    await pg.exec(`
      CREATE TABLE companies (id SERIAL PRIMARY KEY, name TEXT NOT NULL, demo BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE users (id SERIAL PRIMARY KEY, company_id INT NOT NULL REFERENCES companies(id), username TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'admin');
      CREATE TABLE sites (id SERIAL PRIMARY KEY, company_id INT NOT NULL REFERENCES companies(id), name TEXT NOT NULL);
      INSERT INTO companies (name, created_at) VALUES ('En essai', now()), ('Ancienne', now() - interval '90 days'), ('Payée', now() - interval '90 days'), ('Démo', now());
      UPDATE companies SET demo = TRUE WHERE name = 'Démo';
      INSERT INTO users (company_id, username, role) VALUES (1, 'essai@x.bf', 'admin'), (2, 'ancienne@x.bf', 'admin'), (3, 'payee@x.bf', 'admin'), (4, 'demo', 'admin'), (2, 'chef@x.bf', 'chef');
      INSERT INTO sites (company_id, name) SELECT 2, 'Chantier ' || g FROM generate_series(1, 3) g;
      INSERT INTO sites (company_id, name) SELECT 3, 'Chantier ' || g FROM generate_series(1, 3) g;
    `)
    for (const u of await db.query<{ id: number; company_id: number; role: string; username: string }>('SELECT * FROM users')) users[u.username] = u
    // Console injoignable : le paiement en ligne doit répondre clairement
    process.env.CONSOLE_URL = 'http://127.0.0.1:9'
    socle = createSocle({
      app: 'Test',
      version: '1.0.0',
      db,
      resolveUser: async (t) => Object.values(users).find((u) => `jeton-${u.id}` === t) ?? null,
      webPush: false,
      licence: {
        spaces: 'companies',
        spaceOf: (u) => u.company_id,
        canBuy: (u) => u.role === 'admin',
        quotas: { chantiers: { label: 'chantiers', sql: 'SELECT COUNT(*)::int AS n FROM sites WHERE company_id = $1' }, utilisateurs: { label: 'utilisateurs', sql: 'SELECT COUNT(*)::int AS n FROM users WHERE company_id = $1' } },
        free: { chantiers: 3, utilisateurs: 2 },
        calls: { 'sites.save': { quota: 'chantiers', when: (a) => !a?.id }, 'team.save': { quota: 'utilisateurs', when: (a) => !a?.id } },
        fail: (m) => {
          throw new AppError(m)
        }
      }
    })
    server = createServer(async (rq, rs) => {
      const path = new URL(rq.url ?? '/', 'http://x').pathname
      if (!(await socle(rq, rs, path))) {
        rs.writeHead(404)
        rs.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    // Licence payée poussée par la console : 10 chantiers, utilisateurs illimités
    await db.query(`CREATE TABLE IF NOT EXISTS socle_licences (space_id TEXT PRIMARY KEY, plan TEXT NOT NULL, status TEXT NOT NULL, limits JSONB NOT NULL DEFAULT '{}', ends_on DATE, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), seen_guide BOOLEAN NOT NULL DEFAULT FALSE)`)
    await db.query(`INSERT INTO socle_licences (space_id, plan, status, limits, ends_on) VALUES ('3', 'pro', 'active', '{"chantiers": 10, "utilisateurs": 0}', CURRENT_DATE + 30)`)
  })
  afterAll(async () => {
    await new Promise((r) => server.close(r))
    await pg.close()
  })

  const get = async (who: string) => (await (await fetch(base + '/api/socle/licence', { headers: { Authorization: `Bearer jeton-${users[who].id}` } })).json()).data

  it('états : essai sans limite, version gratuite limitée, formule payée, démonstration', async () => {
    const essai = await get('essai@x.bf')
    expect(essai.state).toMatchObject({ status: 'essai' })
    expect(essai.state.trial_left).toBeGreaterThan(28)
    expect(essai.state.usage.every((u: any) => u.limit === null)).toBe(true)
    const gratuit = await get('ancienne@x.bf')
    expect(gratuit.state.status).toBe('gratuit')
    expect(gratuit.state.usage).toEqual([{ key: 'chantiers', label: 'chantiers', used: 3, limit: 3 }, { key: 'utilisateurs', label: 'utilisateurs', used: 2, limit: 2 }])
    expect(gratuit.can_buy).toBe(true)
    expect((await get('chef@x.bf')).can_buy).toBe(false)
    const payee = await get('payee@x.bf')
    expect(payee.state).toMatchObject({ status: 'active', plan: 'pro' })
    expect(payee.state.usage).toEqual([{ key: 'chantiers', label: 'chantiers', used: 3, limit: 10 }, { key: 'utilisateurs', label: 'utilisateurs', used: 1, limit: null }])
    expect((await get('demo')).state.status).toBe('demo')
    // Console injoignable (pas de jeton ici) : pas de formules en ligne
    expect(gratuit.online).toBe(false)
  })

  it('limites : création refusée au-delà, modification toujours possible', async () => {
    const lic = socle.licence!
    await expect(lic.enforce(users['ancienne@x.bf'], 'sites.save', { name: 'Nouveau' })).rejects.toThrow(/limitée à 3 chantiers/)
    await expect(lic.enforce(users['ancienne@x.bf'], 'sites.save', { id: 1, name: 'Renommé' })).resolves.toBeUndefined()
    await expect(lic.enforce(users['ancienne@x.bf'], 'team.save', { username: 'nouveau' })).rejects.toThrow(/utilisateurs/)
    await expect(lic.enforce(users['payee@x.bf'], 'sites.save', { name: 'Nouveau' })).resolves.toBeUndefined()
    await expect(lic.enforce(users['payee@x.bf'], 'team.save', { username: 'nouveau' })).resolves.toBeUndefined()
    await expect(lic.enforce(users['essai@x.bf'], 'sites.save', { name: 'Nouveau' })).resolves.toBeUndefined()
    await expect(lic.enforce(users['ancienne@x.bf'], 'autre.appel', {})).resolves.toBeUndefined()
    // Licence expirée : retour aux limites gratuites
    await db.query("UPDATE socle_licences SET ends_on = CURRENT_DATE - 1 WHERE space_id = '3'")
    expect((await get('payee@x.bf')).state.status).toBe('expiree')
    await expect(lic.enforce(users['payee@x.bf'], 'sites.save', { name: 'Nouveau' })).rejects.toThrow(/expiré/)
    await db.query("UPDATE socle_licences SET ends_on = CURRENT_DATE + 30 WHERE space_id = '3'")
  })

  it('paiement : réservé à l’administrateur, message clair sans console ; guide vu', async () => {
    const pay = async (who: string) => (await fetch(base + '/api/socle/licence/checkout', { method: 'POST', headers: { Authorization: `Bearer jeton-${users[who].id}`, 'Content-Type': 'application/json' }, body: '{"plan":"pro"}' })).json()
    expect((await pay('chef@x.bf')).error).toMatch(/administrateur/)
    expect((await pay('demo')).error).toMatch(/démonstration/)
    expect((await pay('ancienne@x.bf')).error).toMatch(/indisponible|IAM Technology|préparé/)
    expect((await get('payee@x.bf')).state.seen_guide).toBe(false)
    await fetch(base + '/api/socle/licence/guide', { method: 'POST', headers: { Authorization: `Bearer jeton-${users['payee@x.bf'].id}`, 'Content-Type': 'application/json' }, body: '{}' })
    expect((await get('payee@x.bf')).state.seen_guide).toBe(true)
    expect((await fetch(base + '/api/socle/licence')).status).toBe(401)
  })
})

describe('intégrations : clés d’API, webhooks signés, verrouillage sous condition', () => {
  const pg = new PGlite()
  const db = {
    query: async <T = any>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params as any[])).rows,
    one: async <T = any>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params as any[])).rows[0]
  }
  class AppError extends Error {}
  let server: Server
  let hook: Server
  let base = ''
  let hookUrl = ''
  const received: { headers: Record<string, any>; body: string }[] = []
  const journal: string[] = []
  const users: Record<string, { id: number; company_id: number; role: string; full_name: string; active: boolean }> = {}
  const as = (who: string) => ({ Authorization: `Bearer jeton-${users[who].id}`, 'Content-Type': 'application/json' })
  const post = async (path: string, body: unknown, who: string) => (await fetch(base + path, { method: 'POST', headers: as(who), body: JSON.stringify(body) })).json()
  const view = async (who: string) => (await (await fetch(base + '/api/socle/integrations', { headers: as(who) })).json()).data
  const v1 = async (name: string, key: string, body?: unknown) => {
    const r = await fetch(base + '/api/v1/' + name + (body === undefined && !name.includes('?') ? '?limit=5' : ''), {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    return { status: r.status, json: await r.json() }
  }
  const until = async (test: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 100 && !(await test()); i++) await new Promise((r) => setTimeout(r, 30))
  }

  beforeAll(async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE = '1'
    await pg.exec(`
      CREATE TABLE companies (id SERIAL PRIMARY KEY, name TEXT NOT NULL, demo BOOLEAN NOT NULL DEFAULT FALSE);
      CREATE TABLE users (id SERIAL PRIMARY KEY, company_id INT NOT NULL REFERENCES companies(id), full_name TEXT NOT NULL, role TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE);
      CREATE TABLE sites (id SERIAL PRIMARY KEY, company_id INT NOT NULL, name TEXT NOT NULL);
      INSERT INTO companies (name, demo) VALUES ('Bâtisseurs du Faso', FALSE), ('Autre entreprise', FALSE), ('Démo', TRUE);
      INSERT INTO users (company_id, full_name, role) VALUES (1, 'Awa Patronne', 'admin'), (1, 'Issa Associé', 'admin'), (1, 'Chef Moussa', 'chef'), (2, 'Autre Patron', 'admin'), (3, 'Visiteur', 'admin');
      INSERT INTO sites (company_id, name) VALUES (1, 'Villa Ouaga 2000'), (2, 'Ailleurs');
    `)
    for (const u of await db.query<any>('SELECT * FROM users')) users[u.full_name.split(' ')[0].toLowerCase()] = u
    const userById = async (id: number) => (await db.one<any>('SELECT * FROM users WHERE id = $1 AND active', [id])) ?? null
    const socle = createSocle({
      app: 'Test BTP',
      version: '1.0.0',
      db,
      resolveUser: async (t) => {
        const u = Object.values(users).find((x) => `jeton-${x.id}` === t)
        return u ? userById(u.id) : null
      },
      webPush: false,
      integrations: {
        spaces: 'companies',
        spaceOf: (u) => u.company_id,
        isAdmin: (u) => u.role === 'admin',
        userById,
        checkPassword: async (_u, p) => p === 'bon-mot-de-passe',
        adminIds: async (space) => (await db.query<{ id: number }>("SELECT id FROM users WHERE company_id = $1 AND role = 'admin' AND active", [Number(space)])).map((r) => r.id),
        log: async (u, details) => void journal.push(`${u.full_name} : ${details}`),
        events: { 'site.created': 'Chantier créé' },
        triggers: { 'sites.save': (a, d) => !a?.id && ['site.created', { id: d.id, name: a.name }] },
        examples: ['GET sites.list', 'POST sites.save {"name": "Villa"}'],
        dispatch: async (u, name, args: any) => {
          if (name === 'sites.list') return { ok: true, data: await db.query('SELECT id, name FROM sites WHERE company_id = $1 ORDER BY id', [u.company_id]) }
          if (name === 'sites.get') return { ok: true, data: args }
          if (name === 'sites.save') return { ok: true, data: await db.one('INSERT INTO sites (company_id, name) VALUES ($1, $2) RETURNING id', [u.company_id, String(args?.name ?? '')]) }
          return { ok: false, error: `Appel inconnu : ${name}` }
        },
        fail: (m) => {
          throw new AppError(m)
        }
      }
    })
    server = createServer(async (rq, rs) => {
      const path = new URL(rq.url ?? '/', 'http://x').pathname
      if (!(await socle(rq, rs, path))) {
        rs.writeHead(404)
        rs.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    // Logiciel tiers qui reçoit les webhooks
    hook = createServer(async (rq, rs) => {
      let body = ''
      for await (const c of rq) body += c
      received.push({ headers: rq.headers, body })
      rs.writeHead(200)
      rs.end('ok')
    })
    await new Promise<void>((r) => hook.listen(0, '127.0.0.1', r))
    hookUrl = `http://127.0.0.1:${(hook.address() as { port: number }).port}/iam`
  })
  afterAll(async () => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE
    await new Promise((r) => server.close(r))
    await new Promise((r) => hook.close(r))
    await pg.close()
  })

  const keys: Record<string, string> = {}
  let secret = ''

  it('administrateur seulement, jamais depuis une démonstration ; clés montrées une fois', async () => {
    expect((await post('/api/socle/integrations/key', { name: 'Compta', scope: 'lecture' }, 'chef')).error).toMatch(/administrateur/)
    expect((await post('/api/socle/integrations/key', { name: 'Compta', scope: 'lecture' }, 'visiteur')).error).toMatch(/démonstration/)
    expect((await view('visiteur')).demo).toBe(true)
    const lecture = await post('/api/socle/integrations/key', { name: 'Compta', scope: 'lecture' }, 'awa')
    const ecriture = await post('/api/socle/integrations/key', { name: 'Site', scope: 'ecriture' }, 'awa')
    keys.lecture = lecture.data.key
    keys.ecriture = ecriture.data.key
    expect(keys.lecture).toMatch(/^iak_[\w-]{8}_[\w-]{20,}$/)
    const v = await view('awa')
    expect(v.keys.map((k: any) => [k.name, k.scope, k.created_by_name])).toEqual([
      ['Site', 'ecriture', 'Awa Patronne'],
      ['Compta', 'lecture', 'Awa Patronne']
    ])
    expect(JSON.stringify(v)).not.toContain(keys.lecture)
    expect(v.api).toBe(`${base}/api/v1/`)
    expect(v.lock).toMatchObject({ locked: false, editable: true })
    expect((await fetch(base + '/api/socle/integrations')).status).toBe(401)
  })

  it('API : lecture seule, écriture, appels interdits, données de l’espace seulement', async () => {
    const list = await v1('sites.list', keys.lecture)
    expect(list.status).toBe(200)
    expect(list.json.data).toEqual([{ id: 1, name: 'Villa Ouaga 2000' }])
    // Arguments d'une lecture GET : nombres et booléens reconnus, codes à zéro initial gardés en texte
    expect((await v1('sites.get?id=7&ref=0042&montant=12.5&actif=true&nom=Villa', keys.lecture)).json.data).toEqual({ id: 7, ref: '0042', montant: 12.5, actif: true, nom: 'Villa' })
    expect((await v1('sites.save', keys.lecture, { name: 'Interdit' })).status).toBe(403)
    expect((await v1('team.save', keys.ecriture, { full_name: 'Pirate' })).status).toBe(403)
    expect((await v1('sites.list', 'iak_aaaaaaaa_bbbbbbbbbbbbbbbbbbbbbbbbbbbb')).status).toBe(401)
    expect((await v1('autre.inconnu', keys.ecriture, {})).status).toBe(400)
    const saved = await v1('sites.save', keys.ecriture, { name: 'Immeuble R+4' })
    expect(saved.json).toMatchObject({ ok: true, data: { id: 3 } })
  })

  it('webhook signé : événement tiré de l’appel, signature vérifiable, envoi inscrit', async () => {
    const h = await post('/api/socle/integrations/webhook', { url: hookUrl, events: ['site.created', 'inconnu'] }, 'awa')
    expect(h.data.secret).toMatch(/^whsec_/)
    secret = h.data.secret
    expect((await post('/api/socle/integrations/webhook', { url: 'ftp://exemple.bf', events: ['site.created'] }, 'awa')).error).toMatch(/https/)
    await v1('sites.save', keys.ecriture, { name: 'École de Koudougou' })
    await until(() => received.length > 0)
    const r = received[0]
    expect(r.headers['x-iam-event']).toBe('site.created')
    expect(r.headers['x-iam-signature']).toBe('sha256=' + createHmac('sha256', secret).update(r.body).digest('hex'))
    expect(JSON.parse(r.body)).toMatchObject({ app: 'Test BTP', event: 'site.created', space_id: '1', data: { id: 4, name: 'École de Koudougou' } })
    await until(async () => (await view('awa')).webhooks[0].deliveries.length > 0)
    const v = await view('awa')
    expect(v.webhooks[0]).toMatchObject({ url: hookUrl, events: ['site.created'], active: true })
    expect(v.webhooks[0].deliveries[0]).toMatchObject({ event: 'site.created', status: 'ok', code: 200 })
    expect((await post('/api/socle/integrations/webhook/test', { id: v.webhooks[0].id }, 'awa')).data).toMatchObject({ status: 'ok', code: 200 })
    // Un autre espace ne voit rien de celui-ci
    expect((await view('autre')).webhooks).toEqual([])
    expect((await view('autre')).keys).toEqual([])
  })

  it('verrouillage : plus aucune modification, même le secret ; mot de passe exigé ; fenêtre de 15 minutes', async () => {
    const hookId = (await view('awa')).webhooks[0].id
    expect((await post('/api/socle/integrations/lock', {}, 'awa')).data).toMatchObject({ locked: true, editable: false })
    const v = await view('issa')
    expect(v.lock).toMatchObject({ locked: true, editable: false, locked_by_name: 'Awa Patronne' })
    const attempts: [string, unknown][] = [
      ['/api/socle/integrations/key', { name: 'Nouvelle', scope: 'ecriture' }],
      ['/api/socle/integrations/key/revoke', { id: 1 }],
      ['/api/socle/integrations/webhook', { url: hookUrl, events: ['*'] }],
      ['/api/socle/integrations/webhook/remove', { id: hookId }],
      ['/api/socle/integrations/webhook/secret', { id: hookId }]
    ]
    for (const [path, body] of attempts) expect((await post(path, body, 'issa')).error).toMatch(/verrouillées/)
    // Les clés continuent de servir pendant le verrouillage
    expect((await v1('sites.list', keys.lecture)).status).toBe(200)
    // Mauvais mot de passe : refusé et inscrit au journal
    expect((await post('/api/socle/integrations/unlock', { password: 'faux' }, 'issa')).error).toMatch(/incorrect/)
    expect(journal.some((j) => j.startsWith('Issa Associé') && /refusé/.test(j))).toBe(true)
    const open = await post('/api/socle/integrations/unlock', { password: 'bon-mot-de-passe' }, 'issa')
    expect(open.data).toMatchObject({ locked: true, editable: true })
    const minutes = (new Date(open.data.unlocked_until).getTime() - Date.now()) / 60_000
    expect(minutes).toBeGreaterThan(14)
    expect(minutes).toBeLessThanOrEqual(15.1)
    expect((await post('/api/socle/integrations/webhook/secret', { id: hookId }, 'issa')).data.secret).toBe(secret)
    // L'autre administrateur est prévenu
    const notified = async () => ((await db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM socle_notifications WHERE user_id = $1', [users.awa.id]))?.n ?? 0) > 0
    await until(notified)
    expect(await db.one<any>('SELECT title, body FROM socle_notifications WHERE user_id = $1', [users.awa.id])).toMatchObject({ title: 'Intégrations déverrouillées', body: expect.stringContaining('Issa Associé') })
    expect(journal).toContain('Issa Associé : Intégrations déverrouillées pour 15 minutes')
    // Fenêtre écoulée : verrouillé de nouveau sans rien faire
    await db.query("UPDATE socle_integration_lock SET unlocked_until = now() - interval '1 second'")
    expect((await view('issa')).lock).toMatchObject({ locked: true, editable: false, unlocked_until: null })
    expect((await post('/api/socle/integrations/key/revoke', { id: 1 }, 'issa')).error).toMatch(/verrouillées/)
  })

  it('déverrouillage : 5 essais par quart d’heure ; clé inutilisable si son auteur n’est plus administrateur', async () => {
    for (let i = 0; i < 5; i++) await post('/api/socle/integrations/unlock', { password: 'faux' }, 'awa')
    expect((await post('/api/socle/integrations/unlock', { password: 'bon-mot-de-passe' }, 'awa')).error).toMatch(/Trop d’essais/)
    expect((await post('/api/socle/integrations/unlock', { password: 'faux' }, 'chef')).error).toMatch(/administrateur/)
    await db.query("UPDATE users SET role = 'chef' WHERE id = $1", [users.awa.id])
    expect((await v1('sites.list', keys.lecture)).status).toBe(401)
    await db.query("UPDATE users SET role = 'admin' WHERE id = $1", [users.awa.id])
    expect((await v1('sites.list', keys.lecture)).status).toBe(200)
  })
})

describe('récupération des comptes : code envoyé par la console, nouveau mot de passe, coordonnées', () => {
  const pg = new PGlite()
  const db = {
    query: async <T = any>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params as any[])).rows,
    one: async <T = any>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params as any[])).rows[0]
  }
  let server: Server
  let consoleSrv: Server
  let base = ''
  let socle: ReturnType<typeof createSocle>
  const relayed: { channel: string; to: string; code: string; name: string; app: string }[] = []
  const passwords = new Map<number, string>()
  const closed: number[] = []
  const journal: string[] = []
  // Visiteurs derrière nginx : chaque demande vient d'une adresse différente (sauf quand on teste la limite par appareil)
  let visitor = 0
  const post = async (path: string, body: unknown, token?: string, ip = `10.0.0.${++visitor}`) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.9, ${ip}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    return { status: r.status, json: await r.json() }
  }
  const ask = async (identifier: string, ip?: string) => {
    const r = await post('/api/socle/recovery/request', { identifier }, undefined, ip)
    await socle.recovery!.pending
    return r
  }

  beforeAll(async () => {
    await pg.exec(`
      CREATE TABLE companies (id SERIAL PRIMARY KEY, name TEXT NOT NULL, demo BOOLEAN NOT NULL DEFAULT FALSE);
      CREATE TABLE users (id SERIAL PRIMARY KEY, company_id INT NOT NULL REFERENCES companies(id), username TEXT NOT NULL UNIQUE, full_name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE);
      INSERT INTO companies (name, demo) VALUES ('Bâtisseurs du Faso', FALSE), ('Démo', TRUE);
      INSERT INTO users (company_id, username, full_name, phone) VALUES (1, 'awa', 'Awa Patronne', '70 11 22 33'), (1, 'issa', 'Issa Associé', ''), (2, 'visiteur', 'Visiteur', '76 00 00 00');
    `)
    for (const id of [1, 2, 3]) passwords.set(id, 'ancien-mot-de-passe')
    // Console d'IAM Technology simulée : moyens prêts et codes relayés
    consoleSrv = createServer(async (rq, rs) => {
      let body = ''
      for await (const c of rq) body += c
      if (rq.headers.authorization !== 'Bearer jeton-console-de-test-0123456789abcdef') {
        rs.writeHead(401)
        return rs.end(JSON.stringify({ ok: false, error: 'Application inconnue.' }))
      }
      if (rq.method === 'POST') relayed.push(JSON.parse(body))
      rs.writeHead(200, { 'Content-Type': 'application/json' })
      rs.end(JSON.stringify({ ok: true, data: rq.method === 'GET' ? { email: true, whatsapp: true } : { sent: true } }))
    })
    await new Promise<void>((r) => consoleSrv.listen(0, '127.0.0.1', r))
    process.env.CONSOLE_URL = `http://127.0.0.1:${(consoleSrv.address() as { port: number }).port}`
    process.env.CONSOLE_TOKEN = 'jeton-console-de-test-0123456789abcdef'
    const one = (sql: string, params: unknown[]) => db.one<any>(sql, params)
    socle = createSocle({
      app: 'IAM BTP',
      version: '1.0.0',
      db,
      resolveUser: async (t) => (t.startsWith('jeton-') ? one('SELECT * FROM users WHERE id = $1', [Number(t.slice(6))]) : null),
      webPush: false,
      recovery: {
        findUser: async (identifier) => (await one("SELECT u.id FROM users u JOIN companies c ON c.id = u.company_id WHERE u.active AND NOT c.demo AND lower(u.username) = lower($1)", [identifier]))?.id ?? null,
        user: async (id) => one("SELECT u.id, u.full_name AS name, u.phone, '' AS email FROM users u JOIN companies c ON c.id = u.company_id WHERE u.id = $1 AND u.active AND NOT c.demo", [id]),
        setPassword: async (id, password) => {
          passwords.set(id, password)
          closed.push(id)
        },
        checkPassword: async (id, password) => passwords.get(id) === password,
        minLength: 10,
        validatePassword: (p) => {
          if (p.toLowerCase() === 'motdepasse123') throw new Error('Ce mot de passe est trop courant : choisissez-en un autre.')
        },
        log: async (id, details) => void journal.push(`${id} : ${details}`)
      }
    })
    server = createServer(async (rq, rs) => {
      const path = new URL(rq.url ?? '/', 'http://x').pathname
      if (!(await socle(rq, rs, path))) {
        rs.writeHead(404)
        rs.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  })
  afterAll(async () => {
    delete process.env.CONSOLE_URL
    delete process.env.CONSOLE_TOKEN
    await new Promise((r) => server.close(r))
    await new Promise((r) => consoleSrv.close(r))
    await pg.close()
  })

  it('code par WhatsApp au numéro du compte ; même réponse pour un compte inconnu ou de démonstration', async () => {
    expect((await (await fetch(base + '/api/socle/recovery')).json()).data).toEqual({ email: true, whatsapp: true, min_length: 10 })
    expect((await ask('personne')).json.data).toEqual({ sent: true })
    expect((await ask('visiteur')).json.data).toEqual({ sent: true })
    expect(relayed).toHaveLength(0)
    expect((await ask('AWA')).json.data).toEqual({ sent: true })
    expect(relayed).toHaveLength(1)
    expect(relayed[0]).toMatchObject({ channel: 'whatsapp', to: '22670112233', name: 'Awa Patronne', app: 'IAM BTP' })
    expect(relayed[0].code).toMatch(/^\d{6}$/)
    // Le code n'est gardé que sous forme d'empreinte
    expect(JSON.stringify(await db.query('SELECT * FROM socle_recovery_codes'))).not.toContain(relayed[0].code)
    // Sans aucune coordonnée : rien n'est envoyé, l'administrateur reste le recours
    expect((await ask('issa')).json.data).toEqual({ sent: true })
    expect(relayed).toHaveLength(1)
    expect(journal.some((j) => j.startsWith('2 :') && /aucun moyen/.test(j))).toBe(true)
  })

  it('nouveau mot de passe : règle de l’application, mauvais code, code à usage unique, sessions fermées', async () => {
    const code = relayed[0].code
    const wrong = code === '000000' ? '111111' : '000000'
    expect((await post('/api/socle/recovery/reset', { identifier: 'awa', code, password: 'court' })).json.error).toMatch(/10 caractères/)
    expect((await post('/api/socle/recovery/reset', { identifier: 'awa', code, password: 'MotDePasse123' })).json.error).toMatch(/trop courant/)
    expect((await post('/api/socle/recovery/reset', { identifier: 'awa', code: wrong, password: 'nouveau-mot-de-passe' })).json.error).toMatch(/incorrect ou expiré/)
    expect((await post('/api/socle/recovery/reset', { identifier: 'issa', code, password: 'nouveau-mot-de-passe' })).json.error).toMatch(/incorrect ou expiré/)
    const ok = await post('/api/socle/recovery/reset', { identifier: 'awa', code, password: 'nouveau-mot-de-passe' })
    expect(ok.json.data).toEqual({ reset: true })
    expect(passwords.get(1)).toBe('nouveau-mot-de-passe')
    expect(closed).toEqual([1])
    expect((await post('/api/socle/recovery/reset', { identifier: 'awa', code, password: 'encore-un-autre-mot' })).json.error).toMatch(/incorrect ou expiré/)
    expect(journal.some((j) => j === '1 : Mot de passe réinitialisé avec un code de récupération (sessions fermées)')).toBe(true)
  })

  it('5 essais par code, puis un nouveau code est nécessaire', async () => {
    await ask('awa')
    const code = relayed[relayed.length - 1].code
    const wrong = code === '999999' ? '888888' : '999999'
    for (let i = 0; i < 5; i++) await post('/api/socle/recovery/reset', { identifier: 'awa', code: wrong, password: 'nouveau-mot-de-passe-2' })
    expect((await post('/api/socle/recovery/reset', { identifier: 'awa', code, password: 'nouveau-mot-de-passe-2' })).json.error).toMatch(/Trop d’essais|incorrect ou expiré/)
    expect(passwords.get(1)).toBe('nouveau-mot-de-passe')
  })

  it('coordonnées de récupération : mot de passe exigé, puis code envoyé à l’e-mail choisi', async () => {
    const get = async (token: string) => (await (await fetch(base + '/api/socle/recovery/contacts', { headers: { Authorization: `Bearer ${token}` } })).json()).data
    expect(await get('jeton-2')).toMatchObject({ email: '', phone: '', account_phone: '', demo: false, channels: { email: true, whatsapp: true } })
    expect((await post('/api/socle/recovery/contacts', { email: 'issa@exemple.bf', phone: '', password: 'faux' }, 'jeton-2')).json.error).toMatch(/incorrect/)
    expect((await post('/api/socle/recovery/contacts', { email: 'pas-une-adresse', password: 'ancien-mot-de-passe' }, 'jeton-2')).json.error).toMatch(/invalide/)
    const saved = await post('/api/socle/recovery/contacts', { email: 'Issa@Exemple.bf', phone: '+226 65 44 33 22', password: 'ancien-mot-de-passe' }, 'jeton-2')
    expect(saved.json.data).toMatchObject({ email: 'issa@exemple.bf', phone: '+226 65 44 33 22' })
    expect((await get('jeton-3')).demo).toBe(true)
    expect((await post('/api/socle/recovery/contacts', { email: 'x@exemple.bf', password: 'ancien-mot-de-passe' }, 'jeton-3')).json.error).toMatch(/démonstration/)
    // Retrouvé par son e-mail de récupération : code par e-mail et par WhatsApp
    const before = relayed.length
    await ask('issa@exemple.bf')
    expect(relayed.slice(before).map((r) => [r.channel, r.to])).toEqual([['email', 'issa@exemple.bf'], ['whatsapp', '22665443322']])
    expect((await fetch(base + '/api/socle/recovery/contacts')).status).toBe(401)
  })

  it('limites : 3 demandes par heure et par compte, 5 par heure et par appareil', async () => {
    // Un code de moins de 2 minutes n'est pas remplacé : des demandes en rafale ne l'annulent pas sans cesse
    await db.query(`INSERT INTO socle_recovery_codes (user_id, code_hash, expires_at, attempts, created_at)
      SELECT id, 'garde', now() + interval '15 minutes', 0, now() FROM users WHERE username = 'visiteur'
      ON CONFLICT (user_id) DO UPDATE SET code_hash = 'garde', created_at = now(), expires_at = now() + interval '15 minutes'`)
    const quiet = relayed.length
    expect((await ask('visiteur')).json.data).toEqual({ sent: true })
    expect(relayed.length - quiet).toBe(0)
    expect((await db.query("SELECT code_hash FROM socle_recovery_codes c JOIN users u ON u.id = c.user_id WHERE u.username = 'visiteur'"))[0]).toEqual({ code_hash: 'garde' })
    // Plus de 2 minutes : un nouveau code part
    await db.query("UPDATE socle_recovery_codes SET created_at = now() - interval '3 minutes'")
    const before = relayed.length
    // « issa » a déjà fait deux demandes (dont une sans moyen d'envoi) : une de plus (e-mail et WhatsApp), puis plus rien
    for (let i = 0; i < 3; i++) expect((await ask('issa')).json.data).toEqual({ sent: true })
    expect(relayed.length - before).toBe(2)
    // Même appareil (la première adresse de la chaîne, fournie par le visiteur, ne compte pas)
    for (let i = 0; i < 5; i++) expect((await ask('personne', '198.51.100.7')).status).toBe(200)
    const r = await post('/api/socle/recovery/request', { identifier: 'awa' }, undefined, '198.51.100.7')
    expect(r.status).toBe(429)
    expect(r.json.error).toMatch(/Trop de demandes/)
  })
})

describe('base commune : garde-fous', () => {
  it('webhooks : une adresse interne écrite en IPv6 est refusée comme en IPv4', () => {
    // « https://[::ffff:127.0.0.1]/ » devient ::ffff:7f00:1 une fois l'adresse lue
    expect(new URL('https://[::ffff:127.0.0.1]/').hostname).toBe('[::ffff:7f00:1]')
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.10', '172.20.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a00:1', '::ffff:c0a8:101', '64:ff9b::7f00:1', 'fd12::1', 'fe80::1', 'febf::1', 'ff02::1'])
      expect([ip, internalIp(ip)]).toEqual([ip, true])
    for (const ip of ['8.8.8.8', '196.28.245.1', '::ffff:808:808', '::ffff:8.8.8.8', '2001:4860:4860::8888']) expect([ip, internalIp(ip)]).toEqual([ip, false])
  })

  it('exports gardés pour le téléphone : la mémoire occupée reste bornée, les plus anciens partent', () => {
    const svc = new ExportService(async () => ({ id: 1 }))
    const big = 'x'.repeat(8 * 1024 * 1024)
    const first = svc.keep('un.csv', big)
    const urls = Array.from({ length: 8 }, (_, i) => svc.keep(`liste-${i}.csv`, big))
    const kept = (svc as unknown as { files: Map<string, { body: Buffer }> }).files
    expect([...kept.values()].reduce((n, f) => n + f.body.length, 0)).toBeLessThanOrEqual(64 * 1024 * 1024)
    expect(kept.has(first.split('/').pop()!)).toBe(false)
    expect(kept.has(urls[7].split('/').pop()!)).toBe(true)
  })
})
