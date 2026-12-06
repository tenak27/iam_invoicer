// Interface fluide (base commune des applications IAM : la source est iam-erp/tools/socle,
// recopiée dans chaque application par sync.mjs ; ne pas modifier ici).
//
// Principes des présentations d'Apple (« Designing Fluid Interfaces », WWDC 2018) portés au web :
// - ce qu'on touche suit le doigt, 1:1, depuis l'endroit où on l'a pris ;
// - tout mouvement peut être repris en vol : il repart de la position affichée, jamais de la cible ;
// - à la levée du doigt, sa vitesse passe au ressort (aucune couture entre le geste et la suite), et
//   la destination se décide là où le geste allait, pas là où il s'est arrêté ;
// - un ressort se règle par son amortissement (1 = sans rebond) et sa réponse (en secondes) ; le
//   rebond est réservé à ce qui vient d'être lancé d'un geste ;
// - aux limites, une résistance élastique plutôt qu'un arrêt net ;
// - « Réduire les animations » : le suivi du doigt reste, les ressorts disparaissent.
//
// Ce module ne connaît que la structure commune des écrans : .modal-backdrop > .modal > .modal-head
// (feuille du téléphone), .nav-open + (.sidebar | .glass-sb) + .scrim (tiroir du menu), .toast.
// Il ne change aucun état lui-même : pour fermer, il actionne le bouton « Fermer », le voile ou la
// notification, comme le ferait le doigt. Une application qui refuse de fermer garde donc la main.
// Sa feuille de style (apple.css) est chargée par touch.ts, qui le met en route.

// ---------- Ressort ----------

export interface SpringState {
  value: number
  velocity: number
}

/**
 * Ressort amorti, solution exacte : écart à la cible et vitesse, `t` secondes après un départ à
 * l'écart `x0` avec la vitesse `v0` (unités par seconde). `damping` = 1 : amortissement critique
 * (aucun dépassement) ; en dessous, il dépasse puis revient. `response` : temps de réponse en
 * secondes (plus court = plus vif). Ce n'est pas une durée : le ressort s'arrête quand il est au repos.
 */
export function springAt(x0: number, v0: number, damping: number, response: number, t: number): SpringState {
  const w0 = (2 * Math.PI) / response
  if (damping >= 1) {
    const c = v0 + w0 * x0
    const e = Math.exp(-w0 * t)
    return { value: e * (x0 + c * t), velocity: e * (c - w0 * (x0 + c * t)) }
  }
  const a = damping * w0
  const wd = w0 * Math.sqrt(1 - damping * damping)
  const b = (v0 + a * x0) / wd
  const e = Math.exp(-a * t)
  const cos = Math.cos(wd * t)
  const sin = Math.sin(wd * t)
  return { value: e * (x0 * cos + b * sin), velocity: e * ((b * wd - a * x0) * cos - (a * b + x0 * wd) * sin) }
}

/** Résistance élastique au-delà d'une limite : plus on tire, moins l'élément suit (formule d'iOS). */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot))
}

/** Distance encore parcourue par un geste lâché à `velocity` px/s (décélération du défilement d'iOS). */
export function project(velocity: number, decelerationRate = 0.998): number {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate)
}

export interface SpringHandle {
  /** Arrête le ressort et rend la position affichée et la vitesse en cours (pour repartir de là). */
  stop(): SpringState
}

/** Anime `from` → `to` ; `onUpdate` reçoit la position et la vitesse à chaque image. */
export function animateSpring(opts: {
  from: number
  to: number
  velocity?: number
  damping?: number
  response?: number
  onUpdate: (value: number, velocity: number) => void
  onRest?: () => void
}): SpringHandle {
  const { from, to, velocity = 0, damping = 1, response = 0.35 } = opts
  const start = performance.now()
  let last: SpringState = { value: from, velocity }
  let frame = 0
  let over = false
  const tick = (now: number) => {
    if (over) return
    const t = Math.max(0, now - start) / 1000
    const s = springAt(from - to, velocity, damping, response, t)
    // Au repos (moins d'un demi-pixel, presque immobile) ou garde-fou de durée : on pose la cible
    if ((Math.abs(s.value) < 0.5 && Math.abs(s.velocity) < 12) || t > 2.5) {
      over = true
      last = { value: to, velocity: 0 }
      opts.onUpdate(to, 0)
      opts.onRest?.()
      return
    }
    last = { value: to + s.value, velocity: s.velocity }
    opts.onUpdate(last.value, last.velocity)
    if (!over) frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return {
    stop() {
      over = true
      cancelAnimationFrame(frame)
      return last
    }
  }
}

// ---------- Suivi du doigt ----------

/** Vitesse du doigt mesurée sur ses 100 dernières millisecondes ; nulle s'il s'est posé avant de lever. */
export class VelocityTracker {
  private samples: { t: number; x: number; y: number }[] = []
  add(t: number, x: number, y: number) {
    this.samples.push({ t, x, y })
    while (this.samples.length > 2 && t - this.samples[0].t > 100) this.samples.shift()
  }
  velocity(now: number): { x: number; y: number } {
    const s = this.samples
    if (s.length < 2) return { x: 0, y: 0 }
    const last = s[s.length - 1]
    const first = s[0]
    const dt = (last.t - first.t) / 1000
    if (now - last.t > 80 || dt <= 0) return { x: 0, y: 0 }
    return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt }
  }
}

/** Distance (px) avant de décider qu'un appui est un glissement. */
const SLOP = 6

interface DragHandlers {
  /** Appelé une fois le seuil franchi : `false` laisse le geste à un autre (défilement, appui). */
  claim(dx: number, dy: number): boolean
  /** Déplacement depuis la prise, seuil déduit : l'élément ne saute pas quand le geste est reconnu. */
  move(dx: number, dy: number): void
  end(vx: number, vy: number): void
  /** Le doigt s'est levé sans glisser (simple appui, ou geste laissé à un autre). */
  abandon?(): void
}

/** Le clic que le navigateur produit parfois à la fin d'un glissement ne doit rien déclencher. */
function swallowClick() {
  const stop = (e: Event) => {
    if (!e.isTrusted) return
    e.stopPropagation()
    e.preventDefault()
  }
  window.addEventListener('click', stop, true)
  setTimeout(() => window.removeEventListener('click', stop, true), 60)
}

function track(down: PointerEvent, el: HTMLElement, h: DragHandlers) {
  const tracker = new VelocityTracker()
  tracker.add(down.timeStamp, down.clientX, down.clientY)
  let claimed = false
  let done = false
  let ox = 0
  let oy = 0
  const finish = (e: PointerEvent | null, cancelled: boolean) => {
    if (done) return
    done = true
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    if (!claimed) return h.abandon?.()
    try {
      el.releasePointerCapture(down.pointerId)
    } catch {
      /* capture déjà rendue */
    }
    const v = cancelled || !e ? { x: 0, y: 0 } : tracker.velocity(e.timeStamp)
    h.end(v.x, v.y)
    swallowClick()
  }
  const move = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return
    const dx = e.clientX - down.clientX
    const dy = e.clientY - down.clientY
    tracker.add(e.timeStamp, e.clientX, e.clientY)
    if (!claimed) {
      if (Math.hypot(dx, dy) < SLOP) return
      if (!h.claim(dx, dy)) return finish(null, true)
      claimed = true
      ox = dx
      oy = dy
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        /* pointeur déjà relâché */
      }
    }
    h.move(dx - ox, dy - oy)
  }
  const up = (e: PointerEvent) => e.pointerId === down.pointerId && finish(e, false)
  const cancel = (e: PointerEvent) => e.pointerId === down.pointerId && finish(e, true)
  window.addEventListener('pointermove', move, { passive: true })
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
}

// ---------- Outils ----------

const media = (q: string) => (typeof matchMedia === 'function' ? matchMedia(q) : null)
const reduceMq = media('(prefers-reduced-motion: reduce)')
const drawerMq = media('(max-width: 900px)')
const reduced = () => !!reduceMq?.matches

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/** Déplacement réellement affiché (animation ou transition en cours comprise). */
function liveTranslate(el: HTMLElement): { x: number; y: number } {
  const t = getComputedStyle(el).transform
  if (!t || t === 'none') return { x: 0, y: 0 }
  try {
    const m = new DOMMatrixReadOnly(t)
    return { x: m.m41, y: m.m42 }
  } catch {
    return { x: 0, y: 0 }
  }
}

/** Arrête les animations CSS de l'élément (entrée en cours) sans qu'elles puissent rejouer. */
function cancelAnimations(el: HTMLElement) {
  if (typeof el.getAnimations === 'function') for (const a of el.getAnimations()) a.cancel()
  else el.style.animation = 'none'
}

/** Vibration brève aux moments qui comptent (geste validé, erreur) ; Android seulement, sans effet ailleurs. */
export function haptic(kind: 'tick' | 'error' = 'tick') {
  const nav = navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }
  if (typeof nav.vibrate !== 'function') return
  if (nav.userActivation && !nav.userActivation.hasBeenActive) return
  try {
    nav.vibrate(kind === 'error' ? [14, 60, 14] : 8)
  } catch {
    /* vibration refusée par le navigateur */
  }
}

const springs = new WeakMap<HTMLElement, SpringHandle>()
const positions = new WeakMap<HTMLElement, number>()

/** Saisie d'un élément en mouvement : son ressort s'arrête sous le doigt, tout de suite. Rend sa position, ou null s'il était au repos. */
function grab(el: HTMLElement): number | null {
  const running = springs.get(el)
  if (!running) return null
  springs.delete(el)
  return running.stop().value
}

// ---------- Feuille du téléphone : on la tire par son en-tête ----------

interface Sheet {
  modal: HTMLElement
  backdrop: HTMLElement
  head: HTMLElement
}

const INTERACTIVE = 'button, a, input, select, textarea, label, [role="button"], [role="tab"], [contenteditable]'

function sheetFrom(target: Element): Sheet | null {
  const head = target.closest<HTMLElement>('.modal-head')
  const modal = head?.parentElement
  const backdrop = modal?.parentElement
  if (!head || !modal || !backdrop) return null
  if (!modal.classList.contains('modal') || !backdrop.classList.contains('modal-backdrop') || backdrop.classList.contains('closing')) return null
  if (target.closest(INTERACTIVE)) return null
  // Une feuille est une fenêtre posée en bas de l'écran : c'est la mise en page qui le dit, pas la largeur
  const align = getComputedStyle(backdrop).alignItems
  if (align !== 'end' && align !== 'flex-end') return null
  return { modal, backdrop, head }
}

const closerOf = (modal: HTMLElement) => modal.querySelector<HTMLElement>('.modal-head [aria-label="Fermer"]') ?? modal.querySelector<HTMLElement>('.modal-head .icon-btn')

function paintSheet({ modal, backdrop }: Sheet, y: number, height: number) {
  positions.set(modal, y)
  modal.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`
  // Tirée vers le haut (élastique, rebond du retour) : son fond se prolonge jusqu'au bas de l'écran
  backdrop.style.setProperty('--sheet-lift', y < 0 ? (1 - y).toFixed(1) : '0')
  // Le voile s'éclaircit à mesure que la feuille descend
  backdrop.style.setProperty('--sheet-dim', (1 - clamp(y / Math.max(1, height), 0, 1)).toFixed(3))
}

function restSheet({ modal, backdrop }: Sheet) {
  springs.delete(modal)
  positions.delete(modal)
  modal.style.transform = ''
  modal.style.transition = ''
  modal.style.willChange = ''
  modal.style.animation = ''
  backdrop.style.removeProperty('--sheet-lift')
  backdrop.style.removeProperty('--sheet-dim')
}

function dragSheet(down: PointerEvent, sheet: Sheet) {
  const { modal, backdrop, head } = sheet
  // Reprise en vol : la feuille s'arrête sous le doigt dès qu'il la touche
  const held = grab(modal)
  let origin = 0
  let height = 0
  let closable = true
  track(down, head, {
    claim(dx, dy) {
      if (Math.abs(dy) <= Math.abs(dx)) return false
      // On repart de ce qui est affiché (ressort arrêté ou animation d'entrée en cours), jamais de la cible
      origin = held ?? liveTranslate(modal).y
      height = modal.offsetHeight
      closable = !!closerOf(modal)
      cancelAnimations(modal)
      modal.style.transition = 'none'
      modal.style.willChange = 'transform'
      if (!backdrop.dataset.fluid) {
        // Le voile passe sur un calque dont seule l'opacité change ; on garde sa couleur exacte
        backdrop.style.setProperty('--sheet-scrim', getComputedStyle(backdrop).backgroundColor)
        backdrop.style.setProperty('--sheet-bg', getComputedStyle(modal).backgroundColor)
        backdrop.dataset.fluid = '1'
      }
      paintSheet(sheet, origin, height)
      return true
    },
    move(_dx, dy) {
      const offset = origin + dy
      // Vers le bas elle suit le doigt ; vers le haut, ou si rien ne permet de la fermer, elle résiste
      paintSheet(sheet, offset < 0 ? -rubberband(-offset, height) : closable ? offset : rubberband(offset, height), height)
    },
    end(_vx, vy) {
      releaseSheet(sheet, vy)
    },
    abandon() {
      if (held !== null) releaseSheet(sheet, 0)
    }
  })
}

function releaseSheet(sheet: Sheet, vy: number) {
  const { modal, backdrop } = sheet
  const height = modal.offsetHeight
  const y = positions.get(modal) ?? 0
  const closer = closerOf(modal)
  // La destination se décide là où le geste allait : la feuille part si son élan l'emmène au-delà de la moitié
  const leave = !!closer && y + project(vy) > height / 2
  if (reduced()) {
    restSheet(sheet)
    if (leave) closer!.click()
    return
  }
  if (!leave) {
    // Retour : un léger rebond seulement si elle a été relancée d'un geste
    const back = animateSpring({ from: y, to: 0, velocity: vy, damping: Math.abs(vy) > 250 ? 0.82 : 1, response: 0.36, onUpdate: (v) => paintSheet(sheet, v, height), onRest: () => restSheet(sheet) })
    return void springs.set(modal, back)
  }
  haptic('tick')
  const handle = animateSpring({
    from: y,
    to: height + 48,
    velocity: vy,
    damping: 1,
    response: 0.32,
    onUpdate: (v) => {
      paintSheet(sheet, v, height)
      if (v < height) return
      // Hors de l'écran : on ferme pour de bon, par le bouton de la fenêtre. Sa sortie est déjà
      // jouée : celle de la feuille de style ne doit pas la ramener pour la refaire.
      handle.stop()
      springs.delete(modal)
      modal.style.animation = 'none'
      closer!.click()
      // L'application a refusé de fermer (saisie en cours…) : la feuille revient par son entrée habituelle
      setTimeout(() => {
        if (modal.isConnected && !backdrop.classList.contains('closing') && !springs.has(modal)) restSheet(sheet)
      }, 320)
    }
  })
  springs.set(modal, handle)
}

// ---------- Tiroir du menu : on le repousse vers la gauche ----------

interface Drawer {
  drawer: HTMLElement
  scrim: HTMLElement | null
}

function drawerFrom(target: Element): Drawer | null {
  const drawer = target.closest<HTMLElement>('.glass-sb, .sidebar')
  const host = drawer?.closest<HTMLElement>('.nav-open')
  if (!drawer || !host) return null
  return { drawer, scrim: host.querySelector<HTMLElement>('.scrim') }
}

function paintDrawer({ drawer, scrim }: Drawer, x: number, width: number) {
  // Le bord de l'écran est une vraie limite : le tiroir ne va pas plus à droite
  const shown = Math.min(0, x)
  positions.set(drawer, shown)
  drawer.style.transform = `translate3d(${shown.toFixed(2)}px, 0, 0)`
  if (scrim) scrim.style.opacity = clamp(1 + shown / Math.max(1, width), 0, 1).toFixed(3)
}

function restDrawer({ drawer, scrim }: Drawer) {
  springs.delete(drawer)
  positions.delete(drawer)
  drawer.style.transform = ''
  drawer.style.transition = ''
  drawer.style.willChange = ''
  if (scrim) {
    scrim.style.opacity = ''
    scrim.style.transition = ''
  }
}

function releaseDrawer(d: Drawer, vx: number) {
  const { drawer, scrim } = d
  const width = drawer.offsetWidth
  const x = positions.get(drawer) ?? 0
  const leave = !!scrim && x + project(vx) < -width / 2
  if (reduced()) {
    restDrawer(d)
    if (leave) scrim!.click()
    return
  }
  if (!leave) return void springs.set(drawer, animateSpring({ from: x, to: 0, velocity: vx, damping: 1, response: 0.34, onUpdate: (v) => paintDrawer(d, v, width), onRest: () => restDrawer(d) }))
  haptic('tick')
  const handle = animateSpring({
    from: x,
    to: -(width + 32),
    velocity: vx,
    damping: 1,
    response: 0.3,
    onUpdate: (v) => {
      paintDrawer(d, v, width)
      if (v > -width) return
      handle.stop()
      springs.delete(drawer)
      // Le voile ferme le menu, comme un appui à côté ; le tiroir est déjà hors de l'écran. Ce qui
      // a été posé au doigt n'est retiré qu'une fois le menu réellement fermé : rien ne réapparaît.
      scrim!.click()
      const until = performance.now() + 400
      const settle = () => {
        if (springs.has(drawer)) return
        if (!drawer.closest('.nav-open') || performance.now() > until) return restDrawer(d)
        requestAnimationFrame(settle)
      }
      settle()
    }
  })
  springs.set(drawer, handle)
}

function dragDrawer(down: PointerEvent, d: Drawer) {
  const { drawer, scrim } = d
  const held = grab(drawer)
  let origin = 0
  let width = 0
  track(down, drawer, {
    claim(dx, dy) {
      // Vertical : c'est le menu qui défile
      if (Math.abs(dx) <= Math.abs(dy) * 1.2) return false
      origin = held ?? liveTranslate(drawer).x
      // Ouvert en entier, il ne va pas plus à droite : rien à suivre
      if (dx > 0 && origin >= 0) return false
      width = drawer.offsetWidth
      drawer.style.transition = 'none'
      drawer.style.willChange = 'transform'
      if (scrim) {
        cancelAnimations(scrim)
        scrim.style.transition = 'none'
      }
      paintDrawer(d, origin, width)
      return true
    },
    move(dx) {
      paintDrawer(d, origin + dx, width)
    },
    end(vx) {
      releaseDrawer(d, vx)
    },
    abandon() {
      if (held !== null) releaseDrawer(d, 0)
    }
  })
}

// ---------- Notifications : on les chasse d'un geste ----------

function paintToast(toast: HTMLElement, x: number, y: number, reach: number) {
  positions.set(toast, x || y)
  toast.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`
  toast.style.opacity = (1 - clamp(Math.abs(x || y) / Math.max(1, reach), 0, 1) * 0.8).toFixed(3)
}

function restToast(toast: HTMLElement) {
  springs.delete(toast)
  positions.delete(toast)
  toast.style.transform = ''
  toast.style.opacity = ''
  toast.style.transition = ''
  toast.style.willChange = ''
}

/** Axe du geste en cours sur chaque notification (elle se chasse de côté ou vers le bas). */
const toastAxis = new WeakMap<HTMLElement, boolean>()

function dragToast(down: PointerEvent, toast: HTMLElement) {
  const held = grab(toast)
  let horizontal = toastAxis.get(toast) ?? true
  let origin = 0
  let width = toast.offsetWidth
  let height = toast.offsetHeight
  const paint = (v: number) => (horizontal ? paintToast(toast, v, 0, width * 0.8) : paintToast(toast, 0, v >= 0 ? v : -rubberband(-v, height * 3), height * 1.6))
  const release = (v: number) => {
    const at = positions.get(toast) ?? 0
    const landing = at + project(v)
    // De côté dans les deux sens, ou vers le bas (là d'où elle vient) ; jamais vers le haut
    const leave = horizontal ? Math.abs(landing) > width * 0.45 : landing > height * 0.6
    const dismiss = () => {
      toast.style.visibility = 'hidden'
      toast.click()
    }
    if (reduced()) return leave ? dismiss() : restToast(toast)
    if (!leave) return void springs.set(toast, animateSpring({ from: at, to: 0, velocity: v, damping: Math.abs(v) > 250 ? 0.82 : 1, response: 0.32, onUpdate: paint, onRest: () => restToast(toast) }))
    haptic('tick')
    const to = horizontal ? Math.sign(landing || 1) * (width + 48) : height + 72
    const limit = horizontal ? width : height
    const handle = animateSpring({
      from: at,
      to,
      velocity: v,
      damping: 1,
      response: 0.3,
      onUpdate: (p) => {
        paint(p)
        if (Math.abs(p) < limit) return
        handle.stop()
        springs.delete(toast)
        dismiss()
      }
    })
    springs.set(toast, handle)
  }
  track(down, toast, {
    claim(dx, dy) {
      // Reprise en vol : elle garde l'axe sur lequel elle bougeait
      if (held === null) horizontal = Math.abs(dx) >= Math.abs(dy)
      toastAxis.set(toast, horizontal)
      const live = liveTranslate(toast)
      origin = held ?? (horizontal ? live.x : live.y)
      width = toast.offsetWidth
      height = toast.offsetHeight
      cancelAnimations(toast)
      toast.style.transition = 'none'
      toast.style.willChange = 'transform, opacity'
      paint(origin)
      return true
    },
    move(dx, dy) {
      paint(origin + (horizontal ? dx : dy))
    },
    end(vx, vy) {
      release(horizontal ? vx : vy)
    },
    abandon() {
      // Touchée en vol puis relâchée sans glisser : elle reprend là où elle allait
      if (held !== null) release(0)
    }
  })
}

// ---------- Mise en route ----------

const buzzed = new WeakSet<Element>()

function onDown(e: PointerEvent) {
  if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return
  const target = e.target as Element | null
  if (!target || typeof target.closest !== 'function') return
  const toast = target.closest<HTMLElement>('.toast')
  if (toast) return toast.classList.contains('leaving') ? undefined : dragToast(e, toast)
  if (target.closest('.modal-head')) {
    const sheet = sheetFrom(target)
    if (sheet) return dragSheet(e, sheet)
  }
  if (drawerMq?.matches) {
    const drawer = drawerFrom(target)
    if (drawer) return dragDrawer(e, drawer)
  }
}

/** Une erreur se sent aussi dans la main, à l'image même où la notification apparaît. */
function onAnimationStart(e: AnimationEvent) {
  const t = e.target as Element | null
  if (!t?.classList?.contains('toast-error') || t.classList.contains('leaving') || buzzed.has(t)) return
  buzzed.add(t)
  haptic('error')
}

/**
 * Matières translucides (barres) : partout où l'on pointe à la souris ; au doigt, seulement sur les
 * appareils qui les tiennent sans saccade (iPhone, iPad, téléphones récents bien dotés). Ailleurs
 * les barres restent pleines : la fluidité du défilement passe avant l'effet.
 */
export function canBlur(nav: { userAgent: string; maxTouchPoints?: number; deviceMemory?: number; hardwareConcurrency?: number }, coarse: boolean): boolean {
  if (!coarse) return true
  if (/iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1)) return true
  return (nav.deviceMemory ?? 0) >= 8 && (nav.hardwareConcurrency ?? 0) >= 8
}

let started = false

/** Branche les gestes fluides (appelé par initTouch, une seule fois). */
export function initFluid() {
  if (started || typeof document === 'undefined') return
  started = true
  const coarse = media('(hover: none), (pointer: coarse)')
  const apply = () => document.documentElement.classList.toggle('materials', canBlur(navigator, !!coarse?.matches))
  apply()
  coarse?.addEventListener?.('change', apply)
  if (typeof PointerEvent === 'undefined') return
  document.addEventListener('pointerdown', onDown, { passive: true })
  document.addEventListener('animationstart', onAnimationStart, true)
}
