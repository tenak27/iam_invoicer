// Choix de la langue de l'interface (base commune des applications IAM : source iam-erp/tools/socle,
// recopiée par sync.mjs ; ne pas modifier ici). Liste native : lisible, accessible au clavier et au
// lecteur d'écran, et elle reprend le style des champs de l'application. Le changement recharge la page.
import { LANGUES, langue, setLangue, type Langue } from './langue'

export function LangueChoix({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <label className={className} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      {!compact && <span>Langue</span>}
      <select
        aria-label="Langue"
        value={langue()}
        onChange={(e) => setLangue(e.target.value as Langue)}
        style={{ minWidth: 120 }}
      >
        {LANGUES.map((l) => (
          <option key={l.code} value={l.code} translate="no">
            {l.nom}
          </option>
        ))}
      </select>
    </label>
  )
}
