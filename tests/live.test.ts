// Graphique en direct des tableaux de bord (base commune, tools/socle/server/live.ts) : le cumul de la
// période en cours (le jour, heure par heure, ou le mois, jour par jour) jusqu'à l'instant présent, et
// celui de la période précédente, construits à partir des lignes que l'application lit dans sa base.
import { describe, expect, it } from 'vitest'
import { liveBounds, liveDay, liveSeries } from '../tools/socle/server/live'

const iso = (d: Date) => d.toISOString()

describe('Graphique en direct : séries cumulées', () => {
  const now = new Date('2026-12-06T14:20:00Z')

  it('jour : de la veille à minuit ce soir, un cumul par heure franchie puis l’instant présent', () => {
    const b = liveBounds('day', now)
    expect([b.previous, b.start, b.end].map(iso)).toEqual(['2026-12-05T00:00:00.000Z', '2026-12-06T00:00:00.000Z', '2026-12-07T00:00:00.000Z'])
    const s = liveSeries(
      'day',
      [
        { at: '2026-12-05T09:10:00Z', value: 1000 },
        { at: new Date('2026-12-05T23:59:59Z'), value: '500' },
        { at: '2026-12-06T08:00:00Z', value: 200 },
        { at: '2026-12-06T14:05:00Z', value: 300 },
        { at: '2026-12-06T14:19:00Z', value: 50 }
      ],
      now
    )
    expect(s.period).toBe('day')
    expect(s.size).toBe(24)
    // Bornes 0 h … 14 h : quinze valeurs, la première est le départ à zéro
    expect(s.current).toHaveLength(15)
    expect([s.current[0], s.current[8], s.current[9], s.current[14]]).toEqual([0, 0, 200, 200])
    // 14 h 20 : un tiers de la quinzième heure, tout ce qui est encaissé jusque-là
    expect(s.now.value).toBe(550)
    expect(s.now.x).toBeCloseTo(14 + 20 / 60, 4)
    // Veille entière : bornes 0 h … 24 h
    expect(s.previous).toHaveLength(25)
    expect([s.previous[0], s.previous[9], s.previous[10], s.previous[23], s.previous[24]]).toEqual([0, 0, 1000, 1000, 1500])
    // Hier à 14 h 20 : la vente de 23 h 59 n'avait pas eu lieu
    expect(s.reference).toBe(1000)
    expect(s.at).toBe('2026-12-06T14:20:00.000Z')
  })

  it('mois : un cumul par jour achevé, mois précédent entier, dates sans heure prises telles quelles', () => {
    const b = liveBounds('month', now)
    expect([b.previous, b.start, b.end].map(iso)).toEqual(['2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'])
    const s = liveSeries(
      'month',
      [
        { at: '2026-11-01', value: 10 },
        { at: '2026-11-30', value: 5 },
        { at: '2026-12-01', value: 7 },
        { at: '2026-12-06', value: 3 },
        // Colonne DATE lue par le pilote : minuit, heure du serveur
        { at: new Date(2026, 11, 3), value: 1 }
      ],
      now
    )
    // Décembre a 31 jours, novembre 30 : l'axe porte le plus long des deux
    expect(s.size).toBe(31)
    // Cinq jours achevés (du 1er au 5), puis le 6 en cours
    expect(s.current).toEqual([0, 7, 7, 8, 8, 8])
    expect(s.now.value).toBe(11)
    expect(s.now.x).toBeCloseTo(5 + (14 * 60 + 20) / 1440, 4)
    expect(s.previous).toHaveLength(31)
    expect([s.previous[0], s.previous[1], s.previous[29], s.previous[30]]).toEqual([0, 10, 10, 15])
    // Le mois dernier à la même date : le 30 novembre n'était pas arrivé
    expect(s.reference).toBe(10)
  })

  it('mois précédent plus court : passé sa fin, le repère est son total', () => {
    const s = liveSeries('month', [{ at: '2027-02-10', value: 4 }, { at: '2027-02-28', value: 6 }, { at: '2027-03-02', value: 1 }], new Date('2027-03-31T10:00:00Z'))
    expect(s.size).toBe(31)
    expect(s.previous).toHaveLength(29)
    expect(s.previous[28]).toBe(10)
    expect(s.reference).toBe(10)
    expect(s.current).toHaveLength(31)
    expect(s.now.value).toBe(1)
  })

  it('janvier : le mois précédent est décembre de l’année d’avant', () => {
    const b = liveBounds('month', new Date('2027-01-15T10:00:00Z'))
    expect([b.previous, b.start, b.end].map(iso)).toEqual(['2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z'])
  })

  it('ignore les lignes hors période, à venir ou illisibles', () => {
    const s = liveSeries(
      'day',
      [
        { at: '2026-12-04T10:00:00Z', value: 999 },
        { at: '2026-12-06T18:00:00Z', value: 999 },
        { at: '2026-12-07T01:00:00Z', value: 999 },
        { at: 'pas une date', value: 999 },
        { at: '2026-12-06T10:00:00Z', value: 'abc' },
        { at: '2026-12-06T10:00:00Z', value: null as unknown as number },
        { at: '2026-12-06T10:30:00Z', value: 40 }
      ],
      now
    )
    expect(s.now.value).toBe(40)
    expect(s.current[14]).toBe(40)
    expect(s.previous[24]).toBe(0)
    expect(s.reference).toBe(0)
  })

  it('décalage horaire : la journée suit l’heure locale demandée', () => {
    // 23 h 30 à Ouagadougou (UTC) est déjà 0 h 30 le lendemain à UTC+1
    const late = new Date('2026-12-06T23:30:00Z')
    const b = liveBounds('day', late, 60)
    expect([b.previous, b.start, b.end].map(iso)).toEqual(['2026-12-05T23:00:00.000Z', '2026-12-06T23:00:00.000Z', '2026-12-07T23:00:00.000Z'])
    const s = liveSeries('day', [{ at: '2026-12-06T23:10:00Z', value: 5 }, { at: '2026-12-06T22:00:00Z', value: 9 }], late, 60)
    expect(s.current).toEqual([0])
    expect(s.now).toEqual({ x: 0.5, value: 5 })
    expect([s.previous[23], s.previous[24]]).toEqual([0, 9])
    // La veille à 0 h 30 : la vente de 23 h n'avait pas eu lieu
    expect(s.reference).toBe(0)
  })

  it('période vide : des zéros, jamais de trou', () => {
    const s = liveSeries('day', [], new Date('2026-12-06T00:00:30Z'))
    expect(s.current).toEqual([0])
    expect(s.now.value).toBe(0)
    expect(s.previous).toEqual(Array(25).fill(0))
    expect(s.reference).toBe(0)
  })

  it('centimes : les cumuls sont arrondis, pas de « 0,30000000000000004 »', () => {
    const s = liveSeries('day', [{ at: '2026-12-06T01:00:00Z', value: 0.1 }, { at: '2026-12-06T02:00:00Z', value: 0.2 }, { at: '2026-12-05T01:00:00Z', value: 0.1 }, { at: '2026-12-05T02:00:00Z', value: 0.2 }], now)
    expect(s.now.value).toBe(0.3)
    expect(s.current[3]).toBe(0.3)
    expect(s.previous[24]).toBe(0.3)
    expect(s.reference).toBe(0.3)
  })

  it('jour civil d’une borne, pour les colonnes sans heure', () => {
    const b = liveBounds('month', now)
    expect([liveDay(b.previous), liveDay(b.start), liveDay(b.end)]).toEqual(['2026-11-01', '2026-12-01', '2027-01-01'])
    // À UTC+1, la journée du 7 commence le 6 à 23 h en heure universelle
    expect(liveDay(liveBounds('day', new Date('2026-12-06T23:30:00Z'), 60).start, 60)).toBe('2026-12-07')
  })
})
