// Graphique en direct des tableaux de bord (base commune des applications IAM : la source est
// iam-erp/tools/socle, recopiée dans chaque application par sync.mjs ; ne pas modifier ici).
//
// Ce qu'il montre : le cumul de la période en cours (la journée heure par heure, ou le mois jour par
// jour) en trait plein, arrêté à l'instant présent par un point qui bat, contre celui de la période
// précédente, entière, en pointillé. Au-dessus : le chiffre du moment et l'écart avec la période
// précédente au même instant. La série vient du serveur de l'application (server/live.ts), jamais d'une
// valeur inventée : une période sans activité reste vide et le dit.
//
// En direct : relu toutes les 15 secondes tant que l'onglet est affiché, et tout de suite après une
// écriture de l'application (évènement « iam-data-changed »), au retour sur l'onglet ou du réseau.
// Pendant la lecture, le tracé reste en place. Quand un chiffre change, le trait rejoint sa nouvelle
// position par un ressort sans rebond, depuis l'endroit où il se trouve à l'écran : une mise à jour qui
// arrive pendant le mouvement le dévie sans à-coup. Mouvement réduit demandé au système : aucun.
//
// Hors ligne : la lecture échoue, le tracé reste et l'état le dit, avec l'heure de la dernière lecture. Une
// application qui garde ses lectures pour le hors-ligne peut rendre la dernière série connue : elle est
// reconnue à son heure de préparation, affichée, et dite « Hors ligne » elle aussi.
//
// Lecture : survol ou doigt posé (repère vertical et infobulle des deux périodes), flèches du clavier
// quand le tracé a le focus, et les mêmes chiffres en tableau.
//
// Dans une application (la carte autour est celle de l'application) :
//   <LiveChart title="Encaissements" unit="FCFA" format={formatInt} upIsGood
//     periods={['day', 'month']} load={(period) => api('live.stats', { period })} />
// L'appel doit être une lecture : s'il émettait « iam-data-changed », le graphique se relirait sans fin.
import { useCallback, useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { liveClean, liveDelta, livePath, liveReplay, liveSame, liveScale, liveSettle, liveShort, liveSpaced, liveTicks, type LivePeriod, type LiveSeries } from './livemath'
import './livechart.css'

export type { LivePeriod, LiveSeries } from './livemath'

export interface LiveChartProps {
  /** Ce qui est mesuré : « Encaissements », « Dépenses », « Consultations » */
  title: string
  /** Lit la série de la période demandée sur le serveur de l'application (appel en lecture) */
  load: (period: LivePeriod) => Promise<unknown>
  /** Périodes proposées : une seule (pas de sélecteur) ou les deux. La première est affichée d'abord. */
  periods?: readonly LivePeriod[]
  /** Écriture d'une valeur (chiffre principal, infobulle, tableau) ; par défaut un entier à la française */
  format?: (n: number) => string
  /** Écriture abrégée des graduations ; par défaut « 250 k », « 1,5 M » */
  compact?: (n: number) => string
  /** Unité écrite après les valeurs : « FCFA » */
  unit?: string
  /** Sens d'une hausse : true, bonne nouvelle (ventes) ; false, mauvaise (dépenses) ; null, ni l'un ni l'autre */
  upIsGood?: boolean | null
  /** Phrase affichée quand les deux périodes sont vides : une seule, ou une par période proposée */
  empty?: string | Partial<Record<LivePeriod, string>>
  /** Délai entre deux lectures, en millisecondes (15 secondes par défaut, 5 au moins) */
  interval?: number
  /** Hauteur du tracé en pixels (réduite sur téléphone) */
  height?: number
  /** Lien ou bouton de l'application : en bout d'en-tête, ou sous le tracé quand l'en-tête est trop étroit (téléphone) */
  action?: ReactNode
}

interface Words {
  pick: string
  cur: string
  prev: string
  axis: string
  versus: string
  none: string
  empty: string
  /** Libellé d'une borne sur l'axe */
  tick: (b: number) => string
  /** Libellé d'une ligne du tableau (cumul à cette borne) */
  row: (b: number) => string
  /** En-tête de l'infobulle pour une borne */
  when: (b: number) => string
  /** Bornes libellées sur l'axe */
  marks: number[]
}

const WORDS: Record<LivePeriod, Words> = {
  day: {
    pick: 'Jour',
    cur: 'Aujourd’hui',
    prev: 'Hier',
    axis: 'Heure',
    versus: 'par rapport à hier, à la même heure',
    none: 'Rien hier à la même heure',
    empty: 'Aucune activité aujourd’hui ni hier.',
    tick: (b) => `${b} h`,
    row: (b) => `${b} h`,
    when: (b) => `À ${b} h`,
    marks: [0, 6, 12, 18, 24]
  },
  month: {
    pick: 'Mois',
    cur: 'Ce mois-ci',
    prev: 'Le mois dernier',
    axis: 'Jour',
    versus: 'par rapport au mois dernier, à la même date',
    none: 'Rien le mois dernier à la même date',
    empty: 'Aucune activité ce mois-ci ni le mois dernier.',
    tick: (b) => String(b + 1),
    row: (b) => (b === 1 ? '1er' : String(b)),
    when: (b) => (b === 0 ? 'Au début du mois' : `Jusqu’au ${b === 1 ? '1er' : b} inclus`),
    marks: [0, 7, 14, 21, 28]
  }
}

const INT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
const DEC = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })
const CLOCK = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' })
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
const whole = (n: number) => liveSpaced(INT.format(Math.round(n)))
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Temps de réponse du ressort : une demi-seconde, sans rebond (une donnée qui change n'a pas d'élan) */
const PULSE = (2 * Math.PI) / 0.5
/** Une lecture sans réponse au bout de ce délai compte comme un échec : la suivante peut partir */
const PATIENCE = 20_000
/** Écart entre l'heure du serveur et celle de l'appareil au-delà duquel la première lecture est vérifiée */
const DOUBT = 90_000

/** Valeur animée : position à l'écran, vitesse, cible */
interface Spring {
  x: number
  v: number
  to: number
}
const still = (x: number): Spring => ({ x, v: 0, to: x })

interface Motion {
  period: LivePeriod
  cur: Spring[]
  nowX: Spring
  nowY: Spring
  lo: Spring
  hi: Spring
  hero: Spring
}

type Stop = number | 'now'

const scaleOf = (s: LiveSeries) => {
  const all = [...s.current, ...s.previous, s.now.value, s.reference]
  return liveScale(Math.min(...all), Math.max(...all), all.every(Number.isInteger))
}

const ARROWS = { up: 'M5 1.5 9 8.5H1z', down: 'M5 8.5 1 1.5h8z', flat: 'M1 4h8v2H1z' }
// Haut de l'infobulle dans le tracé (.live-tip { top } dans la feuille de style)
const TIP_TOP = 2
// Point du moment et repères : disque de la couleur du trait, entouré d'un anneau découpé dans le tracé
const DOT = 3.5
const MARK = 3
const RING = 2

export function LiveChart({ title, load, periods = ['day'], format = whole, compact, unit = '', upIsGood = true, empty, interval = 15_000, height = 220, action }: LiveChartProps) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [period, setPeriod] = useState<LivePeriod>(periods[0] ?? 'day')
  const [data, setData] = useState<LiveSeries | null>(null)
  const [state, setState] = useState<'wait' | 'live' | 'off'>('wait')
  const [seen, setSeen] = useState<Date | null>(null)
  const [busy, setBusy] = useState(false)
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState<Stop | null>(null)
  const [spoken, setSpoken] = useState('')
  const [width, setWidth] = useState(560)
  const [tipWidth, setTipWidth] = useState(170)
  const [tipHeight, setTipHeight] = useState(76)
  const [gutter, setGutter] = useState(40)
  const [drawn, setDrawn] = useState(0)
  const [fit, setFit] = useState<'row' | 'stack' | 'below'>('row')
  const [, repaint] = useReducer((n: number) => n + 1, 0)

  const loadRef = useRef(load)
  loadRef.current = load
  const periodRef = useRef(period)
  const seq = useRef(0)
  const inFlight = useRef(false)
  const again = useRef(false)
  const alive = useRef(true)
  // Heures de préparation (horloge du serveur, en millisecondes) : dernière lecture de chaque période, et
  // dernière lecture neuve toutes périodes confondues
  const stamps = useRef<Partial<Record<LivePeriod, number>>>({})
  const newest = useRef(Number.NaN)
  const plot = useRef<HTMLDivElement>(null)
  const drawing = useRef<SVGSVGElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const tools = useRef<HTMLDivElement>(null)
  const link = useRef<HTMLSpanElement>(null)
  const motion = useRef<Motion | null>(null)
  const raf = useRef(0)
  const hideTimer = useRef(0)
  const held = useRef<{ point: { when: string; cur: number | null; prev: number | null }; x: number } | null>(null)

  // ---------- Lecture : une à la fois ; une demande arrivée entre-temps relance une lecture à la fin ----------
  const refresh = useCallback(async () => {
    if (inFlight.current) {
      again.current = true
      return
    }
    inFlight.current = true
    const mine = seq.current
    const asked = periodRef.current
    let timer = 0
    try {
      const raw = await Promise.race([
        loadRef.current(asked),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('délai dépassé')), PATIENCE)
        })
      ])
      if (alive.current && mine === seq.current) {
        const next = liveClean(raw)
        // Une application qui garde ses lectures pour le hors-ligne rend la dernière série connue quand le
        // réseau tombe : elle s'affiche, mais n'est pas dite « En direct » (voir liveReplay).
        const stamp = Date.parse(next.at)
        const replay = liveReplay(stamp, stamps.current[asked] ?? Number.NaN, newest.current)
        const first = Number.isNaN(newest.current)
        if (!Number.isNaN(stamp)) stamps.current[asked] = stamp
        setData((old) => (old && liveSame(old, next) ? old : next))
        setBusy(false)
        if (replay) {
          setState('off')
          setSeen((was) => was ?? new Date(stamp))
        } else {
          if (!Number.isNaN(stamp)) newest.current = stamp
          setState('live')
          setSeen(new Date())
          // Toute première lecture, préparée loin de l'heure de l'appareil : série gardée d'une autre fois,
          // ou horloge de l'appareil déréglée. Une seconde lecture, tout de suite, tranche : la même heure
          // de préparation est une redite.
          if (first && !Number.isNaN(stamp) && Math.abs(Date.now() - stamp) > DOUBT) again.current = true
        }
      }
    } catch {
      // La série déjà affichée reste en place ; l'état le dit et la lecture suivante réessaie
      if (alive.current && mine === seq.current) {
        setState('off')
        setBusy(false)
      }
    } finally {
      window.clearTimeout(timer)
      inFlight.current = false
      if (again.current && alive.current) {
        again.current = false
        void refresh()
      }
    }
  }, [])

  useEffect(() => {
    alive.current = true
    let soon = 0
    const visible = () => typeof document === 'undefined' || !document.hidden
    const now = () => {
      if (visible()) void refresh()
    }
    // Plusieurs écritures d'affilée ne donnent qu'une lecture
    const changed = () => {
      window.clearTimeout(soon)
      soon = window.setTimeout(now, 250)
    }
    now()
    const every = window.setInterval(now, Math.max(5_000, interval))
    window.addEventListener('iam-data-changed', changed)
    window.addEventListener('online', now)
    document.addEventListener('visibilitychange', now)
    return () => {
      alive.current = false
      window.clearTimeout(soon)
      window.clearInterval(every)
      window.removeEventListener('iam-data-changed', changed)
      window.removeEventListener('online', now)
      document.removeEventListener('visibilitychange', now)
    }
  }, [refresh, interval])

  const choose = (p: LivePeriod) => {
    if (p === periodRef.current) return
    periodRef.current = p
    seq.current++
    setPeriod(p)
    setHover(null)
    setBusy(true)
    void refresh()
  }

  // ---------- Mouvement : chaque valeur rejoint sa cible depuis sa position à l'écran ----------
  const animate = useCallback(() => {
    if (raf.current) return
    let last = performance.now()
    const frame = (t: number) => {
      raf.current = 0
      const m = motion.current
      if (!m) return
      const dt = Math.min(0.064, Math.max(0, (t - last) / 1000))
      last = t
      const span = Math.max(1e-9, Math.abs(m.hi.to - m.lo.to))
      let moving = false
      const step = (s: Spring, near: number) => {
        if (s.x === s.to && s.v === 0) return
        ;[s.x, s.v] = liveSettle(s.x, s.v, s.to, PULSE, dt)
        if (Math.abs(s.x - s.to) < near && Math.abs(s.v) < near * 10) {
          s.x = s.to
          s.v = 0
        } else moving = true
      }
      // Arrêt quand l'écart restant ne se voit plus : un dixième de pixel sur le tracé, une demi-unité sur le chiffre
      for (const s of m.cur) step(s, span * 5e-4)
      step(m.nowY, span * 5e-4)
      step(m.lo, span * 5e-4)
      step(m.hi, span * 5e-4)
      step(m.nowX, 1e-3)
      step(m.hero, 0.5)
      repaint()
      if (moving) raf.current = requestAnimationFrame(frame)
    }
    raf.current = requestAnimationFrame(frame)
  }, [])

  useLayoutEffect(() => {
    if (!data) return
    const scale = scaleOf(data)
    const calm = reduced()
    const m = motion.current
    // Nouvelle période (ou minuit passé : l'instant présent repart du début) : le trait se retrace
    if (!m || m.period !== data.period || data.now.x < m.nowX.to - 0.5) {
      const hero = m ? m.hero : { x: 0, v: 0, to: 0 }
      hero.to = data.now.value
      if (calm) Object.assign(hero, still(data.now.value))
      motion.current = { period: data.period, cur: data.current.map(still), nowX: still(data.now.x), nowY: still(data.now.value), lo: still(scale.lo), hi: still(scale.hi), hero }
      setDrawn((n) => n + 1)
    } else {
      // Une borne vient d'être franchie : elle naît là où se trouve l'instant présent à l'écran
      while (m.cur.length < data.current.length) m.cur.push({ x: m.nowY.x, v: m.nowY.v, to: 0 })
      m.cur.length = data.current.length
      data.current.forEach((v, i) => (m.cur[i].to = v))
      m.nowX.to = data.now.x
      m.nowY.to = data.now.value
      m.lo.to = scale.lo
      m.hi.to = scale.hi
      m.hero.to = data.now.value
      if (calm) for (const s of [...m.cur, m.nowX, m.nowY, m.lo, m.hi, m.hero]) Object.assign(s, still(s.to))
    }
    animate()
  }, [data, animate])

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current)
      raf.current = 0
      window.clearTimeout(hideTimer.current)
    },
    []
  )

  // ---------- Mesures : largeur du tracé (hors transformations de la carte) et de l'infobulle ----------
  useLayoutEffect(() => {
    const el = plot.current
    if (!el) return
    const measure = () => {
      const w = el.clientWidth
      if (w > 0) setWidth((old) => (old === w ? old : w))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [table])
  useLayoutEffect(() => {
    const w = tip.current?.offsetWidth
    const h = tip.current?.offsetHeight
    if (w) setTipWidth((old) => (old === w ? old : w))
    if (h) setTipHeight((old) => (old === h ? old : h))
  }, [hover, data, unit, table])

  // ---------- En-tête : ce qui tient sur une ligne ----------
  // Trois dispositions, décidées sur les largeurs réelles (libellés et police de l'application) : tout sur
  // une ligne ; les outils sur leur propre ligne, les réglages du graphique sous le titre et le lien de
  // l'application à droite ; et, quand cette ligne ne suffit pas (téléphone), le lien sous le tracé, à
  // portée du pouce. Le lien a la même largeur où qu'il soit rangé : la décision ne dépend pas de sa place.
  const hasAction = action !== undefined && action !== null && action !== false
  const dated = seen !== null
  useLayoutEffect(() => {
    const h = head.current
    const t = tools.current
    if (!h || !t) return
    let on = true
    const gapOf = (el: Element) => parseFloat(getComputedStyle(el).columnGap) || 0
    const span = (els: Element[], gap: number) => els.reduce((sum, el, i) => sum + (el as HTMLElement).offsetWidth + (i ? gap : 0), 0)
    const measure = () => {
      if (!on) return
      const items = Array.from(t.children)
      if (link.current && link.current.parentElement !== t) items.push(link.current)
      const need = span(items, gapOf(t))
      const names = Array.from(h.children).filter((el) => el !== t)
      const room = h.clientWidth
      // Deux pixels de marge : les largeurs lues sont arrondies au pixel
      const next = link.current && need + 2 > room ? 'below' : span(names, gapOf(h)) + gapOf(h) + need + 2 > room ? 'stack' : 'row'
      setFit((old) => (old === next ? old : next))
    }
    measure()
    // Police de l'application arrivée après le premier affichage : les libellés ont changé de largeur
    void document.fonts?.ready.then(measure).catch(() => undefined)
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => {
        on = false
        window.removeEventListener('resize', measure)
      }
    }
    const watch = new ResizeObserver(measure)
    watch.observe(h)
    return () => {
      on = false
      watch.disconnect()
    }
  }, [hasAction, periods.length, period, table, state, dated])

  // ---------- Graduations ----------
  const scale = data ? scaleOf(data) : null
  const ticks = scale ? liveTicks(scale) : []
  let tickLabels = scale ? ticks.map((t) => (compact ? compact(t) : liveShort(t, scale.step))) : []
  // Une écriture abrégée fournie par l'application qui répéterait un libellé : écriture complète
  if (new Set(tickLabels).size < tickLabels.length) tickLabels = ticks.map(format)
  const tickKey = tickLabels.join('|')

  // Les graduations ont leur colonne à droite du tracé, large comme le plus long libellé dans la police
  // de l'application : aucun trait ne passe jamais sous un chiffre.
  useLayoutEffect(() => {
    let on = true
    const measure = () => {
      if (!on) return
      let longest = 0
      drawing.current?.querySelectorAll<SVGTextElement>('.live-tick').forEach((node) => {
        try {
          longest = Math.max(longest, node.getComputedTextLength())
        } catch {
          /* texte pas encore mesurable */
        }
      })
      const next = longest > 0 ? Math.ceil(longest) + 10 : 14
      setGutter((old) => (old === next ? old : next))
    }
    measure()
    // Police de l'application arrivée après le premier affichage : les libellés ont changé de largeur
    void document.fonts?.ready.then(measure).catch(() => undefined)
    return () => {
      on = false
    }
  }, [tickKey, width, table])

  // ---------- Géométrie ----------
  const w = WORDS[data?.period ?? period]
  const m = motion.current && data && motion.current.period === data.period ? motion.current : null
  const H = width < 420 ? Math.min(height, 196) : height
  const padT = 18
  const padB = 24
  // Le tracé commence un peu en retrait des lignes : le point du moment n'est jamais rogné au début de la période
  const padL = 8
  const padR = gutter
  const pw = Math.max(40, width - padL - padR)
  const ph = Math.max(40, H - padT - padB)
  const size = data?.size ?? (period === 'month' ? 31 : 24)
  const lo = m ? m.lo.x : 0
  const hi = m && m.hi.x > lo ? m.hi.x : lo + 1
  const sx = (b: number) => padL + (b / size) * pw
  const sy = (v: number) => padT + ph - ((v - lo) / (hi - lo)) * ph
  const zero = sy(Math.min(hi, Math.max(lo, 0)))

  const nowAt = m ? Math.min(size, Math.max(m.cur.length - 1, m.nowX.x)) : 0
  const nx = sx(nowAt)
  const ny = m ? sy(m.nowY.x) : zero
  const curPts: [number, number][] = m ? m.cur.map((s, b) => [sx(b), sy(s.x)]) : []
  if (m && nowAt > m.cur.length - 1 + 1e-6) curPts.push([nx, ny])
  const line = livePath(curPts)
  const area = curPts.length > 1 ? `${line}L${nx.toFixed(2)},${zero.toFixed(2)}L${sx(0).toFixed(2)},${zero.toFixed(2)}Z` : ''
  // La période précédente passe par sa vraie valeur au même instant : le repère de l'infobulle est sur le trait
  const prevPts: [number, number][] = []
  if (m && data) {
    const split = Math.floor(nowAt)
    data.previous.forEach((v, b) => {
      prevPts.push([sx(b), sy(v)])
      if (b === split && nowAt > split + 1e-6 && split + 1 < data.previous.length) prevPts.push([nx, sy(data.reference)])
    })
  }
  const ghost = livePath(prevPts)

  const d = data ? liveDelta(data) : null
  const nothing = !!data && data.now.value === 0 && data.reference === 0 && data.current.every((v) => v === 0) && data.previous.every((v) => v === 0)
  const value = (v: number) => (unit ? `${format(v)} ${unit}` : format(v))
  const tone = !d || d.diff === 0 || upIsGood === null ? 'flat' : d.diff > 0 === upIsGood ? 'good' : 'bad'

  // ---------- Point parcouru ----------
  const stops = (): Stop[] => {
    if (!data) return []
    const list: Stop[] = []
    const reached = data.current.length - 1
    for (let b = 0; b <= size; b++) {
      list.push(b)
      if (b === reached) list.push('now')
    }
    return list
  }
  const read = (at: Stop) => {
    if (!data) return null
    const cur = at === 'now' ? data.now.value : at < data.current.length ? data.current[at] : null
    const prev = at === 'now' ? data.reference : at < data.previous.length ? data.previous[at] : null
    return { when: at === 'now' ? 'Maintenant' : w.when(at), cur, prev }
  }
  const point = hover !== null ? read(hover) : null
  // L'infobulle garde son dernier contenu et sa place pendant qu'elle s'efface
  if (point) held.current = { point, x: hover === 'now' ? nx : sx(hover as number) }
  const shown = held.current?.point ?? null
  const hx = held.current?.x ?? 0
  // À côté du repère : à droite tant qu'elle tient dans le tracé, sinon à gauche. Tracé trop étroit pour
  // l'un comme pour l'autre (téléphone) : à droite par-dessus la colonne des graduations si elle y tient,
  // sinon calée à gauche.
  const edge = width - padR
  const right = hx + 12
  const left = hx - 12 - tipWidth
  const beside = right + tipWidth <= edge ? right : left >= 0 ? left : right + tipWidth <= width ? right : left
  const tipLeft = Math.max(0, Math.min(width - tipWidth, beside))
  // Les graduations qu'elle recouvrirait à moitié s'effacent le temps de la lecture (les libellés
  // commencent dix pixels après le bord du tracé)
  const tipOver = point !== null && tipLeft + tipWidth > edge + 6
  const tipFoot = TIP_TOP + tipHeight + 4
  // Repères du point parcouru : la période précédente, puis la période en cours (le point du moment a
  // déjà le sien)
  const crossed = !!(m && data && hover !== null && point)
  const marks: { kind: 'prev' | 'cur'; y: number }[] = []
  if (m && data && hover !== null && point) {
    if (point.prev !== null) marks.push({ kind: 'prev', y: sy(point.prev) })
    if (point.cur !== null && hover !== 'now' && m.cur[hover]) marks.push({ kind: 'cur', y: sy(m.cur[hover].x) })
  }

  const pick = (clientX: number) => {
    const el = plot.current
    if (!el || !data) return
    const pos = ((clientX - el.getBoundingClientRect().left - padL) / pw) * size
    const b = Math.min(size, Math.max(0, Math.round(pos)))
    setHover(Math.abs(pos - data.now.x) <= Math.abs(pos - b) ? 'now' : b)
  }
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    window.clearTimeout(hideTimer.current)
    setSpoken('')
    pick(e.clientX)
  }
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    // Doigt levé : la lecture reste un instant à l'écran
    if (e.pointerType === 'mouse') return
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setHover(null), 1600)
  }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!data) return
    if (e.key === 'Escape') return setHover(null)
    const list = stops()
    const i = list.indexOf(hover ?? 'now')
    const to = e.key === 'ArrowRight' ? Math.min(list.length - 1, i + 1) : e.key === 'ArrowLeft' ? Math.max(0, i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : -1
    if (to < 0) return
    e.preventDefault()
    const at = hover === null ? 'now' : list[to]
    const p = read(at)
    setHover(at)
    if (p) setSpoken(`${p.when}. ${w.cur} : ${p.cur === null ? 'à venir' : value(p.cur)}. ${w.prev} : ${p.prev === null ? 'sans objet' : value(p.prev)}.`)
  }
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    let keyboard = false
    try {
      keyboard = e.currentTarget.matches(':focus-visible')
    } catch {
      /* navigateur sans :focus-visible : pas de repère au focus */
    }
    if (keyboard && hover === null && data) setHover('now')
  }

  const label = !data ? title : `${title}. ${w.cur} : ${value(data.now.value)}. ${w.prev} au même moment : ${value(data.reference)}.`
  const arrow = !d || d.diff === 0 ? ARROWS.flat : d.diff > 0 ? ARROWS.up : ARROWS.down
  const pct = d && d.pct !== null ? liveSpaced(Math.abs(d.pct) >= 10 ? INT.format(Math.round(Math.abs(d.pct))) : DEC.format(Math.abs(d.pct))) : ''
  const status = state === 'live' ? 'En direct' : state === 'off' ? 'Hors ligne' : 'Connexion…'

  return (
    <div className="live" data-state={state} data-period={data?.period ?? period} data-busy={busy || !data ? '' : undefined}>
      <div className="live-head" ref={head} data-fit={fit}>
        <h2>{title}</h2>
        <span className="live-pill" title={state === 'off' ? 'La dernière lecture a échoué. Nouvel essai automatique.' : undefined}>
          <i aria-hidden="true" />
          {status}
        </span>
        {seen && (
          <span className="live-fresh">
            {state === 'off' ? 'dernière lecture ' : ''}
            {sameDay(seen, new Date()) ? 'à ' : `le ${DAY.format(seen)} à `}
            <time dateTime={seen.toISOString()}>{CLOCK.format(seen)}</time>
          </span>
        )}
        <div className="live-tools" ref={tools}>
          {periods.length > 1 && (
            <div className="live-seg" role="group" aria-label="Période">
              {periods.map((p) => (
                <button key={p} type="button" aria-pressed={p === period} onClick={() => choose(p)}>
                  {WORDS[p].pick}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="live-toggle" aria-pressed={table} onClick={() => setTable((on) => !on)}>
            {table ? 'Graphique' : 'Tableau'}
          </button>
          {hasAction && fit !== 'below' && (
            <span className="live-action" ref={link}>
              {action}
            </span>
          )}
        </div>
      </div>

      <div className="live-hero">
        <p className="live-value">
          {format(m ? m.hero.x : 0)}
          {unit && <small>{unit}</small>}
        </p>
        {/* La ligne de l'écart garde sa place même vide : rien ne saute à l'arrivée de la série */}
        <p className="live-delta" data-tone={tone}>
          {!d || nothing ? (
            ' '
          ) : d.pct !== null ? (
            <>
              <b>
                <svg viewBox="0 0 10 10" aria-hidden="true">
                  <path d={arrow} />
                </svg>
                {d.diff > 0 ? '+' : d.diff < 0 ? '−' : ''}
                {pct}&nbsp;%
              </b>
              <span>{w.versus}</span>
            </>
          ) : (
            <span>{w.none}</span>
          )}
        </p>
      </div>

      {table && data ? (
        <div className="live-table" style={{ maxHeight: H + 30 }} tabIndex={0} role="region" aria-label={`${title} : tableau`}>
          <table>
            <thead>
              <tr>
                <th scope="col">{w.axis}</th>
                <th scope="col">{w.cur}</th>
                <th scope="col">{w.prev}</th>
              </tr>
            </thead>
            <tbody>
              {stops()
                .filter((at) => at !== 0)
                .map((at) => {
                  const p = read(at)
                  if (!p) return null
                  return (
                    <tr key={at} data-now={at === 'now' ? '' : undefined}>
                      <th scope="row">{at === 'now' ? 'Maintenant' : w.row(at)}</th>
                      <td className={p.cur === null ? 'none' : undefined}>{p.cur === null ? '—' : value(p.cur)}</td>
                      <td className={p.prev === null ? 'none' : undefined}>{p.prev === null ? '—' : value(p.prev)}</td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <ul className="live-legend">
            <li>
              <span className="live-key" aria-hidden="true" />
              {w.cur}
            </li>
            <li>
              <span className="live-key ghost" aria-hidden="true" />
              {w.prev}
            </li>
          </ul>
          <div
            ref={plot}
            className="live-plot"
            tabIndex={0}
            role="group"
            aria-roledescription="graphique"
            aria-label={label}
            onPointerDown={onDown}
            onPointerMove={(e) => pick(e.clientX)}
            onPointerUp={onUp}
            onPointerCancel={() => setHover(null)}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') setHover(null)
            }}
            onKeyDown={onKey}
            onFocus={onFocus}
            onBlur={() => setHover(null)}
          >
            <svg ref={drawing} height={H} aria-hidden="true" focusable="false">
              <defs>
                <linearGradient id={`live-g-${id}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" style={{ stopColor: 'var(--live-accent)', stopOpacity: 0.22 }} />
                  <stop offset="100%" style={{ stopColor: 'var(--live-accent)', stopOpacity: 0 }} />
                </linearGradient>
                {/* L'anneau autour du point du moment et des repères est une découpe du tracé : on y voit la
                    carte elle-même, quelle que soit sa matière (pleine, teintée, en verre) */}
                <mask id={`live-m-${id}`} maskUnits="userSpaceOnUse" x={-16} y={-16} width={width + 32} height={H + 32}>
                  <rect x={-16} y={-16} width={width + 32} height={H + 32} fill="#fff" />
                  {m && data && <circle key={drawn} className="live-hole end" cx={nx} cy={ny} r={DOT + RING} />}
                  {marks.map((mark) => (
                    <circle key={mark.kind} className="live-hole" cx={hx} cy={mark.y} r={MARK + RING} />
                  ))}
                </mask>
              </defs>
              <g mask={`url(#live-m-${id})`}>
                {!nothing &&
                  ticks.map((t) => {
                    const y = sy(t)
                    return y < padT - 1 || y > padT + ph + 1 ? null : <line key={t} className="live-rule" x1={0} x2={padL + pw} y1={y} y2={y} />
                  })}
                <line className="live-base" x1={0} x2={padL + pw} y1={zero} y2={zero} />
                {m && data && (
                  <g key={drawn} className="live-draw">
                    {ghost && !nothing && <path className="live-prev" d={ghost} />}
                    {area && <path className="live-area" d={area} fill={`url(#live-g-${id})`} />}
                    {line && <path className="live-line" d={line} pathLength={1} />}
                    <g className="live-end">
                      <circle className="live-halo" cx={nx} cy={ny} r={5} />
                    </g>
                  </g>
                )}
                {crossed && <line className="live-cross" x1={hx} x2={hx} y1={padT - 6} y2={padT + ph} />}
              </g>
              {w.marks
                .filter((b) => b <= size)
                .map((b) => (
                  <text key={b} className="live-xl" x={b === 0 ? 0 : sx(b)} y={H - 6} textAnchor={b === 0 ? 'start' : 'middle'}>
                    {w.tick(b)}
                  </text>
                ))}
              {m && data && (
                <g key={drawn} className="live-draw">
                  <g className="live-end">
                    <circle className="live-now" cx={nx} cy={ny} r={DOT} />
                  </g>
                </g>
              )}
              {!nothing &&
                ticks.map((t, i) => {
                  const y = sy(t)
                  return y < padT - 1 || y > padT + ph + 1 ? null : (
                    <text key={t} className="live-tick" data-under={tipOver && y - 6 < tipFoot ? '' : undefined} x={width} y={y} dy=".35em" textAnchor="end">
                      {tickLabels[i]}
                    </text>
                  )
                })}
              {marks.map((mark) => (
                <circle key={mark.kind} className={`live-mark ${mark.kind}`} cx={hx} cy={mark.y} r={MARK} />
              ))}
            </svg>
            {data && nothing && <p className="live-note">{(typeof empty === 'string' ? empty : empty?.[period]) ?? w.empty}</p>}
            {!data && state === 'off' && (
              <p className="live-note">
                Données indisponibles pour le moment.
                <button type="button" className="live-retry" onClick={() => void refresh()}>
                  Réessayer
                </button>
              </p>
            )}
            <div ref={tip} className="live-tip" data-on={point ? '' : undefined} style={{ transform: `translate3d(${tipLeft.toFixed(1)}px, 0, 0)` }} aria-hidden="true">
              <div className="live-tip-in">
                {shown && (
                  <>
                    <p className="live-tip-h">{shown.when}</p>
                    <div className="live-tip-r">
                      <span className="live-key" />
                      <span>{w.cur}</span>
                      <b className={shown.cur === null ? 'none' : undefined}>{shown.cur === null ? 'à venir' : value(shown.cur)}</b>
                    </div>
                    <div className="live-tip-r">
                      <span className="live-key ghost" />
                      <span>{w.prev}</span>
                      <b className={shown.prev === null ? 'none' : undefined}>{shown.prev === null ? '—' : value(shown.prev)}</b>
                    </div>
                  </>
                )}
              </div>
            </div>
            <span className="live-sr" aria-live="polite">
              {spoken}
            </span>
          </div>
        </>
      )}
      {hasAction && fit === 'below' && (
        <div className="live-foot">
          <span className="live-action" ref={link}>
            {action}
          </span>
        </div>
      )}
    </div>
  )
}
