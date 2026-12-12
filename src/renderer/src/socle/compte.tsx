// Suppression du compte (base commune des applications IAM : source iam-erp/tools/socle ; ne pas
// modifier ici). Google Play exige, pour une application qui crée des comptes, un chemin depuis
// l'application vers la demande de suppression. La démarche (e-mail, téléphone, délai, données que la
// loi oblige à conserver) est décrite sur la page commune /legal/suppression-compte.html du site de
// l'application (tools/site/legal) : ce panneau l'ouvre dans le navigateur, sans rien effacer lui-même.
//   <SuppressionCompte site="btp.iamtechnology.store" open={openExternal} />

export function SuppressionCompte(props: {
  /** Domaine du site de l'application (sans https://). */
  site: string
  /** Ouvre une adresse hors de l'application (navigateur du système). */
  open: (url: string) => unknown
  className?: string
  buttonClass?: string
}) {
  const url = `https://${props.site}/legal/suppression-compte.html`
  return (
    <section className={props.className ?? 'card form-card'}>
      <h2>Supprimer mon compte</h2>
      <p className="muted">Vous pouvez demander la suppression de votre compte et des données associées. La page qui s’ouvre explique la démarche, le délai et les données que la loi oblige à conserver.</p>
      <div>
        <a
          className={props.buttonClass ?? 'btn'}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            e.preventDefault()
            void props.open(url)
          }}
        >
          Demander la suppression du compte
        </a>
      </div>
    </section>
  )
}
