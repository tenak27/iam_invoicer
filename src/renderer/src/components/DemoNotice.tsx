// Bandeau des sociétés de démonstration. Mêmes styles que les autres applications IAM (socle/socle.css).
//   - Version de démonstration du site (/t/demonstration/) : partagée par les visiteurs et remise à neuf
//     toutes les 3 heures (server/demo.ts).
//   - Espace de revue des boutiques d'applications (/t/revue, server/review.ts) : ouvert par identifiant et
//     mot de passe, souvent depuis l'application installée, et remis à neuf chaque nuit. Replié d'abord
//     (pastille « Démo ») pour ne jamais couvrir l'écran de connexion d'un téléphone.
import { useState } from 'react'
import { httpSession } from '../bridge'

const SLUG = 'demonstration'
const REVIEW = 'revue'
const FOLDED = 'iam.demo.folded'

function read(k: string): string | null {
  try {
    return sessionStorage.getItem(k)
  } catch {
    return null
  }
}

/** Société de démonstration ouverte : par l'adresse de la page (navigateur) ou du serveur (application installée). */
function demoSpace(): typeof SLUG | typeof REVIEW | null {
  if (typeof location === 'undefined') return null
  if (location.pathname.startsWith(`/t/${SLUG}/`)) return SLUG
  if (location.pathname.startsWith(`/t/${REVIEW}/`)) return REVIEW
  let server = ''
  try {
    server = httpSession()?.server() ?? ''
  } catch {
    /* application de bureau : pas d'adresse */
  }
  return new RegExp(`/t/${REVIEW}$`).test(server) ? REVIEW : null
}

export function DemoNotice() {
  const space = demoSpace()
  const [folded, setFolded] = useState(() => (space === REVIEW ? read(FOLDED) !== '0' : read(FOLDED) === '1'))
  if (!space) return null
  const fold = (v: boolean) => {
    try {
      sessionStorage.setItem(FOLDED, v ? '1' : '0')
    } catch {
      /* stockage indisponible */
    }
    setFolded(v)
  }
  const leave = (to: string) => {
    try {
      localStorage.removeItem(`t:${SLUG}:iam.token`)
    } catch {
      /* stockage indisponible */
    }
    location.href = to
  }
  const review = space === REVIEW
  return (
    <div className="socle-stack">
      {folded ? (
        <button type="button" className="socle-demo-pill" onClick={() => fold(false)} aria-label={review ? 'Espace de revue : afficher les détails' : 'Version de démonstration : afficher les détails'}>
          <span className="socle-update-dot" aria-hidden="true" />
          Démo
        </button>
      ) : (
        <div className="socle-card socle-demo" role="status">
          <div className="socle-update-head">
            <span className="socle-update-dot" aria-hidden="true" />
            <b>{review ? 'Espace de revue' : 'Version de démonstration'}</b>
            <button type="button" className="socle-demo-fold" onClick={() => fold(true)} aria-label="Réduire">×</button>
          </div>
          {review ? (
            <p>Société fictive réservée à l’examen de l’application, remise à neuf chaque nuit : aucun e-mail ni SMS n’en part.</p>
          ) : (
            <>
              <p>Société fictive, partagée avec les autres visiteurs et remise à neuf toutes les 3 heures : aucun e-mail ni SMS n’en part. Pour vos vraies factures, créez votre compte.</p>
              <div className="socle-update-actions">
                <button type="button" className="socle-btn" onClick={() => leave('/')}>Quitter</button>
                <button type="button" className="socle-btn socle-btn-primary" onClick={() => leave('/#inscription')}>Créer mon vrai compte</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
