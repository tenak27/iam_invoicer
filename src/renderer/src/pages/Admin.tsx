import { useEffect, useState } from 'react'
import { formatDate } from '@shared/format'
import { ROLE_HINTS, ROLE_LABELS, PERMISSIONS, type Role } from '@shared/domain'
import { api, run, unwrap, useQuery } from '../api'
import { biometricSupported, enablePasskey } from '../biometric'
import { confirmDialog, Empty, ErrorBox, Field, Loading, Modal, notify, PageHeader, passwordDialog, RowActions, Tabs, useForm } from '../components/ui'
import { ArrowCounterClockwise, ArrowsClockwise, CloudArrowDown, CloudCheck, CloudSlash, Database, PencilSimple, Prohibit, Trash, UsersThree, UserCheck, ShieldCheck, CashRegister, Stamp } from '@phosphor-icons/react'
import { SignaturePad } from '../components/SignaturePad'
import { StampStudio } from '../components/StampStudio'
import { Signatories } from '../components/Signatories'
import { StampLayoutEditor } from '../components/StampLayoutEditor'
import { parseStampLayout } from '@shared/stampLayout'
import type { Signatory } from '@shared/signatories'
import { UserAvatar } from '../components/Topbar'
import { DbConfigForm } from './Auth'
import { CountryField, FiscalFields, ImagePicker } from '../components/CompanyFields'
import { TaxSettings } from '../components/TaxSettings'
import { TemplateGallery } from '../components/TemplateGallery'
import { EnterpriseCard } from '../components/EnterpriseCard'
import { KpiStrip } from '../components/KpiStrip'
import { useSession } from '../session'
import { httpSession } from '../bridge'
import { IntegrationsPanel } from '../socle/integrations'
import { RecoveryContacts } from '../socle/recovery'
import { SuppressionCompte } from '../socle/compte'

const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Tableau de bord', sales: 'Ventes', purchases: 'Achats', stock: 'Stock', payments: 'Paiements', clients: 'Clients',
  suppliers: 'Fournisseurs', products: 'Articles', reports: 'Rapports', cash: 'Caisse', accounting: 'Comptabilité',
  messages: 'Communications', hr: 'RH et paie', crm: 'CRM', projects: 'Projets', assets: 'Immobilisations', budget: 'Budgets et trésorerie',
  expenses: 'Dépenses', requests: 'Expressions de besoin', approvals: 'Approbations', finance: 'Validation financière',
  settings: 'Paramètres', users: 'Utilisateurs', licensing: 'Émission de licences'
}

const DATA_TEXT: Record<DataMode, string> = {
  local: 'sur ce poste',
  server: 'serveur PostgreSQL du réseau local',
  remote: 'serveur en ligne'
}

type SettingsTab = 'societe' | 'taxes' | 'documents' | 'boutique' | 'mail' | 'sms' | 'secef' | 'donnees' | 'integrations'

/** Réglages d'envoi des fournisseurs de messagerie courants (préremplissage du serveur SMTP). */
const MAIL_PROVIDERS: { name: string; host: string; port: number; secure: boolean; hint?: string }[] = [
  { name: 'Gmail', host: 'smtp.gmail.com', port: 587, secure: false, hint: 'Gmail : identifiant = votre adresse ; mot de passe = un « mot de passe d’application » créé dans votre compte Google (validation en deux étapes activée), pas votre mot de passe habituel.' },
  { name: 'Outlook / Microsoft 365', host: 'smtp.office365.com', port: 587, secure: false, hint: 'Microsoft 365 : l’envoi SMTP authentifié doit être autorisé pour la boîte par votre administrateur.' },
  { name: 'Hostinger', host: 'smtp.hostinger.com', port: 465, secure: true, hint: 'Hostinger : identifiant = l’adresse complète de la boîte créée dans votre espace Hostinger.' },
  { name: 'OVH', host: 'ssl0.ovh.net', port: 465, secure: true },
  { name: 'Zoho', host: 'smtp.zoho.com', port: 465, secure: true },
  { name: 'Yahoo', host: 'smtp.mail.yahoo.com', port: 465, secure: true, hint: 'Yahoo : utilisez un mot de passe d’application.' }
]

const DOC_COLORS = ['#1d6fd6', '#0b4f8a', '#178a55', '#7367f0', '#c2410c', '#be123c', '#33303f']

export function CompanySettingsPage() {
  const { refreshCompany, dbMode, serverUrl, user } = useSession()
  const desktop = window.erp.kind === 'desktop'
  // API et webhooks : servis par le serveur web, pour l'administrateur (navigateur, iOS, Android)
  const http = httpSession()
  const integrations = !!http && user.role === 'admin'
  const { data, error, loading, reload } = useQuery<any>('settings.get')
  const { data: secrets, reload: reloadSecrets } = useQuery<any>('settings.secrets')
  const f = useForm<any>({})
  const [tab, setTab] = useState<SettingsTab>('societe')
  const [showDb, setShowDb] = useState(false)
  const [smtpPassword, setSmtpPassword] = useState('')
  const [mailTo, setMailTo] = useState('')
  const [mailCheck, setMailCheck] = useState<{ ok: boolean; text: string } | null>(null)
  const [mailBusy, setMailBusy] = useState('')
  const [smsSecret, setSmsSecret] = useState('')
  const [secefToken, setSecefToken] = useState('')
  const [stampStudio, setStampStudio] = useState(false)
  useEffect(() => {
    if (data) f.setValues({ ...data, default_tva: String(data.default_tva), payment_terms: String(data.payment_terms), smtp_port: String(data.smtp_port) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])
  if (error) return <ErrorBox error={error} onRetry={reload} />
  if ((loading && !data) || (!f.values.name && f.values.name !== '')) return <Loading />
  const v = f.values
  // Signatures enregistrées ; une installation antérieure n'avait qu'une signature (trois réglages) : on la reprend
  const signers: Signatory[] = v.signatories?.length
    ? v.signatories
    : v.signature_image || v.signatory_name
      ? [{ id: 'principale', name: v.signatory_name ?? '', title: v.signatory_title ?? '', image: v.signature_image ?? '', default: true }]
      : []
  const setSigners = (list: Signatory[]) => {
    const main = list.find((s) => s.default) ?? list[0]
    f.setValues((cur: any) => ({ ...cur, signatories: list, signature_image: main?.image ?? '', signatory_name: main?.name ?? '', signatory_title: main?.title ?? '' }))
  }
  const save = async () => {
    const r = await run(async () => {
      await api('settings.save', { ...v, doc_margin_top: Number(v.doc_margin_top) || 14, doc_margin_side: Number(v.doc_margin_side) || 14, doc_margin_bottom: Number(v.doc_margin_bottom) || 22, default_tva: Number(String(v.default_tva).replace(',', '.')), payment_terms: Number(v.payment_terms), smtp_port: Number(v.smtp_port) || 587 })
      const sec: any = {}
      if (smtpPassword) sec.smtp_password = smtpPassword
      if (smsSecret) sec.sms_secret = smsSecret
      if (secefToken) sec.secef_token = secefToken
      if (Object.keys(sec).length) await api('settings.saveSecrets', sec)
      return true
    }, 'Paramètres enregistrés.')
    if (r) {
      setMailCheck(null)
      setSmtpPassword('')
      setSmsSecret('')
      setSecefToken('')
      reloadSecrets()
      refreshCompany()
    }
  }
  const pick = async (key: string) => {
    const img = await run(() => unwrap(window.erp.pickImage()))
    if (img) f.set(key, img)
  }
  const test = async (channel: 'email' | 'sms') => {
    const to = channel === 'email' ? mailTo.trim() || v.smtp_from_email || v.smtp_user || v.email : v.phone
    if (!to) return notify(channel === 'email' ? "Indiquez l'adresse qui doit recevoir l'essai." : "Renseignez d'abord le téléphone de la société (onglet Société).", 'error')
    setMailBusy('test')
    await save()
    await run(() => api('messages.test', { channel, to }), channel === 'email' ? `E-mail d'essai envoyé à ${to}. Vérifiez aussi le dossier des indésirables.` : `SMS d'essai envoyé au ${to}.`)
    setMailBusy('')
  }
  // Le port décide du chiffrement : 465 = SSL dès la connexion, 587 = STARTTLS
  const setPort = (raw: string) => {
    const port = raw.replace(/\D/g, '').slice(0, 5)
    f.setValues({ ...v, smtp_port: port, smtp_secure: port === '465' ? true : port === '587' || port === '25' || port === '2525' ? false : v.smtp_secure })
  }
  /** Contrôle la connexion avec les valeurs affichées, sans rien enregistrer ni envoyer. */
  const verifyMail = async () => {
    setMailBusy('verify')
    setMailCheck(null)
    const r = await window.erp.call('messages.verify', { smtp_host: v.smtp_host, smtp_port: Number(v.smtp_port) || 587, smtp_secure: !!v.smtp_secure, smtp_user: v.smtp_user, smtp_from_email: v.smtp_from_email, smtp_password: smtpPassword || undefined })
    setMailBusy('')
    setMailCheck(r.ok ? { ok: true, text: `Connexion réussie à ${(r.data as any).host}, port ${(r.data as any).port} (${(r.data as any).encryption})${(r.data as any).auth ? ', identifiant accepté' : ''}. Enregistrez, puis envoyez un e-mail d'essai.` } : { ok: false, text: r.error })
  }
  const ImageField = ({ k, label, hint }: { k: string; label: string; hint: string }) => (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="logo-box" onClick={() => pick(k)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && pick(k)}>
        {v[k] ? <img src={v[k]} alt={label} /> : <span className="muted small">{hint}</span>}
      </div>
      {v[k] && <button className="link-btn danger small" onClick={() => f.set(k, '')}>Retirer</button>}
    </div>
  )

  return (
    <div className="page">
      <PageHeader title="Société & paramètres" subtitle="Identité, modèles de documents, messagerie et SMS." actions={<button className="btn btn-primary" onClick={save}>Enregistrer</button>} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'societe', label: 'Société' },
        { value: 'taxes', label: 'Taxes' },
        { value: 'documents', label: 'Documents & signature' },
        { value: 'boutique', label: 'Boutique en ligne' },
        { value: 'mail', label: 'E-mail d’envoi' },
        { value: 'sms', label: 'SMS' },
        { value: 'secef', label: 'Facture certifiée' },
        { value: 'donnees', label: 'Données' },
        ...(integrations ? [{ value: 'integrations' as const, label: 'API et webhooks' }] : [])
      ]} />

      {tab === 'societe' && (
        <div className="tab-panel" key="societe">
          <div className="card">
            <h3>Identité</h3>
            <div className="grid grid-4">
              <div className="span-1"><ImagePicker value={v.logo} onChange={(img) => f.set('logo', img)} label="Logo" /></div>
              <div className="span-3 grid grid-3">
                <Field label="Raison sociale"><input {...f.bind('name')} /></Field>
                <Field label="Forme juridique"><input {...f.bind('legal_form')} /></Field>
                <Field label="Capital social"><input {...f.bind('capital')} placeholder="1 000 000 FCFA" /></Field>
                <Field label="Activité (sous le nom)" span={3}><input {...f.bind('activity')} placeholder="Intégration informatique, réseaux, sécurité électronique…" /></Field>
              </div>
              <Field label="Adresse" span={2}><textarea rows={2} {...f.bind('address')} /></Field>
              <Field label="Ville"><input {...f.bind('city')} /></Field>
              <CountryField f={f} />
              <Field label="Téléphone"><input type="tel" {...f.bind('phone')} /></Field>
              <Field label="Email"><input type="email" {...f.bind('email')} /></Field>
              <Field label="Site web" span={2}><input {...f.bind('website')} /></Field>
            </div>
          </div>
          <div className="card">
            <h3>Mentions légales & banque</h3>
            <div className="grid grid-4">
              <FiscalFields f={f} />
              <Field label="Banque"><input {...f.bind('bank_name')} /></Field>
              <Field label="RIB / IBAN" span={3}><input {...f.bind('bank_account')} /></Field>
            </div>
          </div>
          <div className="card">
            <h3>Règles de gestion</h3>
            <div className="grid grid-4">
              <Field label="Délai de paiement par défaut (jours)"><input inputMode="numeric" {...f.bind('payment_terms')} /></Field>
              <label className="inline check" style={{ alignSelf: 'end' }}>
                <input type="checkbox" checked={!!v.allow_negative_stock} onChange={(e) => f.set('allow_negative_stock', e.target.checked)} /> Autoriser le stock négatif
              </label>
            </div>
          </div>
        </div>
      )}

      {tab === 'documents' && (
        <div className="tab-panel" key="documents">
          <div className="card">
            <h3>Modèle des documents</h3>
            <p className="muted small" style={{ marginTop: -6 }}>Chaque vignette est le rendu réel d'une facture d'exemple : l'aperçu, le PDF et l'impression utilisent exactement ce gabarit.</p>
            <TemplateGallery
              value={v.doc_layout || 'moderne'}
              color={v.doc_color || '#1d6fd6'}
              options={{ doc_margin_top: Number(v.doc_margin_top) || 14, doc_margin_side: Number(v.doc_margin_side) || 14, doc_margin_bottom: Number(v.doc_margin_bottom) || 22, doc_line_numbers: v.doc_line_numbers !== false }}
              onChange={(l) => f.set('doc_layout', l)}
            />
            <div className="grid grid-2">
              <div className="field">
                <span className="field-label">Authenticité</span>
                <label className="inline check">
                  <input type="checkbox" checked={v.doc_show_qr !== false} onChange={(e) => f.set('doc_show_qr', e.target.checked)} /> Imprimer un QR code d'authenticité sur les documents validés
                </label>
                <span className="muted small">Scanné, il ouvre une page qui confirme le numéro, la date, le client et le montant enregistrés. Sur un poste sans serveur en ligne, il contient ces informations.</span>
              </div>
              <div className="field">
                <span className="field-label">Couleur principale</span>
                <div className="swatches" role="radiogroup" aria-label="Couleur des documents">
                  {DOC_COLORS.map((c) => (
                    <button key={c} type="button" role="radio" aria-checked={v.doc_color === c} aria-label={c} className={`swatch ${v.doc_color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => f.set('doc_color', c)} />
                  ))}
                  <input type="color" aria-label="Couleur personnalisée" value={v.doc_color || '#1d6fd6'} onChange={(e) => f.set('doc_color', e.target.value)} />
                </div>
              </div>
              <Field label="Pied de page des documents de vente" span={2}><input {...f.bind('invoice_footer')} /></Field>
              <Field label="Conditions générales (imprimées en bas des documents de vente)" span={2} hint="Pénalités de retard, garantie, réserve de propriété…">
                <textarea rows={4} {...f.bind('doc_terms')} />
              </Field>
            </div>
          </div>
          <div className="card">
            <h3>Mise en page et impression</h3>
            <div className="grid grid-4">
              <Field label="Marge haute (mm)"><input type="number" min={5} max={40} {...f.bind('doc_margin_top')} /></Field>
              <Field label="Marges gauche et droite (mm)"><input type="number" min={5} max={40} {...f.bind('doc_margin_side')} /></Field>
              <Field label="Marge basse (mm)" hint="Contient le pied de page et le numéro de page"><input type="number" min={12} max={40} {...f.bind('doc_margin_bottom')} /></Field>
              <label className="inline check" style={{ alignSelf: 'end' }}>
                <input type="checkbox" checked={v.doc_line_numbers !== false} onChange={(e) => f.set('doc_line_numbers', e.target.checked)} /> Numéroter les lignes (N°)
              </label>
            </div>
            <p className="muted small">Sur chaque page : en-tête du tableau répété, mentions légales et « Page X / Y » en bas. Les lignes, les totaux et les signatures ne sont jamais coupés entre deux pages.</p>
          </div>
          <div className="card">
            <h3>Cachet et signatures de la société</h3>
            <p className="muted small">Le cachet et la signature par défaut sont apposés sur les documents de vente validés et sur les bons de commande. Chaque document peut choisir un autre signataire.</p>
            <div className="stamp-row">
              <div className="stamp-col">
                <ImageField k="stamp" label="Cachet (image à fond transparent)" hint="Importer ou créer le cachet" />
                <div className="row gap wrap">
                  <button type="button" className="btn btn-sm" onClick={() => setStampStudio(true)}><Stamp weight="duotone" /> Créer un cachet</button>
                  <button type="button" className="link-btn small" onClick={() => pick('stamp')}>Importer une image</button>
                </div>
              </div>
              <Signatories value={signers} onChange={setSigners} defaultName={user.full_name} pickImage={() => run(() => unwrap(window.erp.pickImage()))} />
            </div>
            {(v.stamp || signers.length > 0) && (
              <details className="stamp-adjust">
                <summary>Ajuster la taille et la place sur les documents</summary>
                <StampLayoutEditor value={parseStampLayout(v.doc_stamp_layout)} onChange={(l) => f.set('doc_stamp_layout', l)} stamp={v.stamp} signature={(signers.find((s) => s.default) ?? signers[0])?.image} company={v.name} signer={[(signers.find((s) => s.default) ?? signers[0])?.name, (signers.find((s) => s.default) ?? signers[0])?.title].filter(Boolean).join(' — ')} />
              </details>
            )}
            <label className="inline check stamp-apply" style={{ marginTop: 12 }}>
              <input type="checkbox" checked={!!v.doc_show_stamp} onChange={(e) => f.set('doc_show_stamp', e.target.checked)} /> Apposer le cachet et la signature sur les documents de vente validés et les bons de commande
            </label>
          </div>
          <div className="card">
            <h3>Signature électronique des clients</h3>
            <Field label="Adresse publique du serveur" hint={dbMode === 'remote' ? `Laisser vide pour utiliser ${serverUrl}.` : 'Nécessaire pour envoyer des liens de signature (ex. https://facturation.iam.bf).'}>
              <input {...f.bind('public_url')} placeholder="https://facturation.iam.bf" inputMode="url" />
            </Field>
          </div>
        </div>
      )}

      {tab === 'mail' && (
        <div className="tab-panel" key="mail">
          <div className="card">
            <div className="row space-between wrap gap">
              <h3>Adresse d'envoi des e-mails aux clients</h3>
              <span className={`badge ${v.smtp_host && (v.smtp_from_email || v.smtp_user) ? 'badge-valide' : 'pay-partielle'}`}>{v.smtp_host && (v.smtp_from_email || v.smtp_user) ? 'Messagerie configurée' : 'Messagerie à configurer'}</span>
            </div>
            <p className="muted">Devis, factures et relances partent de cette adresse, avec le PDF en pièce jointe. Choisissez votre fournisseur pour préremplir le serveur, saisissez votre adresse et son mot de passe, enregistrez, puis envoyez un e-mail d'essai.</p>
            <div className="mail-providers" role="group" aria-label="Fournisseur de messagerie">
              {MAIL_PROVIDERS.map((p) => (
                <button key={p.name} type="button" className={`btn btn-sm ${v.smtp_host === p.host ? 'btn-tonal' : ''}`} aria-pressed={v.smtp_host === p.host}
                  onClick={() => { setMailCheck(null); f.setValues({ ...v, smtp_host: p.host, smtp_port: String(p.port), smtp_secure: p.secure }) }}>{p.name}</button>
              ))}
            </div>
            {MAIL_PROVIDERS.find((p) => p.host === v.smtp_host)?.hint && <p className="muted small mail-hint">{MAIL_PROVIDERS.find((p) => p.host === v.smtp_host)!.hint}</p>}
            <div className="grid grid-4">
              <Field label="Serveur SMTP" span={2}><input {...f.bind('smtp_host')} placeholder="smtp.gmail.com" autoCapitalize="off" /></Field>
              <Field label="Port" hint="587 ou 465"><input inputMode="numeric" value={v.smtp_port ?? ''} onChange={(e) => setPort(e.target.value)} /></Field>
              <Field label="Chiffrement">
                <select value={String(v.smtp_port) === '465' || (v.smtp_secure && !['587', '25', '2525'].includes(String(v.smtp_port))) ? 'ssl' : 'starttls'}
                  onChange={(e) => f.setValues({ ...v, smtp_secure: e.target.value === 'ssl', smtp_port: e.target.value === 'ssl' ? (String(v.smtp_port) === '587' ? '465' : v.smtp_port) : (String(v.smtp_port) === '465' ? '587' : v.smtp_port) })}>
                  <option value="starttls">STARTTLS (port 587)</option>
                  <option value="ssl">SSL/TLS (port 465)</option>
                </select>
              </Field>
              <Field label="Identifiant" span={2} hint="En général, l'adresse complète de la boîte."><input {...f.bind('smtp_user')} autoComplete="off" autoCapitalize="off" spellCheck={false} /></Field>
              <Field label="Mot de passe" span={2} hint={secrets?.smtp_password ? 'Enregistré. Laisser vide pour le conserver.' : 'Non renseigné.'}>
                <input type="password" value={smtpPassword} onChange={(e) => setSmtpPassword(e.target.value)} autoComplete="new-password" />
              </Field>
              <Field label="Nom de l'expéditeur" span={2}><input {...f.bind('smtp_from_name')} placeholder={v.name} /></Field>
              <Field label="Adresse de l'expéditeur" span={2}><input type="email" {...f.bind('smtp_from_email')} placeholder="facturation@iam.bf" /></Field>
              <Field label="Réponses envoyées à" span={2} hint="Facultatif : si vos clients doivent répondre à une autre adresse."><input type="email" {...f.bind('smtp_reply_to')} placeholder={v.smtp_from_email || 'contact@iam.bf'} /></Field>
              <Field label="Copie cachée de chaque envoi" span={2} hint="Facultatif : pour garder une trace dans votre boîte."><input type="email" {...f.bind('smtp_bcc')} placeholder="archives@iam.bf" /></Field>
            </div>
            {mailCheck && <p className={mailCheck.ok ? 'mail-check ok' : 'mail-check bad'} role="status">{mailCheck.text}</p>}
            <div className="mail-test">
              <button className="btn" onClick={verifyMail} disabled={!!mailBusy || !v.smtp_host}>{mailBusy === 'verify' ? 'Connexion en cours…' : 'Tester la connexion'}</button>
              <Field label="Envoyer l'essai à"><input type="email" value={mailTo} onChange={(e) => setMailTo(e.target.value)} placeholder={v.smtp_from_email || v.smtp_user || v.email || 'vous@exemple.com'} /></Field>
              <button className="btn btn-primary" onClick={() => test('email')} disabled={!!mailBusy || !v.smtp_host}>{mailBusy === 'test' ? 'Envoi en cours…' : "Enregistrer et envoyer l'essai"}</button>
            </div>
            <p className="muted small">« Tester la connexion » vérifie le serveur, le port et le mot de passe saisis, sans rien enregistrer ni envoyer. Les envois et leurs éventuelles erreurs figurent dans Communication → Journal des envois.</p>
          </div>
        </div>
      )}

      {tab === 'sms' && (
        <div className="tab-panel" key="sms">
          <div className="card">
            <h3>Fournisseur SMS</h3>
            <div className="grid grid-4">
              <Field label="Fournisseur" span={2}>
                <select {...f.bind('sms_provider')}>
                  <option value="">Désactivé</option>
                  <option value="orange">Orange (API SMS Orange Developer)</option>
                  <option value="twilio">Twilio</option>
                  <option value="http">Autre passerelle (URL HTTP)</option>
                </select>
              </Field>
              {v.sms_provider && (
                <Field label={v.sms_provider === 'orange' ? 'Numéro expéditeur (tel:+226…)' : v.sms_provider === 'twilio' ? 'Numéro Twilio (+1…)' : 'Nom expéditeur'} span={2}>
                  <input {...f.bind('sms_sender')} placeholder={v.sms_provider === 'orange' ? 'tel:+22600000000' : v.sms_provider === 'twilio' ? '+15550000000' : 'IAM'} />
                </Field>
              )}
              {(v.sms_provider === 'orange' || v.sms_provider === 'twilio') && (
                <Field label={v.sms_provider === 'orange' ? 'Client ID' : 'Account SID'} span={2}><input {...f.bind('sms_account')} autoComplete="off" /></Field>
              )}
              {v.sms_provider === 'http' && (
                <Field label="URL de la passerelle" span={4} hint="Variables : {to} numéro, {message} texte, {sender} expéditeur, {key} clé secrète.">
                  <input {...f.bind('sms_http_url')} placeholder="https://api.passerelle.bf/send?to={to}&text={message}&key={key}" />
                </Field>
              )}
              {v.sms_provider && (
                <Field label={v.sms_provider === 'orange' ? 'Client secret' : v.sms_provider === 'twilio' ? 'Auth token' : 'Clé secrète'} span={2} hint={secrets?.sms_secret ? 'Enregistrée. Laisser vide pour la conserver.' : 'Non renseignée.'}>
                  <input type="password" value={smsSecret} onChange={(e) => setSmsSecret(e.target.value)} autoComplete="new-password" />
                </Field>
              )}
            </div>
            {v.sms_provider && <div className="form-actions"><button className="btn" onClick={() => test('sms')}>Envoyer un SMS d'essai au {v.phone || '…'}</button></div>}
          </div>
        </div>
      )}

      {tab === 'taxes' && <div className="tab-panel" key="taxes"><TaxSettings /></div>}

      {tab === 'secef' && (
        <div className="tab-panel" key="secef">
          <div className="card">
            <h3>Facture électronique certifiée (SECeF — DGI)</h3>
            <p className="muted">À la validation, chaque facture et chaque avoir est transmis au système de certification. Le code, le compteur et le QR code renvoyés sont imprimés sur le document.</p>
            <div className="choice-row three" style={{ margin: '12px 0' }}>
              {([['', 'Désactivée', 'Factures non certifiées.'], ['simulation', 'Simulation', 'Codes fictifs marqués « non valable », pour tester le circuit.'], ['api', 'Connexion à la DGI', 'Certification réelle avec vos identifiants SECeF.']] as const).map(([val, title, text]) => (
                <label key={val} className={`choice ${(v.secef_mode ?? '') === val ? 'active' : ''}`}>
                  <input type="radio" checked={(v.secef_mode ?? '') === val} onChange={() => f.set('secef_mode', val)} />
                  <div><strong>{title}</strong><div className="muted small">{text}</div></div>
                </label>
              ))}
            </div>
            {v.secef_mode && (
              <div className="grid grid-4">
                <Field label="NIM (identifiant de la machine)"><input {...f.bind('secef_nim')} /></Field>
                {v.secef_mode === 'api' && <Field label="Adresse de l'API" span={2}><input {...f.bind('secef_url')} placeholder="https://…" inputMode="url" /></Field>}
                {v.secef_mode === 'api' && (
                  <Field label="Jeton d'accès" hint={secrets?.secef_token ? 'Enregistré. Laisser vide pour le conserver.' : 'Non renseigné.'}>
                    <input type="password" value={secefToken} onChange={(e) => setSecefToken(e.target.value)} autoComplete="new-password" />
                  </Field>
                )}
              </div>
            )}
            {v.secef_mode === 'api' && <div className="info-box" style={{ marginTop: 14 }}><span>Le connecteur suit le modèle des API e-MCF (envoi puis confirmation). <strong>Faites valider le format exact avec la documentation remise par la DGI</strong> avant la mise en production. Sans certification, la validation d'une facture est refusée.</span></div>}
          </div>
        </div>
      )}

      {tab === 'boutique' && (
        <div className="tab-panel" key="boutique">
          <div className="card">
            <h3>Boutique en ligne</h3>
            <p className="muted">Dans le Catalogue, la fiche de chaque article permet de l’afficher dans la section « Nos produits » de l’accueil du site et de le vendre dans la page Boutique, avec sa photo et son prix TTC. Une commande passée dans la boutique arrive dans Ventes, Devis, comme un devis en brouillon portant la référence « Boutique en ligne » ; le client est enregistré comme prospect.</p>
            <label className="inline check"><input type="checkbox" checked={!!v.shop_enabled} onChange={(e) => f.set('shop_enabled', e.target.checked)} /> Ouvrir la boutique en ligne (fermée : la page Boutique annonce son ouverture prochaine, « Nos produits » reste affichée)</label>
            <div className="grid grid-2">
              <Field label="Phrase d’accueil de la boutique" span={2}><input {...f.bind('shop_intro')} placeholder="Licences, matériel et services, au prix affiché" /></Field>
              <Field label="Moyens de paiement proposés" hint="Un par ligne, avec le numéro ou le compte à utiliser. Vide : Orange Money, Moov Money, virement bancaire, espèces à la livraison." span={2}>
                <textarea rows={5} {...f.bind('shop_payments')} placeholder={'Orange Money : 07 00 00 00 (IAM Technology)\nMoov Money : 01 00 00 00\nVirement bancaire\nEspèces à la livraison'} />
              </Field>
            </div>
          </div>
        </div>
      )}

      {tab === 'donnees' && (
        <div className="tab-panel" key="donnees">
          <div className="card">
            <h3>Données</h3>
            <p className="muted">Données : <strong>{DATA_TEXT[dbMode]}</strong>{serverUrl ? <> — {serverUrl}</> : null}.</p>
            <div className="row gap wrap">
              {desktop && dbMode === 'local' && (
                <>
                  <button className="btn" onClick={() => run(async () => { const r = await unwrap(window.erp.backup()); if (r) notify('Sauvegarde créée : ' + r, 'success') })}>Créer une sauvegarde</button>
                  <button className="btn" onClick={() => run(restoreBackup)}>Restaurer une sauvegarde…</button>
                </>
              )}
              <button className="btn" onClick={() => setShowDb(true)}>{desktop ? 'Emplacement des données…' : 'Changer de serveur…'}</button>
            </div>
            <p className="muted small">
              {dbMode === 'local'
                ? 'Conseil : faites une sauvegarde chaque semaine sur une clé USB ou un disque externe.'
                : 'Les sauvegardes se font sur le serveur (pg_dump) : voir le guide de déploiement.'}
            </p>
          </div>
          {desktop && dbMode !== 'remote' && window.erp.enterprise && <EnterpriseCard />}
          {desktop && dbMode === 'remote' && <LocalSyncCard />}
          {desktop && dbMode === 'local' && window.erp.backupAuto && <AutoBackupCard />}
        </div>
      )}
      {tab === 'integrations' && integrations && http && (
        <div className="tab-panel" key="integrations">
          <IntegrationsPanel server={http.server} token={http.token} app="IAM INVOICER" />
        </div>
      )}
      {showDb && <Modal title={desktop ? 'Emplacement des données' : 'Serveur IAM INVOICER'} onClose={() => setShowDb(false)} wide><DbConfigForm /></Modal>}
      {stampStudio && (
        <StampStudio
          company={v}
          onClose={() => setStampStudio(false)}
          onDone={(png) => {
            f.set('stamp', png)
            setStampStudio(false)
            notify('Cachet prêt. Enregistrez les paramètres pour le conserver.')
          }}
        />
      )}
    </div>
  )
}

/** Fenêtre de signature réutilisable (responsable, client sur place). */
export function SignatureModal({ title, name, onClose, onDone, askName = false }: { title: string; name?: string; onClose: () => void; onDone: (png: string, name: string) => void; askName?: boolean }) {
  const [png, setPng] = useState<string | null>(null)
  const [signer, setSigner] = useState(name ?? '')
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Annuler</button>
      <button className="btn btn-primary" disabled={!png || (askName && signer.trim().length < 2)} onClick={() => png && onDone(png, signer.trim())}>Valider la signature</button>
    </>}>
      {askName && <Field label="Nom et prénom du signataire"><input autoFocus value={signer} onChange={(e) => setSigner(e.target.value)} autoComplete="name" /></Field>}
      <SignaturePad onChange={setPng} typedName={signer} />
    </Modal>
  )
}

export function Users() {
  const { data, error, loading, reload } = useQuery<any[]>('users.list')
  const [editing, setEditing] = useState<any | null>(null)
  return (
    <div className="page">
      <PageHeader title="Utilisateurs" actions={<button className="btn btn-primary" onClick={() => setEditing({ role: 'commercial' })}>Nouvel utilisateur</button>} />
      {data && <KpiStrip items={[
        { label: 'Comptes', value: data.length, icon: UsersThree },
        { label: 'Actifs', value: data.filter((u) => u.active).length, icon: UserCheck, tone: 'good' },
        { label: 'Administrateurs', value: data.filter((u) => u.active && u.role === 'admin').length, icon: ShieldCheck },
        { label: 'Caissiers', value: data.filter((u) => u.active && u.role === 'caissier').length, icon: CashRegister }
      ]} />}
      {error ? <ErrorBox error={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Nom</th><th>Identifiant</th><th>Rôle</th><th>Statut</th><th className="actions-col">Actions</th></tr></thead>
            <tbody>
              {data!.map((u) => (
                <tr key={u.id} className={`clickable ${u.active ? '' : 'inactive'}`} onClick={() => setEditing(u)}>
                  <td className="strong"><span className="who"><UserAvatar name={u.full_name} size={32} photo={u.avatar} ring={false} />{u.full_name}</span></td><td>{u.username}</td><td>{ROLE_LABELS[u.role as Role]}</td>
                  <td>{u.active ? 'Actif' : 'Désactivé'}</td>
                  <td className="actions-col">
                    <RowActions actions={[
                      { label: 'Modifier', icon: PencilSimple, tone: 'primary', onClick: () => setEditing(u) },
                      u.active
                        ? {
                            label: 'Désactiver', icon: Prohibit, tone: 'danger',
                            onClick: async () => {
                              if (await confirmDialog(`Désactiver le compte de ${u.full_name} ?`, { detail: 'Ses sessions ouvertes sont fermées immédiatement. Son historique est conservé.', danger: true }))
                                if (await run(() => api('users.save', { id: u.id, username: u.username, full_name: u.full_name, role: u.role, active: false }), 'Compte désactivé.')) reload()
                            }
                          }
                        : { label: 'Réactiver', icon: ArrowCounterClockwise, tone: 'warning', onClick: async () => { if (await run(() => api('users.save', { id: u.id, username: u.username, full_name: u.full_name, role: u.role, active: true }), 'Compte réactivé.')) reload() } }
                    ]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <DevicesCard />
      <div className="card">
        <h3>Droits par rôle</h3>
        <table className="table compact">
          <thead><tr><th>Rôle</th><th>Accès</th></tr></thead>
          <tbody>
            {(Object.keys(ROLE_LABELS) as Role[]).filter((r) => r !== 'licences').map((r) => (
              <tr key={r}><td className="strong">{ROLE_LABELS[r]}<div className="muted small">{ROLE_HINTS[r]}</div></td><td>{PERMISSIONS[r].map((m) => MODULE_LABELS[m] ?? m).join(', ')}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <UserForm user={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} />}
    </div>
  )
}

/** Postes (appareils) ayant une session en cours : base de la licence au poste. */
function DevicesCard() {
  const { licence } = useSession()
  const { data, reload } = useQuery<{ key: string; label: string; users: string; last: string; sessions: number }[]>('users.devices')
  if (!data?.length) return null
  return (
    <div className="card">
      <div className="row space-between wrap gap">
        <h3>Postes connectés</h3>
        <span className={`badge ${licence?.seats && data.length >= licence.seats ? 'pay-partielle' : 'badge-valide'}`}>{data.length}{licence?.seats ? ` / ${licence.seats} postes de la licence` : ' poste(s) · licence sans limite de postes'}</span>
      </div>
      <p className="muted small">Chaque ordinateur, tablette ou téléphone connecté au serveur compte pour un poste, quel que soit l'utilisateur. Déconnecter un poste libère sa place ; un administrateur peut toujours se connecter pour le faire.</p>
      <div className="table-wrap">
        <table className="table compact">
          <thead><tr><th>Poste</th><th>Utilisateur(s)</th><th>Dernière connexion</th><th className="actions-col">Actions</th></tr></thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key}>
                <td className="strong">{d.label || 'Appareil'}</td><td>{d.users}</td><td>{new Date(d.last).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                <td className="actions-col">
                  <RowActions actions={[{
                    label: 'Déconnecter', icon: Prohibit, tone: 'danger',
                    onClick: async () => {
                      if (await confirmDialog(`Déconnecter « ${d.label || 'cet appareil'} » ?`, { detail: 'Ses sessions sont fermées et sa place est libérée. Il devra se reconnecter.', danger: true }))
                        if (await run(() => api('users.revokeDevice', { key: d.key }), 'Poste déconnecté.')) reload()
                    }
                  }]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function UserForm({ user, onClose, onSaved }: { user: any; onClose: () => void; onSaved: () => void }) {
  const f = useForm<any>({ username: '', full_name: '', active: true, ...user, password: '' })
  const submit = async () => {
    const r = await run(() => api('users.save', { ...f.values, password: f.values.password || undefined }), 'Utilisateur enregistré.')
    if (r) onSaved()
  }
  return (
    <Modal title={user.id ? `Modifier ${user.full_name}` : 'Nouvel utilisateur'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn btn-primary" onClick={submit}>Enregistrer</button></>}>
      <div className="grid grid-2">
        <Field label="Nom complet"><input autoFocus {...f.bind('full_name')} /></Field>
        <Field label="Identifiant de connexion"><input {...f.bind('username')} /></Field>
        <Field label="Rôle" hint={ROLE_HINTS[f.values.role as Role]}>
          <select {...f.bind('role')}>{(Object.keys(ROLE_LABELS) as Role[]).filter((r) => r !== 'licences' || f.values.role === r).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select>
        </Field>
        <Field label={user.id ? 'Nouveau mot de passe (facultatif)' : 'Mot de passe'}><input type="password" {...f.bind('password')} /></Field>
      </div>
      {user.id && <label className="inline check"><input type="checkbox" checked={!!f.values.active} onChange={(e) => f.set('active', e.target.checked)} /> Compte actif</label>}
    </Modal>
  )
}

const ACTION_LABELS: Record<string, string> = {
  creation: 'Création', modification: 'Modification', suppression: 'Suppression', validation: 'Validation', annulation: 'Annulation',
  paiement: 'Paiement', connexion: 'Connexion', inventaire: 'Inventaire', ajustement: 'Ajustement de stock'
}

export function AuditLog() {
  const { data, error, loading, reload } = useQuery<any[]>('reports.audit', { limit: 500 })
  return (
    <div className="page">
      <PageHeader title="Journal d'activité" subtitle="500 dernières actions" />
      {error ? <ErrorBox error={error} onRetry={reload} /> : loading && !data ? <Loading /> : !data!.length ? <Empty>Aucune activité.</Empty> : (
        <div className="table-wrap">
          <table className="table compact">
            <thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Objet</th><th>Détail</th></tr></thead>
            <tbody>
              {data!.map((a) => (
                <tr key={a.id}>
                  <td>{new Date(a.created_at).toLocaleString('fr-FR')}</td><td>{a.user_name}</td>
                  <td>{ACTION_LABELS[a.action] ?? a.action}</td><td>{a.entity}{a.entity_id ? ` #${a.entity_id}` : ''}</td><td className="muted">{a.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/** Réduit une image à un carré de 256 px (recadrage centré), en JPEG. */
async function squareImage(dataUrl: string, size = 256): Promise<string> {
  const img = new Image()
  img.src = dataUrl
  await img.decode()
  const side = Math.min(img.naturalWidth, img.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, size, size)
  g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size)
  return canvas.toDataURL('image/jpeg', 0.86)
}

/** Face ID / empreinte (clé d'accès) : confirme les actions sensibles (annulation ou suppression
 * d'une facture, remboursement). Disponible sur le serveur web ; sur l'application installée, la
 * confirmation reste par mot de passe. */
function PasskeyCard() {
  const supported = biometricSupported()
  const { data: keys, reload } = useQuery<any[]>('auth.passkey.list')
  if (!supported) return null
  const enable = async () => {
    // Annulé à la demande du mot de passe : aucun message
    if (await run(() => enablePasskey())) {
      notify('Face ID / empreinte activé sur cet appareil.', 'success')
      void reload()
    }
  }
  const remove = async (id: string) => {
    if (!(await confirmDialog('Supprimer cette clé d’accès ?', { danger: true }))) return
    if (await run(() => api('auth.passkey.remove', { id }), 'Clé d’accès supprimée.')) void reload()
  }
  return (
    <div className="card narrow">
      <h3>Face ID / empreinte</h3>
      <p className="muted small" style={{ marginTop: 0 }}>Confirmez les actions sensibles (annulation ou suppression d’une facture, remboursement) d’un simple regard ou d’une empreinte, au lieu de taper votre mot de passe.</p>
      {keys?.length ? (
        <div className="stack">
          {keys.map((k) => (
            <div key={k.id} className="row between" style={{ alignItems: 'center' }}>
              <span className="row gap" style={{ alignItems: 'center' }}><ShieldCheck size={18} aria-hidden="true" /> {k.label} <span className="muted small">· activé le {formatDate((k.created_at ?? '').slice(0, 10))}</span></span>
              <button className="btn btn-ghost" onClick={() => remove(k.id)}><Trash size={16} aria-hidden="true" /> Retirer</button>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">Aucune clé d’accès sur cet appareil.</p>
      )}
      <div className="form-actions"><button className="btn btn-primary" onClick={enable}><ShieldCheck size={18} aria-hidden="true" /> Activer Face ID / empreinte</button></div>
    </div>
  )
}

export function MyAccount() {
  const { user, updateUser } = useSession()
  // Navigateur et mobile : e-mail et WhatsApp de récupération du mot de passe
  const http = httpSession()
  const choosePhoto = async () => {
    const picked = await run(() => unwrap(window.erp.pickImage()))
    if (!picked) return
    const avatar = await squareImage(picked)
    if (await run(() => api('auth.setAvatar', { avatar }), 'Photo de profil enregistrée.')) updateUser({ avatar })
  }
  const removePhoto = async () => {
    if (await run(() => api('auth.setAvatar', { avatar: '' }), 'Photo retirée.')) updateUser({ avatar: '' })
  }
  const f = useForm({ current: '', next: '', confirm: '' })
  const submit = async () => {
    if (f.values.next !== f.values.confirm) return notify('Les deux mots de passe ne correspondent pas.', 'error')
    if (!(await confirmDialog('Changer votre mot de passe ?'))) return
    const r = await run(() => api('auth.changePassword', { current: f.values.current, next: f.values.next }), 'Mot de passe modifié.')
    if (r) f.setValues({ current: '', next: '', confirm: '' })
  }
  return (
    <div className="page">
      <PageHeader title="Mon compte" subtitle={`${user.full_name} · ${user.username} · ${ROLE_LABELS[user.role]}`} />
      <div className="card narrow profile-card">
        <h3>Photo de profil</h3>
        <div className="profile-photo">
          <UserAvatar name={user.full_name} size={96} photo={user.avatar} />
          <div className="stack">
            <button className="btn btn-primary" onClick={choosePhoto}>{user.avatar ? 'Changer la photo' : 'Ajouter une photo'}</button>
            {user.avatar && <button className="btn btn-ghost" onClick={removePhoto}>Retirer la photo</button>}
            <span className="muted small">PNG ou JPG ; l'image est recadrée et réduite automatiquement.</span>
          </div>
        </div>
      </div>
      <div className="card narrow">
        <h3>Changer mon mot de passe</h3>
        <div className="stack">
          <Field label="Mot de passe actuel"><input type="password" {...f.bind('current')} /></Field>
          <Field label="Nouveau mot de passe"><input type="password" {...f.bind('next')} /></Field>
          <Field label="Confirmation"><input type="password" {...f.bind('confirm')} /></Field>
          <div className="form-actions"><button className="btn btn-primary" onClick={submit}>Modifier</button></div>
          <div className="form-actions"><button className="btn btn-ghost" onClick={async () => { if (await confirmDialog('Déconnecter tous vos autres appareils ?', { detail: 'Vos autres sessions seront fermées ; vous resterez connecté sur ce poste.' })) await run(() => api('auth.revokeOthers', {}), 'Vos autres appareils sont déconnectés.') }}>Déconnecter tous mes autres appareils</button></div>
        </div>
      </div>
      <PasskeyCard />
      {http && (
        <div className="narrow">
          <RecoveryContacts server={http.server} token={http.token} />
        </div>
      )}
      <SuppressionCompte site="invoice.iamtechnology.store" open={(url) => window.erp.openExternal?.(url) ?? window.open(url, '_blank', 'noopener')} className="card narrow" />
    </div>
  )
}

/** Ordinateur relié au serveur en ligne : état de la base locale et de la synchronisation. */
function LocalSyncCard() {
  const off = window.erp.offline
  const [, refresh] = useState(0)
  const [busy, setBusy] = useState<'' | 'sync' | 'load'>('')
  useEffect(() => {
    const on = () => refresh((n) => n + 1)
    window.addEventListener('iam-offline', on)
    return () => window.removeEventListener('iam-offline', on)
  }, [])
  const st = off?.state?.()
  if (!off || !st) return null
  const when = (iso: string | null) => (iso ? `${formatDate(iso.slice(0, 10))} à ${iso.slice(11, 16)}` : 'jamais')
  const size = st.localBytes > 1_048_576 ? `${(st.localBytes / 1_048_576).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(st.localBytes / 1024))} Ko`
  const sync = async () => {
    setBusy('sync')
    const r = await off.sync()
    setBusy('')
    notify(r.sent ? `${r.sent} saisie(s) envoyée(s).` : off.pending() ? "Serveur injoignable : nouvel essai automatique dans 30 secondes." : 'Tout est à jour.', r.sent || !off.pending() ? 'success' : 'info')
  }
  const load = async () => {
    setBusy('load')
    const n = await run(() => unwrap(off.prefetch!()))
    setBusy('')
    if (n !== undefined) notify(`Base locale mise à jour (${n} jeux de données).`, 'success')
  }
  return (
    <div className="card sync-card">
      <h3>Base locale de ce poste</h3>
      <p className="muted">
        Cet ordinateur garde une copie des données de travail (articles, clients, documents récents, caisse…) et continue de fonctionner sans Internet.
        Les ventes, règlements, temps passés, congés et fiches clients saisis hors connexion partent automatiquement vers le serveur au retour du réseau, sans doublon.
      </p>
      <div className="sync-grid">
        <div className={`sync-stat ${st.reachable ? 'ok' : 'down'}`}>
          {st.reachable ? <CloudCheck size={26} weight="duotone" aria-hidden="true" /> : <CloudSlash size={26} weight="duotone" aria-hidden="true" />}
          <span>Serveur</span><strong>{st.reachable ? 'Connecté' : 'Injoignable'}</strong>
        </div>
        <div className={`sync-stat ${st.pending ? 'warn' : 'ok'}`}>
          <ArrowsClockwise size={26} weight="duotone" aria-hidden="true" />
          <span>Saisies en attente</span><strong>{st.pending}</strong>
        </div>
        <div className="sync-stat">
          <CloudArrowDown size={26} weight="duotone" aria-hidden="true" />
          <span>Données préchargées</span><strong>{when(st.lastPrefetch)}</strong>
        </div>
        <div className="sync-stat">
          <Database size={26} weight="duotone" aria-hidden="true" />
          <span>Taille locale</span><strong>{size}</strong>
        </div>
      </div>
      <p className="muted small">Dernier envoi complet : {when(st.lastSync)}.{st.needsLogin ? ' Session expirée : reconnectez-vous pour envoyer les saisies en attente.' : ''}</p>
      {st.failed.length > 0 && (
        <div className="info-box warn-box"><span>{st.failed.length} saisie(s) refusée(s) par le serveur : {st.failed.slice(0, 3).map((f) => `${f.name} (${f.error})`).join(' ; ')}.</span></div>
      )}
      <div className="row gap wrap">
        <button className="btn btn-primary" disabled={!!busy} onClick={sync}><ArrowsClockwise size={18} aria-hidden="true" className={busy === 'sync' ? 'spin' : ''} />Synchroniser maintenant</button>
        <button className="btn" disabled={!!busy || !st.reachable} onClick={load}><CloudArrowDown size={18} aria-hidden="true" />{busy === 'load' ? 'Chargement…' : 'Mettre à jour la base locale'}</button>
        <button
          className="btn btn-ghost"
          disabled={!!busy}
          onClick={async () => {
            if (await confirmDialog('Vider les données gardées sur ce poste ?', { detail: 'Les saisies en attente sont conservées. Sans réseau, les écrans resteront vides jusqu’au prochain chargement.' })) await off.clearCache!()
          }}
        ><Trash size={18} aria-hidden="true" />Vider les données locales</button>
      </div>
    </div>
  )
}

/**
 * Restauration : le fichier est choisi dans le processus principal ; une sauvegarde chiffrée revient avec
 * un jeton et son mot de passe est demandé ici (quelques essais), puis la restauration reprend.
 */
async function restoreBackup() {
  const first = await unwrap(window.erp.restore())
  if (!first || first === true || !('needPassword' in first)) return
  for (let attempt = 0; attempt < 5; attempt++) {
    const password = await passwordDialog(`La sauvegarde « ${first.name} » est chiffrée.`, {
      title: 'Sauvegarde chiffrée',
      label: 'Mot de passe de la sauvegarde',
      confirm: 'Restaurer',
      autoComplete: 'off',
      detail: 'Saisissez le mot de passe des sauvegardes en vigueur le jour où celle-ci a été faite.'
    })
    if (!password) return
    const r = await window.erp.restore({ token: first.token, password })
    if (r.ok) return
    notify(r.error, 'error')
    if (!r.error.startsWith('Mot de passe incorrect')) return
  }
}

/** Chiffrement des sauvegardes : mot de passe gardé par le système (jamais en clair sur le disque). */
function BackupEncryption({ encrypted, onChange }: { encrypted: boolean; onChange: () => void }) {
  const api2 = window.erp.backupAuto!
  const [editing, setEditing] = useState(false)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const close = () => { setEditing(false); setPw(''); setPw2('') }
  const save = async () => {
    if (pw.length < 8) return notify('Le mot de passe doit compter au moins 8 caractères.', 'error')
    if (pw !== pw2) return notify('Les deux saisies du mot de passe ne correspondent pas.', 'error')
    const ok = await run(() => unwrap(api2.setPassword(pw)), encrypted ? 'Mot de passe des sauvegardes changé.' : 'Les prochaines sauvegardes seront chiffrées.')
    if (ok === undefined) return
    close()
    onChange()
  }
  const remove = async () => {
    const sure = await confirmDialog('Ne plus chiffrer les sauvegardes ?', {
      detail: 'Les prochaines sauvegardes seront lisibles par toute personne qui accède au dossier. Les sauvegardes déjà chiffrées gardent leur mot de passe.',
      danger: true
    })
    if (!sure) return
    if ((await run(() => unwrap(api2.setPassword('')), 'Les prochaines sauvegardes ne seront plus chiffrées.')) !== undefined) onChange()
  }
  return (
    <div className="backup-crypt">
      <h4>Chiffrement</h4>
      <p className="muted small">
        {encrypted
          ? 'Les sauvegardes sont chiffrées (AES-256) avec un mot de passe ; il est demandé à chaque restauration.'
          : 'Les sauvegardes ne sont pas chiffrées : toute personne qui accède au dossier peut lire vos données. Conseillé si le dossier est partagé ou synchronisé en ligne.'}
      </p>
      {editing ? (
        <>
          <div className="grid grid-4">
            <Field label="Mot de passe" span={2} hint="8 caractères au moins."><input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></Field>
            <Field label="Confirmation" span={2}><input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save() }} /></Field>
          </div>
          <div className="info-box warn-box">
            Notez ce mot de passe et gardez-le en lieu sûr : sans lui, une sauvegarde chiffrée ne peut pas être restaurée, ni par vous ni par l'assistance.
            {encrypted ? ' Les sauvegardes déjà faites gardent le mot de passe en vigueur le jour de leur création.' : ''}
          </div>
          <div className="row gap wrap">
            <button className="btn btn-primary" onClick={save}>{encrypted ? 'Changer le mot de passe' : 'Chiffrer les sauvegardes'}</button>
            <button className="btn btn-ghost" onClick={close}>Annuler</button>
          </div>
        </>
      ) : (
        <div className="row gap wrap">
          <button className="btn" onClick={() => setEditing(true)}>{encrypted ? 'Changer le mot de passe…' : 'Chiffrer les sauvegardes…'}</button>
          {encrypted && <button className="btn btn-ghost" onClick={remove}>Ne plus chiffrer</button>}
        </div>
      )}
    </div>
  )
}

/** Base de ce poste : sauvegardes automatiques quotidiennes dans un dossier au choix. */
function AutoBackupCard() {
  const api2 = window.erp.backupAuto!
  const [st, setSt] = useState<any | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => api2.get().then((r) => r.ok && setSt(r.data))
  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!st) return null
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : 'jamais')
  const size = (b: number) => (b > 1_048_576 ? `${(b / 1_048_576).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(b / 1024))} Ko`)
  return (
    <div className="card">
      <h3>Sauvegardes automatiques</h3>
      <p className="muted">
        Une sauvegarde complète chaque jour (et au démarrage si la dernière date de plus de 24 h). Choisissez de préférence un dossier
        <strong> Google Drive, OneDrive ou Dropbox</strong> : vous aurez ainsi une copie hors de cet ordinateur. Seules des copies y sont déposées ; la base de travail reste sur le poste.
      </p>
      <div className="grid grid-4">
        <Field label="Dossier" span={2}><div className="readonly mono" style={{ overflowWrap: 'anywhere' }}>{st.dir}</div></Field>
        <Field label="Sauvegardes conservées"><input type="number" min={1} max={365} defaultValue={st.keep} onBlur={async (e) => { await run(() => unwrap(api2.set({ keep: Number(e.target.value) }))); load() }} /></Field>
        <label className="inline check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={st.enabled} onChange={async (e) => { await run(() => unwrap(api2.set({ enabled: e.target.checked }))); load() }} /> Activées</label>
      </div>
      <p className="muted small">Dernière sauvegarde : {when(st.last)}.{st.lastError ? ` Dernière erreur : ${st.lastError}` : ''}</p>
      <div className="row gap wrap">
        <button className="btn" onClick={async () => { if (await run(() => unwrap(api2.chooseDir()))) load() }}>Choisir le dossier…</button>
        <button className="btn btn-primary" disabled={busy} onClick={async () => { setBusy(true); const f = await run(() => unwrap(api2.now()), 'Sauvegarde effectuée.'); setBusy(false); if (f !== undefined) load() }}>{busy ? 'Sauvegarde…' : 'Sauvegarder maintenant'}</button>
      </div>
      {st.files.length > 0 && (
        <div className="table-wrap" style={{ marginTop: 14 }}>
          <table className="table compact">
            <thead><tr><th>Sauvegarde</th><th>Date</th><th className="num">Taille</th></tr></thead>
            <tbody>{st.files.slice(0, 8).map((f: any) => <tr key={f.name}><td className="mono">{f.name}{f.name.endsWith('.enc') && <span className="chip">chiffrée</span>}</td><td>{when(f.date)}</td><td className="num">{size(f.size)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="muted small">Pour restaurer : bouton « Restaurer une sauvegarde… » ci-dessus, puis choisir un de ces fichiers.</p>
      <BackupEncryption encrypted={!!st.encrypted} onChange={load} />
    </div>
  )
}
