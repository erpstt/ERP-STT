export type AccountStatementPdfData={company:string;companyLogo?:string;cutoff:string;currency:string;partyName:string;partyLabel:string;partyCode?:string;partyTax?:string;partyContact?:string;balance:string;documentBalance?:string;aging:Array<{label:string;value:string}>;documents:string[][];summary:Array<{label:string;value:string}>};
export function safeAccountStatementLogo(value:unknown):string;
export function buildAccountStatementSnapshot(data:AccountStatementPdfData):import('../src/modules/reports/document-snapshot-pdf.service.js').DocumentSnapshot;
