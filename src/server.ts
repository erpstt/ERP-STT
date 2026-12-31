import {dominicanReportAction} from './modules/reports/dominican-report.service.js';
import {dominicanFiscalAction} from './modules/reports/dominican-fiscal.service.js';
import {pendingCostControl} from './modules/reports/pending-cost-control.service.js';
import {publicCsat} from './modules/support/support-csat.service.js';
import {enqueueCustomerEmail,customerEmailFile} from './modules/notifications/customer-personal-email.js';
import {startStatementReplySync} from './modules/notifications/statement-replies.js';
import {supportQualityAction,supportQualityDownload} from './modules/support/support-quality.service.js';
import {electronicInvoicing} from './modules/electronic-invoicing/facturaencr.service.js';
import {withholdingReportOptions,runWithholdingReport,exportWithholdingExcel} from './modules/reports/withholding-report.service.js';
import {supplierInvoiceDelete} from './modules/purchasing-catalogs/supplier-invoice-delete.service.js';
import {supplierPaymentRpc} from './modules/purchasing-catalogs/supplier-payment-security.service.js';
import {runCustomerFeesReport} from './modules/reports/customer-fees-report.service.js';
import {journalViewDetail,voidJournalFromCatalog} from './modules/accounting-catalogs/journal-entry.service.js';
import {journalLocationCorrection} from './modules/accounting-catalogs/journal-location-correction.service.js';
import {downloadDocumentSnapshot} from './modules/reports/document-snapshot-pdf.service.js';
import {downloadCustomerFeesPdf} from './modules/sales-catalogs/customer-payment-fees-pdf.service.js';
import {isFinancialReportRoute,requireReportAccess,reportForRoute,availableReports} from './modules/reports/report-access.service.js';
import {professionalServicesReport} from './modules/reports/professional-services-report.service.js';
import {runClassifiedReceivables,setReceivableDiscount,exportClassifiedReceivables,currencyGroups} from './modules/reports/classified-receivables.service.js';
import {contentSecurityPolicy} from './core/security/content-security-policy.js';
import{rateCatalogs,rateRpc}from'./modules/configuration-catalogs/rate-security.service.js';
import{canonicalRequestTarget}from'./core/security/request-path.js';
import { genericRouteAction } from './core/security/generic-route-action.js';
import{withDeviceContext}from'./core/security/device-context.js';
import{accessAdminRpc}from'./modules/security-catalogs/access-admin.service.js';
import{organizationMasters,organizationMasterRpc}from'./modules/organization-catalogs/organization-master.service.js';
import{fiscalClosurePermissionOptions,setFiscalClosurePermission}from'./modules/organization-catalogs/fiscal-closure-permission.service.js';
import{entityMasters,entityMasterRpc}from'./modules/entity-catalogs/entity-master.service.js';
import{taxCatalogs,taxCatalogRpc}from'./modules/configuration-catalogs/tax-catalog.service.js';
import{inventoryGlobalRpc}from'./modules/inventory-catalogs/inventory-global.service.js';
import {inventoryMasterRpc} from './modules/inventory-catalogs/inventory-master.service.js';
import {inventoryBalanceOptions} from './modules/inventory-catalogs/inventory-balance-security.service.js';
import {scheduledReportsAction,startScheduledReports} from './modules/reports/scheduled-reports.service.js';
import { budgetAction } from './modules/budget/budget.service.js';
import { statementSettings, customerStatement, startStatementNotifications } from './modules/notifications/customer-statement.js';
import { notificationSettings, paymentNotifications, startEmailNotifications } from './modules/notifications/email-notification.service.js';
import { salesInvoiceTemplateSettings } from './modules/notifications/sales-invoice-email.js';
import { downloadSalesInvoicePdf, sendSalesInvoiceEmail } from './modules/notifications/sales-invoice-delivery.service.js';
import { expenseApprovalTemplateSettings, startExpenseApprovalNotifications } from './modules/notifications/expense-approval-email.js';
import { paymentRequestApprovedTemplateSettings, startPaymentRequestApprovedNotifications } from './modules/notifications/payment-request-approved-email.js';
import { paymentRequestApprovalReminderTemplateSettings, startPaymentRequestApprovalReminderNotifications } from './modules/notifications/payment-request-approval-reminder-email.js';
import { userInvitationTemplateSettings, userPasswordRecoveryTemplateSettings } from './modules/notifications/user-invitation-email.js';
import {supportAction,supportFile,startSupportNotifications} from './modules/support/support.service.js';
import { startTaxCalendarNotifications, taxCalendarAction, taxCalendarDocument } from './modules/tax-calendar/tax-calendar.service.js';
import { taxObligationCatalogAction } from './modules/tax-calendar/tax-obligation-catalog.service.js';
import { recordActorAudit } from './modules/audit-catalogs/record-actor-audit.service.js';
import { withAuditExecution } from './core/database/audit-context.js';
import { withSupabaseRequestSignal } from './core/database/supabase.client.js';
import { resetRuntimePerformanceMetrics, runtimePerformanceSnapshot, withRequestPerformance } from './core/performance/runtime-metrics.js';
import { paymentRequests } from './modules/treasury-catalogs/payment-requests.service.js';
import { paymentBatchAccess, paymentBatchOptions, savePaymentBatchBankSettings, paymentBatchCandidates, paymentBatchReport, paymentBatchDetail, generatePaymentBatch, downloadPaymentBatch, markPaymentBatchSent, cancelPaymentBatch, applyPaymentBatchReference, applyPaymentBatchResponse } from './modules/treasury-catalogs/payment-batches.service.js';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { authController } from './modules/auth/auth.module.js';
import { createCountry, deleteCountry, listCountries, updateCountry } from './modules/countries/countries.module.js';
import { createCatalogRow, deleteCatalogRow, getCoreCatalog, listCatalogRows, updateCatalogRow } from './modules/core-catalogs/core-catalogs.module.js';
import{coreDictionaries,coreDictionaryRpc}from'./modules/core-catalogs/core-dictionary.service.js';
import{numberSequenceRpc}from'./modules/core-catalogs/number-sequence.service.js';
import{transactionTypeRpc}from'./modules/core-catalogs/transaction-type.service.js';
import{statusMasterRpc}from'./modules/core-catalogs/status-master.service.js';
import{globalConfigurations,globalConfigurationRpc}from'./modules/core-catalogs/global-configuration.service.js';
import{localeCatalogs,localeCatalogRpc}from'./modules/core-catalogs/locale-catalog.service.js';
import { createSecurityRow, deleteSecurityRow, getSecurityCatalog, listSecurityRows, listUserSubsidiaryOptions, updateSecurityRow } from './modules/security-catalogs/security-catalogs.module.js';
import { assertRoleAccess, isRoleAccessResource, myRoleAccess, roleAccessMatrix, saveRoleAccessMatrix } from './modules/security-catalogs/role-access-matrix.module.js';
import { listSubsidiaryApprovers, createOrganizationRow, deleteOrganizationRow, getOrganizationCatalog, getOrganizationRow, listOrganizationRows, updateOrganizationRow } from './modules/organization-catalogs/organization-catalogs.module.js';
import { exportCostCenters } from './modules/organization-catalogs/cost-center-export.service.js';
import { exportOrganizationCatalog } from './modules/organization-catalogs/organization-catalog-export.service.js';
import { listCostCentersByUpApprover, reassignCostCenterUpApprover, upApproverOptions, upApproverSelectorOptions } from './modules/organization-catalogs/up-approvers.service.js';
import { assertExchangeRateAccess, createConfigurationRow, deleteConfigurationRow, getConfigurationCatalog, listConfigurationRows, suggestConsolidatedExchangeRate, updateConfigurationRow } from './modules/configuration-catalogs/configuration-catalogs.module.js';
import { accountingCatalogs, createAccountingRow, deleteAccountingRow, getAccountingCatalog, listAccountingRows, updateAccountingRow } from './modules/accounting-catalogs/accounting-catalogs.module.js';
import { createJournalEntry, updateJournalEntry, journalEntryOptions, journalEntryDetail, journalEntrySupports } from './modules/accounting-catalogs/journal-entry.service.js';
import { fxRevaluation } from './modules/accounting-catalogs/fx-revaluation.service.js';
import { importJournalCsv } from './modules/accounting-catalogs/journal-import.service.js';
import { OpeningBalanceFilesValidationError, openingBalances } from './modules/accounting-catalogs/opening-balances.service.js';
import { supplierInvoiceReceiptSource, saveSupplierInvoice, supplierInvoiceAccess, supplierInvoiceFormOptions } from './modules/purchasing-catalogs/supplier-invoice.service.js';
import { importSupplierInvoices } from './modules/purchasing-catalogs/supplier-invoice-bulk.service.js';
import {supplierInvoiceView} from './modules/purchasing-catalogs/supplier-invoice-view.service.js';
import {runManagerialDashboard} from './modules/reports/managerial-dashboard.service.js';

import { supplierInvoiceRpc, SupplierInvoiceDuplicateError } from './modules/purchasing-catalogs/supplier-invoice-security.service.js';
import { saveSupplierNote, supplierNoteAccess, supplierNoteOptions } from './modules/purchasing-catalogs/supplier-note.service.js';
import{salesInvoiceRpc}from'./modules/sales-catalogs/sales-invoice-security.service.js';
import { saveSalesInvoice, setSalesInvoicePdfLineUnification, voidSalesInvoice } from './modules/sales-catalogs/sales-invoice.service.js';
import { salesWorkflowOptions, salesDocuments, salesDocumentDetail, salesDocumentEditContext, salesDocumentSource, salesDeliveryInvoiceSource, saveSalesInvoiceFromDelivery, saveSalesDocument, deleteSalesDocument } from './modules/sales-catalogs/sales-workflow.service.js';
import { registerCustomerAdvance, customerPaymentOptions, customerPaymentReport, customerPaymentDetail, saveCustomerPayment, deleteCustomerPayment } from './modules/sales-catalogs/customer-payment.service.js';
import { downloadCustomerPaymentPdf } from './modules/sales-catalogs/customer-payment-pdf.service.js';
import { saveSalesNote, salesNoteRpc } from './modules/sales-catalogs/sales-note.service.js';
import { createBankingRow, deleteBankingRow, getBankingCatalog, listBankingRows, listBankStatementAccountOptions, updateBankingRow } from './modules/banking-catalogs/banking-catalogs.module.js';
import { createTreasuryRow, deleteTreasuryRow, getTreasuryCatalog, listTreasuryRows, updateTreasuryRow } from './modules/treasury-catalogs/treasury-catalogs.module.js';
import { treasuryWorkspace, saveTreasuryOperation, saveTreasurySchedule, deleteTreasurySchedule } from './modules/treasury-catalogs/treasury-workspace.service.js';
import { createEntityRow, deleteEntityRow, getEntityCatalog, listEntityRows, updateEntityRow } from './modules/entity-catalogs/entity-catalogs.module.js';
import { exportEntityCatalog, isEntityExportCatalog } from './modules/entity-catalogs/entity-export.service.js';
import { createInventoryRow, deleteInventoryRow, getInventoryCatalog, listInventoryRows, updateInventoryRow } from './modules/inventory-catalogs/inventory-catalogs.module.js';
import { createSalesRow, deleteSalesRow, getSalesCatalog, listSalesRows, updateSalesRow } from './modules/sales-catalogs/sales-catalogs.module.js';
import { createTransactionEngineRow, deleteTransactionEngineRow, getTransactionEngineCatalog, listTransactionEngineRows, updateTransactionEngineRow } from './modules/transaction-engine-catalogs/transaction-engine-catalogs.module.js';
import { createPurchasingRow, deletePurchasingRow, getPurchasingCatalog, listPurchasingRows, updatePurchasingRow } from './modules/purchasing-catalogs/purchasing-catalogs.module.js';
import { createExpenseRow, deleteExpenseRow, getExpenseCatalog, listExpenseRows, updateExpenseRow } from './modules/expense-catalogs/expense-catalogs.module.js';
import { createFixedAssetRow, deleteFixedAssetRow, getFixedAssetCatalog, listFixedAssetRows, updateFixedAssetRow } from './modules/fixed-asset-catalogs/fixed-asset-catalogs.module.js';
import { assetCategoryOptions, assetCategoryReport, saveAssetCategory, deleteAssetCategory } from './modules/fixed-asset-catalogs/asset-category.service.js';
import { fixedAssetProposalReport, processFixedAssetProposals, fixedAssetOptions, fixedAssetReport, saveFixedAsset, depreciationPreview, runDepreciation, fixedAssetDetail, fixedAssetAnalytics, fixedAssetDisposalAccounting, fixedAssetOperationOptions, fixedAssetOperationReport, saveFixedAssetOperation, deleteFixedAssetOperation } from './modules/fixed-asset-catalogs/fixed-assets.service.js';
import { exportFixedAssets } from './modules/fixed-asset-catalogs/fixed-asset-export.service.js';
import { exportAssetCategories } from './modules/fixed-asset-catalogs/asset-category-export.service.js';
import { createWorkflowRow, deleteWorkflowRow, getWorkflowCatalog, listWorkflowRows, updateWorkflowRow } from './modules/workflow-catalogs/workflow-catalogs.module.js';
import { approvalEngine } from './modules/workflow-catalogs/approval-engine.service.js';
import { createDocumentRow, deleteDocumentRow, getDocumentCatalog, listDocumentRows, updateDocumentRow } from './modules/document-catalogs/document-catalogs.module.js';
import { pdfTemplates, downloadPdfTemplatePreview } from './modules/document-catalogs/pdf-template.service.js';
import { createAuditRow, deleteAuditRow, getAuditCatalog, listAuditRows, updateAuditRow } from './modules/audit-catalogs/audit-catalogs.module.js';
import { createConsolidationRow, deleteConsolidationRow, getConsolidationCatalog, listConsolidationRows, updateConsolidationRow } from './modules/consolidation-catalogs/consolidation-catalogs.module.js';
import { consolidationInit, consolidationOptions, consolidationProcess, consolidationPublish, consolidationTranslate, consolidationWorksheet } from './modules/consolidation-catalogs/financial-consolidation.service.js';
import { createAiRow, deleteAiRow, getAiCatalog, listAiRows, updateAiRow } from './modules/ai-catalogs/ai-catalogs.module.js';
import { listUserCompanies, selectUserCompany } from './modules/auth/services/company-access.service.js';
import { listUserRoles, selectUserRole } from './modules/auth/services/role-access.service.js';
import { getLanguagePreference, setLanguagePreference } from './modules/auth/services/language-preference.service.js';
import { bootstrapSession } from './modules/auth/services/bootstrap.service.js';
import { SessionAuthenticationError } from './modules/auth/services/session.service.js';
import {assertAuthOrigin,clearRefreshCookie,publicAuthSession,readSessionHint,refreshSetCookie,SessionRenewalError} from './modules/auth/services/session-credentials.js';
import {logoutSession,renewSession} from './modules/auth/services/session-renewal.service.js';
import { assertRequestAccess, invalidateRequestAccess } from './modules/auth/services/request-access.service.js';
import { changePassword } from './modules/auth/services/password-history.service.js';
import { completePasswordRecovery, PasswordRecoveryError, requestPasswordRecovery } from './modules/auth/services/password-recovery.service.js';
import { completePasswordInvitation, createSecurityUser, sendExistingUserPasswordLink, UserProvisioningError, validatePasswordAccessContinuation } from './modules/auth/services/user-provisioning.service.js';
import { error, json } from './core/interceptors/http-response.js';
import { turnstilePublicConfig, verifyTurnstileToken, TurnstileValidationError } from './core/security/turnstile.service.js';
import { assertLoginAllowed, clearLoginFailures, LoginRateLimitError, recordLoginFailure } from './core/security/login-rate-limit.js';
import { publicRequestError, type PublicFailureStatus } from './core/security/public-request-errors.js';
import { consultarYGuardarTipoDeCambioRD } from './modules/configuration-catalogs/services/dominican-republic-exchange-rate.service.js';
import { iniciarProgramacionTipoCambioRD } from './modules/configuration-catalogs/services/dominican-republic-exchange-rate.scheduler.js';
import { consultarYGuardarTipoDeCambioCR } from './modules/configuration-catalogs/services/costa-rica-exchange-rate.service.js';
import { iniciarProgramacionTipoCambioCR } from './modules/configuration-catalogs/services/costa-rica-exchange-rate.scheduler.js';
import { consultarYGuardarTipoDeCambioGT } from './modules/configuration-catalogs/services/guatemala-exchange-rate.service.js';
import { iniciarProgramacionTipoCambioGT } from './modules/configuration-catalogs/services/guatemala-exchange-rate.scheduler.js';
import { consultarYGuardarTipoDeCambioJM } from './modules/configuration-catalogs/services/jamaica-exchange-rate.service.js';
import { iniciarProgramacionTipoCambioJM } from './modules/configuration-catalogs/services/jamaica-exchange-rate.scheduler.js';
import { consultarYGuardarTipoDeCambioCO } from './modules/configuration-catalogs/services/colombia-exchange-rate.service.js';
import { iniciarProgramacionTipoCambioCO } from './modules/configuration-catalogs/services/colombia-exchange-rate.scheduler.js';
import { consultarYGuardarTipoDeCambioAR } from './modules/configuration-catalogs/services/argentina-exchange-rate.service.js';
import { iniciarProgramacionTipoCambioAR } from './modules/configuration-catalogs/services/argentina-exchange-rate.scheduler.js';
import { consultarYGuardarTipoDeCambioNI } from './modules/configuration-catalogs/services/nicaragua-exchange-rate.service.js';
import { iniciarProgramacionTipoCambioNI } from './modules/configuration-catalogs/services/nicaragua-exchange-rate.scheduler.js';
import { consultarYGuardarTipoDeCambioPE } from './modules/configuration-catalogs/services/peru-exchange-rate.service.js';
import { iniciarProgramacionTipoCambioPE } from './modules/configuration-catalogs/services/peru-exchange-rate.scheduler.js';
import { accountingReportOptions, bankReconciliationAction, executePendingInvoiceReclassification, pendingInvoiceReversalOptions, previewPendingInvoiceReclassification, purchaseTransactionSupport, reverseJournalEntry, reversePendingInvoiceJournal, runAccountingReport } from './modules/reports/accounting-reports.service.js';
import {previewBankStatement} from './modules/reports/bank-statement-preview.service.js';
import { renderAccountingPdf } from './modules/reports/accounting-pdf.service.js';
import { exportGeneralLedger } from './modules/reports/general-ledger-export.service.js';
import { exportSettledInvoiceExcel, exportSettledInvoicePdf, runSettledInvoiceReport, settledInvoiceReportOptions } from './modules/reports/settled-invoices-report.service.js';
import { exportSettledSupplierInvoiceExcel, exportSettledSupplierInvoicePdf, runSettledSupplierInvoiceReport, settledSupplierInvoiceReportOptions } from './modules/reports/settled-supplier-invoices-report.service.js';
import { exportPaymentRequestReportExcel, exportPaymentRequestReportPdf, paymentRequestReportOptions, runPaymentRequestReport } from './modules/reports/payment-requests-report.service.js';
import { exportVatDeclarationReportExcel, exportVatDeclarationReportPdf, runVatDeclarationReport, vatDeclarationReportOptions } from './modules/reports/vat-declaration-report.service.js';
import { eightColumnBalanceOptions, exportEightColumnBalanceExcel, exportEightColumnBalancePdf, runEightColumnBalanceReport } from './modules/reports/eight-column-balance-report.service.js';
import { exportIntercompanyLoansExcel, exportIntercompanyLoansPdf, intercompanyLoansReportOptions, runIntercompanyLoansReport } from './modules/reports/intercompany-loans-report.service.js';
import { exportIntercompanyCommercialExcel, exportIntercompanyCommercialPdf, intercompanyCommercialReportOptions, runIntercompanyCommercialReport } from './modules/reports/intercompany-commercial-report.service.js';
import { auditChangeReportOptions, exportAuditChangeReportExcel, exportAuditChangeReportPdf, runAuditChangeReport } from './modules/reports/audit-change-report.service.js';
import {incomeForecastAction} from './modules/reports/income-forecast.service.js';
import { bankTransferJournal, bankTransferOptions, createBankTransfer, runBankTransferReport, bankTransferDetail, updateBankTransfer, voidBankTransfer } from './modules/banking-catalogs/bank-transfer.service.js';
import { bankDepositOptions, saveBankDeposit, listBankDeposits, bankDepositDetail, updateBankDeposit, deleteBankDeposit } from './modules/banking-catalogs/bank-deposit.service.js';
import { bankCheckOptions, saveBankCheck, bankCheckReport, bankCheckDetail, deleteBankCheck } from './modules/banking-catalogs/bank-check.service.js';
import { bankCheckPeriods } from './modules/banking-catalogs/bank-check-period.service.js';
import {previewBankingCsv,importBankingCsv} from './modules/banking-catalogs/banking-csv.service.js';
import { bankFeeOptions, saveBankFee, importBankFees, bankFeeReport, bankFeeDetail, updateBankFee, deleteBankFee, registerStatementBankFees } from './modules/banking-catalogs/bank-fee.service.js';
import { autoMatchQuadraticReconciliation, deleteQuadraticReconciliationItem, exportQuadraticReconciliationExcel, exportQuadraticReconciliationPdf, getQuadraticReconciliation, getQuadraticReconciliationMatrix, listQuadraticReconciliations, matchQuadraticReconciliation, quadraticReconciliationOptions, saveQuadraticReconciliation, saveQuadraticReconciliationItem, transitionQuadraticReconciliation, unmatchQuadraticReconciliation } from './modules/banking-catalogs/quadratic-reconciliation.service.js';
import { purchaseDocumentAccess, purchaseDocumentSource, purchaseWorkflowOptions, purchaseDocuments, purchaseDocumentDetail, savePurchaseDocument, deletePurchaseDocument } from './modules/purchasing-catalogs/purchase-workflow.service.js';
import { supplierPaymentAccess, supplierPaymentOptions, supplierPaymentReport, supplierPaymentDetail, saveSupplierPayment, deleteSupplierPayment } from './modules/purchasing-catalogs/supplier-payment.service.js';

const loadEnvFile = (process as typeof process & { loadEnvFile?: (path?: string) => void }).loadEnvFile;
try { loadEnvFile?.('.env'); } catch { /* Las variables también pueden venir del entorno del proceso. */ }

accountingCatalogs.find(c=>c.slug==='chart-accounts')?.fields.splice(8,0,{key:'cash_flow_activity',label:'Tipo de actividad de flujo',type:'text',required:true,options:['OPERACION','INVERSION','FINANCIACION','EFECTIVO_EQUIVALENTE','NO_APLICA']});
const publicDir = join(process.cwd(), 'public');
const mime: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.csv': 'text/csv', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
type StaticCacheEntry = { mtimeMs:number; size:number; content:Buffer; etag:string; gzip?:Buffer };
const staticCache = new Map<string, StaticCacheEntry>();
const compressible = new Set(['.html','.css','.js','.mjs','.json','.svg','.csv']);
const PUBLIC_AUTH_JSON_MAX_BYTES = 16 * 1024;
const publicAuthJsonRoutes = new Set([
  '/api/auth/login',
  '/api/auth/refresh',
  '/api/auth/logout',
  '/api/auth/request-password-recovery',
  '/api/auth/continue-password-access',
  '/api/auth/complete-password-recovery',
  '/api/auth/complete-password-invitation'
]);

async function body(request: IncomingMessage, maximumBytes?: number): Promise<unknown> {
  const isOpeningBalanceValidation = request.url === '/api/opening-balances/validate';
  const defaultMaximumBytes = publicAuthJsonRoutes.has(request.url ?? '')
    ? PUBLIC_AUTH_JSON_MAX_BYTES : isOpeningBalanceValidation ? 36 * 1024 * 1024 : 8 * 1024 * 1024;
  const maxBodyBytes = maximumBytes ?? defaultMaximumBytes;
  const tooLarge=()=>{
    const limit=maxBodyBytes<1024*1024?`${Math.floor(maxBodyBytes/1024)} KB`:`${Math.floor(maxBodyBytes/1024/1024)} MB`;
    const failure=new Error(`La solicitud supera el límite permitido de ${limit}.`) as Error & {status?:number};
    failure.status=413;
    return failure;
  };
  const declaredBytes=Number(request.headers['content-length']??0);
  if(Number.isFinite(declaredBytes)&&declaredBytes>maxBodyBytes)throw tooLarge();
  const chunks:Buffer[]=[];
  let receivedBytes=0;
  for await (const chunk of request) {
    const buffer=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
    receivedBytes+=buffer.byteLength;
    if(receivedBytes>maxBodyBytes)throw tooLarge();
    chunks.push(buffer);
  }
  const raw=Buffer.concat(chunks,receivedBytes).toString('utf8');
  return JSON.parse(raw || '{}');
}

function download(response: ServerResponse, file: { fileName: string; mimeType: string; buffer: Buffer }) {
  response.writeHead(200, {
    'Content-Type': file.mimeType,
    'Content-Length': file.buffer.byteLength,
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(file.buffer);
}

function clientIp(request: IncomingMessage) {
  if (process.env.TRUST_CLOUDFLARE_PROXY?.trim().toLowerCase() === 'true') {
    const cloudflareIp = request.headers['cf-connecting-ip'];
    const value = Array.isArray(cloudflareIp) ? cloudflareIp[0] : cloudflareIp;
    if (value?.trim()) return value.trim();
  }
  return request.socket.remoteAddress?.replace(/^::ffff:/, '') || null;
}

function applySecurityHeaders(request: IncomingMessage, response: ServerResponse) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'SAMEORIGIN');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  response.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  response.setHeader('Content-Security-Policy', contentSecurityPolicy(request.url ?? '/'));
  if (request.url?.startsWith('/api/')) response.setHeader('Cache-Control', 'private, no-store');
  const forwardedProto = request.headers['x-forwarded-proto'];
  if (process.env.NODE_ENV === 'production' && forwardedProto === 'https') {
    response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

async function serveFile(pathname: string, request: IncomingMessage, response: ServerResponse) {
  const relative = pathname === '/' ? 'index.html' : pathname === '/informes/contabilidad' ? 'accounting-reports.html' : pathname.replace(/^\/+/, '');
  const file = normalize(join(publicDir, relative));
  if (file !== publicDir && !file.startsWith(`${publicDir}${sep}`)) return error(response, 403, 'Acceso denegado.');
  try {
    const metadata=await stat(file),extension=extname(file).toLowerCase();
    const contentType=`${mime[extension] ?? 'application/octet-stream'}${['.html','.css','.js','.mjs','.json','.csv'].includes(extension) ? '; charset=utf-8' : ''}`;
    const sourceEtag=`W/\"${metadata.size.toString(16)}-${Math.trunc(metadata.mtimeMs).toString(16)}\"`;
    const versionedAsset=new URL(request.url??'/', 'http://localhost').searchParams.has('v');
    const cacheControl=pathname==='/support-survey.html'?'no-store':extension==='.html'?'no-cache, must-revalidate':versionedAsset||['.mp4','.webp','.png','.jpg','.jpeg','.svg','.woff2'].includes(extension)?'public, max-age=604800, immutable':'no-cache, must-revalidate';
    if(extension==='.mp4'&&request.headers['if-none-match']===sourceEtag){response.writeHead(304,{'ETag':sourceEtag,'Cache-Control':cacheControl});response.end();return;}
    if(extension==='.mp4'&&request.headers.range){
      const match=/^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
      if(!match)return error(response,416,'Rango de archivo inválido.');
      const suffixLength=!match[1]&&match[2]?Number(match[2]):null;
      const start=suffixLength!==null?Math.max(metadata.size-suffixLength,0):match[1]?Number(match[1]):0;
      const end=suffixLength!==null?metadata.size-1:match[2]?Math.min(Number(match[2]),metadata.size-1):metadata.size-1;
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||start>=metadata.size){response.writeHead(416,{'Content-Range':`bytes */${metadata.size}`});response.end();return;}
      response.writeHead(206,{'Content-Type':contentType,'Content-Length':end-start+1,'Content-Range':`bytes ${start}-${end}/${metadata.size}`,'Accept-Ranges':'bytes','Cache-Control':cacheControl,'ETag':sourceEtag});
      if(request.method==='HEAD'){response.end();return;}
      createReadStream(file,{start,end}).pipe(response);return;
    }
    if(extension==='.mp4'){
      response.writeHead(200,{'Content-Type':contentType,'Content-Length':metadata.size,'Accept-Ranges':'bytes','Cache-Control':cacheControl,'ETag':sourceEtag});
      if(request.method==='HEAD'){response.end();return;}
      createReadStream(file).pipe(response);return;
    }
    let cached=staticCache.get(file);
    if(!cached||cached.mtimeMs!==metadata.mtimeMs||cached.size!==metadata.size){
      let content=await readFile(file);
    if(extension==='.html'&&relative!=='index.html'&&relative!=='support-survey.html'){
      const html=content.toString('utf8');
      const guard=`<script defer src="/record-audit.js"></script><style>html.inside-erp-workspace,html.inside-erp-workspace body{width:100%!important;min-width:0!important;min-height:100%!important;margin:0!important;padding:0!important}html.inside-erp-workspace body>main{box-sizing:border-box!important;width:100%!important;max-width:none!important;min-height:0!important;margin:0!important;border-radius:0!important;box-shadow:none!important}html.inside-erp-workspace body>.toolbar,html.inside-erp-workspace body>nav{box-sizing:border-box!important;width:100%!important;max-width:none!important;margin:0!important}</style><script src="/workspace-guard.js?v=20261102-a03-external"></script>`;
      const gentiaAssets='<link rel="stylesheet" href="/gentia-theme.css?v=20261029-exchange-rate-menu"><link rel="stylesheet" href="/workspace-layout.css?v=20261201-integrated-navigation-3"><link rel="stylesheet" href="/list-pagination.css?v=20261110-list-pagination"><script defer src="/gentia-brand.js?v=20260929"></script><script type="module" src="/i18n.js?v=20261229-deposit-actions"></script><script type="module" src="/list-pagination.js?v=20261228-translations"></script>';
      const branded=html.includes('</head>')
        ? html.replace('</head>',`${gentiaAssets}</head>`)
        : `${gentiaAssets}${html}`;
        content=Buffer.from(branded.includes('<head>')?branded.replace('<head>',`<head>${guard}`):guard+branded,'utf8');
      }
      if(extension==='.html'){
        content=Buffer.from(content.toString('utf8').replaceAll('<link rel="stylesheet" href="/gentia-page-header.css?v=20261201-integrated-navigation-3">','<link rel="stylesheet" href="/gentia-page-header.css?v=20261222-header-hidden">'),'utf8');
        const html=content.toString('utf8'),renewal='<script src="/session-renewal.js?v=20261105-session-renewal"></script>';
        content=Buffer.from(/<head\b[^>]*>/i.test(html)?html.replace(/<head\b[^>]*>/i,head=>head+renewal):renewal+html,'utf8');
      }
      cached={mtimeMs:metadata.mtimeMs,size:metadata.size,content,etag:`W/\"${createHash('sha256').update(content).digest('base64url').slice(0,22)}\"`};
      staticCache.set(file,cached);
    }
    const etag=cached.etag;
    if(request.headers['if-none-match']===etag){response.writeHead(304,{'ETag':etag,'Cache-Control':cacheControl,'Vary':'Accept-Encoding'});response.end();return;}
    const acceptsGzip=cached.content.byteLength>=1024&&compressible.has(extension)&&/\bgzip\b/i.test(String(request.headers['accept-encoding']??''));
    if(acceptsGzip&&!cached.gzip)cached.gzip=gzipSync(cached.content,{level:6});
    const payload=acceptsGzip?cached.gzip!:cached.content;
    response.writeHead(200,{'Content-Type':contentType,'Content-Length':payload.byteLength,'Cache-Control':cacheControl,'ETag':etag,'Vary':'Accept-Encoding',...(acceptsGzip?{'Content-Encoding':'gzip'}:{})});
    if(request.method==='HEAD'){response.end();return;}
    response.end(payload);
  } catch { error(response, 404, 'Recurso no encontrado.'); }
}

function unknownRequestError(request:IncomingMessage,response:ServerResponse,cause:unknown,status:PublicFailureStatus,requestId:string){
  const failure=publicRequestError(cause,{requestId,status,method:request.method,target:request.url});
  response.setHeader('X-Request-ID',failure.requestId);
  console.error(JSON.stringify(failure.log));
  json(response,status,failure.payload);
}

const server = createServer((request, response) => {
  const requestId=randomUUID();
  const requestAbort=new AbortController();
  const abortRequest=()=>{if(!requestAbort.signal.aborted)requestAbort.abort(new Error('El cliente cerró la solicitud.'));};
  const abortClosedResponse=()=>{if(!response.writableFinished)abortRequest();};
  request.once('aborted',abortRequest);
  response.once('close',abortClosedResponse);
  void withRequestPerformance(
    {
      method: request.method,
      url: request.url,
      status: () => response.statusCode,
      completion: () => response.writableFinished || response.destroyed
        ? Promise.resolve()
        : new Promise<void>(resolve => {
            const done=()=>{response.off('finish',done);response.off('close',done);resolve();};
            response.once('finish',done);response.once('close',done);
          }),
    },
    () => withSupabaseRequestSignal(requestAbort.signal,() => withDeviceContext(Array.isArray(request.headers['x-device-token'])?request.headers['x-device-token'][0]:request.headers['x-device-token'],() => withAuditExecution(async () => {
  applySecurityHeaders(request, response);
  try {
    request.url=canonicalRequestTarget(request.url);
    if (request.method === 'GET' && request.url === '/api/health') {
      return json(response, 200, { status: 'ok', timestamp: new Date().toISOString(), uptimeSeconds: Math.round(process.uptime()) });
    }
    if (request.method === 'GET' && request.url === '/api/security/turnstile/config') {
      return json(response, 200, turnstilePublicConfig());
    }
    if (request.method === 'POST' && request.url === '/api/auth/login') {
      const input = await body(request) as { email: string; password: string; deviceToken?: string; deviceName?: string; turnstileToken?: string;rememberMe?:boolean };
      assertAuthOrigin(request);
      const ip = clientIp(request);
      assertLoginAllowed(ip, input.email);
      try {
        await verifyTurnstileToken(input.turnstileToken, ip);
        const result = await authController.signIn(input, ip);
        response.setHeader('Set-Cookie',refreshSetCookie(result.refreshCredential));
        clearLoginFailures(ip, input.email);
        return json(response, 200, publicAuthSession(result));
      } catch (cause) {
        if (!(cause instanceof TurnstileValidationError && cause.status === 503)) recordLoginFailure(ip, input.email);
        throw cause;
      }
    }
    if(request.method==='POST'&&(request.url==='/api/auth/refresh'||request.url==='/api/auth/logout')){
      const input=await body(request,1024);
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length)throw Object.assign(Error('La solicitud de sesión no es válida.'),{status:400});
      assertAuthOrigin(request);
      try{
        if(request.url==='/api/auth/refresh'){
          const result=await renewSession(request,clientIp(request));
          response.setHeader('Set-Cookie',refreshSetCookie(result.refreshCredential));
          return json(response,200,publicAuthSession(result));
        }
        const sid=await logoutSession(request,clientIp(request));
        response.setHeader('Set-Cookie',clearRefreshCookie(sid));
        return json(response,200,{success:true});
      }catch(cause){
        if(cause instanceof SessionAuthenticationError||(cause instanceof SessionRenewalError&&cause.status===401)){
          try{response.setHeader('Set-Cookie',clearRefreshCookie(readSessionHint(request.headers.authorization).authSessionId));}catch{}
        }
        throw cause;
      }
    }
    if (request.method === 'POST' && request.url === '/api/auth/request-password-recovery') {
      const input = await body(request) as { email?: string; turnstileToken?: string };
      await verifyTurnstileToken(input.turnstileToken, clientIp(request));
      return json(response, 200, await requestPasswordRecovery(input, clientIp(request)));
    }
    if (request.method === 'POST' && request.url === '/api/auth/continue-password-access') {
      const input = await body(request) as { confirmationUrl?: unknown; flow?: unknown };
      return json(response, 200, await validatePasswordAccessContinuation(input, clientIp(request)));
    }
    if (request.method === 'POST' && request.url === '/api/auth/complete-password-recovery') {
      const input = await body(request) as { state?: string; accessToken?: string; recoveryType?: string; newPassword?: string; confirmation?: string };
      return json(response, 200, await completePasswordRecovery(request.headers.authorization, input, clientIp(request)));
    }
    if (request.method === 'POST' && request.url === '/api/auth/complete-password-invitation') {
      const input = await body(request) as { state?: string; accessToken?: string; invitationType?: string; newPassword?: string; confirmation?: string };
      return json(response, 200, await completePasswordInvitation(request.headers.authorization, input, clientIp(request)));
    }
    const csatPath=new URL(request.url||'/', 'http://localhost').pathname;
    if(request.method==='GET'&&/^\/encuesta\/[^/]{1,256}\/?$/.test(csatPath)){
      response.setHeader('Referrer-Policy','no-referrer');response.setHeader('X-Robots-Tag','noindex, nofollow');
      return await serveFile('/support-survey.html',request,response);
    }
    if(csatPath==='/api/public/support-survey'){
      response.setHeader('Cache-Control','no-store');response.setHeader('Referrer-Policy','no-referrer');response.setHeader('X-Robots-Tag','noindex, nofollow');
      if(request.method!=='POST')return json(response,405,{error:{message:'Use el formulario de la encuesta.'}});
      assertAuthOrigin(request);
      return json(response,200,await publicCsat(await body(request,4096),clientIp(request)||'unknown'));
    }
    if (request.url?.startsWith('/api/')) {
      const authorization = request.headers.authorization;
      if (!authorization?.startsWith('Bearer ')) return error(response, 401, 'Debe iniciar sesión.');
      await assertRequestAccess(authorization, Array.isArray(request.headers['x-device-token']) ? request.headers['x-device-token'][0] : request.headers['x-device-token']);
    }
    if (request.method === 'GET' && request.url?.split('?')[0] === '/api/audit/record-actor') {
      const query = new URL(request.url, 'http://localhost').searchParams;
      return json(response, 200, await recordActorAudit(request.headers.authorization!, query.get('table') ?? '', query.get('id') ?? ''));
    }
    if(request.method==='POST'&&request.url==='/api/auth/bootstrap'){
      const input=await body(request)as{preferredRoleId?:unknown;preferredSubsidiaryId?:unknown};
      const context=await bootstrapSession(request.headers.authorization!,input);
      return json(response,200,context);
    }
    if(request.url==='/api/internal/performance'){
      const authorization=request.headers.authorization!;
      const access=await myRoleAccess(authorization);
      if(!access.isAdmin)return error(response,403,'Solo un usuario administrador puede consultar la telemetría de rendimiento.');
      if(request.method==='POST'){resetRuntimePerformanceMetrics();return json(response,200,{success:true});}
      if(request.method==='GET')return json(response,200,runtimePerformanceSnapshot());
      return error(response,405,'Método no permitido.');
    }
    if(request.method==='GET'&&request.url?.split('?')[0]==='/api/auth/companies'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión.');const query=new URL(request.url,'http://localhost').searchParams;return json(response,200,await listUserCompanies(authorization,query.get('view')==='summary'));}
    if(request.method==='POST'&&request.url==='/api/auth/select-company'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión.');const input=await body(request)as{subsidiaryId?:number};return json(response,200,await selectUserCompany(authorization,Number(input.subsidiaryId)));}
    if(request.method==='GET'&&request.url==='/api/auth/roles'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión.');return json(response,200,await listUserRoles(authorization));}
    if(request.method==='POST'&&request.url==='/api/auth/select-role'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión.');const input=await body(request)as{roleId?:number};return json(response,200,await selectUserRole(authorization,Number(input.roleId)));}
    if(request.method==='GET'&&request.url==='/api/auth/language-preference'){return json(response,200,await getLanguagePreference(request.headers.authorization!));}
    if(request.method==='PATCH'&&request.url==='/api/auth/language-preference'){const input=await body(request)as{locale?:unknown};return json(response,200,await setLanguagePreference(request.headers.authorization!,input.locale));}
    if(request.method==='POST'&&request.url==='/api/auth/change-password'){const authorization=request.headers.authorization!;return json(response,200,await changePassword(authorization,await body(request)as{currentPassword?:string;newPassword?:string;confirmation?:string}));}
    if(request.method==='GET'&&request.url==='/api/reports/withholdings/options')return json(response,200,await withholdingReportOptions(request.headers.authorization!));
    if(request.method==='POST'&&request.url==='/api/reports/withholdings/run')return json(response,200,await runWithholdingReport(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/reports/withholdings/excel')return download(response,await exportWithholdingExcel(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='GET'&&request.url==='/api/reports/catalog')return json(response,200,await availableReports(request.headers.authorization||''));
    const reportPermission=reportForRoute(request.url??'');
    if(reportPermission&&reportPermission!=='fx-revaluation')await requireReportAccess(request.headers.authorization||'',reportPermission);
    else if(isFinancialReportRoute(request.method??'',request.url??''))await requireReportAccess(request.headers.authorization!);
    const pendingCostUrl=new URL(request.url??'/',`http://${request.headers.host??'localhost'}`);
    if(pendingCostUrl.pathname==='/api/reports/pending-cost-control/options'&&request.method==='GET')return json(response,200,await pendingCostControl(request.headers.authorization||'','options'));
    if(pendingCostUrl.pathname==='/api/reports/pending-cost-control/run'&&request.method==='POST')return json(response,200,await pendingCostControl(request.headers.authorization||'','run',await body(request) as Record<string,unknown>));
    const pendingCostAction=pendingCostUrl.pathname.match(/^\/api\/reports\/pending-cost-control\/(-?\d+)\/(reversal-options|reverse)$/);
    if(pendingCostAction){const journalId=Number(pendingCostAction[1]);if(pendingCostAction[2]==='reversal-options'&&request.method==='GET')return json(response,200,await pendingCostControl(request.headers.authorization||'','reversal-options',{journalId}));if(pendingCostAction[2]==='reverse'&&request.method==='POST')return json(response,201,await pendingCostControl(request.headers.authorization||'','reverse',{journalId,payload:await body(request)}));return error(response,405,'Método no permitido.');}
    if(request.method==='GET'&&request.url==='/api/reports/professional-services/options')return json(response,200,await professionalServicesReport(request.headers.authorization||'','options'));
    if(request.method==='POST'&&request.url==='/api/reports/professional-services/run')return json(response,200,await professionalServicesReport(request.headers.authorization||'','run',await body(request)));
    if(request.method==='GET'&&request.url==='/api/reports/accounting/options'){return json(response,200,await accountingReportOptions(request.headers.authorization!));}
    if(request.url?.split('?')[0]==='/api/reports/accounting/general-ledger/export'){
      if(request.method!=='POST')return error(response,405,'Método no permitido.');
      const file=await exportGeneralLedger(request.headers.authorization!,await body(request,64*1024));
      if(request.aborted||response.destroyed)return;
      response.setHeader('X-Report-Total-Rows',String(file.totalRows));
      response.setHeader('X-Report-Snapshot-Fingerprint',file.snapshotFingerprint);
      return download(response,file);
    }
    if(request.method==='GET'&&request.url==='/api/v1/reports/sales/settled-invoices/options'){return json(response,200,await settledInvoiceReportOptions(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/sales/settled-invoices'){return json(response,200,await runSettledInvoiceReport(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/sales/settled-invoices/pdf'){return download(response,await exportSettledInvoicePdf(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/sales/settled-invoices/excel'){return download(response,await exportSettledInvoiceExcel(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='GET'&&request.url==='/api/v1/reports/purchases/settled-invoices/options'){return json(response,200,await settledSupplierInvoiceReportOptions(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/purchases/settled-invoices'){return json(response,200,await runSettledSupplierInvoiceReport(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/purchases/settled-invoices/pdf'){return download(response,await exportSettledSupplierInvoicePdf(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/purchases/settled-invoices/excel'){return download(response,await exportSettledSupplierInvoiceExcel(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='GET'&&request.url==='/api/v1/reports/treasury/payment-requests/options'){return json(response,200,await paymentRequestReportOptions(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/treasury/payment-requests'){return json(response,200,await runPaymentRequestReport(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/treasury/payment-requests/pdf'){return download(response,await exportPaymentRequestReportPdf(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/treasury/payment-requests/excel'){return download(response,await exportPaymentRequestReportExcel(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='GET'&&request.url==='/api/v1/reports/tax/vat-declaration/options'){return json(response,200,await vatDeclarationReportOptions(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/tax/vat-declaration'){return json(response,200,await runVatDeclarationReport(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/tax/vat-declaration/pdf'){return download(response,await exportVatDeclarationReportPdf(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/tax/vat-declaration/excel'){return download(response,await exportVatDeclarationReportExcel(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='GET'&&request.url==='/api/v1/reports/accounting/eight-column-balance/options'){return json(response,200,await eightColumnBalanceOptions(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/accounting/eight-column-balance'){return json(response,200,await runEightColumnBalanceReport(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/accounting/eight-column-balance/pdf'){return download(response,await exportEightColumnBalancePdf(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/accounting/eight-column-balance/excel'){return download(response,await exportEightColumnBalanceExcel(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='GET'&&request.url==='/api/v1/reports/accounting/intercompany-loans/options'){return json(response,200,await intercompanyLoansReportOptions(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/accounting/intercompany-loans'){return json(response,200,await runIntercompanyLoansReport(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/accounting/intercompany-loans/pdf'){return download(response,await exportIntercompanyLoansPdf(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/accounting/intercompany-loans/excel'){return download(response,await exportIntercompanyLoansExcel(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='GET'&&request.url==='/api/v1/reports/accounting/intercompany-commercial/options'){return json(response,200,await intercompanyCommercialReportOptions(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/accounting/intercompany-commercial'){return json(response,200,await runIntercompanyCommercialReport(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/accounting/intercompany-commercial/pdf'){return download(response,await exportIntercompanyCommercialPdf(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/accounting/intercompany-commercial/excel'){return download(response,await exportIntercompanyCommercialExcel(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='GET'&&request.url==='/api/v1/reports/audit/changes/options'){return json(response,200,await auditChangeReportOptions(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/audit/changes'){return json(response,200,await runAuditChangeReport(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/audit/changes/pdf'){return download(response,await exportAuditChangeReportPdf(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/v1/reports/audit/changes/excel'){return download(response,await exportAuditChangeReportExcel(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    const quadraticUrl=new URL(request.url??'/','http://localhost'),quadraticBase='/api/v1/bank-reconciliations/quadratic';
    if(quadraticUrl.pathname===`${quadraticBase}/options`){
      if(request.method!=='GET')return error(response,405,'Método no permitido.');
      return json(response,200,await quadraticReconciliationOptions(request.headers.authorization!));
    }
    if(quadraticUrl.pathname===quadraticBase){
      if(request.method==='GET')return json(response,200,await listQuadraticReconciliations(request.headers.authorization!,Object.fromEntries(quadraticUrl.searchParams)));
      if(request.method==='POST'){
        const input=await body(request)as Record<string,unknown>;
        return json(response,input.id?200:201,await saveQuadraticReconciliation(request.headers.authorization!,input));
      }
      return error(response,405,'Método no permitido.');
    }
    const quadraticItemRoute=quadraticUrl.pathname.match(/^\/api\/v1\/bank-reconciliations\/quadratic\/(\d+)\/items(?:\/(\d+))?$/);
    if(quadraticItemRoute){
      const reconciliationId=Number(quadraticItemRoute[1]),itemId=quadraticItemRoute[2]?Number(quadraticItemRoute[2]):null;
      if(request.method==='POST'&&itemId===null){
        const input=await body(request)as Record<string,unknown>;
        return json(response,input.id?200:201,await saveQuadraticReconciliationItem(request.headers.authorization!,reconciliationId,input));
      }
      if(request.method==='DELETE'&&itemId!==null)return json(response,200,await deleteQuadraticReconciliationItem(request.headers.authorization!,reconciliationId,itemId));
      return error(response,405,'Método no permitido.');
    }
    const quadraticMatchRoute=quadraticUrl.pathname.match(/^\/api\/v1\/bank-reconciliations\/quadratic\/(\d+)\/matches(?:\/(\d+))?$/);
    if(quadraticMatchRoute){
      const reconciliationId=Number(quadraticMatchRoute[1]),matchId=quadraticMatchRoute[2]?Number(quadraticMatchRoute[2]):null;
      if(request.method==='POST'&&matchId===null)return json(response,201,await matchQuadraticReconciliation(request.headers.authorization!,reconciliationId,await body(request)as Record<string,unknown>));
      if(request.method==='DELETE'&&matchId!==null)return json(response,200,await unmatchQuadraticReconciliation(request.headers.authorization!,reconciliationId,matchId));
      return error(response,405,'Método no permitido.');
    }
    const quadraticActionRoute=quadraticUrl.pathname.match(/^\/api\/v1\/bank-reconciliations\/quadratic\/(\d+)\/(matrix|auto-match|transition|status|approve|close|pdf|xlsx)$/);
    if(quadraticActionRoute){
      const reconciliationId=Number(quadraticActionRoute[1]),action=quadraticActionRoute[2];
      if(action==='matrix'&&request.method==='GET')return json(response,200,await getQuadraticReconciliationMatrix(request.headers.authorization!,reconciliationId));
      if(action==='auto-match'&&request.method==='POST')return json(response,200,await autoMatchQuadraticReconciliation(request.headers.authorization!,reconciliationId,await body(request)as Record<string,unknown>));
      if(['transition','status'].includes(action)&&request.method==='POST'){
        const input=await body(request)as Record<string,unknown>;
        return json(response,200,await transitionQuadraticReconciliation(request.headers.authorization!,reconciliationId,input.status??input.action));
      }
      if(action==='approve'&&request.method==='POST')return json(response,200,await transitionQuadraticReconciliation(request.headers.authorization!,reconciliationId,'approved'));
      if(action==='close'&&request.method==='POST')return json(response,200,await transitionQuadraticReconciliation(request.headers.authorization!,reconciliationId,'closed'));
      if(action==='pdf'&&request.method==='GET')return download(response,await exportQuadraticReconciliationPdf(request.headers.authorization!,reconciliationId));
      if(action==='xlsx'&&request.method==='GET')return download(response,await exportQuadraticReconciliationExcel(request.headers.authorization!,reconciliationId));
      return error(response,405,'Método no permitido.');
    }
    const quadraticDetailRoute=quadraticUrl.pathname.match(/^\/api\/v1\/bank-reconciliations\/quadratic\/(\d+)$/);
    if(quadraticDetailRoute){
      if(request.method!=='GET')return error(response,405,'Método no permitido.');
      return json(response,200,await getQuadraticReconciliation(request.headers.authorization!,Number(quadraticDetailRoute[1])));
    }
    const forecastRoute=request.url?.match(/^\/api\/reports\/income-forecast\/(options|generate|save|pdf)$/);
    if(request.method==='POST'&&forecastRoute){const auth=request.headers.authorization;if(!auth?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión.');const input=await body(request,forecastRoute[1]==='pdf'?128*1024:undefined)as Record<string,unknown>;return json(response,200,forecastRoute[1]==='pdf'?await renderAccountingPdf(auth,'forecast',input):await incomeForecastAction(auth,forecastRoute[1],input));}
    const bankingCsvRoute=request.url?.match(/^\/api\/banking\/csv\/(checks|deposits)\/(preview|import)$/);
    if(bankingCsvRoute){if(request.method!=='POST')return error(response,405,'Método no permitido.');const input=await body(request,5*1024*1024)as Record<string,unknown>;const result=await(bankingCsvRoute[2]==='preview'?previewBankingCsv:importBankingCsv)(request.headers.authorization!,bankingCsvRoute[1],input);return json(response,bankingCsvRoute[2]==='import'&&Number(result.created)>0?201:200,result);}
    if(request.method==='GET'&&request.url==='/api/banking/transfers/options'){return json(response,200,await bankTransferOptions(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/banking/transfers'){return json(response,201,await createBankTransfer(request.headers.authorization!,await body(request) as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/banking/deposit-entry'){return json(response,201,await saveBankDeposit(request.headers.authorization!,await body(request) as Record<string,unknown>));}
    if(request.method==='GET'&&request.url==='/api/banking/deposits/options'){return json(response,200,await bankDepositOptions(request.headers.authorization!));}
    if(request.method==='GET'&&request.url?.split('?')[0]==='/api/banking/checks/options'){return json(response,200,await bankCheckOptions(request.headers.authorization!,new URL(request.url,'http://localhost').searchParams.get('date')??undefined));}
    if(request.method==='GET'&&request.url==='/api/banking/fees/options'){return json(response,200,await bankFeeOptions(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/banking/fees'){return json(response,201,await saveBankFee(request.headers.authorization!,await body(request) as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/banking/fees/import'){return json(response,201,await importBankFees(request.headers.authorization!,await body(request) as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/banking/fees/report'){return json(response,200,await bankFeeReport(request.headers.authorization!,await body(request) as Record<string,unknown>));}
    const feeRoute=request.url?.match(/^\/api\/banking\/fees\/(\d+)$/);if(feeRoute){const id=Number(feeRoute[1]);if(request.method==='GET')return json(response,200,await bankFeeDetail(request.headers.authorization!,id));if(request.method==='PUT')return json(response,200,await updateBankFee(request.headers.authorization!,id,await body(request) as Record<string,unknown>));if(request.method==='DELETE')return json(response,200,await deleteBankFee(request.headers.authorization!,id));}
    if(request.method==='GET'&&request.url==='/api/banking/checks/periods'){return json(response,200,await bankCheckPeriods(request.headers.authorization!));}
    if(request.method==='POST'&&request.url==='/api/banking/checks/report'){return json(response,200,await bankCheckReport(request.headers.authorization!,await body(request) as Record<string,unknown>));}
    if(request.method==='POST'&&request.url==='/api/banking/checks'){return json(response,201,await saveBankCheck(request.headers.authorization!,await body(request) as Record<string,unknown>));}
    const checkRoute=request.url?.match(/^\/api\/banking\/checks\/(\d+)$/);if(checkRoute){const id=Number(checkRoute[1]);if(request.method==='GET')return json(response,200,await bankCheckDetail(request.headers.authorization!,id));if(request.method==='PUT')return json(response,200,await saveBankCheck(request.headers.authorization!,await body(request) as Record<string,unknown>,id));if(request.method==='DELETE')return json(response,200,await deleteBankCheck(request.headers.authorization!,id));}
    if(request.method==='POST'&&request.url==='/api/banking/deposits/report'){return json(response,200,await listBankDeposits(request.headers.authorization!,await body(request) as Record<string,unknown>));}
    const depositRoute=request.url?.match(/^\/api\/banking\/deposits\/(\d+)$/);if(depositRoute){const id=Number(depositRoute[1]);if(request.method==='GET')return json(response,200,await bankDepositDetail(request.headers.authorization!,id));if(request.method==='PUT')return json(response,200,await updateBankDeposit(request.headers.authorization!,id,await body(request) as Record<string,unknown>));if(request.method==='DELETE')return json(response,200,await deleteBankDeposit(request.headers.authorization!,id));}
    if(request.method==='POST'&&request.url==='/api/banking/transfers/report'){return json(response,200,await runBankTransferReport(request.headers.authorization!,await body(request) as Record<string,unknown>));}
    const transferRecordRoute=request.url?.match(/^\/api\/banking\/transfers\/(\d+)(\/void)?$/);
    if(transferRecordRoute){const id=Number(transferRecordRoute[1]);if(request.method==='GET'&&!transferRecordRoute[2])return json(response,200,await bankTransferDetail(request.headers.authorization!,id));if(request.method==='PUT'&&!transferRecordRoute[2])return json(response,200,await updateBankTransfer(request.headers.authorization!,id,await body(request) as Record<string,unknown>));if(request.method==='POST'&&transferRecordRoute[2])return json(response,200,await voidBankTransfer(request.headers.authorization!,id,await body(request) as Record<string,unknown>));}
    const transferJournalRoute=request.url?.match(/^\/api\/banking\/transfers\/(\d+)\/journal$/);if(request.method==='GET'&&transferJournalRoute){return json(response,200,await bankTransferJournal(request.headers.authorization!,Number(transferJournalRoute[1])));}
    if(request.method==='POST'&&['/api/reports/accounting/bank-reconciliation/pdf','/api/reports/accounting/pending-invoice-control/pdf'].includes(request.url??'')){return json(response,200,await renderAccountingPdf(request.headers.authorization!,request.url?.includes('/bank-reconciliation/')?'bank':'pending',await body(request,128*1024)));}
    if(request.method==='POST'&&request.url==='/api/reports/accounting/bank-reconciliation/bank-fees'){
      const authorization=request.headers.authorization;
      if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión.');
      await assertRoleAccess(authorization,'banking:bank-fees','create');
      return json(response,201,{result:await registerStatementBankFees(authorization,await body(request) as Record<string,unknown>)});
    }
    if(request.method==='POST'&&request.url==='/api/reports/accounting/bank-reconciliation/preview'){return json(response,200,{result:await previewBankStatement(request.headers.authorization!,await body(request) as Record<string,unknown>)});}
    const bankActionRoute=request.url?.match(/^\/api\/reports\/accounting\/bank-reconciliation\/(import|auto|match|unmatch|unmatch-all-preview|unmatch-all|reopen|close|close-report|draft-delete-preview|draft-delete)$/);
    if(request.method==='POST'&&bankActionRoute){return json(response,200,{result:await bankReconciliationAction(request.headers.authorization!,bankActionRoute[1],await body(request) as Record<string,unknown>)});}
     const journalReverseRoute=request.url?.match(/^\/api\/reports\/accounting\/journal\/(\d+)\/reverse$/);
     if(request.method==='POST'&&journalReverseRoute){return json(response,201,{journalId:await reverseJournalEntry(request.headers.authorization!,Number(journalReverseRoute[1]))});}
     // Los identificadores negativos representan pendientes importados con la
     // apertura. No son asientos fuente: el RPC los resuelve contra el auxiliar
     // y crea el asiento real únicamente cuando se registra la reversión.
     const pendingReversalUrl=new URL(request.url??'/',`http://${request.headers.host??'localhost'}`),pendingReversalRoute=pendingReversalUrl.pathname.match(/^\/api\/reports\/accounting\/pending-invoices\/(-?\d+)\/(reversal-options|reverse)$/);
     if(pendingReversalRoute){const journalId=Number(pendingReversalRoute[1]);if(request.method==='GET'&&pendingReversalRoute[2]==='reversal-options')return json(response,200,await pendingInvoiceReversalOptions(request.headers.authorization!,journalId,pendingReversalUrl.searchParams.get('date')??''));if(request.method==='POST'&&pendingReversalRoute[2]==='reverse'){try{return json(response,201,await reversePendingInvoiceJournal(request.headers.authorization!,journalId,await body(request)as Record<string,unknown>))}catch(cause){throw cause;}}}
     const pendingReclassificationRoute=pendingReversalUrl.pathname.match(/^\/api\/(?:accounting\/pending-invoice-reclassification|reports\/accounting\/pending-invoices\/reclassification)\/(preview|execute)$/);
     if(pendingReclassificationRoute){
       if(request.method!=='POST')return error(response,405,'Método no permitido.');
       const authorization=request.headers.authorization;
       if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión.');
       const input=await body(request)as Record<string,unknown>,reclassificationDate=input.reclassificationDate??input.reclassification_date;
       try{
         const result=pendingReclassificationRoute[1]==='preview'
           ?await previewPendingInvoiceReclassification(authorization,reclassificationDate)
           :await executePendingInvoiceReclassification(authorization,reclassificationDate);
         return json(response,pendingReclassificationRoute[1]==='preview'?200:201,result);
       }catch(cause){throw cause;}
     }
     const purchaseTransactionSupportRoute=request.url?.match(/^\/api\/reports\/accounting\/purchase-transactions\/supports\/(\d+)$/);
     if(request.method==='GET'&&purchaseTransactionSupportRoute){return json(response,200,await purchaseTransactionSupport(request.headers.authorization!,Number(purchaseTransactionSupportRoute[1])));}
    const classifiedRoute=request.url?.match(/^\/api\/reports\/accounting\/classified-receivables\/(run|mark|pdf|excel)$/);
    if(classifiedRoute){
      if(request.method!=='POST')return error(response,405,'Método no permitido.');
      const auth=request.headers.authorization||'';await requireReportAccess(auth);
      const input=await body(request,128*1024) as Record<string,unknown>;
      if(classifiedRoute[1]==='mark')return json(response,200,await setReceivableDiscount(auth,input));
      const options=await accountingReportOptions(auth);
      if(classifiedRoute[1]==='run'){const result=await runClassifiedReceivables(auth,input);return json(response,200,{...result,blocks:currencyGroups(result,input,options)});}
      return json(response,200,await exportClassifiedReceivables(auth,input,classifiedRoute[1] as 'pdf'|'excel',options));
    }
    const accountingReportRoute=request.url?.match(/^\/api\/reports\/accounting\/([a-z-]+)$/);
    if(request.method==='POST'&&accountingReportRoute){return json(response,200,await runAccountingReport(request.headers.authorization!,accountingReportRoute[1],await body(request) as Record<string,unknown>));}
    const userPasswordLinkRoute=request.url?.match(/^\/api\/security\/users\/(\d+)\/send-password-link$/);
    if(request.method==='POST'&&userPasswordLinkRoute){
      const authorization=request.headers.authorization;
      if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Seguridad.');
      await assertRoleAccess(authorization,'security:users','edit');
      return json(response,200,await sendExistingUserPasswordLink(authorization,Number(userPasswordLinkRoute[1])));
    }
    const connectionRevoke=request.url?.match(/^\/api\/security\/connections\/(sessions|devices)\/([1-9][0-9]*)$/);
    if(connectionRevoke&&request.method==='DELETE')return json(response,200,await accessAdminRpc(request.headers.authorization!,'security_revoke_connection',{p_catalog:connectionRevoke[1],p_id:Number(connectionRevoke[2]),p_revision:((await body(request))as Record<string,unknown>)._revision??null}));
    const electronicRoute = request.url?.match(/^\/api\/electronic-invoicing\/(availability|company|profiles|profile-save|taxpayer-lookup|connection|sources|list|preview|draft-save|validate|emit|catalog-status|transaction-status|status|pdf|xml|xml-respuesta)$/);
    if(electronicRoute && (request.method==='POST'||(request.method==='GET'&&electronicRoute[1]==='availability'))){
      const action=electronicRoute[1]!;
      const result=await electronicInvoicing(request.headers.authorization??'',action,request.method==='GET'?{}:await body(request,512*1024) as Record<string,unknown>);
      if(['pdf','xml','xml-respuesta'].includes(action)){
        response.writeHead(200,{'Content-Type':result.mime,'Content-Length':result.data.length,'Content-Disposition':'attachment; filename="'+result.name+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
        response.end(result.data);return;
      }
      return json(response,200,result);
    }
    const accessUrl=new URL(request.url??'/',`http://${request.headers.host??'localhost'}`),accessRoute=accessUrl.pathname.match(/^\/api\/(core|security|organization|configuration|accounting|banking|treasury|entities|inventory|sales|transaction-engine|purchasing|expenses|fixed-assets|workflow|documents|audit|consolidation|ai)\/([a-z-]+)(?:\/\d+)?$/);
    if(accessRoute){const resourceKey=request.method==='GET'&&accessRoute[1]==='sales'&&['sales-invoice-lines','sales-invoice-withholdings'].includes(accessRoute[2]!)?'sales:invoices':request.method==='GET'&&accessRoute[1]==='purchasing'&&['supplier-invoice-lines','supplier-invoice-withholdings'].includes(accessRoute[2]!)?'purchasing:supplier-invoices':`${accessRoute[1]}:${accessRoute[2]}`;if(isRoleAccessResource(resourceKey)&&!/^\/api\/sales\/invoices\/\d+\/(pdf|email|pdf-line-unification)(?:\?|$)/.test(request.url??'')&&!(request.method==='GET'&&['sales:sales-note-lines','purchasing:supplier-note-lines','inventory:stock-movements'].includes(resourceKey))){
      const accessAction=genericRouteAction(request.method,resourceKey);
      if(!accessAction)return error(response,405,'Método no permitido.');
      const authorization=request.headers.authorization;
      if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión.');
      await assertRoleAccess(authorization,resourceKey,accessAction);
    }}
    if(request.method==='GET'&&accessUrl.pathname==='/api/core/catalog-access')return json(response,200,await coreDictionaryRpc(request.headers.authorization!,'core_dictionary_access',{p_catalog:accessUrl.searchParams.get('catalog')}));
    if(request.method==='GET'&&accessUrl.pathname==='/api/core/sequence-access')return json(response,200,await numberSequenceRpc(request.headers.authorization!,'number_sequence_access'));
    if(request.method==='GET'&&accessUrl.pathname==='/api/core/transaction-type-access')return json(response,200,await transactionTypeRpc(request.headers.authorization!,'transaction_type_access'));
    if(request.method==='GET'&&accessUrl.pathname==='/api/core/status-access')return json(response,200,await statusMasterRpc(request.headers.authorization!,'status_master_access'));
    if(request.method==='GET'&&accessUrl.pathname==='/api/core/global-configuration-access')return json(response,200,await globalConfigurationRpc(request.headers.authorization!,'global_configuration_access',{p_catalog:accessUrl.searchParams.get('catalog')}));
    if(request.method==='GET'&&accessUrl.pathname==='/api/core/locale-catalog-access')return json(response,200,await localeCatalogRpc(request.headers.authorization!,'locale_catalog_access',{p_catalog:accessUrl.searchParams.get('catalog')}));
    const coreRoute = request.url?.match(/^\/api\/core\/([a-z-]+)(?:\/(\d+))?$/);
    if (coreRoute) {
      const authorization = request.headers.authorization;
      if (!authorization?.startsWith('Bearer ')) return error(response, 401, 'Debe iniciar sesión para administrar catálogos.');
      const catalog = getCoreCatalog(coreRoute[1]);
      const id = coreRoute[2] ? Number(coreRoute[2]) : null;
      if (request.method === 'GET' && id === null) return json(response, 200, await listCatalogRows(catalog, authorization));
      if (request.method === 'POST' && id === null) return json(response, 201, await createCatalogRow(catalog, authorization, await body(request) as Record<string, unknown>));
      if (request.method === 'PATCH' && id !== null) return json(response, 200, await updateCatalogRow(catalog, authorization, id, await body(request) as Record<string, unknown>));
      if (request.method === 'DELETE' && id !== null) { await deleteCatalogRow(catalog, authorization, id,(coreDictionaries.has(catalog.slug)||localeCatalogs.has(catalog.slug)||globalConfigurations.has(catalog.slug)||['number-sequences','transaction-types','status'].includes(catalog.slug))?((await body(request))as Record<string,unknown>)._revision:undefined); return json(response, 200, { success: true }); }
    }
    const securityAccessUrl=new URL(request.url??'/',`http://${request.headers.host??'localhost'}`);
    if(securityAccessUrl.pathname==='/api/security/my-role-access'&&request.method==='GET'){
      const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión.');
      return json(response,200,await myRoleAccess(authorization));
    }
    if(securityAccessUrl.pathname==='/api/security/role-access-matrix'){
      const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Seguridad.');
      if(request.method==='GET')return json(response,200,await roleAccessMatrix(authorization,Number(securityAccessUrl.searchParams.get('roleId')||0)));
      if(request.method==='POST')return json(response,200,await saveRoleAccessMatrix(authorization,await body(request)as Record<string,unknown>));
    }
    if(securityAccessUrl.pathname==='/api/security/user-subsidiaries/options'&&request.method==='GET'){
      const authorization=request.headers.authorization;
      if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Seguridad.');
      await assertRoleAccess(authorization,'security:user-subsidiaries','view');
      return json(response,200,await listUserSubsidiaryOptions(authorization));
    }
    if(securityAccessUrl.pathname==='/api/security/master/options'&&request.method==='GET'){const auth=request.headers.authorization;if(!auth?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesi?n.');return json(response,200,await accessAdminRpc(auth,'security_access_master_options',{p_catalog:securityAccessUrl.searchParams.get('catalog')}));}
    const securityRoute = request.url?.match(/^\/api\/security\/([a-z-]+)(?:\/(\d+))?$/);
    if (securityRoute) {
      const authorization = request.headers.authorization;
      if (!authorization?.startsWith('Bearer ')) return error(response, 401, 'Debe iniciar sesión para administrar Seguridad.');
      if(['permissions','role-permissions'].includes(securityRoute[1])&&request.method!=='GET')return error(response,405,'Este catálogo es administrado por el sistema. Use Permisos por rol para cambiar asignaciones.');
      const catalog = getSecurityCatalog(securityRoute[1]);
      const id = securityRoute[2] ? Number(securityRoute[2]) : null;
      if (request.method === 'GET' && id === null) return json(response, 200, await listSecurityRows(catalog, authorization));
      if (request.method === 'POST' && id === null) {
        const input=await body(request) as Record<string,unknown>;
        if(catalog.slug==='users'){
          return json(response,201,await createSecurityUser(authorization,input));
        }
        return json(response, 201, await createSecurityRow(catalog, authorization, input));
      }
      if (request.method === 'PATCH' && id !== null) return json(response, 200, await updateSecurityRow(catalog, authorization, id, await body(request) as Record<string, unknown>));
      if (request.method === 'DELETE' && id !== null) { await deleteSecurityRow(catalog, authorization, id,await body(request)as Record<string,unknown>); return json(response, 200, { success: true }); }
    }
    const upApproverUrl=new URL(request.url??'/','http://localhost');
    if(request.method==='GET'&&upApproverUrl.pathname==='/api/v1/cost-centers/up-approver-options')return json(response,200,await upApproverOptions(request.headers.authorization!));
    const upApproverListRoute=upApproverUrl.pathname.match(/^\/api\/v1\/cost-centers\/up-approver\/(\d+)$/);
    if(request.method==='GET'&&upApproverListRoute)return json(response,200,await listCostCentersByUpApprover(request.headers.authorization!,Number(upApproverListRoute[1])));
    if(request.method==='POST'&&upApproverUrl.pathname==='/api/v1/cost-centers/reassign-up-approver')return json(response,200,await reassignCostCenterUpApprover(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='GET'&&upApproverUrl.pathname==='/api/organization/up-approver-options'){
      return json(response,200,await upApproverSelectorOptions(request.headers.authorization!));
    }
    if(request.method==='GET'&&request.url==='/api/organization/approver-options')return json(response,200,await listSubsidiaryApprovers(request.headers.authorization!));
    if(request.method==='GET'&&upApproverUrl.pathname==='/api/organization/cost-centers/export'){
      const authorization=request.headers.authorization;
      if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para descargar los centros de costos.');
      await assertRoleAccess(authorization,'organization:cost-centers','view');
      return download(response,await exportCostCenters(authorization,upApproverUrl.searchParams.get('format')||'',upApproverUrl.searchParams.get('search')||''));
    }
    const organizationExportRoute=upApproverUrl.pathname.match(/^\/api\/organization\/([a-z-]+)\/export$/);
    if(request.method==='GET'&&organizationExportRoute){
      const authorization=request.headers.authorization;
      if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para descargar catálogos de Organización.');
      await assertRoleAccess(authorization,`organization:${organizationExportRoute[1]}`,'view');
      return download(response,await exportOrganizationCatalog(authorization,organizationExportRoute[1],upApproverUrl.searchParams.get('format')||'',upApproverUrl.searchParams.get('search')||''));
    }
    if(upApproverUrl.pathname==='/api/organization/fiscal-closure-permission'){
      if(upApproverUrl.search)return error(response,400,'Esta configuración no admite parámetros de consulta.');
      if(request.method==='GET')return json(response,200,await fiscalClosurePermissionOptions(request.headers.authorization!));
      if(request.method==='POST')return json(response,200,await setFiscalClosurePermission(request.headers.authorization!,await body(request)));
      return error(response,405,'Método no permitido.');
    }
    if(request.method==='GET'&&upApproverUrl.pathname==='/api/organization/master/options')return json(response,200,await organizationMasterRpc(request.headers.authorization!,upApproverUrl.searchParams.get('catalog')||'','options'));
    const organizationRoute = upApproverUrl.pathname.match(/^\/api\/organization\/([a-z-]+)(?:\/(\d+))?$/);
    if (organizationRoute) {
      const authorization = request.headers.authorization;
      if (!authorization?.startsWith('Bearer ')) return error(response, 401, 'Debe iniciar sesión para administrar Organización.');
      const catalog = getOrganizationCatalog(organizationRoute[1]);
      const id = organizationRoute[2] ? Number(organizationRoute[2]) : null;
      if (request.method === 'GET' && id === null) return json(response, 200, await listOrganizationRows(catalog, authorization, upApproverUrl.searchParams.get('view') === 'summary'));
      if (request.method === 'GET' && id !== null) return json(response, 200, await getOrganizationRow(catalog, authorization, id));
      if (request.method === 'POST' && id === null) return json(response, 201, await createOrganizationRow(catalog, authorization, await body(request) as Record<string, unknown>));
      if (request.method === 'PATCH' && id !== null) return json(response, 200, await updateOrganizationRow(catalog, authorization, id, await body(request) as Record<string, unknown>));
      if (request.method === 'DELETE' && id !== null) { await deleteOrganizationRow(catalog, authorization, id,organizationMasters.has(catalog.slug)?await body(request)as Record<string,unknown>:{}); return json(response, 200, { success: true }); }
    }
    if(request.method==='POST'&&request.url==='/api/configuration/exchange-rates/obtener-rd'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para consultar el tipo de cambio.');await assertExchangeRateAccess(authorization,'DOP');return json(response,200,await consultarYGuardarTipoDeCambioRD(authorization,await body(request) as {monedaOrigen?:string;monedaDestino?:string;fechaEfectiva?:Date|string}));}
    if(request.method==='POST'&&request.url==='/api/configuration/exchange-rates/obtener-cr'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para consultar el tipo de cambio.');await assertExchangeRateAccess(authorization,'CRC');return json(response,200,await consultarYGuardarTipoDeCambioCR(authorization,await body(request) as {monedaOrigen?:string;monedaDestino?:string;fechaEfectiva?:Date|string}));}
    if(request.method==='POST'&&request.url==='/api/configuration/exchange-rates/obtener-gt'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para consultar el tipo de cambio.');await assertExchangeRateAccess(authorization,'GTQ');return json(response,200,await consultarYGuardarTipoDeCambioGT(authorization,await body(request) as {monedaOrigen?:string;monedaDestino?:string;fechaEfectiva?:Date|string}));}
    if(request.method==='POST'&&request.url==='/api/configuration/exchange-rates/obtener-jm'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para consultar el tipo de cambio.');await assertExchangeRateAccess(authorization,'JMD');return json(response,200,await consultarYGuardarTipoDeCambioJM(authorization,await body(request) as {monedaOrigen?:string;monedaDestino?:string;fechaEfectiva?:Date|string}));}
    if(request.method==='POST'&&request.url==='/api/configuration/exchange-rates/obtener-co'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para consultar el tipo de cambio.');await assertExchangeRateAccess(authorization,'COP');return json(response,200,await consultarYGuardarTipoDeCambioCO(authorization,await body(request) as {monedaOrigen?:string;monedaDestino?:string;fechaEfectiva?:Date|string}));}
    if(request.method==='POST'&&request.url==='/api/configuration/exchange-rates/obtener-ar'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para consultar el tipo de cambio.');await assertExchangeRateAccess(authorization,'ARS');return json(response,200,await consultarYGuardarTipoDeCambioAR(authorization,await body(request) as {monedaOrigen?:string;monedaDestino?:string;fechaEfectiva?:Date|string}));}
    if(request.method==='POST'&&request.url==='/api/configuration/exchange-rates/obtener-ni'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para consultar el tipo de cambio.');await assertExchangeRateAccess(authorization,'NIO');return json(response,200,await consultarYGuardarTipoDeCambioNI(authorization,await body(request) as {monedaOrigen?:string;monedaDestino?:string;fechaEfectiva?:Date|string}));}
    if(request.method==='POST'&&request.url==='/api/configuration/exchange-rates/obtener-pe'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para consultar el tipo de cambio.');await assertExchangeRateAccess(authorization,'PEN');return json(response,200,await consultarYGuardarTipoDeCambioPE(authorization,await body(request) as {monedaOrigen?:string;monedaDestino?:string;fechaEfectiva?:Date|string}));}
    if(request.method==='GET'&&new URL(request.url!,'http://localhost').pathname==='/api/configuration/tax-catalog/options')return json(response,200,await taxCatalogRpc(request.headers.authorization!,new URL(request.url!,'http://localhost').searchParams.get('catalog')||'','options'));
    if(request.method==='GET'&&request.url?.startsWith('/api/configuration/rates/access?'))return json(response,200,await rateRpc(request.headers.authorization!,'exchange_rate_access',{p_catalog:new URL(request.url,'http://localhost').searchParams.get('catalog')}));
    const configurationRoute=request.url?.match(/^\/api\/configuration\/([a-z-]+)(?:\/(\d+))?$/);
    if(request.method==='POST'&&request.url==='/api/configuration/consolidated-exchange-rates/suggest'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para calcular tasas consolidadas.');return json(response,200,await suggestConsolidatedExchangeRate(authorization,await body(request)as Record<string,unknown>));}
    if(configurationRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Configuración.');const catalog=getConfigurationCatalog(configurationRoute[1]);const id=configurationRoute[2]?Number(configurationRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listConfigurationRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createConfigurationRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateConfigurationRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteConfigurationRow(catalog,authorization,id,(taxCatalogs.has(catalog.slug)||rateCatalogs.has(catalog.slug))?await body(request)as Record<string,unknown>:{});return json(response,200,{success:true});}}
    const prRoute=request.url?.match(/^\/api\/treasury\/payment-requests\/(access|options|invoices|report|detail|save|transition|execute|supports|support-save|support-delete)$/);
    if(prRoute&&((['access','options'].includes(prRoute[1])&&request.method==='GET')||(!['access','options'].includes(prRoute[1])&&request.method==='POST')))return json(response,200,await paymentRequests(request.headers.authorization!,prRoute[1],['access','options'].includes(prRoute[1])?{}:await body(request) as Record<string,unknown>));
    const paymentBatchUrl=new URL(request.url??'/','http://localhost'),paymentBatchBase='/api/treasury/payment-batches';
    if(request.method==='POST'&&paymentBatchUrl.pathname===paymentBatchBase+'/bank-settings')return json(response,200,await savePaymentBatchBankSettings(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(paymentBatchUrl.pathname===`${paymentBatchBase}/access`&&request.method==='GET')return json(response,200,await paymentBatchAccess(request.headers.authorization!));
    if(paymentBatchUrl.pathname===`${paymentBatchBase}/options`&&request.method==='GET')return json(response,200,await paymentBatchOptions(request.headers.authorization!));
    if(paymentBatchUrl.pathname===`${paymentBatchBase}/candidates`&&request.method==='POST')return json(response,200,await paymentBatchCandidates(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(paymentBatchUrl.pathname===`${paymentBatchBase}/generate`&&request.method==='POST')return json(response,201,await generatePaymentBatch(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(paymentBatchUrl.pathname===`${paymentBatchBase}/report`&&request.method==='POST')return json(response,200,await paymentBatchReport(request.headers.authorization!,await body(request)as Record<string,unknown>));
    const paymentBatchRoute=paymentBatchUrl.pathname.match(/^\/api\/treasury\/payment-batches\/(\d+)\/(detail|download|sent|cancel|apply-reference|apply-response)$/);
    if(paymentBatchRoute){
      const id=Number(paymentBatchRoute[1]),action=paymentBatchRoute[2];
      if(action==='detail'&&request.method==='GET')return json(response,200,await paymentBatchDetail(request.headers.authorization!,id));
      if(action==='download'&&request.method==='GET')return download(response,await downloadPaymentBatch(request.headers.authorization!,id));
      if(action==='sent'&&request.method==='POST')return json(response,200,await markPaymentBatchSent(request.headers.authorization!,id));
      if(action==='cancel'&&request.method==='POST')return json(response,200,await cancelPaymentBatch(request.headers.authorization!,id,await body(request)as Record<string,unknown>));
      if(action==='apply-reference'&&request.method==='POST')return json(response,200,await applyPaymentBatchReference(request.headers.authorization!,id,await body(request)as Record<string,unknown>));
      if(action==='apply-response'&&request.method==='POST')return json(response,200,await applyPaymentBatchResponse(request.headers.authorization!,id,await body(request)as Record<string,unknown>));
      return error(response,405,'Método no permitido.');
    }
    const fxRoute=request.url?.match(/^\/api\/accounting\/fx-revaluation\/(options|settings|preview|execute|cancel|report)$/);
    if(fxRoute&&((fxRoute[1]==='options'&&request.method==='GET')||(fxRoute[1]!=='options'&&request.method==='POST')))return json(response,200,await fxRevaluation(request.headers.authorization!,fxRoute[1],fxRoute[1]==='options'?{}:await body(request) as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/accounting/journals/import'){return json(response,200,await importJournalCsv(request.headers.authorization!,await body(request)as Record<string,unknown>));}
    const journalLocationRoute=request.url?.match(/^\/api\/accounting\/journal-view\/([1-9]\d*)\/location-correction$/);
    if(journalLocationRoute&&request.method==='GET')return json(response,200,await journalLocationCorrection(request.headers.authorization||'',Number(journalLocationRoute[1])));
    if(journalLocationRoute&&request.method==='POST')return json(response,200,await journalLocationCorrection(request.headers.authorization||'',Number(journalLocationRoute[1]),await body(request,8192)));
    const journalViewRoute=request.url?.match(/^\/api\/accounting\/journal-view\/(\d+)$/);if(request.method==='GET'&&journalViewRoute)return json(response,200,await journalViewDetail(request.headers.authorization!,Number(journalViewRoute[1])));
    const journalEntryUrl=new URL(request.url??'/','http://localhost');
    if(request.method==='GET'&&journalEntryUrl.pathname==='/api/accounting/journal-entry/options')return json(response,200,await journalEntryOptions(request.headers.authorization!,journalEntryUrl.searchParams.get('section')??'header',journalEntryUrl.searchParams.has('id')?Number(journalEntryUrl.searchParams.get('id')):null));
    const journalVoidRoute=journalEntryUrl.pathname.match(/^\/api\/accounting\/journal-entry\/(\d+)\/void$/);
    if(journalVoidRoute){if(request.method!=='POST')return error(response,405,'Metodo no permitido.');return json(response,201,await voidJournalFromCatalog(request.headers.authorization!,Number(journalVoidRoute[1]),await body(request) as Record<string,unknown>));}
    const journalEntryRead=journalEntryUrl.pathname.match(/^\/api\/accounting\/journal-entry\/(\d+)(\/supports)?$/);
    if(request.method==='GET'&&journalEntryRead)return json(response,200,await (journalEntryRead[2]?journalEntrySupports:journalEntryDetail)(request.headers.authorization!,Number(journalEntryRead[1])));
    if(request.method==='POST'&&request.url==='/api/accounting/journal-entry'){const authorization=request.headers.authorization!;return json(response,201,await createJournalEntry(authorization,await body(request)as Record<string,unknown>));}
    const journalEntryUpdate=request.url?.match(/^\/api\/accounting\/journal-entry\/(\d+)$/);if(request.method==='PUT'&&journalEntryUpdate){const authorization=request.headers.authorization!;return json(response,200,await updateJournalEntry(authorization,Number(journalEntryUpdate[1]),await body(request)as Record<string,unknown>));}
    const noteContextRoute=request.url?.match(/^\/api\/purchasing\/supplier-note-(access|options)\/(CREDIT|DEBIT)$/);if(request.method==='GET'&&noteContextRoute)return json(response,200,await (noteContextRoute[1]==='access'?supplierNoteAccess:supplierNoteOptions)(request.headers.authorization!,noteContextRoute[2]!));
    const invoiceReceiptSource=request.url?.match(/^\/api\/purchasing\/supplier-invoice-receipt-source\/(\d+)$/);if(invoiceReceiptSource&&request.method==='GET')return json(response,200,await supplierInvoiceReceiptSource(request.headers.authorization!,Number(invoiceReceiptSource[1])));
    if(accessUrl.pathname==='/api/purchasing/supplier-invoice-form-options'){
      if(request.method!=='GET')return error(response,405,'Método no permitido.');
      const values=accessUrl.searchParams.getAll('invoiceId'),rawId=values[0];
      if(values.length>1||(rawId!==undefined&&(!/^[1-9][0-9]*$/.test(rawId)||!Number.isSafeInteger(Number(rawId))||String(Number(rawId))!==rawId)))return error(response,400,'El identificador de la factura no es válido.');
      return json(response,200,await supplierInvoiceFormOptions(request.headers.authorization!,rawId===undefined?null:Number(rawId)));
    }
    const supplierInvoiceViewRoute=accessUrl.pathname.match(/^\/api\/purchasing\/supplier-invoice-view\/([1-9][0-9]*)$/);
    if(request.method==='GET'&&supplierInvoiceViewRoute)return json(response,200,await supplierInvoiceView(request.headers.authorization!,Number(supplierInvoiceViewRoute[1])));
    if(request.method==='POST'&&request.url==='/api/dashboard/managerial'){response.setHeader('Cache-Control','private, no-store');return json(response,200,await runManagerialDashboard(request.headers.authorization!,await body(request,16384) as Record<string,unknown>));}
    if(request.method==='GET'&&request.url==='/api/purchasing/supplier-invoice-catalog-options')return json(response,200,await supplierInvoiceRpc(request.headers.authorization!,'supplier_invoice_catalog_options',{},'view'));
    if(request.method==='GET'&&request.url==='/api/purchasing/supplier-invoice-access')return json(response,200,await supplierInvoiceAccess(request.headers.authorization!));
    if(request.method==='POST'&&request.url==='/api/purchasing/supplier-invoice-bulk')return json(response,200,await importSupplierInvoices(request.headers.authorization!,await body(request,2*1024*1024) as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/purchasing/supplier-invoice-entry'){const authorization=request.headers.authorization!;return json(response,201,await saveSupplierInvoice(authorization,await body(request)as Record<string,unknown>));}
    const purchaseUrl=new URL(request.url??'/','http://localhost');
    if(request.method==='GET'&&purchaseUrl.pathname==='/api/purchasing/workflow/access')return json(response,200,await purchaseDocumentAccess(request.headers.authorization!,purchaseUrl.searchParams.get('type')||''));
    const purchaseSource=purchaseUrl.pathname.match(/^\/api\/purchasing\/workflow\/(\d+)\/source$/);if(purchaseSource&&request.method==='GET')return json(response,200,await purchaseDocumentSource(request.headers.authorization!,Number(purchaseSource[1]),purchaseUrl.searchParams.get('type')||''));
    if(request.method==='GET'&&request.url==='/api/purchasing/workflow/options')return json(response,200,await purchaseWorkflowOptions(request.headers.authorization!));
    if(request.method==='POST'&&request.url==='/api/purchasing/workflow/report')return json(response,200,await purchaseDocuments(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/purchasing/workflow')return json(response,201,await savePurchaseDocument(request.headers.authorization!,await body(request)as Record<string,unknown>));
    const qualityRoute=accessUrl.pathname.match(/^\/api\/support\/quality\/(settings|save|send|pdf)$/);
    if(qualityRoute){response.setHeader('Cache-Control','private, no-store');if(qualityRoute[1]==='pdf'&&request.method==='GET')return download(response,await supportQualityDownload(request.headers.authorization!,accessUrl.searchParams.get('month')??''));if(qualityRoute[1]!=='pdf'&&request.method==='POST')return json(response,200,await supportQualityAction(request.headers.authorization!,qualityRoute[1],await body(request) as Record<string,unknown>));return json(response,405,{error:'Método no permitido.'});}
    const supportRoute=accessUrl.pathname.match(/^\/api\/support\/(options|list|get|create|reply|catalog-save|catalog-delete|settings-save|reassign|dashboard|academy|csat-history)$/);
    if(supportRoute&&request.method==='POST'){
      response.setHeader('Cache-Control','private, no-store');
      return json(response,200,await supportAction(request.headers.authorization!,supportRoute[1],await body(request,['create','reply'].includes(supportRoute[1])?23*1024*1024:undefined) as Record<string,unknown>));
    }
    const supportFileRoute=accessUrl.pathname.match(/^\/api\/support\/cases\/([1-9][0-9]*)\/files\/([1-9][0-9]*)$/);
    if(supportFileRoute&&request.method==='GET')return download(response,await supportFile(request.headers.authorization!,Number(supportFileRoute[1]),Number(supportFileRoute[2])));
    const dominicanReportRoute=request.url?.split('?')[0].match(/^\/api\/reports\/dominican-fiscal\/(preview|txt|excel|history)$/);
    if(dominicanReportRoute&&request.method==='POST'){const result=await dominicanReportAction(request.headers.authorization!,dominicanReportRoute[1],await body(request)as Record<string,unknown>);return dominicanReportRoute[1]==='txt'||dominicanReportRoute[1]==='excel'?download(response,result as {fileName:string;mimeType:string;buffer:Buffer}):json(response,200,result);}
    const dominicanFiscalRoute=request.url?.split('?')[0].match(/^\/api\/dominican-fiscal\/(get|save)$/);
    if(dominicanFiscalRoute?.[1]==='get'&&request.method==='GET'){const params=new URL(request.url!,'http://localhost').searchParams;return json(response,200,await dominicanFiscalAction(request.headers.authorization!,'get',{kind:params.get('kind'),id:Number(params.get('id')),invoiceId:Number(params.get('invoiceId')||0)}));}
    if(dominicanFiscalRoute&&request.method==='POST')return json(response,200,await dominicanFiscalAction(request.headers.authorization!,dominicanFiscalRoute[1],await body(request)as Record<string,unknown>));
    const taxCalendarActionRoute=request.url?.split('?')[0].match(/^\/api\/tax-calendar\/(options|list|get|save|delete|mark-read)$/);
    if(taxCalendarActionRoute&&request.method==='POST')return json(response,200,await taxCalendarAction(request.headers.authorization!,taxCalendarActionRoute[1],await body(request)as Record<string,unknown>));
    const taxObligationCatalogRoute=request.url?.split('?')[0].match(/^\/api\/tax-obligations\/(options|list|save|delete|save-template)$/);
    if(taxObligationCatalogRoute&&request.method==='POST')return json(response,200,await taxObligationCatalogAction(request.headers.authorization!,taxObligationCatalogRoute[1],await body(request)as Record<string,unknown>));
    const taxCalendarDocumentRoute=request.url?.split('?')[0].match(/^\/api\/tax-calendar\/events\/([0-9a-f-]{36})\/document$/i);
    if(taxCalendarDocumentRoute&&request.method==='GET'){
      const file=await taxCalendarDocument(request.headers.authorization!,taxCalendarDocumentRoute[1]);
      response.writeHead(200,{
        'Content-Type':file.mimeType,
        'Content-Length':file.bytes.length,
        'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        'Cache-Control':'private, no-store',
        'X-Content-Type-Options':'nosniff'
      });
      response.end(file.bytes);return;
    }
    const scheduledRoute=request.url?.match(/^\/api\/reports\/schedules\/(list|save|toggle|delete|preview)$/);
    if(scheduledRoute&&request.method==='POST')return json(response,200,await scheduledReportsAction(request.headers.authorization!,scheduledRoute[1],await body(request)as Record<string,unknown>));
    const budgetRoute=request.url?.split('?')[0].match(/^\/api\/v1\/budget\/(options|headers|lines|action|transfers|override|check-availability|execution-report|import-excel)$/);
    if(budgetRoute){const readOnly=['options','execution-report'].includes(budgetRoute[1]);if(request.method!=='POST'&&!(readOnly&&request.method==='GET'))return json(response,405,{error:'Método no permitido.'});const input=request.method==='GET'?Object.fromEntries(new URL(request.url!,'http://localhost').searchParams):await body(request)as Record<string,unknown>;return json(response,200,await budgetAction(request.headers.authorization!,budgetRoute[1],input));}
    if(request.url?.split('?')[0]==='/apps/budget/builder'||request.url?.split('?')[0]==='/apps/budget/dashboard')return await serveFile('/budget.html',request,response);
    const notificationRoute=request.url?.match(/^\/api\/configuration\/notification-templates\/(get|save|preview)$/);
    if(notificationRoute&&request.method==='POST'){
      const authorization=request.headers.authorization!;
      const action=notificationRoute[1];
      const resourceKey='configuration:notification-templates';
      await assertRoleAccess(authorization,resourceKey,action==='save'?'edit':'view');
      const input=await body(request)as Record<string,unknown>;
      const settings=input.kind==='ESTADO_CUENTA'?statementSettings:input.kind==='FACTURA_VENTA'?salesInvoiceTemplateSettings:input.kind==='SOLICITUD_GASTO_APROBACION'?expenseApprovalTemplateSettings:input.kind==='SOLICITUD_PAGO_APROBADA'?paymentRequestApprovedTemplateSettings:input.kind==='SOLICITUD_PAGO_RECORDATORIO_APROBACION'?paymentRequestApprovalReminderTemplateSettings:input.kind==='USUARIO_INVITACION'?userInvitationTemplateSettings:input.kind==='USUARIO_RECUPERACION'?userPasswordRecoveryTemplateSettings:notificationSettings;
      const result=await settings(authorization,action,input);
      if(action!=='get'||typeof result!=='object'||result===null)return json(response,200,result);
      const roleAccess=await myRoleAccess(authorization);
      const canEdit=roleAccess.isAdmin||roleAccess.grants.some(grant=>grant.resourceKey===resourceKey&&grant.canView===true&&grant.canEdit===true);
      return json(response,200,{...(result as Record<string,unknown>),canEdit});
    }
    const personalMailRoute=accessUrl.pathname.match(/^\/api\/entities\/customers\/(\d+)\/statement\/(email-send|mail-file)$/);
    if(personalMailRoute&&request.method==='POST')return json(response,200,await (personalMailRoute[2]==='email-send'?enqueueCustomerEmail:customerEmailFile)(request.headers.authorization!,Number(personalMailRoute[1]),await body(request,personalMailRoute[2]==='email-send'?16*1024*1024:undefined)as Record<string,unknown>));
    const statementRoute=request.url?.match(/^\/api\/entities\/customers\/(\d+)\/statement\/(get|send|pdf|thread)$/);
    if(statementRoute&&request.method==='POST')return json(response,200,await customerStatement(request.headers.authorization!,Number(statementRoute[1]),statementRoute[2],await body(request)as Record<string,unknown>));
    const paymentNotificationRoute=request.url?.match(/^\/api\/purchasing\/supplier-payments\/(\d+)\/notifications\/(history|resend)$/);
    if(paymentNotificationRoute&&request.method==='POST')return json(response,200,await paymentNotifications(request.headers.authorization!,Number(paymentNotificationRoute[1]),paymentNotificationRoute[2],await body(request)as Record<string,unknown>));
    const salesInvoicePdfPreferenceRoute=request.url?.split('?')[0].match(/^\/api\/sales\/invoices\/(\d+)\/pdf-line-unification$/);
    if(salesInvoicePdfPreferenceRoute){
      if(request.method!=='PUT')return error(response,405,'Método no permitido.');
      const input=await body(request)as Record<string,unknown>;
      return json(response,200,await setSalesInvoicePdfLineUnification(
        request.headers.authorization!,Number(salesInvoicePdfPreferenceRoute[1]),input.unificar_lineas_pdf,
        input.unificar_lineas_pdf_descripcion
      ));
    }
    const salesInvoiceDeliveryRoute=request.url?.split('?')[0].match(/^\/api\/sales\/invoices\/(\d+)\/(pdf|email)$/);
    if(salesInvoiceDeliveryRoute){
      const invoiceId=Number(salesInvoiceDeliveryRoute[1]),action=salesInvoiceDeliveryRoute[2];
      if(action==='email'&&request.method==='POST')return json(response,200,await sendSalesInvoiceEmail(request.headers.authorization!,invoiceId));
      if(action==='pdf'&&(request.method==='GET'||request.method==='POST')){
        const file=await downloadSalesInvoicePdf(request.headers.authorization!,invoiceId);
        if(request.method==='POST')return json(response,200,file);
        const bytes=Buffer.from(file.base64,'base64');
        response.writeHead(200,{'Content-Type':'application/pdf','Content-Length':bytes.length,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
        response.end(bytes);return;
      }
      return error(response,405,'Método no permitido.');
    }
    if(request.method==='GET'&&request.url==='/api/purchasing/travel-applications/options')return json(response,200,await supplierPaymentRpc(request.headers.authorization!,'travel_application_options',{},'view','purchasing:travel-applications'));
    if(request.method==='POST'&&request.url==='/api/purchasing/travel-applications/invoices')return json(response,200,await supplierPaymentRpc(request.headers.authorization!,'travel_application_invoices',{p:await body(request)},'view','purchasing:travel-applications'));
    if(request.method==='POST'&&request.url==='/api/purchasing/travel-applications/save')return json(response,201,await supplierPaymentRpc(request.headers.authorization!,'save_travel_application',{p:await body(request)},'create','purchasing:travel-applications'));
    if(request.method==='GET'&&request.url==='/api/purchasing/supplier-payments/access')return json(response,200,await supplierPaymentAccess(request.headers.authorization!));
    if(request.method==='GET'&&request.url==='/api/purchasing/supplier-payments/options')return json(response,200,await supplierPaymentOptions(request.headers.authorization!));
    if(request.method==='POST'&&request.url==='/api/purchasing/supplier-payments/report')return json(response,200,await supplierPaymentReport(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/purchasing/supplier-payments/save')return json(response,201,await saveSupplierPayment(request.headers.authorization!,await body(request)as Record<string,unknown>));
    const supplierPaymentRoute=request.url?.match(/^\/api\/purchasing\/supplier-payments\/(\d+)$/);if(supplierPaymentRoute){const id=Number(supplierPaymentRoute[1]);if(request.method==='GET')return json(response,200,await supplierPaymentDetail(request.headers.authorization!,id));if(request.method==='PUT')return json(response,200,await saveSupplierPayment(request.headers.authorization!,await body(request)as Record<string,unknown>,id));if(request.method==='DELETE')return json(response,200,await deleteSupplierPayment(request.headers.authorization!,id));}
    const purchaseWorkflowRoute=request.url?.match(/^\/api\/purchasing\/workflow\/(\d+)$/);if(purchaseWorkflowRoute){const id=Number(purchaseWorkflowRoute[1]);if(request.method==='GET')return json(response,200,await purchaseDocumentDetail(request.headers.authorization!,id));if(request.method==='PUT')return json(response,200,await savePurchaseDocument(request.headers.authorization!,await body(request)as Record<string,unknown>,id));if(request.method==='DELETE')return json(response,200,await deletePurchaseDocument(request.headers.authorization!,id));}
    const voidSalesInvoiceRoute=request.url?.match(/^\/api\/sales\/invoice-entry\/(\d+)\/void$/);
    if(voidSalesInvoiceRoute&&request.method==='POST')return json(response,200,await voidSalesInvoice(request.headers.authorization!,Number(voidSalesInvoiceRoute[1]),await body(request,24*1024*1024)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/sales/invoice-entry'){const authorization=request.headers.authorization!;return json(response,201,await saveSalesInvoice(authorization,await body(request)as Record<string,unknown>));}
    if(request.method==='GET'&&request.url==='/api/fixed-assets/asset-category-options')return json(response,200,await assetCategoryOptions(request.headers.authorization!));
    if(request.method==='POST'&&request.url==='/api/fixed-assets/proposals/report')return json(response,200,await fixedAssetProposalReport(request.headers.authorization!,await body(request) as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/fixed-assets/proposals/process')return json(response,200,await processFixedAssetProposals(request.headers.authorization!,await body(request) as Record<string,unknown>));
    if(request.method==='GET'&&request.url==='/api/fixed-assets/workflow-options')return json(response,200,await fixedAssetOptions(request.headers.authorization!));
    if(request.method==='POST'&&request.url==='/api/fixed-assets/workflow-report')return json(response,200,await fixedAssetReport(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/fixed-assets/workflow-save')return json(response,201,await saveFixedAsset(request.headers.authorization!,await body(request)as Record<string,unknown>));
    const fixedAssetManage=request.url?.match(/^\/api\/fixed-assets\/workflow-manage\/(\d+)$/);if(fixedAssetManage){if(request.method==='GET')return json(response,200,await fixedAssetDetail(request.headers.authorization!,Number(fixedAssetManage[1])));if(request.method==='PUT')return json(response,200,await saveFixedAsset(request.headers.authorization!,await body(request)as Record<string,unknown>,Number(fixedAssetManage[1])));}
    if(request.method==='POST'&&request.url==='/api/fixed-assets/depreciation-preview'){const payload=await body(request)as Record<string,unknown>;return json(response,200,await depreciationPreview(request.headers.authorization!,String(payload.date)));}
    if(request.method==='POST'&&request.url==='/api/fixed-assets/depreciation-run')return json(response,201,await runDepreciation(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/fixed-assets/analytics')return json(response,200,await fixedAssetAnalytics(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/fixed-assets/disposal-accounting'){const payload=await body(request)as Record<string,unknown>;return json(response,200,await fixedAssetDisposalAccounting(request.headers.authorization!,String(payload.action),payload.payload as Record<string,unknown>||{}));}
    if(request.method==='GET'&&request.url==='/api/fixed-assets/operation-options')return json(response,200,await fixedAssetOperationOptions(request.headers.authorization!));
    if(request.method==='POST'&&request.url==='/api/fixed-assets/operation-report')return json(response,200,await fixedAssetOperationReport(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/fixed-assets/operation-save')return json(response,201,await saveFixedAssetOperation(request.headers.authorization!,await body(request)as Record<string,unknown>));
    const fixedAssetOperation=request.url?.match(/^\/api\/fixed-assets\/operation-manage\/(TRANSFER|DISPOSAL|MAINTENANCE)\/(\d+)$/);if(fixedAssetOperation){const operationType=fixedAssetOperation[1],operationId=Number(fixedAssetOperation[2]);if(request.method==='PUT')return json(response,200,await saveFixedAssetOperation(request.headers.authorization!,{...(await body(request)as Record<string,unknown>),type:operationType},operationId));if(request.method==='DELETE')return json(response,200,{success:await deleteFixedAssetOperation(request.headers.authorization!,operationType,operationId)});}
    if(request.method==='POST'&&request.url==='/api/fixed-assets/asset-category-report')return json(response,200,await assetCategoryReport(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/fixed-assets/asset-category-save')return json(response,201,await saveAssetCategory(request.headers.authorization!,await body(request)as Record<string,unknown>));
    const assetCategoryRoute=request.url?.match(/^\/api\/fixed-assets\/asset-category-manage\/(\d+)$/);if(assetCategoryRoute){const id=Number(assetCategoryRoute[1]);if(request.method==='PUT')return json(response,200,await saveAssetCategory(request.headers.authorization!,await body(request)as Record<string,unknown>,id));if(request.method==='DELETE')return json(response,200,await deleteAssetCategory(request.headers.authorization!,id));}
    if(request.method==='POST'&&request.url==='/api/treasury/workspace')return json(response,200,await treasuryWorkspace(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/treasury/operations')return json(response,201,await saveTreasuryOperation(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/treasury/schedules')return json(response,201,await saveTreasurySchedule(request.headers.authorization!,await body(request)as Record<string,unknown>));
    const treasuryScheduleRoute=request.url?.match(/^\/api\/treasury\/schedules\/(\d+)$/);if(treasuryScheduleRoute){const id=Number(treasuryScheduleRoute[1]);if(request.method==='PUT')return json(response,200,await saveTreasurySchedule(request.headers.authorization!,await body(request)as Record<string,unknown>,id));if(request.method==='DELETE')return json(response,200,await deleteTreasurySchedule(request.headers.authorization!,id));}
    if(request.method==='GET'&&request.url?.split('?')[0]==='/api/sales/workflow/options')return json(response,200,await salesWorkflowOptions(request.headers.authorization!,new URL(request.url,'http://localhost').searchParams.get('type')||'QUOTE'));
    if(request.method==='POST'&&request.url==='/api/sales/workflow/report')return json(response,200,await salesDocuments(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/sales/workflow')return json(response,201,await saveSalesDocument(request.headers.authorization!,await body(request)as Record<string,unknown>));
    const customerPaymentOptionsUrl=new URL(request.url??'/','http://localhost');
    if(request.method==='GET'&&customerPaymentOptionsUrl.pathname==='/api/sales/customer-payments/options'){
      const rawPaymentId=customerPaymentOptionsUrl.searchParams.get('paymentId');
      const paymentId=rawPaymentId===null?undefined:Number(rawPaymentId);
      if(rawPaymentId!==null&&(!Number.isSafeInteger(paymentId)||Number(paymentId)<=0))return error(response,400,'El cobro indicado no es válido.');
      return json(response,200,await customerPaymentOptions(request.headers.authorization!,paymentId));
    }
    if(request.method==='POST'&&request.url==='/api/documents/export-pdf')return json(response,200,await downloadDocumentSnapshot(request.headers.authorization!,await body(request,3000000)));
    if(request.method==='POST'&&request.url==='/api/reports/customer-payment-fees')return json(response,200,await runCustomerFeesReport(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/sales/customer-payments/fees/pdf')return json(response,200,await downloadCustomerFeesPdf(request.headers.authorization!,await body(request,16384) as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/sales/customer-payments/report')return json(response,200,await customerPaymentReport(request.headers.authorization!,await body(request)as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/sales/customer-payments/advance')return json(response,201,await registerCustomerAdvance(request.headers.authorization!,await body(request) as Record<string,unknown>));
    if(request.method==='POST'&&request.url==='/api/sales/customer-payments/save')return json(response,201,await saveCustomerPayment(request.headers.authorization!,await body(request)as Record<string,unknown>));
    const customerPaymentPdfRoute=request.url?.split('?')[0].match(/^\/api\/sales\/customer-payments\/(\d+)\/pdf$/);
    if(customerPaymentPdfRoute){
      if(request.method!=='GET')return error(response,405,'Método no permitido.');
      const file=await downloadCustomerPaymentPdf(request.headers.authorization!,Number(customerPaymentPdfRoute[1])),bytes=Buffer.from(file.base64,'base64');
      response.writeHead(200,{'Content-Type':'application/pdf','Content-Length':bytes.length,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
      response.end(bytes);return;
    }
    const customerPaymentRoute=request.url?.match(/^\/api\/sales\/customer-payments\/(\d+)$/);if(customerPaymentRoute){const id=Number(customerPaymentRoute[1]);if(['GET','PUT','DELETE'].includes(request.method||'')&&(!Number.isSafeInteger(id)||id<=0))return error(response,400,'El cobro indicado no es válido.');if(request.method==='GET')return json(response,200,await customerPaymentDetail(request.headers.authorization!,id));if(request.method==='PUT')return json(response,200,await saveCustomerPayment(request.headers.authorization!,await body(request)as Record<string,unknown>,id));if(request.method==='DELETE')return json(response,200,await deleteCustomerPayment(request.headers.authorization!,id));}
    const salesWorkflowExtra=request.url?.split('?')[0].match(/^\/api\/sales\/workflow\/(\d+)\/(edit|source|invoice-source|invoice)$/);
    if(salesWorkflowExtra){const id=Number(salesWorkflowExtra[1]);if(!Number.isSafeInteger(id)||id<=0)return error(response,400,'Documento inválido.');const a=salesWorkflowExtra[2];if(request.method==='GET'&&a==='edit')return json(response,200,await salesDocumentEditContext(request.headers.authorization!,id));if(request.method==='GET'&&a==='source')return json(response,200,await salesDocumentSource(request.headers.authorization!,id,new URL(request.url!,'http://localhost').searchParams.get('type')||''));if(request.method==='GET'&&a==='invoice-source')return json(response,200,await salesDeliveryInvoiceSource(request.headers.authorization!,id));if(request.method==='POST'&&a==='invoice')return json(response,201,await saveSalesInvoiceFromDelivery(request.headers.authorization!,id,await body(request)as Record<string,unknown>));return error(response,405,'Método no permitido.');}
    const salesWorkflowRoute=request.url?.match(/^\/api\/sales\/workflow\/(\d+)$/);if(salesWorkflowRoute){const id=Number(salesWorkflowRoute[1]);if(!Number.isSafeInteger(id)||id<=0)return error(response,400,'Documento inválido.');if(request.method==='GET')return json(response,200,await salesDocumentDetail(request.headers.authorization!,id));if(request.method==='PUT')return json(response,200,await saveSalesDocument(request.headers.authorization!,await body(request)as Record<string,unknown>,id));if(request.method==='DELETE')return json(response,200,await deleteSalesDocument(request.headers.authorization!,id));}
    const salesNoteOptions=request.url?.match(/^\/api\/sales\/note-catalog-options\/(CREDIT|DEBIT)$/);
    if(salesNoteOptions&&request.method==='GET')return json(response,200,await salesNoteRpc(request.headers.authorization!,salesNoteOptions[1]!,'sales_note_catalog_options',{},'view'));
    const salesNoteContext=request.url?.split('?')[0].match(/^\/api\/sales\/note-context\/(CREDIT|DEBIT)$/);
    if(salesNoteContext&&request.method==='GET'){const q=new URL(request.url!,'http://localhost').searchParams,action=q.get('action')||'create',id=q.get('id'),invoice=q.get('invoice');if(!['view','create','edit'].includes(action)||[id,invoice].some(v=>v!==null&&(!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v))||Number(v)<=0)))return error(response,400,'Contexto de nota inválido.');return json(response,200,await salesNoteRpc(request.headers.authorization!,salesNoteContext[1]!,'sales_note_context',{p_note_id:id?Number(id):null,p_action:action,p_invoice_id:invoice?Number(invoice):null},action as 'view'|'create'|'edit'));}
    const salesNoteEntry=request.url?.match(/^\/api\/sales\/note-entry\/(CREDIT|DEBIT)(?:\/(\d+))?$/);if(salesNoteEntry&&['POST','PUT'].includes(request.method||'')){const authorization=request.headers.authorization!;return json(response,request.method==='POST'?201:200,await saveSalesNote(authorization,salesNoteEntry[1],await body(request)as Record<string,unknown>,salesNoteEntry[2]?Number(salesNoteEntry[2]):null));}
      const salesInvoiceEntryUpdate=request.url?.match(/^\/api\/sales\/invoice-entry\/(\d+)$/);if(request.method==='PUT'&&salesInvoiceEntryUpdate){const authorization=request.headers.authorization!;return json(response,200,await saveSalesInvoice(authorization,await body(request)as Record<string,unknown>,Number(salesInvoiceEntryUpdate[1])));}
      const supplierInvoiceEntryUpdate=request.url?.match(/^\/api\/purchasing\/supplier-invoice-entry\/(\d+)$/);if(request.method==='PUT'&&supplierInvoiceEntryUpdate){const authorization=request.headers.authorization!;return json(response,200,await saveSupplierInvoice(authorization,await body(request)as Record<string,unknown>,Number(supplierInvoiceEntryUpdate[1])));}
      const supplierNoteEntry=request.url?.match(/^\/api\/purchasing\/supplier-note-entry\/(CREDIT|DEBIT)(?:\/(\d+))?$/);if(supplierNoteEntry&&['POST','PUT'].includes(request.method||'')){const authorization=request.headers.authorization!;return json(response,request.method==='POST'?201:200,await saveSupplierNote(authorization,supplierNoteEntry[1],await body(request)as Record<string,unknown>,supplierNoteEntry[2]?Number(supplierNoteEntry[2]):null));}
    const openingRoute=request.url?.match(/^\/api\/opening-balances\/(options|validate|preview|post|reverse)$/);if(openingRoute){
      const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar saldos iniciales.');
      if(request.method!=='POST')return error(response,405,'Método no permitido.');
      const openingAction=openingRoute[1];
      // The service authorizes HTTP and internal callers.
      try{return json(response,200,await openingBalances(authorization,openingAction,await body(request)as Record<string,unknown>));}
      catch(cause){
        if(cause instanceof OpeningBalanceFilesValidationError)return json(response,422,{error:{status:422,code:cause.code,message:cause.message,files:cause.files}});
        throw cause;
      }
    }
    const accountingRoute=request.url?.match(/^\/api\/accounting\/([a-z-]+)(?:\/(\d+))?$/);if(accountingRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Contabilidad.');const catalog=getAccountingCatalog(accountingRoute[1]);const id=accountingRoute[2]?Number(accountingRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listAccountingRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createAccountingRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateAccountingRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteAccountingRow(catalog,authorization,id);return json(response,200,{success:true});}}
    if(request.method==='GET'&&request.url==='/api/banking/bank-statements/account-options'){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para consultar las cuentas de extractos bancarios.');return json(response,200,await listBankStatementAccountOptions(authorization));}
    const bankingRoute=request.url?.match(/^\/api\/banking\/([a-z-]+)(?:\/(\d+))?$/);if(bankingRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Bancos.');const catalog=getBankingCatalog(bankingRoute[1]);const id=bankingRoute[2]?Number(bankingRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listBankingRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createBankingRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateBankingRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteBankingRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const treasuryRoute=request.url?.match(/^\/api\/treasury\/([a-z-]+)(?:\/(\d+))?$/);if(treasuryRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Tesorería.');const catalog=getTreasuryCatalog(treasuryRoute[1]);const id=treasuryRoute[2]?Number(treasuryRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listTreasuryRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createTreasuryRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateTreasuryRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteTreasuryRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const entityExportUrl=new URL(request.url??'/','http://localhost'),entityExportRoute=entityExportUrl.pathname.match(/^\/api\/entities\/([a-z-]+)\/export$/);
    if(entityExportRoute){
      if(request.method!=='GET')return error(response,405,'Método no permitido.');
      const authorization=request.headers.authorization;
      if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para descargar el catálogo de Entidades.');
      const catalogSlug=entityExportRoute[1];
      if(!isEntityExportCatalog(catalogSlug))return error(response,404,'El catálogo solicitado no admite exportación.');
      await assertRoleAccess(authorization,`entities:${catalogSlug}`,'view');
      return download(response,await exportEntityCatalog(authorization,catalogSlug,entityExportUrl.searchParams.get('format')||'',entityExportUrl.searchParams.get('search')||''));
    }
    if(request.method==='GET'&&entityExportUrl.pathname==='/api/entities/master/options')return json(response,200,await entityMasterRpc(request.headers.authorization!,entityExportUrl.searchParams.get('catalog')||'','options'));
    const entityRoute=request.url?.match(/^\/api\/entities\/([a-z-]+)(?:\/(\d+))?$/);if(entityRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Entidades.');const catalog=getEntityCatalog(entityRoute[1]);const id=entityRoute[2]?Number(entityRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listEntityRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createEntityRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateEntityRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteEntityRow(catalog,authorization,id,entityMasters.has(catalog.slug)?await body(request)as Record<string,unknown>:{});return json(response,200,{success:true});}}
    const salesContext=new URL(request.url??'/','http://localhost');if(salesContext.pathname==='/api/sales/invoice-context'&&request.method==='GET'){const mode=salesContext.searchParams.get('action')||'create';if(!['view','create','edit'].includes(mode))return error(response,400,'Acción inválida.');return json(response,200,await salesInvoiceRpc(request.headers.authorization!,'sales_invoice_context',{p_invoice_id:salesContext.searchParams.has('id')?Number(salesContext.searchParams.get('id')):null,p_action:mode},mode as 'view'|'create'|'edit'));}
    if(request.url==='/api/sales/invoice-access'&&request.method==='GET')return json(response,200,await salesInvoiceRpc(request.headers.authorization!,'sales_invoice_access',{},'context'));
    if(request.url==='/api/sales/invoice-catalog-options'&&request.method==='GET')return json(response,200,await salesInvoiceRpc(request.headers.authorization!,'sales_invoice_catalog_options'));
    const globalAccess=request.url?.match(/^\/api\/inventory\/global-access\?catalog=([a-z-]+)$/);if(globalAccess&&request.method==='GET')return json(response,200,await inventoryGlobalRpc(request.headers.authorization!,globalAccess[1],'view'));
    const masterOptions=request.url?.match(/^\/api\/inventory\/master-options\?catalog=([a-z-]+)$/);if(masterOptions&&request.method==='GET')return json(response,200,(await inventoryMasterRpc(request.headers.authorization!,masterOptions[1],'view')).options);
    const inventoryOptions=request.url?.match(/^\/api\/inventory\/balance-options\?catalog=([a-z-]+)$/);if(inventoryOptions&&request.method==='GET')return json(response,200,await inventoryBalanceOptions(request.headers.authorization!,inventoryOptions[1]));
    const inventoryRoute=request.url?.match(/^\/api\/inventory\/([a-z-]+)(?:\/(\d+))?$/);if(inventoryRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Inventario.');const catalog=getInventoryCatalog(inventoryRoute[1]);const id=inventoryRoute[2]?Number(inventoryRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listInventoryRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createInventoryRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateInventoryRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteInventoryRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const salesRoute=request.url?.match(/^\/api\/sales\/([a-z-]+)(?:\/(\d+))?$/);if(salesRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Ventas.');const catalog=getSalesCatalog(salesRoute[1]);const id=salesRoute[2]?Number(salesRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listSalesRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createSalesRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateSalesRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteSalesRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const transactionEngineRoute=request.url?.match(/^\/api\/transaction-engine\/([a-z-]+)(?:\/(\d+))?$/);if(transactionEngineRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar el Motor de Transacciones.');const catalog=getTransactionEngineCatalog(transactionEngineRoute[1]);const id=transactionEngineRoute[2]?Number(transactionEngineRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listTransactionEngineRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createTransactionEngineRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateTransactionEngineRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteTransactionEngineRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const invoiceDeleteRoute=accessUrl.pathname.match(/^\/api\/purchasing\/supplier-invoices\/([0-9]+)(\/delete-check)?$/);
    if(invoiceDeleteRoute&&((request.method==='GET'&&invoiceDeleteRoute[2])||(request.method==='DELETE'&&!invoiceDeleteRoute[2]))){const confirm=request.method==='DELETE';const payload=confirm?await body(request) as Record<string,unknown>:{};return json(response,200,await supplierInvoiceDelete(request.headers.authorization!,Number(invoiceDeleteRoute[1]),payload.revision,confirm));}
    const purchasingRoute=request.url?.match(/^\/api\/purchasing\/([a-z-]+)(?:\/(\d+))?$/);if(purchasingRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Compras.');const catalog=getPurchasingCatalog(purchasingRoute[1]);const id=purchasingRoute[2]?Number(purchasingRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listPurchasingRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createPurchasingRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updatePurchasingRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deletePurchasingRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const expenseRoute=request.url?.match(/^\/api\/expenses\/([a-z-]+)(?:\/(\d+))?$/);if(expenseRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Gastos.');const catalog=getExpenseCatalog(expenseRoute[1]);const id=expenseRoute[2]?Number(expenseRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listExpenseRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createExpenseRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateExpenseRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteExpenseRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const fixedAssetRoute=request.url?.match(/^\/api\/fixed-assets\/([a-z-]+)(?:\/(\d+))?$/);if(fixedAssetRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Activos Fijos.');const catalog=getFixedAssetCatalog(fixedAssetRoute[1]);const id=fixedAssetRoute[2]?Number(fixedAssetRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listFixedAssetRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createFixedAssetRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateFixedAssetRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteFixedAssetRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const fixedAssetExportUrl=new URL(request.url??'/','http://localhost');
    if(fixedAssetExportUrl.pathname==='/api/fixed-assets/asset-categories/export'){
      if(request.method!=='GET')return error(response,405,'Método no permitido.');
      const authorization=request.headers.authorization;
      if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para descargar las categorías de activos.');
      await assertRoleAccess(authorization,'fixed-assets:asset-categories','view');
      return download(response,await exportAssetCategories(authorization,fixedAssetExportUrl.searchParams.get('format')||'',{
        status:fixedAssetExportUrl.searchParams.get('status')||'ALL',
        search:fixedAssetExportUrl.searchParams.get('search')||''
      }));
    }
    if(fixedAssetExportUrl.pathname==='/api/fixed-assets/assets/export'){
      if(request.method!=='GET')return error(response,405,'Método no permitido.');
      const authorization=request.headers.authorization;
      if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para descargar los activos fijos.');
      await assertRoleAccess(authorization,'fixed-assets:assets','view');
      return download(response,await exportFixedAssets(authorization,fixedAssetExportUrl.searchParams.get('format')||'',{
        status:fixedAssetExportUrl.searchParams.get('status')||'ALL',
        categoryId:fixedAssetExportUrl.searchParams.get('categoryId')||'',
        search:fixedAssetExportUrl.searchParams.get('search')||''
      }));
    }
    const approvalEngineRoute=request.url?.match(/^\/api\/approval-engine\/(options|workflows|save|delete|start|act|inbox|detail|bulk|notifications)$/);
    if(approvalEngineRoute){if(['act','bulk','detail','start'].includes(approvalEngineRoute[1])&&request.method!=='POST')return error(response,405,'Método no permitido.');if(['inbox','notifications'].includes(approvalEngineRoute[1])&&!['GET','POST'].includes(request.method||''))return error(response,405,'Método no permitido.');if(['options','workflows','save','delete'].includes(approvalEngineRoute[1])&&(request.method!=='POST'&&!(['options','workflows'].includes(approvalEngineRoute[1])&&request.method==='GET')))return error(response,405,'Método no permitido.');const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para usar aprobaciones.');const payload=request.method==='GET'?{}:await body(request)as Record<string,unknown>;return json(response,200,await approvalEngine(authorization,approvalEngineRoute[1],payload,clientIp(request)));}
    const workflowRoute=request.url?.match(/^\/api\/workflow\/([a-z-]+)(?:\/(\d+))?$/);if(workflowRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Workflow.');const catalog=getWorkflowCatalog(workflowRoute[1]);const id=workflowRoute[2]?Number(workflowRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listWorkflowRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createWorkflowRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateWorkflowRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteWorkflowRow(catalog,authorization,id);return json(response,200,{success:true});}}
    if(request.method==='POST'&&request.url==='/api/pdf-templates/download')return json(response,200,await downloadPdfTemplatePreview(request.headers.authorization!,await body(request,256*1024) as Record<string,unknown>));
    const pdfTemplateRoute=request.url?.match(/^\/api\/pdf-templates\/(options|save|clone|delete|get|render)$/);if(pdfTemplateRoute){if(request.method!=='POST'&&!(request.method==='GET'&&pdfTemplateRoute[1]==='options'))return error(response,405,'Método no permitido.');const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar plantillas PDF.');return json(response,200,await pdfTemplates(authorization,pdfTemplateRoute[1],request.method==='GET'?{}:await body(request,256*1024)as Record<string,unknown>));}
    const documentRoute=request.url?.match(/^\/api\/documents\/([a-z-]+)(?:\/(\d+))?$/);if(documentRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Documentos.');const catalog=getDocumentCatalog(documentRoute[1]);const id=documentRoute[2]?Number(documentRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listDocumentRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createDocumentRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateDocumentRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteDocumentRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const auditRoute=request.url?.match(/^\/api\/audit\/([a-z-]+)(?:\/(\d+))?$/);if(auditRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Auditoría.');const catalog=getAuditCatalog(auditRoute[1]);const id=auditRoute[2]?Number(auditRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listAuditRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createAuditRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateAuditRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteAuditRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const consolidationWorkflow=request.url?.match(/^\/api\/v1\/accounting\/consolidation(?:\/(\d+)\/(run-translation|auto-eliminate|worksheet|publish))?$/);if(consolidationWorkflow){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para consolidar.');const id=consolidationWorkflow[1]?Number(consolidationWorkflow[1]):null,action=consolidationWorkflow[2];if(request.method==='GET'&&id===null)return json(response,200,await consolidationOptions(authorization));if(request.method==='POST'&&id===null)return json(response,201,await consolidationInit(authorization,await body(request)as Record<string,unknown>));if(id&&request.method==='POST'&&action==='run-translation')return json(response,200,await consolidationTranslate(authorization,id));if(id&&request.method==='POST'&&action==='auto-eliminate')return json(response,200,await consolidationProcess(authorization,id));if(id&&request.method==='GET'&&action==='worksheet')return json(response,200,await consolidationWorksheet(authorization,id));if(id&&request.method==='POST'&&action==='publish')return json(response,200,await consolidationPublish(authorization,id));}
    const consolidationRoute=request.url?.match(/^\/api\/consolidation\/([a-z-]+)(?:\/(\d+))?$/);if(consolidationRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar Consolidación.');const catalog=getConsolidationCatalog(consolidationRoute[1]);const id=consolidationRoute[2]?Number(consolidationRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listConsolidationRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createConsolidationRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateConsolidationRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteConsolidationRow(catalog,authorization,id);return json(response,200,{success:true});}}
    const aiRoute=request.url?.match(/^\/api\/ai\/([a-z-]+)(?:\/(\d+))?$/);if(aiRoute){const authorization=request.headers.authorization;if(!authorization?.startsWith('Bearer '))return error(response,401,'Debe iniciar sesión para administrar IA.');const catalog=getAiCatalog(aiRoute[1]);const id=aiRoute[2]?Number(aiRoute[2]):null;if(request.method==='GET'&&id===null)return json(response,200,await listAiRows(catalog,authorization));if(request.method==='POST'&&id===null)return json(response,201,await createAiRow(catalog,authorization,await body(request)as Record<string,unknown>));if(request.method==='PATCH'&&id!==null)return json(response,200,await updateAiRow(catalog,authorization,id,await body(request)as Record<string,unknown>));if(request.method==='DELETE'&&id!==null){await deleteAiRow(catalog,authorization,id);return json(response,200,{success:true});}}
    if (request.method === 'GET' && request.url === '/api/countries') {
      const authorization = request.headers.authorization;
      if (!authorization?.startsWith('Bearer ')) return error(response, 401, 'Debe iniciar sesión para consultar los países.');
      return json(response, 200, await listCountries(authorization));
    }
    if (request.url === '/api/countries' && request.method === 'POST') {
      const authorization = request.headers.authorization;
      if (!authorization?.startsWith('Bearer ')) return error(response, 401, 'Debe iniciar sesión para administrar países.');
      const input = await body(request) as { name?: unknown };
      return json(response, 201, await createCountry(authorization, input.name));
    }
    const countryRoute = request.url?.match(/^\/api\/countries\/(\d+)$/);
    if (countryRoute && (request.method === 'PATCH' || request.method === 'DELETE')) {
      const authorization = request.headers.authorization;
      if (!authorization?.startsWith('Bearer ')) return error(response, 401, 'Debe iniciar sesión para administrar países.');
      const id = Number(countryRoute[1]);
      const input = await body(request) as { name?: unknown;_revision?:unknown };
      if (request.method === 'DELETE') { await deleteCountry(authorization, id,input._revision); return json(response, 200, { success: true }); }
      return json(response, 200, await updateCountry(authorization, id,input.name,input._revision));
    }
    await serveFile(request.url?.split('?')[0] ?? '/', request, response);
  } catch (cause) {
    if (cause instanceof LoginRateLimitError) response.setHeader('Retry-After', String(cause.retryAfterSeconds));
    if (cause instanceof SessionRenewalError&&cause.retryAfterSeconds) response.setHeader('Retry-After',String(cause.retryAfterSeconds));
    if (cause instanceof PasswordRecoveryError && cause.retryAfterSeconds) response.setHeader('Retry-After', String(cause.retryAfterSeconds));
    if (cause instanceof UserProvisioningError && cause.retryAfterSeconds) response.setHeader('Retry-After', String(cause.retryAfterSeconds));
    const declaredStatus=(cause as {status?:number})?.status;
    const budgetFailure=cause instanceof Error&&/^Saldo presupuestario/.test(cause.message);
    if(cause instanceof SupplierInvoiceDuplicateError){
      json(response,cause.status,{error:{message:cause.message,code:cause.code,field:cause.field}});
    }else if(cause instanceof SessionAuthenticationError||declaredStatus||budgetFailure){
      error(response,cause instanceof SessionAuthenticationError?401:declaredStatus||(budgetFailure?422:400),cause instanceof Error?cause.message:'No fue posible procesar la solicitud.');
    }else unknownRequestError(request,response,cause,400,requestId);
  }
    })))
  ).catch(cause => {
    if (!response.headersSent) unknownRequestError(request,response,cause,500,requestId);
    else if (!response.writableEnded) response.destroy(cause instanceof Error ? cause : undefined);
  }).finally(()=>{
    request.off('aborted',abortRequest);
    response.off('close',abortClosedResponse);
  });
});

server.listen(Number(process.env.PORT ?? 3000), '0.0.0.0', () => {
  console.log(`GENTIA ERP disponible en el puerto ${process.env.PORT ?? 3000}`);
  if(process.env.DISABLE_BACKGROUND_JOBS==='true')return;
  startEmailNotifications();startExpenseApprovalNotifications();startPaymentRequestApprovedNotifications();startPaymentRequestApprovalReminderNotifications();startStatementNotifications();startStatementReplySync();startScheduledReports();startTaxCalendarNotifications();startSupportNotifications();
  iniciarProgramacionTipoCambioRD();iniciarProgramacionTipoCambioCR();iniciarProgramacionTipoCambioGT();iniciarProgramacionTipoCambioJM();iniciarProgramacionTipoCambioCO();iniciarProgramacionTipoCambioAR();iniciarProgramacionTipoCambioNI();iniciarProgramacionTipoCambioPE();
});
