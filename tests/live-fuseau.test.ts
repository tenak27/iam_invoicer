// Graphique en direct (base commune, tools/socle/server/live.ts) : lignes datées par un objet Date sur
// un serveur dont le fuseau n'est pas l'heure universelle (application de bureau au Niger, au Bénin…).
// Le fuseau est posé pour ce fichier seulement : chaque fichier de test a son propre processus.
process.env.TZ = 'Africa/Niamey'

import { describe, expect, it } from 'vitest'
import { liveSeries } from '../tools/socle/server/live'

// Le 6 décembre 2026 à midi, heure universelle : le suivi est demandé en heure universelle (décalage 0)
const now = new Date('2026-12-06T12:00:00Z')

describe('graphique en direct : objets Date sur un serveur à UTC+1', () => {
  it('le processus de test est bien à UTC+1', () => {
    expect(new Date(2026, 11, 6).toISOString()).toBe('2026-12-05T23:00:00.000Z')
  })

  it('horodatages regroupés à la minute : une ligne tombée à minuit, heure du serveur, garde son instant', () => {
    // 23 h en heure universelle = minuit le lendemain à Niamey : c'est encore le même jour pour le suivi
    const s = liveSeries(
      'month',
      [
        { at: new Date('2026-12-03T23:00:00Z'), value: 5 },
        { at: new Date('2026-12-03T10:15:00Z'), value: 2 },
        { at: new Date('2026-11-10T23:00:00Z'), value: 4 }
      ],
      now
    )
    expect([s.current[2], s.current[3], s.current[4]]).toEqual([0, 7, 7])
    expect([s.previous[9], s.previous[10], s.previous[11]]).toEqual([0, 4, 4])
  })

  it('colonne DATE lue par le pilote (minuit, heure du serveur) : des jours civils', () => {
    // Le 3 décembre du pilote est le 2 à 23 h en heure universelle : il reste le 3
    const s = liveSeries(
      'month',
      [
        { at: new Date(2026, 11, 3), value: 4 },
        { at: new Date(2026, 10, 2), value: 1 },
        { at: new Date(2026, 10, 10), value: 6 }
      ],
      now
    )
    expect([s.current[2], s.current[3]]).toEqual([0, 4])
    expect([s.previous[1], s.previous[2], s.previous[9], s.previous[10]]).toEqual([0, 1, 1, 7])
    // Le mois dernier à la même date (le 6 à midi) : seule la ligne du 2 comptait
    expect(s.reference).toBe(1)
  })

  it('lecture dite par l’application : « instant » pour des horodatages, « civil » pour des jours', () => {
    // Seule ligne, pile à minuit heure du serveur : rien ne la distingue d'un jour civil, sauf la consigne
    const lone = [{ at: new Date('2026-12-03T23:00:00Z'), value: 5 }]
    expect(liveSeries('month', lone, now, 0, 'instant').current[3]).toBe(5)
    const civil = liveSeries('month', lone, now, 0, 'civil')
    expect([civil.current[3], civil.current[4]]).toEqual([0, 5])
    // Sans consigne, elle est lue comme une colonne DATE
    expect(liveSeries('month', lone, now).current[4]).toBe(5)
  })

  it('suivi de la journée : un objet Date est un instant', () => {
    // Minuit à Niamey le 6 = 23 h le 5 en heure universelle : c'est la veille, dernière heure
    const s = liveSeries('day', [{ at: new Date(2026, 11, 6), value: 3 }], now)
    expect([s.previous[23], s.previous[24]]).toEqual([0, 3])
    expect(s.now.value).toBe(0)
  })
})
