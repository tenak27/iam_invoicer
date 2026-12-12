import { describe, it, expect } from 'vitest'
import { compile, traduction } from '../tools/socle/renderer/langue'

describe('moteur de langue : base commune et nombres', () => {
  compile({ couverts: 'covers', couvert: 'cover', 'paquets/s': 'packets/s', acompte: 'deposit', 'Web sécurisé (HTTPS)': 'Secure web (HTTPS)', 'sur {0}': 'out of {0}', août: 'AUG-APP', 'commande en cuisine': 'order in the kitchen', 'depuis {0} min': 'for {0} min', Appartement: 'Flat', Villa: 'Villa', '{0} ({1}/{2} occupés) {3} biens': '{0} ({1}/{2} occupied) {3} properties' })
  it('nombre + mot accordé', () => {
    expect(traduction('2 couverts')).toBe('2 covers')
    expect(traduction('1 couvert')).toBe('1 cover')
    expect(traduction('1 000 paquets/s')).toBe('1 000 packets/s')
  })
  it('mois écrits par le code, avec découpage générique', () => {
    expect(traduction('décembre 2026')).toBe('December 2026')
    expect(traduction('décembre 2026 (acompte)')).toBe('December 2026 (deposit)')
    expect(traduction('12 mars 2026')).toBe('12 March 2026')
    expect(traduction('Lundi')).toBe('Monday')
  })
  it('le dictionnaire de l’application l’emporte sur la base', () => {
    expect(traduction('août')).toBe('AUG-APP')
  })
  it('découpages génériques et mots de la base', () => {
    expect(traduction('443 (Web sécurisé (HTTPS))')).toBe('443 (Secure web (HTTPS))')
    expect(traduction('Awa (vous)')).toBe('Awa (you)')
    expect(traduction('sur 120 000 FCFA')).toBe('out of 120 000 FCFA')
  })
  it('listes de toute longueur', () => {
    expect(traduction('1 commande en cuisine, depuis 14 min')).toBe('1 order in the kitchen, for 14 min')
    expect(traduction('Appartement (1/2 occupés) 2 biens, Villa (2/2 occupés) 2 biens, Appartement (0/1 occupés) 1 biens, Villa (1/1 occupés) 1 biens'))
      .toBe('Flat (1/2 occupied) 2 properties, Villa (2/2 occupied) 2 properties, Flat (0/1 occupied) 1 properties, Villa (1/1 occupied) 1 properties')
    expect(traduction('Kalgondin, Ouagadougou')).toBeUndefined()
  })
  it('texte inconnu : rien', () => {
    expect(traduction('Bonjour tout le monde')).toBeUndefined()
  })
})
