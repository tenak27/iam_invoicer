// Page de connexion « vitrine », commune aux logiciels IAM : à gauche, des diapositives qui montrent le
// logiciel (vraies captures, ou une scène animée) ; à droite, le formulaire de l'application, inchangé.
//
//   <VitrineConnexion nom="IAM BTP" logo="./logo.svg" slogan="Chantiers et parc de machines"
//     couleurs={['#072a4b', '#0f4c86', '#e2a81f']} diapos={DIAPOS}>
//     <div className="auth-card">…</div>
//   </VitrineConnexion>
//
// Les diapositives défilent seules (6,5 s), s'arrêtent au survol, au clavier ou avec le bouton pause, et
// se changent d'un glissement du doigt ou avec les flèches. La capture s'incline doucement vers le
// pointeur. Avec « réduire les animations », il ne reste que des fondus. Sur téléphone, le panneau
// devient un bandeau au-dessus du formulaire, sans la capture.
// Les textes sont écrits en français ; le moteur de langue (langue.ts) les traduit à l'affichage avec
// le dictionnaire de l'application.

import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { LangueChoix } from './langue-choix'
import './vitrine.css'

export interface Diapo {
  /** Titre court, une promesse concrète. */
  titre: string
  /** Une ou deux phrases. */
  texte: string
  /** Capture du logiciel (./connexion/….webp), affichée dans une fenêtre. */
  image?: string
  /** Ou une scène animée à la place de la capture. */
  visuel?: ReactNode
  /** Deux ou trois pastilles posées sur la capture. */
  puces?: string[]
}

const DUREE = 6500

const reduit = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const pointeurFin = () => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches

export function VitrineConnexion({
  nom,
  logo,
  slogan,
  couleurs,
  diapos,
  pied = 'IAM Technology · Ouagadougou',
  langue = true,
  className,
  children
}: {
  nom: string
  logo: string
  slogan: string
  /** Fond du panneau : deux couleurs du dégradé, puis une couleur d'accent (lueurs). */
  couleurs: [string, string, string]
  diapos: Diapo[]
  pied?: ReactNode
  /** Choix de la langue en bas du formulaire (false si l'écran l'affiche déjà). */
  langue?: boolean
  className?: string
  children: ReactNode
}) {
  const n = diapos.length
  const [i, setI] = useState(0)
  const [sens, setSens] = useState<1 | -1>(1)
  const [pause, setPause] = useState(false)
  const [survol, setSurvol] = useState(false)
  const ecoule = useRef(0)
  const barre = useRef<HTMLSpanElement | null>(null)
  const scene = useRef<HTMLDivElement | null>(null)
  const depart = useRef<{ x: number; y: number } | null>(null)

  const aller = useCallback(
    (k: number, s?: 1 | -1) => {
      ecoule.current = 0
      setSens(s ?? (k >= i ? 1 : -1))
      setI(((k % n) + n) % n)
    },
    [i, n]
  )

  // Défilement : le temps ne compte que si rien ne retient la diapositive (survol, pause, onglet caché)
  const arret = pause || survol || n < 2
  useEffect(() => {
    let last = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const dt = now - last
      last = now
      if (!arret && !document.hidden) ecoule.current += dt
      barre.current?.style.setProperty('--vc-p', String(Math.min(1, ecoule.current / DUREE)))
      if (ecoule.current >= DUREE) return aller(i + 1, 1)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [i, arret, aller])

  // Les images suivantes se chargent pendant que la première s'affiche
  useEffect(() => {
    const t = setTimeout(() => diapos.forEach((d) => { if (d.image) new Image().src = d.image }), 1200)
    return () => clearTimeout(t)
  }, [diapos])

  // Inclinaison de la capture vers le pointeur (souris seulement)
  const incliner = (e: PointerEvent<HTMLElement>) => {
    const el = scene.current
    if (!el || e.pointerType !== 'mouse' || reduit() || !pointeurFin()) return
    const r = el.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width - 0.5
    const y = (e.clientY - r.top) / r.height - 0.5
    el.style.setProperty('--vc-ry', `${(x * 7).toFixed(2)}deg`)
    el.style.setProperty('--vc-rx', `${(-y * 5).toFixed(2)}deg`)
  }
  const redresser = () => {
    scene.current?.style.setProperty('--vc-ry', '0deg')
    scene.current?.style.setProperty('--vc-rx', '0deg')
  }

  // Glissement du doigt : diapositive suivante ou précédente
  const poser = (e: PointerEvent<HTMLElement>) => { if (e.pointerType !== 'mouse') depart.current = { x: e.clientX, y: e.clientY } }
  const lever = (e: PointerEvent<HTMLElement>) => {
    const d = depart.current
    depart.current = null
    if (!d) return
    const dx = e.clientX - d.x
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(e.clientY - d.y) * 1.4) aller(i + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1)
  }
  const clavier = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); aller(i + 1, 1) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); aller(i - 1, -1) }
  }

  const style = { '--vc-1': couleurs[0], '--vc-2': couleurs[1], '--vc-3': couleurs[2], '--vc-sens': sens } as CSSProperties

  return (
    <div className={`vc${className ? ` ${className}` : ''}`} style={style}>
      <aside
        className="vc-side"
        aria-roledescription="carrousel"
        aria-label={`Présentation de ${nom}`}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') setSurvol(true) }}
        onPointerLeave={() => { setSurvol(false); redresser() }}
        onPointerMove={incliner}
        onPointerDown={poser}
        onPointerUp={lever}
        onPointerCancel={() => { depart.current = null }}
        onFocus={() => setSurvol(true)}
        onBlur={() => setSurvol(false)}
        onKeyDown={clavier}
      >
        <div className="vc-fond" aria-hidden="true">
          <i className="vc-o1" />
          <i className="vc-o2" />
          <i className="vc-o3" />
          <span className="vc-grille" />
          <span className="vc-reflet" />
        </div>

        <header className="vc-marque">
          <span className="vc-logo"><img src={logo} alt="" width={30} height={30} /></span>
          <span>
            <b translate="no">{nom}</b>
            <small>{slogan}</small>
          </span>
        </header>

        <div className="vc-scene" ref={scene} aria-live={arret ? 'polite' : 'off'}>
          {diapos.map((d, k) => (
            <article
              key={k}
              className="vc-slide"
              data-on={k === i}
              aria-hidden={k !== i}
              inert={k !== i}
              role="group"
              aria-roledescription="diapositive"
              aria-label={`Diapositive ${k + 1} sur ${n}`}
            >
              <div className="vc-texte">
                <span className="vc-num">{String(k + 1).padStart(2, '0')} <i /> {String(n).padStart(2, '0')}</span>
                <h2>{d.titre}</h2>
                <p>{d.texte}</p>
              </div>
              <figure className="vc-capture">
                <div className="vc-fenetre">
                  <div className="vc-fenetre-barre" aria-hidden="true"><i /><i /><i /></div>
                  {d.visuel ?? (d.image ? <img src={d.image} alt="" decoding="async" loading={k === 0 ? 'eager' : 'lazy'} draggable={false} /> : null)}
                </div>
                {d.puces?.map((p, j) => (
                  <span key={p} className={`vc-puce vc-p${j}`}>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
                    {p}
                  </span>
                ))}
              </figure>
            </article>
          ))}
        </div>

        {n > 1 && (
          <footer className="vc-commandes">
            <div className="vc-barres">
              {diapos.map((d, k) => (
                <button
                  key={k}
                  type="button"
                  className="vc-barre"
                  aria-label={`Diapositive ${k + 1} sur ${n} : ${d.titre}`}
                  aria-current={k === i ? 'true' : undefined}
                  onClick={() => aller(k)}
                >
                  <span className="vc-piste">
                    <span ref={k === i ? barre : undefined} className="vc-plein" style={k < i ? ({ '--vc-p': 1 } as CSSProperties) : k > i ? ({ '--vc-p': 0 } as CSSProperties) : undefined} />
                  </span>
                </button>
              ))}
            </div>
            <button type="button" className="vc-pause" onClick={() => setPause(!pause)} aria-label={pause ? 'Reprendre le défilement' : 'Mettre en pause'} title={pause ? 'Reprendre le défilement' : 'Mettre en pause'}>
              {pause ? (
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7-4.5z" /></svg>
              ) : (
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9M11 3.5v9" /></svg>
              )}
            </button>
          </footer>
        )}
      </aside>

      <main className="vc-main">
        <div className="vc-contenu">{children}</div>
        <footer className="vc-pied">
          <span>{pied}</span>
          {langue && <LangueChoix compact className="langue-auth" />}
        </footer>
      </main>
    </div>
  )
}
