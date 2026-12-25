// Pages légales communes des sites (tools/site/legal.mjs) : les cinq pages, dont la demande de
// suppression du compte exigée par Google Play, sont écrites sans repère {{…}} oublié.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function write(app: string, host: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'legal-'))
  const code = `import { writeLegalPages } from './tools/site/legal.mjs'
writeLegalPages(process.argv[1], { app: process.argv[2], host: process.argv[3], icon: '/assets/x.png' })`
  execFileSync(process.execPath, ['--input-type=module', '-e', code, dir, app, host], { cwd: process.cwd(), stdio: 'pipe' })
  return join(dir, 'legal')
}

describe('pages légales communes', () => {
  it('écrit les cinq pages et vendor.js, tous les repères remplis', () => {
    const out = write('IAM SANTÉ', 'sante.iamtechnology.store')
    expect(readdirSync(out).sort()).toEqual(['conditions.html', 'confidentialite.html', 'cookies.html', 'mentions-legales.html', 'suppression-compte.html', 'vendor.js'])
    for (const f of readdirSync(out).filter((n) => n.endsWith('.html'))) expect(readFileSync(join(out, f), 'utf8')).not.toMatch(/\{\{/)
  })

  it('la page de suppression nomme l’application, encode son nom dans l’e-mail et est bilingue', () => {
    const html = readFileSync(join(write('IAM SANTÉ', 'sante.iamtechnology.store'), 'suppression-compte.html'), 'utf8')
    expect(html).toContain('<strong>IAM SANTÉ</strong> (sante.iamtechnology.store)')
    expect(html).toContain('subject=Suppression%20de%20compte%20IAM%20SANT%C3%89')
    expect(html).toContain('subject=Account%20deletion%20IAM%20SANT%C3%89')
    expect(html).toContain('<article id="en" lang="en">')
    expect(html).toContain('30 jours')
  })

  it('la politique de confidentialité renvoie à la page de suppression', () => {
    const html = readFileSync(join(write('IAM BTP', 'btp.iamtechnology.store'), 'confidentialite.html'), 'utf8')
    expect(html).toContain('href="/legal/suppression-compte.html"')
  })

  it('la politique dit ce que fait vraiment la mesure d’audience et combien de temps les données restent', () => {
    // Durées réelles : VISITS_DAYS (iam-console, audience.ts), iam-backup.sh (+14) et recuperer.ps1 ($Garder = 60)
    const html = readFileSync(join(write('IAM BTP', 'btp.iamtechnology.store'), 'confidentialite.html'), 'utf8')
    expect(html).toContain('90 jours pour les visites avec adresse IP')
    expect(html).toContain('environ 60 jours pour les copies chiffrées')
    expect(html).toContain('Google, Facebook ou Microsoft')
    expect(html).not.toContain('ne permettent pas de vous identifier')
  })

  it('FASO ARTISANS décrit ses propres traitements, sans les phrases réservées aux logiciels de gestion', () => {
    const faso = readFileSync(join(write('FASO ARTISANS', 'artisans-bf.com'), 'confidentialite.html'), 'utf8')
    for (const t of ["pièce d'identité", 'position', 'OpenStreetMap', 'signalement']) expect(faso).toContain(t)
    // Pas d'export dans cette application, et l'éditeur n'y est pas un simple sous-traitant
    for (const t of ['propose l\'export', 'comme sous-traitant', 'utilisateurs que vous créez']) expect(faso).not.toContain(t)
    expect(faso).toContain("double authentification obligatoire pour les comptes d'administration")
    const btp = readFileSync(join(write('IAM BTP', 'btp.iamtechnology.store'), 'confidentialite.html'), 'utf8')
    expect(btp).toContain('comme sous-traitant')
    expect(btp).not.toContain('OpenStreetMap')
  })

  it('la page de suppression donne la même durée de sauvegarde que la politique de confidentialité', () => {
    const html = readFileSync(join(write('IAM BTP', 'btp.iamtechnology.store'), 'suppression-compte.html'), 'utf8')
    expect(html).toContain('environ 60 jours')
    expect(html).toContain('about 60 days')
  })
})
