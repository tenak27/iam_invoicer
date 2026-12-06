import { WelcomeSplash, type WelcomeInfo } from './components/Welcome'
import { useCallback, useEffect, useState } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { api } from './api'
import { setDefaultCurrency } from '@shared/format'
import { setRolePermissions } from '@shared/domain'
import { countryProfile } from '@shared/countries'
import { ConfirmHost, PasswordPromptHost, notify, Toaster } from './components/ui'
import { Layout } from './components/Layout'
import { SessionContext, type Session, type User } from './session'
import { DbConfigScreen, FirstRunScreen, LoginScreen, SetupScreen } from './pages/Auth'
import { Dashboard } from './pages/Dashboard'
import { ImportPage } from './pages/Import'
import { LicencePage } from './pages/Licence'
import { RolesPage } from './pages/Roles'
import { RecurringPage } from './pages/Recurring'
import { BalanceSheet, Declarations } from './pages/Statements'
import { DocumentList } from './pages/DocumentList'
import { DocumentEditor } from './pages/DocumentEditor'
import { PartyDetail, PartyList } from './pages/Parties'
import { Products } from './pages/Products'
import { Inventory, StockMovements, StockState } from './pages/Stock'
import { Payments } from './pages/Payments'
import { Reports } from './pages/Reports'
import { AuditLog, CompanySettingsPage, MyAccount, Users } from './pages/Admin'
import { CashRegister, CashSessionDetail, CashSessions } from './pages/Cash'
import { Accounts, Balance, Entries, IncomeStatement, Ledger } from './pages/Accounting'
import { can } from '@shared/domain'
import { MessagesLog, MessageTemplates } from './pages/Messages'
import { StockAdvanced } from './pages/StockAdvanced'
import { HrPage } from './pages/Hr'
import { CrmPage } from './pages/Crm'
import { ProjectDetail, ProjectsPage } from './pages/Projects'
import { AssetsPage } from './pages/Assets'
import { BudgetPage } from './pages/Budget'
import { homeFor } from './components/Layout'
import { ExpensesPage } from './pages/Expenses'
import { RequestsPage } from './pages/Requests'
import { FiscalYearsPage } from './pages/FiscalYears'
import { LicensingPage } from './pages/Licensing'

type Phase = 'loading' | 'db-error' | 'setup' | 'login' | 'ready'

/** Vrai une seule fois après un changement de serveur (signalé dans l'adresse ou par le pont). */
function justConnected(): boolean {
  let yes = false
  try {
    const url = new URL(location.href)
    if (url.searchParams.has('bienvenue')) {
      yes = true
      url.searchParams.delete('bienvenue')
      history.replaceState(null, '', url.pathname + url.search + url.hash)
    }
    if (localStorage.getItem('iam.bienvenue')) {
      yes = true
      localStorage.removeItem('iam.bienvenue')
    }
  } catch {}
  return yes
}

export default function App() {
  const [phase, setPhase] = useState<Phase>('loading')
  const [dbError, setDbError] = useState<string | null>(null)
  const [dbMode, setDbMode] = useState<DataMode>('local')
  const [serverUrl, setServerUrl] = useState<string | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [company, setCompany] = useState<Session['company'] | null>(null)
  const [licence, setLicence] = useState<Session['licence']>(null)
  const [welcome, setWelcome] = useState<WelcomeInfo | null>(null)
  const [brand, setBrand] = useState<WelcomeInfo | null>(null)
  const closeWelcome = useCallback(() => setWelcome(null), [])
  // Première ouverture sur ordinateur : créer une société ici, ou charger une base en ligne
  const [startChoice, setStartChoice] = useState<'ask' | 'create'>('ask')
  const askStart = window.erp.kind === 'desktop' && dbMode === 'local'

  /** Factures récurrentes arrivées à échéance : créées à la connexion. */
  const runRecurring = useCallback(async (u: User) => {
    if (!can(u.role, 'sales')) return
    const r = await api<any>('recurring.runDue').catch(() => null)
    if (r?.created?.length) notify(`${r.created.length} facture(s) récurrente(s) créée(s) pour les échéances du jour.`, 'success')
  }, [])

  /** Photo de profil de l'utilisateur connecté. */
  const loadProfile = useCallback(async (u: User) => {
    const p = await api<any>('auth.profile').catch(() => null)
    setUser({ ...u, avatar: p?.avatar ?? '' })
  }, [])

  const refreshCompany = useCallback(async () => {
    const [c, lic, perms] = await Promise.all([api<any>('settings.get'), api<any>('licence.status').catch(() => null), api<any>('roles.get').catch(() => null)])
    if (perms) setRolePermissions(perms.current)
    setDefaultCurrency(c.currency, countryProfile(c.country_code, c.country).currencyWords)
    setCompany(c)
    setLicence(lic)
    return c
  }, [])

  const boot = useCallback(async () => {
    const st = await window.erp.status()
    setDbMode(st.dbMode)
    setServerUrl(st.serverUrl)
    if (!st.dbReady) {
      setDbError(st.dbError)
      setPhase('db-error')
      return
    }
    if (!st.offline && (await api<boolean>('auth.needsSetup'))) {
      setPhase('setup')
      return
    }
    // Base tout juste connectée (adresse saisie puis testée) : accueil au nom de la société
    const arrived = justConnected()
    const b = (await window.erp.brand?.().catch(() => null)) ?? null
    if (b) setBrand(b)
    if (arrived && b) setWelcome({ ...b, connected: true, line: st.dbMode === 'remote' ? 'Base en ligne connectée' : 'Base connectée' })
    if (st.user) {
      setUser(st.user)
      loadProfile(st.user)
      runRecurring(st.user)
      await refreshCompany()
      setPhase('ready')
    } else setPhase('login')
  }, [refreshCompany])

  useEffect(() => {
    boot().catch((e) => {
      setDbError(String(e))
      setPhase('db-error')
    })
  }, [boot])

  const onLogin = async (u: User) => {
    setUser(u)
    loadProfile(u)
    runRecurring(u)
    const c = await refreshCompany()
    setWelcome({ name: c.name, logo: c.logo, color: brand?.color, line: `Bonjour ${u.full_name.split(' ')[0]}` })
    setPhase('ready')
  }

  const logout = async () => {
    await window.erp.logout()
    setUser(null)
    setPhase('login')
  }

  return (
    <>
      <Toaster />
      <ConfirmHost />
      <PasswordPromptHost />
      {welcome && <WelcomeSplash info={welcome} onDone={closeWelcome} />}
      {phase === 'loading' && <StartupScreen />}
      {phase === 'db-error' && <DbConfigScreen error={dbError} />}
      {phase === 'setup' && askStart && startChoice === 'ask' && <FirstRunScreen onCreate={() => setStartChoice('create')} />}
      {phase === 'setup' && !(askStart && startChoice === 'ask') && <SetupScreen remote={dbMode === 'remote'} onDone={onLogin} onBack={askStart ? () => setStartChoice('ask') : undefined} />}
      {phase === 'login' && <LoginScreen onLogin={onLogin} dbMode={dbMode} serverUrl={serverUrl} brand={brand} />}
      {phase === 'ready' && user && company && (
        <SessionContext.Provider value={{ user, company, dbMode, serverUrl, logout, refreshCompany, licence, updateUser: (patch) => setUser((u) => (u ? { ...u, ...patch } : u)) }}>
          <HashRouter>
            <Layout>
              <Routes>
                <Route path="/" element={can(user.role, 'dashboard') ? <Dashboard /> : <Navigate to={homeFor(user.role)} />} />
                <Route path="/docs/:type" element={<DocumentList />} />
                <Route path="/docs/:type/new" element={<DocumentEditor />} />
                <Route path="/doc/:id" element={<DocumentEditor />} />
                <Route path="/clients" element={<PartyList key="client" kind="client" />} />
                <Route path="/suppliers" element={<PartyList key="supplier" kind="supplier" />} />
                <Route path="/party/:id" element={<PartyDetail />} />
                <Route path="/products" element={<Products />} />
                <Route path="/stock" element={<StockState />} />
                <Route path="/stock/movements" element={<StockMovements />} />
                <Route path="/stock/inventory" element={<Inventory />} />
                <Route path="/payments" element={<Payments />} />
                <Route path="/depenses" element={<ExpensesPage />} />
                <Route path="/besoins" element={<RequestsPage />} />
                <Route path="/reports" element={<Reports />} />
                <Route path="/caisse" element={<CashRegister />} />
                <Route path="/caisse/sessions" element={<CashSessions />} />
                <Route path="/caisse/session/:id" element={<CashSessionDetail />} />
                <Route path="/compta" element={<Entries />} />
                <Route path="/compta/grand-livre" element={<Ledger />} />
                <Route path="/compta/balance" element={<Balance />} />
                <Route path="/compta/resultat" element={<IncomeStatement />} />
                <Route path="/compta/comptes" element={<Accounts />} />
                <Route path="/compta/exercices" element={<FiscalYearsPage />} />
                <Route path="/compta/bilan" element={<BalanceSheet />} />
                <Route path="/declarations" element={<Declarations />} />
                <Route path="/messages" element={<MessagesLog />} />
                <Route path="/stock/depots" element={<StockAdvanced />} />
                <Route path="/rh" element={<HrPage />} />
                <Route path="/crm" element={<CrmPage />} />
                <Route path="/projets" element={<ProjectsPage />} />
                <Route path="/projets/:id" element={<ProjectDetail />} />
                <Route path="/immobilisations" element={<AssetsPage />} />
                <Route path="/budget" element={<BudgetPage />} />
                <Route path="/messages/modeles" element={<MessageTemplates />} />
                <Route path="/settings" element={<CompanySettingsPage />} />
                <Route path="/users" element={<Users />} />
                <Route path="/import" element={<ImportPage />} />
                <Route path="/licence" element={<LicencePage />} />
                <Route path="/roles" element={<RolesPage />} />
                <Route path="/licences-emises" element={<LicensingPage />} />
                <Route path="/recurrentes" element={<RecurringPage />} />
                <Route path="/audit" element={<AuditLog />} />
                <Route path="/account" element={<MyAccount />} />
                <Route path="*" element={<Navigate to="/" />} />
              </Routes>
            </Layout>
          </HashRouter>
        </SessionContext.Provider>
      )}
    </>
  )
}

/**
 * Démarrage : la base est en cours d'ouverture (la première fois, elle est créée). Tant que
 * l'attente est courte, l'écran de lancement de la page reste devant cette carte ; `data-slow`
 * le fait s'effacer pour laisser lire l'explication (base commune, launch.mjs).
 */
function StartupScreen() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 4000)
    return () => clearTimeout(t)
  }, [])
  return (
    <div className="auth-screen">
      <div className="auth-card startup-card" role="status" aria-live="polite" data-slow={slow || undefined}>
        <img src="./icon-192.png" width={56} height={56} alt="" />
        <h1>IAM INVOICER</h1>
        <div className="startup-spinner" aria-hidden="true" />
        <p>{slow ? 'Préparation de la base de données…' : 'Démarrage…'}</p>
        {slow && <p className="muted small">À la première ouverture, la base est créée sur cet ordinateur : cela peut prendre jusqu'à une ou deux minutes sur un ordinateur ancien. Ne fermez pas l'application.</p>}
      </div>
    </div>
  )
}
