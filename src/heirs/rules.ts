import {Row,dateSchema,currencyDigits} from "../payments/model";

export const isHeir = (r: Row) => r.kind === "heir_account" || r.kind === "heir_entry";
export const heirAccounts = (rows: Row[]) => rows.filter(r => r.kind === "heir_account" && !r.deleted);
export function heirEntries(accountId: string, rows: Row[]) {
  return rows.filter(r => r.kind === "heir_entry" && !r.deleted && r.data.accountId === accountId)
    .sort((a,b) => a.data.date.localeCompare(b.data.date) || a.id.localeCompare(b.id));
}
const movement = (r: Row) => BigInt(r.data.amount) * (r.data.direction === "in" ? 1n : -1n);
export function heirBalance(account: Row, rows: Row[], asOf: string) {
  dateSchema.parse(asOf);
  if (account.kind !== "heir_account" || account.deleted) throw Error("Heir account unavailable");
  if (asOf < account.data.openingDate) return 0n;
  return heirEntries(account.id,rows).filter(r => r.data.date <= asOf)
    .reduce((sum,r)=>sum+movement(r),BigInt(account.data.openingBalance));
}
export function validateHeirLinks(row: Row, rows: Row[]) {
  if (row.deleted || row.kind !== "heir_entry") return;
  const account = rows.find(r => r.id === row.data.accountId && r.kind === "heir_account" && !r.deleted);
  if (!account) throw Error("Heir account unavailable");
  if (row.data.currency !== account.data.currency) throw Error("Entry currency must match its heir account");
  if (row.data.date < account.data.openingDate) throw Error("Entry date must be on or after the opening balance date");
  if ("typeId" in row.data) throw Error("Heir entries cannot be linked to payment types");
}
export function heirStatement(account: Row, rows: Row[], from: string, through: string) {
  dateSchema.parse(from); dateSchema.parse(through);
  if (account.kind !== "heir_account" || account.deleted) throw Error("Heir account unavailable");
  if (from < account.data.openingDate) throw Error(account.data.name+": choose a report start date on or after "+account.data.openingDate);
  if (through < from) throw Error("Report end date must be on or after its start date");
  const entries = heirEntries(account.id,rows);
  const opening = entries.filter(r=>r.data.date < from).reduce((sum,r)=>sum+movement(r),BigInt(account.data.openingBalance));
  let closing=opening, moneyIn=0n, moneyOut=0n;
  const lines=entries.filter(r=>r.data.date>=from && r.data.date<=through).map(row=>{
    if(row.data.direction==="in") moneyIn+=BigInt(row.data.amount); else moneyOut+=BigInt(row.data.amount);
    closing+=movement(row);return {row,balance:closing};
  });
  return {account,from,through,opening,moneyIn,moneyOut,closing,lines};
}
export type HeirStatement = ReturnType<typeof heirStatement>;
export function heirReportTotals(statements: HeirStatement[]) {
  const groups: Record<string,{opening:bigint;moneyIn:bigint;moneyOut:bigint;closing:bigint}>={};
  for(const s of statements){const g=groups[s.account.data.currency]??={opening:0n,moneyIn:0n,moneyOut:0n,closing:0n};g.opening+=s.opening;g.moneyIn+=s.moneyIn;g.moneyOut+=s.moneyOut;g.closing+=s.closing;}
  return groups;
}
export function heirOverview(rows: Row[], asOf: string) {
  dateSchema.parse(asOf);
  const groups: Record<string,{balance:bigint;moneyIn:bigint;moneyOut:bigint}>={};
  for(const a of heirAccounts(rows)){
    const g=groups[a.data.currency]??={balance:0n,moneyIn:0n,moneyOut:0n};
    g.balance+=heirBalance(a,rows,asOf);
    for(const r of heirEntries(a.id,rows)){
      if(r.data.date<asOf.slice(0,7)+"-01" || r.data.date>asOf)continue;
      if(r.data.direction==="in")g.moneyIn+=BigInt(r.data.amount);else g.moneyOut+=BigInt(r.data.amount);
    }
  }
  return groups;
}
export function decimalMoney(amount: bigint, currency: string) {
  const digits=currencyDigits(currency), factor=10n**BigInt(digits), abs=amount<0n?-amount:amount;
  return (amount<0n?"-":"")+(abs/factor).toString()+(digits?"."+(abs%factor).toString().padStart(digits,"0"):"");
}
function csvCell(value: string, numeric=false) {
  const safe = !numeric && /^(\s*[=+\-@]|[\t\r\n])/.test(value) ? "'"+value : value;
  return '"'+safe.replaceAll('"','""')+'"';
}
export function heirReportCsv(statements: HeirStatement[]) {
  const result=[["Account","Currency","Date","Category","Description","Money in","Money out","Balance"].map(x=>csvCell(x)).join(",")];
  for(const s of statements){
    const c=s.account.data.currency;
    const push=(date:string,category:string,description:string,paidIn:bigint,paidOut:bigint,balance:bigint)=>result.push(
      [s.account.data.name,c,date,category,description].map(x=>csvCell(x)).concat([paidIn,paidOut,balance].map(n=>csvCell(decimalMoney(n,c),true))).join(","));
    push(s.from,"Opening balance","",0n,0n,s.opening);
    for(const {row:r,balance} of s.lines)push(r.data.date,r.data.category,r.data.description,r.data.direction==="in"?BigInt(r.data.amount):0n,r.data.direction==="out"?BigInt(r.data.amount):0n,balance);
    push(s.through,"Closing balance","",s.moneyIn,s.moneyOut,s.closing);
  }
  return "\uFEFF"+result.join("\r\n");
}
