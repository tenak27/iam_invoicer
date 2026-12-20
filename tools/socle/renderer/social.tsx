// Boutons « Continuer avec Google, Facebook ou Microsoft » (base commune : source iam-erp/tools/socle,
// recopiée par sync.mjs ; ne pas modifier ici). Rien ne s'affiche tant qu'aucun fournisseur n'est activé
// sur le serveur (clés dans son environnement, voir server/social.ts), ni dans les applications installées
// (Google refuse les fenêtres intégrées) : seulement dans le navigateur, sur l'adresse du serveur.
// Au retour du fournisseur, le code à usage unique (?social=…) est échangé contre une session, remise à
// l'application par onToken.

import { useEffect, useState, type ReactElement } from 'react'
import './social.css'

type Provider = 'google' | 'facebook' | 'microsoft'
const LABELS: Record<Provider, string> = { google: 'Continuer avec Google', facebook: 'Continuer avec Facebook', microsoft: 'Continuer avec Hotmail ou Outlook' }

const ICONS: Record<Provider, ReactElement> = {
  google: (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  ),
  facebook: (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path fill="#1877F2" d="M24 12a12 12 0 1 0-13.9 11.9v-8.4H7.1V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12z" />
      <path fill="#fff" d="M16.7 15.5l.5-3.5h-3.4V9.8c0-1 .5-1.9 2-1.9h1.5v-3s-1.4-.2-2.7-.2c-2.7 0-4.5 1.7-4.5 4.7V12h-3v3.5h3v8.4a12 12 0 0 0 3.7 0v-8.4h2.9z" />
    </svg>
  ),
  microsoft: (
    <svg viewBox="0 0 23 23" width="18" height="18" aria-hidden="true">
      <path fill="#F35325" d="M1 1h10v10H1z" />
      <path fill="#81BC06" d="M12 1h10v10H12z" />
      <path fill="#05A6F0" d="M1 12h10v10H1z" />
      <path fill="#FFBA08" d="M12 12h10v10H12z" />
    </svg>
  )
}

/** Code de retour déjà traité (une seule fois, même si la page de connexion est montée deux fois). */
let handled = false

/** Interface servie par le serveur lui-même (navigateur) : la connexion externe y est possible. */
function onServer(server: () => string): boolean {
  if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return false
  const s = server()
  return s === '' || s === location.origin
}

export function SocialLogin(props: { server: () => string; onToken: (token: string) => void | Promise<void>; signup?: boolean }) {
  const [providers, setProviders] = useState<Provider[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const web = onServer(props.server)
  const base = web ? props.server() : ''

  useEffect(() => {
    if (!web) return
    const q = new URLSearchParams(location.search)
    const code = q.get('social')
    const err = q.get('social_error')
    if (code || err) {
      q.delete('social')
      q.delete('social_error')
      history.replaceState(history.state, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash)
    }
    if (err) setError(err)
    if (code && !handled) {
      handled = true
      setBusy(true)
      fetch(`${base}/api/socle/social/echange`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })
        .then((r) => r.json())
        .then(async (j) => {
          if (!j?.ok) throw new Error(j?.error || 'Connexion impossible : recommencez.')
          await props.onToken(String(j.data.token))
        })
        .catch((e) => setError(e instanceof Error ? e.message : String(e)))
        .finally(() => setBusy(false))
    }
    fetch(`${base}/api/socle/social`)
      .then((r) => r.json())
      .then((j) => setProviders(Array.isArray(j?.data?.providers) ? j.data.providers : []))
      .catch(() => setProviders([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!web || (!providers.length && !error && !busy)) return null
  const back = encodeURIComponent(location.pathname + location.hash)
  return (
    <div className="socle-social">
      {providers.length > 0 && <div className="socle-social-or"><span>{props.signup ? 'ou inscrivez-vous avec' : 'ou'}</span></div>}
      {busy && <p className="muted small">Connexion en cours…</p>}
      {error && <p className="error-box" role="alert">{error}</p>}
      {providers.map((p) => (
        <a key={p} className={`socle-social-btn socle-social-${p}`} href={`${base}/api/socle/social/${p}/start?back=${back}`} aria-disabled={busy || undefined}>
          {ICONS[p]}
          <span>{LABELS[p]}</span>
        </a>
      ))}
    </div>
  )
}
