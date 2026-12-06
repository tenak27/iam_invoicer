// Point d'entrée unique des appels de l'interface : contrôle de session et de
// droits, puis appel du service. Indépendant d'Electron pour être testable.

import { randomBytes } from 'node:crypto'
import { can, DOC_TYPES, type DocType, type Module } from '@shared/domain'
import { parseSignatories } from '@shared/signatories'
import { AppError, fail, type Ctx } from './services/context'
import * as auth from './services/auth'
import * as webauthn from './services/webauthn'
import * as settings from './services/settings'
import * as parties from './services/parties'
import * as products from './services/products'
import * as documents from './services/documents'
import * as stock from './services/stock'
import * as payments from './services/payments'
import * as reports from './services/reports'
import * as accounting from './services/accounting'
import * as cash from './services/cash'
import * as messaging from './services/messaging'
import * as signatures from './services/signatures'
import { saveSecrets, secretStatus } from './services/settings'
import * as hr from './services/hr'
import * as crm from './services/crm'
import * as projects from './services/projects'
import * as assets from './services/assets'
import * as budget from './services/budget'
import * as taxes from './services/taxes'
import * as imports from './services/imports'
import * as statements from './services/statements'
import * as licence from './services/licence'
import * as licensing from './services/licensing'
import * as analytics from './services/analytics'
import * as roles from './services/roles'
import * as recurring from './services/recurring'
import { listAssistant } from './services/assistant'
import * as expenses from './services/expenses'
import * as requests from './services/requests'
import * as fiscal from './services/fiscal'
import * as fiscalGuard from './services/fiscalGuard'
import { isReadAction, isVendorAdmin, VENDOR_ADMIN } from '@shared/licence'

type Handler = (ctx: Ctx, args: any) => Promise<unknown>
type Access = Module | 'public' | 'user' | ((ctx: Ctx, args: any) => Promise<Module>)

const partyModule = (args: any): Module => (args?.kind === 'supplier' ? 'suppliers' : 'clients')
const sideModule = (type: DocType): Module => (DOC_TYPES[type]?.side === 'purchase' ? 'purchases' : 'sales')
/** Droit selon le côté (vente ou achat) du document désigné par UNE clé précise : celle que lit le service appelé. */
const docModuleBy = (key: 'id' | 'documentId') => async (ctx: Ctx, args: any): Promise<Module> => {
  const d = await ctx.db.one('SELECT type FROM documents WHERE id = $1', [args?.[key]])
  if (!d) fail('Document introuvable.')
  return sideModule(d.type)
}
const docModule = docModuleBy('id')
const docModuleById = docModuleBy('documentId')

/** Envoi lié à un document : droit sur ce document ET droit « messages ». */
const docOrMessages = async (ctx: Ctx, args: any): Promise<Module> => {
  if (args?.documentId) {
    const mod = await docModuleById(ctx, args)
    if (!can(ctx.user!.role, mod)) return mod
  }
  return 'messages'
}

export const routes: Record<string, { access: Access; fn: Handler }> = {
  'auth.needsSetup': { access: 'public', fn: (ctx) => auth.needsSetup(ctx.db) },
  'auth.setup': { access: 'public', fn: auth.setup },
  'auth.changePassword': { access: 'user', fn: auth.changeOwnPassword },
  'auth.revokeOthers': { access: 'user', fn: auth.revokeOtherSessions },
  // Clés d'accès (Face ID / empreinte) : confirmation biométrique des actions sensibles (serveur web)
  'auth.passkey.list': { access: 'user', fn: webauthn.passkeyList },
  'auth.passkey.remove': { access: 'user', fn: webauthn.passkeyRemove },
  'auth.passkey.registerStart': { access: 'user', fn: webauthn.passkeyRegisterStart },
  'auth.passkey.registerFinish': { access: 'user', fn: webauthn.passkeyRegisterFinish },
  'auth.passkey.authStart': { access: 'user', fn: webauthn.passkeyAuthStart },
  'auth.profile': { access: 'user', fn: auth.getProfile },
  'auth.setAvatar': { access: 'user', fn: auth.setAvatar },

  'users.list': { access: 'users', fn: auth.listUsers },
  'users.save': { access: 'users', fn: auth.saveUser },
  'users.devices': { access: 'users', fn: (ctx) => licence.listDevices(ctx.db) },
  'users.revokeDevice': { access: 'users', fn: licence.revokeDevice },

  'settings.get': { access: 'user', fn: settings.getSettingsFor },
  // Signataires proposés dans l'éditeur de document : la liste sans les images (bien plus légère que les réglages complets)
  'settings.listSigners': { access: 'user', fn: async (ctx) => parseSignatories((await settings.getSettings(ctx.db)).signatories).map((s) => ({ id: s.id, name: s.name, title: s.title, default: s.default })) },
  'settings.save': { access: 'settings', fn: settings.saveSettings },
  // Aperçu d'un modèle de document sur une facture d'exemple (réglages en cours de saisie compris)
  'settings.docSample': {
    access: 'settings',
    fn: async (ctx, a) => {
      const { sampleDocumentHtml } = await import('./pdf')
      const company = await settings.getSettings(ctx.db)
      for (const k of ['doc_margin_top', 'doc_margin_side', 'doc_margin_bottom', 'doc_line_numbers', 'doc_terms', 'invoice_footer'] as const) if (a?.[k] !== undefined) (company as any)[k] = a[k]
      return { html: sampleDocumentHtml(company, a?.layout, typeof a?.color === 'string' ? a.color : undefined) }
    }
  },
  'licence.status': { access: 'user', fn: licence.getLicence },
  // Points du jour : filtrés dans le service selon les droits de chacun
  'assistant.list': { access: 'user', fn: listAssistant },
  'roles.get': { access: 'user', fn: roles.getRoles },
  'recurring.list': { access: 'sales', fn: recurring.listRecurring },
  'recurring.save': { access: 'sales', fn: recurring.saveRecurring },
  'recurring.fromDocument': { access: 'sales', fn: recurring.fromDocument },
  'recurring.delete': { access: 'sales', fn: recurring.deleteRecurring },
  'recurring.runDue': { access: 'sales', fn: recurring.runDue },
  'recurring.upcoming': { access: 'sales', fn: recurring.upcoming },
  'roles.save': { access: 'users', fn: roles.saveRoles },
  // Aperçu HTML d'un document (droits contrôlés par printable via documents.get)
  'documents.preview': {
    access: 'user',
    fn: async (ctx, a) => {
      const { printable } = await import('./printing')
      const p = await printable(ctx, Number(a?.id), a?.format === 'ticket' ? 'ticket' : 'a4', false, { duplicata: !!a?.duplicata })
      return { html: p.html, filename: p.filename }
    }
  },
  'licence.activate': { access: 'settings', fn: licence.activateLicence },
  'licensing.status': { access: 'licensing', fn: licensing.vendorStatus },
  'licensing.list': { access: 'licensing', fn: licensing.listIssued },
  'licensing.issue': { access: 'licensing', fn: licensing.issueLicence },
  'licensing.revoke': { access: 'licensing', fn: licensing.revokeIssued },
  'licensing.importRegistry': { access: 'licensing', fn: licensing.importRegistry },
  'licensing.cloudConfig': { access: 'licensing', fn: licensing.cloudConfig },
  'licensing.cloudSaveConfig': { access: 'licensing', fn: licensing.cloudSaveConfig },
  'licensing.cloudList': { access: 'licensing', fn: licensing.cloudList },
  'licensing.cloudInfo': { access: 'licensing', fn: licensing.cloudInfo },
  'licensing.cloudCreate': { access: 'licensing', fn: licensing.cloudCreate },
  'licensing.cloudAction': { access: 'licensing', fn: licensing.cloudAction },
  'taxes.list': { access: 'user', fn: taxes.listTaxes },
  'taxes.save': { access: 'settings', fn: taxes.saveTax },
  'taxes.delete': { access: 'settings', fn: taxes.deleteTax },
  'taxes.importPresets': { access: 'settings', fn: taxes.importTaxPresets },
  'taxes.guide': { access: 'user', fn: taxes.countryTaxGuide },
  // Droits vérifiés par type de données dans le service
  'imports.run': { access: 'user', fn: imports.runImport },

  'parties.list': { access: async (_c, a) => partyModule(a), fn: parties.listParties },
  'parties.get': {
    access: async (ctx, a) => {
      const p = await ctx.db.one('SELECT kind FROM parties WHERE id = $1', [a?.id])
      return partyModule(p)
    },
    fn: parties.getParty
  },
  'parties.save': { access: async (_c, a) => partyModule(a), fn: parties.saveParty },
  // Listes de choix utilisées dans les documents : accessibles à qui gère le côté concerné.
  'parties.options': {
    access: async (_c, a) => (a?.kind === 'supplier' ? 'purchases' : 'sales'),
    fn: (ctx, a) => ctx.db.query('SELECT id, code, name, payment_terms FROM parties WHERE kind = $1 AND active ORDER BY name', [a.kind])
  },

  'products.list': { access: 'user', fn: products.listProducts },
  'products.categories': { access: 'user', fn: products.listCategories },
  'products.save': { access: 'products', fn: products.saveProduct },
  'products.image': { access: 'products', fn: products.getProductImage },

  'documents.list': {
    access: async (_c, a) => {
      const types: DocType[] = Array.isArray(a?.types) ? a.types : []
      if (!types.length || types.some((t) => !Object.hasOwn(DOC_TYPES, String(t)))) fail('Type de document inconnu.')
      // Ventes et achats ne se mélangent pas : sinon le droit sur l'un ouvrirait la liste de l'autre
      if (new Set(types.map(sideModule)).size > 1) fail('Types de documents incompatibles.')
      return sideModule(types[0])
    },
    fn: documents.listDocuments
  },
  'documents.get': { access: docModule, fn: documents.getDocument },
  // Désignations déjà utilisées, proposées pendant la saisie d'une ligne (même côté : ventes ou achats)
  'documents.searchDesignations': { access: async (_c, a) => sideModule(a?.type), fn: documents.searchDesignations },
  'documents.save': {
    access: async (ctx, a) => (a?.id ? docModule(ctx, a) : sideModule(a?.type)),
    fn: documents.saveAndMaybeValidate
  },
  'documents.delete': { access: docModule, fn: documents.deleteDraft },
  'documents.validate': { access: docModule, fn: documents.validateDocument },
  'documents.cancel': { access: docModule, fn: documents.cancelDocument },
  'documents.purge': { access: docModule, fn: documents.purgeDocument },
  'documents.convert': { access: docModule, fn: documents.convertDocument },
  'documents.duplicate': { access: docModule, fn: documents.duplicateDocument },

  'stock.movements': { access: 'stock', fn: stock.listMovements },
  'stock.inventory': { access: 'stock', fn: stock.recordInventory },
  'stock.adjust': { access: 'stock', fn: stock.adjustStock },
  'stock.valuation': { access: 'stock', fn: reports.stockValuation },

  'payments.list': { access: 'payments', fn: payments.listPayments },
  'payments.add': { access: 'payments', fn: payments.addPayment },
  'payments.delete': { access: 'payments', fn: payments.deletePayment },

  'reports.dashboard': { access: 'dashboard', fn: reports.dashboard },
  'live.stats': { access: 'dashboard', fn: reports.live },
  'reports.sales': { access: 'reports', fn: reports.salesReport },
  'reports.audit': { access: 'users', fn: reports.auditLog },
  'analytics.catalog': { access: 'reports', fn: analytics.catalog },
  'analytics.run': { access: 'reports', fn: (ctx, a) => analytics.runAnalysis(ctx, analytics.resolvePreset(a)) },
  'analytics.values': { access: 'reports', fn: analytics.dimensionValues },
  'analytics.reports': { access: 'reports', fn: analytics.listReports },
  'analytics.save': { access: 'reports', fn: analytics.saveReport },
  'analytics.delete': { access: 'reports', fn: analytics.deleteReport },
  'analytics.pinned': { access: 'reports', fn: analytics.pinned },
  'analytics.alerts': { access: 'reports', fn: analytics.alerts },

  'cash.current': { access: 'cash', fn: cash.current },
  'cash.open': { access: 'cash', fn: cash.open },
  'cash.sale': { access: 'cash', fn: cash.sale },
  'cash.movement': { access: 'cash', fn: cash.movement },
  'cash.close': { access: 'cash', fn: cash.close },
  'cash.history': { access: 'cash', fn: cash.history },
  'cash.detail': { access: 'cash', fn: cash.detail },
  'cash.options': { access: 'cash', fn: cash.options },

  'accounting.accounts': { access: 'accounting', fn: accounting.listAccounts },
  'accounting.saveAccount': { access: 'accounting', fn: accounting.saveAccount },
  'accounting.balanceSheet': { access: 'accounting', fn: statements.balanceSheet },
  'declarations.month': { access: 'accounting', fn: statements.monthlyDeclarations },
  'accounting.entries': { access: 'accounting', fn: accounting.listEntries },
  'accounting.ledger': { access: 'accounting', fn: accounting.ledger },
  'accounting.balance': { access: 'accounting', fn: accounting.trialBalance },
  'accounting.income': { access: 'accounting', fn: accounting.incomeStatement },
  'accounting.saveEntry': { access: 'accounting', fn: accounting.saveManualEntry },
  'accounting.deleteEntry': { access: 'accounting', fn: accounting.deleteManualEntry },
  'accounting.missing': { access: 'accounting', fn: accounting.missingCount },
  'accounting.generateMissing': { access: 'accounting', fn: accounting.generateMissing },

  // Exercices comptables : ouverture et clôture demandent en plus le droit « Validation financière »
  'fiscal.list': { access: 'accounting', fn: fiscal.listFiscalYears },
  'fiscal.preview': { access: 'accounting', fn: fiscal.previewClosing },
  'fiscal.open': { access: 'accounting', fn: fiscal.openFiscalYear },
  'fiscal.close': { access: 'accounting', fn: fiscal.closeFiscalYear },
  'fiscal.reopen': { access: 'accounting', fn: fiscal.reopenFiscalYear },
  'fiscal.delete': { access: 'accounting', fn: fiscal.deleteFiscalYear },
  'fiscalGuard.get': { access: 'accounting', fn: fiscalGuard.getGuard },
  'fiscalGuard.challenge': { access: 'accounting', fn: fiscalGuard.challenge },
  'fiscalGuard.totp': { access: 'accounting', fn: fiscalGuard.totpStart },
  'fiscalGuard.save': { access: 'accounting', fn: fiscalGuard.saveGuard },

  'settings.secrets': { access: 'settings', fn: secretStatus },
  'settings.saveSecrets': { access: 'settings', fn: saveSecrets },

  // Communications : le droit sur le document est vérifié en plus du droit « messages ».
  'messages.templates': { access: 'messages', fn: messaging.listTemplates },
  'messages.saveTemplate': { access: 'settings', fn: messaging.saveTemplate },
  'messages.preview': { access: docOrMessages, fn: messaging.preview },
  'messages.sendEmail': { access: docOrMessages, fn: messaging.sendEmail },
  'messages.sendDocument': { access: docOrMessages, fn: messaging.sendDocument },
  'messages.sendSms': { access: docOrMessages, fn: messaging.sendSms },
  'messages.test': { access: 'settings', fn: messaging.sendTest },
  'messages.verify': { access: 'settings', fn: messaging.verifySmtp },
  'messages.log': { access: 'messages', fn: messaging.listLog },
  'messages.remind': { access: docOrMessages, fn: messaging.remind },
  'messages.remindAll': { access: 'messages', fn: messaging.remindAll },

  'signatures.list': { access: docModuleById, fn: signatures.listSignatures },
  'signatures.signOnSite': { access: docModuleById, fn: signatures.signOnSite },
  'signatures.request': { access: docModuleById, fn: signatures.createRequest },

  // Stock avancé
  'warehouses.options': { access: 'user', fn: (ctx) => ctx.db.query('SELECT id, code, name FROM warehouses WHERE active ORDER BY id') },
  'stock.warehouses': { access: 'stock', fn: stock.listWarehouses },
  'stock.saveWarehouse': { access: 'stock', fn: stock.saveWarehouse },
  'stock.byWarehouse': { access: 'stock', fn: stock.stockByWarehouse },
  'stock.transfer': { access: 'stock', fn: stock.transfer },
  'stock.transfers': { access: 'stock', fn: stock.listTransfers },
  'stock.lots': { access: 'stock', fn: stock.listLots },
  'stock.trace': { access: 'stock', fn: stock.traceLot },

  // Ressources humaines et paie
  'hr.params': { access: 'hr', fn: (ctx) => hr.getParams(ctx.db) },
  'hr.saveParams': { access: 'hr', fn: hr.saveParams },
  'hr.employees': { access: 'hr', fn: hr.listEmployees },
  'hr.saveEmployee': { access: 'hr', fn: hr.saveEmployee },
  'hr.runs': { access: 'hr', fn: hr.listRuns },
  'hr.run': { access: 'hr', fn: hr.getRun },
  'hr.prepareRun': { access: 'hr', fn: hr.prepareRun },
  'hr.setVariables': { access: 'hr', fn: hr.setVariables },
  'hr.deleteRun': { access: 'hr', fn: hr.deleteRun },
  'hr.validateRun': { access: 'hr', fn: hr.validateRun },
  'hr.payRun': { access: 'hr', fn: hr.payRun },
  'hr.payslipsHtml': { access: 'hr', fn: hr.payslipsHtml },
  'hr.declaration': { access: 'hr', fn: hr.declaration },
  'hr.leaves': { access: 'hr', fn: hr.listLeaves },
  'hr.saveLeave': { access: 'hr', fn: hr.saveLeave },
  'hr.decideLeave': { access: 'hr', fn: hr.decideLeave },

  // CRM
  'crm.list': { access: 'crm', fn: crm.listOpportunities },
  'crm.get': { access: 'crm', fn: crm.getOpportunity },
  'crm.save': { access: 'crm', fn: crm.saveOpportunity },
  'crm.move': { access: 'crm', fn: crm.moveStage },
  'crm.saveActivity': { access: 'crm', fn: crm.saveActivity },
  'crm.toggleActivity': { access: 'crm', fn: crm.toggleActivity },
  'crm.agenda': { access: 'crm', fn: crm.agenda },
  'crm.partyTimeline': { access: 'crm', fn: crm.partyTimeline },
  'crm.pipeline': { access: 'crm', fn: crm.pipeline },
  'crm.createQuote': { access: async (ctx) => (can(ctx.user!.role, 'sales') ? 'crm' : 'sales'), fn: crm.createQuote },
  'crm.clients': { access: 'crm', fn: (ctx) => ctx.db.query("SELECT id, name FROM parties WHERE kind = 'client' AND active ORDER BY name") },

  // Projets
  'projects.list': { access: 'projects', fn: projects.listProjects },
  'projects.get': { access: 'projects', fn: projects.getProject },
  'projects.save': { access: 'projects', fn: projects.saveProject },
  'projects.saveTime': { access: 'projects', fn: projects.saveTime },
  'projects.deleteTime': { access: 'projects', fn: projects.deleteTime },
  'projects.myWeek': { access: 'projects', fn: projects.myWeek },
  'projects.invoiceTime': { access: async (ctx) => (can(ctx.user!.role, 'sales') ? 'projects' : 'sales'), fn: projects.invoiceTime },
  'projects.options': { access: 'user', fn: projects.projectOptions },
  'projects.saveExpense': { access: 'projects', fn: projects.saveExpense },
  'projects.deleteExpense': { access: 'projects', fn: projects.deleteExpense },
  'projects.invoiceExpenses': { access: async (ctx) => (can(ctx.user!.role, 'sales') ? 'projects' : 'sales'), fn: projects.invoiceExpenses },
  'projects.saveTask': { access: 'projects', fn: projects.saveTask },
  'projects.moveTask': { access: 'projects', fn: projects.moveTask },
  'projects.deleteTask': { access: 'projects', fn: projects.deleteTask },
  'projects.users': { access: 'projects', fn: projects.projectUsers },
  'projects.clients': { access: 'projects', fn: (ctx) => ctx.db.query("SELECT id, name FROM parties WHERE kind = 'client' AND active ORDER BY name") },

  // Immobilisations
  'assets.list': { access: 'assets', fn: assets.listAssets },
  'assets.save': { access: 'assets', fn: assets.saveAsset },
  'assets.postYear': { access: 'assets', fn: assets.postYear },
  'assets.dispose': { access: 'assets', fn: assets.dispose },
  'assets.accounts': { access: 'assets', fn: (ctx) => ctx.db.query("SELECT number, label FROM accounts WHERE active AND number ~ '^2[1-4]' ORDER BY number") },

  // Dépenses de l'entreprise : chaque étape vérifie son droit (approbation, paiement) dans le service
  'expenses.list': { access: 'expenses', fn: expenses.listExpenses },
  'expenses.get': { access: 'expenses', fn: expenses.getExpense },
  'expenses.save': { access: 'expenses', fn: expenses.saveExpense },
  'expenses.submit': { access: 'expenses', fn: expenses.submitExpense },
  'expenses.delete': { access: 'expenses', fn: expenses.deleteExpense },
  'expenses.decide': { access: 'approvals', fn: expenses.decideExpense },
  'expenses.pay': { access: 'finance', fn: expenses.payExpense },
  'expenses.unpay': { access: 'finance', fn: expenses.unpayExpense },

  // Expressions de besoin : visa, validation financière et commande contrôlés à chaque étape
  'requests.list': { access: 'requests', fn: requests.listRequests },
  'requests.get': { access: 'requests', fn: requests.getRequest },
  'requests.save': { access: 'requests', fn: requests.saveRequest },
  'requests.submit': { access: 'requests', fn: requests.submitRequest },
  'requests.delete': { access: 'requests', fn: requests.deleteRequest },
  'requests.decide': { access: 'requests', fn: requests.decideRequest },
  'requests.order': { access: 'purchases', fn: requests.orderRequest },
  'requests.close': { access: 'purchases', fn: requests.closeRequest },
  'requests.suppliers': { access: 'purchases', fn: (ctx) => ctx.db.query("SELECT id, code, name FROM parties WHERE kind = 'supplier' AND active ORDER BY name") },

  // Budgets et trésorerie
  'budget.get': { access: 'budget', fn: budget.getBudget },
  'budget.saveLine': { access: 'budget', fn: budget.saveBudgetLine },
  'budget.deleteLine': { access: 'budget', fn: budget.deleteBudgetLine },
  'budget.copyFromActual': { access: 'budget', fn: budget.copyFromActual },
  'budget.forecast': { access: 'budget', fn: budget.forecast },
  'budget.forecasts': { access: 'budget', fn: budget.listForecasts },
  'budget.saveForecast': { access: 'budget', fn: budget.saveForecast },
  'budget.deleteForecast': { access: 'budget', fn: budget.deleteForecast }
}

/** Noms de tous les appels du routeur (contrôle du catalogue MCP, tests). */
export const CALLS = Object.keys(routes)

export type CallResult ={ ok: true; data: unknown } | { ok: false; error: string }

/** Toujours permis, même licence expirée : se mettre en règle (raison sociale, comptes, licence). */
const LICENCE_FREE = new Set(['licence.status', 'licence.activate', 'settings.get', 'settings.save', 'settings.docSample', 'users.list', 'users.save', 'users.devices', 'users.revokeDevice', 'auth.changePassword', 'auth.revokeOthers', 'auth.passkey.list', 'auth.passkey.remove', 'auth.passkey.registerStart', 'auth.passkey.registerFinish', 'auth.passkey.authStart'])

export async function call(ctx: Ctx, name: string, args: unknown): Promise<CallResult> {
  try {
    // Matrice des droits de la société (rôles personnalisés), propre à la base de cette requête
    return await roles.withRolePermissions(ctx.db, () => dispatch(ctx, name, args))
  } catch (e) {
    if (e instanceof AppError) return { ok: false, error: e.message }
    // Valeur que la base refuse (identifiant qui n'est pas un nombre, date impossible…) : demande invalide, pas une panne
    if (['22P02', '22003', '22007', '22008', '22001', '23503', '23514'].includes(String((e as any)?.code))) return { ok: false, error: 'Valeur invalide dans la demande.' }
    // Valeur déjà prise (numéro, code, référence en double) : message clair au lieu d'une « erreur technique »
    if (String((e as any)?.code) === '23505') return { ok: false, error: 'Cette valeur existe déjà (numéro, code ou référence en double) : choisissez-en une autre.' }
    // Le détail (requête SQL, chemin de fichier…) reste dans le journal du serveur
    const ref = randomBytes(4).toString('hex')
    console.error(`[${name}] incident ${ref}`, e)
    return { ok: false, error: `Erreur technique (référence ${ref}). Réessayez ; si le problème persiste, communiquez cette référence à l'assistance.` }
  }
}

async function dispatch(ctx: Ctx, name: string, args: unknown): Promise<CallResult> {
  {
    // Les services attendent un objet : toute autre forme (texte, nombre, liste) vaut « aucun argument »
    if (args === null || typeof args !== 'object' || Array.isArray(args)) args = {}
    const route = Object.hasOwn(routes, String(name)) ? routes[name] : undefined
    if (!route) fail(`Action inconnue : ${String(name).slice(0, 60)}`)
    if (route.access !== 'public') {
      if (!ctx.user) fail('Session expirée, veuillez vous reconnecter.')
      let mod: Module | null = null
      if (route.access !== 'user') {
        mod = typeof route.access === 'function' ? await route.access(ctx, args) : route.access
        if (!can(ctx.user.role, mod)) fail("Vous n'avez pas les droits pour cette action.")
        // Attribution des licences : réservée au compte administrateur de l'éditeur, quel que soit le rôle
        if (mod === 'licensing' && (ctx.client || !isVendorAdmin(ctx.user))) fail(`L'attribution des licences est réservée au compte administrateur de l'éditeur (${VENDOR_ADMIN}).`)
      }
      // Copie en ligne d'un serveur d'entreprise : consultation seule, la saisie se fait sur ce serveur
      if (!isReadAction(name) && (await licence.licenceStatus(ctx.db)).mirror)
        fail("Cette base est la copie en ligne du serveur de votre entreprise : elle se consulte, mais la saisie se fait sur le serveur de l'entreprise.")
      // Licence : module inclus, et écriture seulement si la licence (ou l'évaluation) est valide.
      if (!LICENCE_FREE.has(name)) {
        await licence.enforceLicence(ctx.db, name, mod, isReadAction(name))
        await licence.enforceTrialQuota(ctx.db, name, args)
      }
    }
    return { ok: true, data: await route.fn(ctx, args) }
  }
}
