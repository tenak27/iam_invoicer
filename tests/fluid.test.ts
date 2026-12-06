import { afterEach, describe, expect, it, vi } from 'vitest'
import { animateSpring, canBlur, project, rubberband, springAt, VelocityTracker } from '../tools/socle/renderer/fluid'

// Interface fluide (base commune) : la physique des gestes, sans navigateur.

describe('Ressort (amortissement + réponse)', () => {
  it('part de la position et de la vitesse données', () => {
    for (const damping of [0.6, 0.82, 1, 1.4]) {
      const s = springAt(120, -340, damping, 0.35, 0)
      expect(s.value).toBeCloseTo(120, 9)
      expect(s.velocity).toBeCloseTo(-340, 9)
    }
  })

  it('la vitesse rendue est bien la dérivée de la position (aucune couture à la reprise)', () => {
    for (const damping of [0.7, 1]) {
      for (const t of [0.01, 0.08, 0.2, 0.45]) {
        const h = 1e-5
        const before = springAt(200, 900, damping, 0.36, t - h).value
        const after = springAt(200, 900, damping, 0.36, t + h).value
        expect(springAt(200, 900, damping, 0.36, t).velocity).toBeCloseTo((after - before) / (2 * h), 2)
      }
    }
  })

  it('amortissement critique : aucun dépassement quand on part sans élan', () => {
    for (let t = 0; t <= 1.5; t += 0.005) expect(springAt(300, 0, 1, 0.35, t).value).toBeGreaterThanOrEqual(0)
  })

  it('amortissement plus faible : il dépasse la cible, puis revient', () => {
    let lowest = Infinity
    for (let t = 0; t <= 1.5; t += 0.005) lowest = Math.min(lowest, springAt(300, 0, 0.8, 0.35, t).value)
    expect(lowest).toBeLessThan(-1)
    expect(lowest).toBeGreaterThan(-30)
  })

  it('finit au repos sur la cible, et une réponse plus courte y arrive plus vite', () => {
    const settle = (response: number) => {
      for (let t = 0; t < 3; t += 0.004) {
        const s = springAt(300, 0, 1, response, t)
        if (Math.abs(s.value) < 0.5 && Math.abs(s.velocity) < 12) return t
      }
      return Infinity
    }
    expect(settle(0.3)).toBeLessThan(settle(0.5))
    expect(settle(0.36)).toBeLessThan(0.9)
  })
})

describe('Élastique aux limites et élan du geste', () => {
  it('plus on tire, moins l’élément suit, sans jamais dépasser sa propre taille', () => {
    let previous = 0
    for (const pull of [10, 50, 100, 300, 1000, 10000]) {
      const shown = rubberband(pull, 600)
      expect(shown).toBeGreaterThan(previous)
      expect(shown).toBeLessThan(pull)
      expect(shown).toBeLessThan(600)
      previous = shown
    }
    expect(rubberband(100, 600) / 100).toBeLessThan(rubberband(10, 600) / 10)
    expect(rubberband(0, 600)).toBe(0)
  })

  it('projection : un geste lâché à 1000 px/s parcourt encore 499 px (décélération du défilement)', () => {
    expect(project(1000)).toBeCloseTo(499, 6)
    expect(project(-1000)).toBeCloseTo(-499, 6)
    expect(project(0)).toBe(0)
    expect(Math.abs(project(1000, 0.99))).toBeLessThan(Math.abs(project(1000)))
  })
})

describe('Vitesse du doigt', () => {
  it('mesure la vitesse sur les derniers instants du geste', () => {
    const tracker = new VelocityTracker()
    for (let i = 0; i <= 10; i++) tracker.add(1000 + i * 10, 50 + i * 8, 400 - i * 4)
    const v = tracker.velocity(1100)
    expect(v.x).toBeCloseTo(800, 6)
    expect(v.y).toBeCloseTo(-400, 6)
  })

  it('oublie le début du geste : seul le dernier dixième de seconde compte', () => {
    const tracker = new VelocityTracker()
    // Lent pendant 300 ms, puis rapide pendant 100 ms
    for (let i = 0; i <= 30; i++) tracker.add(i * 10, i, 0)
    for (let i = 1; i <= 10; i++) tracker.add(300 + i * 10, 30 + i * 20, 0)
    expect(tracker.velocity(400).x).toBeGreaterThan(1800)
  })

  it('doigt posé avant de lever, ou un seul point : vitesse nulle', () => {
    const tracker = new VelocityTracker()
    tracker.add(0, 10, 10)
    expect(tracker.velocity(5)).toEqual({ x: 0, y: 0 })
    tracker.add(16, 40, 10)
    expect(tracker.velocity(16).x).toBeGreaterThan(0)
    expect(tracker.velocity(200)).toEqual({ x: 0, y: 0 })
  })
})

describe('Animation par ressort', () => {
  const frames: ((now: number) => void)[] = []
  const install = () => {
    frames.length = 0
    vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const t0 = performance.now()
    let n = 0
    return () => {
      const cb = frames.shift()
      if (!cb) return false
      cb(t0 + ++n * (1000 / 60))
      return true
    }
  }
  afterEach(() => vi.unstubAllGlobals())

  it('rejoint la cible sans la dépasser, s’y pose exactement et ne le signale qu’une fois', () => {
    const step = install()
    const seen: number[] = []
    let rests = 0
    animateSpring({ from: 300, to: 0, onUpdate: (v) => seen.push(v), onRest: () => rests++ })
    while (step());
    expect(seen.length).toBeGreaterThan(10)
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0)
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeLessThanOrEqual(seen[i - 1])
    expect(seen[seen.length - 1]).toBe(0)
    expect(rests).toBe(1)
  })

  it('reprend la vitesse du doigt : la première image continue le geste', () => {
    const step = install()
    const seen: number[] = []
    animateSpring({ from: 100, to: 0, velocity: 1200, onUpdate: (v) => seen.push(v) })
    step()
    // Lancée vers le bas à 1200 px/s : elle continue d'abord dans ce sens avant de revenir
    expect(seen[0]).toBeGreaterThan(100)
  })

  it('arrêtée en vol, elle rend la position affichée et sa vitesse, puis ne bouge plus', () => {
    const step = install()
    const seen: number[] = []
    const handle = animateSpring({ from: 300, to: 0, onUpdate: (v) => seen.push(v) })
    for (let i = 0; i < 6; i++) step()
    const at = handle.stop()
    expect(at.value).toBe(seen[seen.length - 1])
    expect(at.value).toBeGreaterThan(0)
    expect(at.value).toBeLessThan(300)
    expect(at.velocity).toBeLessThan(0)
    const count = seen.length
    while (step());
    expect(seen.length).toBe(count)
  })
})

describe('Matières translucides : seulement là où elles tiennent sans saccade', () => {
  const android = (deviceMemory: number, hardwareConcurrency: number) => ({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36', maxTouchPoints: 5, deviceMemory, hardwareConcurrency })

  it('à la souris : toujours', () => {
    expect(canBlur({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', hardwareConcurrency: 4 }, false)).toBe(true)
  })

  it('au doigt : iPhone et iPad oui, Android seulement s’il est bien doté', () => {
    expect(canBlur({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', maxTouchPoints: 5 }, true)).toBe(true)
    // iPad récent : se présente comme un Mac, mais avec un écran tactile
    expect(canBlur({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 }, true)).toBe(true)
    expect(canBlur(android(8, 8), true)).toBe(true)
    expect(canBlur(android(4, 8), true)).toBe(false)
    expect(canBlur(android(8, 4), true)).toBe(false)
    expect(canBlur({ userAgent: 'Mozilla/5.0 (Linux; Android 11; TECNO KG5)', maxTouchPoints: 5 }, true)).toBe(false)
  })
})
