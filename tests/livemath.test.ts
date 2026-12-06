// Graphique en direct des tableaux de bord, côté interface (base commune, tools/socle/renderer/livemath.ts) :
// les calculs qui ne dépendent pas de l'écran. Échelle ronde sans libellé répété, courbe qui ne dépasse
// jamais ses points, ressort sans rebond, écart avec la période précédente, série remise d'aplomb.
import { describe, expect, it } from 'vitest'
import { liveClean, liveDelta, livePath, liveReplay, liveSame, liveScale, liveSettle, liveShort, liveTicks } from '../tools/socle/renderer/livemath'

describe('Graphique en direct : échelle', () => {
  it('pas rond, bornes sur des multiples du pas', () => {
    expect(liveScale(0, 7, true)).toEqual({ lo: 0, hi: 8, step: 2 })
    expect(liveScale(0, 10, true)).toEqual({ lo: 0, hi: 10, step: 5 })
    expect(liveScale(0, 45_000, true)).toEqual({ lo: 0, hi: 60_000, step: 20_000 })
    expect(liveScale(0, 1_240_000, true)).toEqual({ lo: 0, hi: 1_500_000, step: 500_000 })
  })

  it('valeurs entières : jamais de pas inférieur à 1 (un seul élément ne donne pas « 1, 1, 1 »)', () => {
    expect(liveScale(0, 1, true)).toEqual({ lo: 0, hi: 1, step: 1 })
    expect(liveScale(0, 3, true)).toEqual({ lo: 0, hi: 3, step: 1 })
    expect(liveTicks(liveScale(0, 1, true))).toEqual([1])
  })

  it('valeurs à virgule : le pas descend sous 1', () => {
    const s = liveScale(0, 0.8, false)
    expect(s.step).toBeCloseTo(0.2, 9)
    expect(s.hi).toBeCloseTo(0.8, 9)
  })

  it('période vide : une échelle de 0 à 1, sans graduation à inventer', () => {
    expect(liveScale(0, 0, true)).toEqual({ lo: 0, hi: 1, step: 1 })
  })

  it('valeurs négatives : la borne basse descend sur un multiple du pas, zéro reste une ligne', () => {
    expect(liveScale(-30, 90, true)).toEqual({ lo: -50, hi: 100, step: 50 })
    expect(liveTicks({ lo: -50, hi: 100, step: 50 })).toEqual([-50, 50, 100])
  })

  it('graduations : du pas à la borne haute, zéro exclu', () => {
    expect(liveTicks({ lo: 0, hi: 8, step: 2 })).toEqual([2, 4, 6, 8])
  })

  it('libellés courts : milliers et millions, précision réglée sur le pas', () => {
    const labels = (max: number) => {
      const s = liveScale(0, max, true)
      return liveTicks(s).map((t) => liveShort(t, s.step))
    }
    const plain = (list: string[]) => list.map((t) => t.replace(/[  ]/g, ' '))
    expect(plain(labels(45_000))).toEqual(['20 k', '40 k', '60 k'])
    expect(plain(labels(1_240_000))).toEqual(['500 k', '1 M', '1,5 M'])
    expect(plain(labels(7))).toEqual(['2', '4', '6', '8'])
  })

  it('aucun libellé répété, quelle que soit la valeur la plus haute', () => {
    for (const max of [1, 2, 3, 4, 5, 6, 7, 9, 11, 14, 19, 23, 37, 50, 99, 120, 640, 999, 1_500, 2_600, 12_345, 99_999, 250_000, 999_999, 1_000_000, 2_500_000, 87_654_321, 1_000_000_000]) {
      const s = liveScale(0, max, true)
      const labels = liveTicks(s).map((t) => liveShort(t, s.step))
      expect(new Set(labels).size, `maximum ${max} : ${labels.join(' | ')}`).toBe(labels.length)
      expect(labels.length).toBeGreaterThanOrEqual(1)
      expect(labels.length).toBeLessThanOrEqual(5)
      expect(s.hi).toBeGreaterThanOrEqual(max)
    }
  })
})

describe('Graphique en direct : courbe', () => {
  const numbers = (d: string) => (d.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []).map(Number)

  it('vide ou un seul point', () => {
    expect(livePath([])).toBe('')
    expect(livePath([[5, 7]])).toBe('M5,7')
  })

  it('passe par chaque point et ne dépasse jamais les valeurs voisines (palier puis marche)', () => {
    const pts: [number, number][] = [[0, 100], [10, 100], [20, 100], [30, 20], [40, 20], [50, 0]]
    const d = livePath(pts)
    expect(d.startsWith('M0,100')).toBe(true)
    expect(d.endsWith('50,0')).toBe(true)
    for (const [x, y] of pts.slice(1)) expect(d).toContain(` ${x},${y}`)
    // Les ordonnées (une valeur sur deux après chaque virgule) restent entre le plus bas et le plus haut
    const ys = numbers(d).filter((_, i) => i % 2 === 1)
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...ys)).toBeLessThanOrEqual(100)
  })

  it('un palier reste plat : les poignées de la courbe sont à la hauteur du palier', () => {
    const d = livePath([[0, 50], [10, 50], [20, 50]])
    const ys = numbers(d).filter((_, i) => i % 2 === 1)
    expect(new Set(ys)).toEqual(new Set([50]))
  })
})

describe('Graphique en direct : ressort', () => {
  const W = (2 * Math.PI) / 0.5

  it('part du repos et rejoint la cible sans la dépasser', () => {
    let x = 0
    let v = 0
    let last = 0
    for (let i = 0; i < 240; i++) {
      ;[x, v] = liveSettle(x, v, 100, W, 1 / 60)
      expect(x).toBeGreaterThanOrEqual(last)
      expect(x).toBeLessThanOrEqual(100)
      last = x
    }
    expect(x).toBeCloseTo(100, 3)
    expect(v).toBeCloseTo(0, 3)
  })

  it('deux pas à la suite valent un pas de la durée totale (aucune dérive selon la cadence d’affichage)', () => {
    const [x1, v1] = liveSettle(10, 40, 100, W, 0.03)
    const [x2, v2] = liveSettle(x1, v1, 100, W, 0.05)
    const [x, v] = liveSettle(10, 40, 100, W, 0.08)
    expect(x2).toBeCloseTo(x, 9)
    expect(v2).toBeCloseTo(v, 9)
  })

  it('cible changée en route : la position ne saute pas, la vitesse est conservée', () => {
    const [x, v] = liveSettle(0, 0, 100, W, 0.1)
    const [x2] = liveSettle(x, v, 20, W, 0)
    expect(x2).toBeCloseTo(x, 9)
    // Élan vers le haut conservé : le trait continue un instant avant de redescendre
    const [x3] = liveSettle(x, v, 20, W, 0.01)
    expect(x3).toBeGreaterThan(x)
  })
})

describe('Graphique en direct : écart avec la période précédente', () => {
  const s = (value: number, reference: number) => liveClean({ period: 'day', size: 24, current: [0], now: { x: 0.5, value }, previous: [0], reference })

  it('compare au même instant de la période précédente', () => {
    expect(liveDelta(s(550, 500))).toEqual({ now: 550, ref: 500, diff: 50, pct: 10 })
    expect(liveDelta(s(300, 500))).toEqual({ now: 300, ref: 500, diff: -200, pct: -40 })
    expect(liveDelta(s(100.5, 300))).toEqual({ now: 100.5, ref: 300, diff: -199.5, pct: -66.5 })
  })

  it('rien à la période précédente : pas de pourcentage', () => {
    expect(liveDelta(s(70, 0))).toEqual({ now: 70, ref: 0, diff: 70, pct: null })
    expect(liveDelta(s(0, 0))).toEqual({ now: 0, ref: 0, diff: 0, pct: null })
  })
})

describe('Graphique en direct : série reçue', () => {
  it('remet d’aplomb ce qui arrive du serveur', () => {
    expect(liveClean(null)).toEqual({ period: 'day', size: 24, current: [0], now: { x: 0, value: 0 }, previous: [0], reference: 0, at: '' })
    expect(
      liveClean({ period: 'month', size: 31, current: [0, '5', 'abc', 7.5], now: { x: '3.25', value: '9' }, previous: [0, 1, Infinity], reference: '4', at: '2026-12-06T14:20:00.000Z' })
    ).toEqual({ period: 'month', size: 31, current: [0, 5, 0, 7.5], now: { x: 3.25, value: 9 }, previous: [0, 1, 0], reference: 4, at: '2026-12-06T14:20:00.000Z' })
    expect(liveClean({ period: 'année', current: 'x' }).period).toBe('day')
    expect(liveClean({ period: 'month' }).size).toBe(31)
  })

  it('instant présent incohérent : ramené entre la dernière borne franchie et la fin de l’axe', () => {
    expect(liveClean({ period: 'day', size: 24, current: [0, 1, 2], now: { x: 0.2, value: 3 }, previous: [0] }).now.x).toBe(2)
    expect(liveClean({ period: 'day', size: 24, current: [0, 1, 2], now: { x: 99, value: 3 }, previous: [0] }).now.x).toBe(24)
    expect(liveClean({ period: 'day', size: 24, current: [0, 1, 2], previous: [0] }).now).toEqual({ x: 2, value: 2 })
  })

  it('séries plus longues que l’axe annoncé : coupées à l’axe', () => {
    expect(liveClean({ period: 'day', size: 2, current: [0, 1, 2, 3, 4], now: { x: 2, value: 4 }, previous: [0, 1, 2, 3] })).toMatchObject({ size: 2, current: [0, 1, 2], previous: [0, 1, 2] })
  })

  it('sans repère transmis : la période précédente à la dernière borne franchie', () => {
    expect(liveClean({ period: 'day', size: 24, current: [0, 1, 2], now: { x: 2.5, value: 3 }, previous: [0, 10, 20, 30] }).reference).toBe(20)
  })

  it('même contenu : l’heure de préparation ne compte pas', () => {
    const a = liveClean({ period: 'day', size: 24, current: [0, 1, 2], now: { x: 2.5, value: 3 }, previous: [0, 3, 4], reference: 3, at: 'a' })
    expect(liveSame(a, { ...a, at: 'b' })).toBe(true)
    expect(liveSame(a, { ...a, current: [0, 1, 3] })).toBe(false)
    expect(liveSame(a, { ...a, previous: [0, 3] })).toBe(false)
    expect(liveSame(a, { ...a, period: 'month' })).toBe(false)
    expect(liveSame(a, { ...a, now: { x: 2.5, value: 4 } })).toBe(false)
    expect(liveSame(a, { ...a, now: { x: 2.6, value: 3 } })).toBe(false)
    expect(liveSame(a, { ...a, reference: 2 })).toBe(false)
  })
})

// Une application qui garde ses lectures pour le hors-ligne rend la dernière série connue quand le réseau
// tombe. Elle porte alors l'heure de préparation d'une lecture déjà vue : le graphique ne doit pas la dire
// « En direct ».
describe('Graphique en direct : série rejouée par la réserve hors ligne de l’application', () => {
  const t = Date.parse('2026-12-06T10:00:00.000Z')
  const none = Number.NaN

  it('même heure de préparation que la lecture précédente de la période : rejouée', () => {
    expect(liveReplay(t, t, t)).toBe(true)
  })

  it('heure de préparation qui avance : lecture neuve', () => {
    expect(liveReplay(t + 15_000, t, t)).toBe(false)
  })

  it('première lecture d’une période, pas plus récente que la dernière lecture neuve : rejouée', () => {
    expect(liveReplay(t - 3_600_000, none, t)).toBe(true)
    expect(liveReplay(t, none, t)).toBe(true)
  })

  it('première lecture d’une période, plus récente que la dernière lecture neuve : neuve', () => {
    expect(liveReplay(t + 400, none, t)).toBe(false)
  })

  it('toute première lecture, ou série sans heure de préparation : rien ne permet de la dire rejouée', () => {
    expect(liveReplay(t, none, none)).toBe(false)
    expect(liveReplay(none, t, t)).toBe(false)
  })

  it('horloge du serveur reculée : pour la même période, une heure qui change reste une lecture neuve', () => {
    expect(liveReplay(t - 60_000, t, t)).toBe(false)
  })
})
