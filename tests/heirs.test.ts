import {describe,it,expect} from "vitest";
import {strToU8,zipSync} from "fflate";
import {Row,totals,heirAccountSchema,heirEntrySchema} from "../src/payments/model";
import {heirBalance,heirStatement,heirReportTotals,heirOverview,validateHeirLinks,heirReportCsv,decimalMoney} from "../src/heirs/rules";
import {cashBalance} from "../src/cash/rules";
import {inspectBackup,restorePlan} from "../src/backup/service";
const make=(kind:Row["kind"],data:any):Row=>({id:crypto.randomUUID(),kind,data,version:1,deleted:false});
const account=make("heir_account",{name:"Heir A",currency:"AED",openingDate:"2026-12-01",openingBalance:13500000,notes:""});
const entry=(amount:number,direction="in",date="2026-12-03")=>make("heir_entry",{accountId:account.id,currency:"AED",amount,direction,date,category:"other",description:"Funds"});
describe("Independent heirs accounts",()=>{
 it("validates dedicated account and entry schemas",()=>{expect(heirAccountSchema.parse(account.data).name).toBe("Heir A");expect(heirEntrySchema.parse(entry(100).data).amount).toBe(100);expect(()=>heirEntrySchema.parse({...entry(100).data,category:"mortgage"})).toThrow();});
 it("uses dated exact balances and ignores other workspaces, deleted records and future entries",()=>{
  const cash=make("cash_account",{...account.data,openingBalance:50000});
  const records=[account,entry(2000000),entry(500000,"out","2026-12-05"),entry(9000000,"in","2027-01-01"),{...entry(200),deleted:true},make("cash_entry",{...entry(999).data,accountId:account.id}),make("payment",{amount:999,currency:"AED",paid:false})];
  expect(heirBalance(account,records,"2026-12-09")).toBe(15000000n);
  expect(cashBalance(cash,records,"2026-12-09")).toBe(50000n);
  expect(totals(records).AED.unpaid).toBe(999n);
  expect(heirOverview(records,"2026-12-09").AED).toEqual({balance:15000000n,moneyIn:2000000n,moneyOut:500000n});
 });
 it("has zero available cash before a scheduled opening",()=>expect(heirBalance(account,[entry(100)],"2026-11-30")).toBe(0n));
 it("calculates inclusive statements with balances before the reporting period",()=>{
  const records=[entry(2000000),entry(500000,"out","2026-12-05"),entry(100000,"in","2026-12-09")];
  const s=heirStatement(account,records,"2026-12-05","2026-12-09");expect(s.opening).toBe(15500000n);expect(s.moneyIn).toBe(100000n);expect(s.moneyOut).toBe(500000n);expect(s.closing).toBe(15100000n);expect(s.lines.map(l=>l.balance)).toEqual([15000000n,15100000n]);
 });
 it("keeps currencies separate and permits negative balances",()=>{
  const usd=make("heir_account",{...account.data,currency:"USD",openingBalance:-100});
  const groups=heirReportTotals([heirStatement(account,[],"2026-12-01","2026-12-09"),heirStatement(usd,[],"2026-12-01","2026-12-09")]);expect(groups.AED.closing).toBe(13500000n);expect(groups.USD.closing).toBe(-100n);
 });
 it("rejects cross-workspace references, currencies and pre-opening entries",()=>{
  const cash={...account,kind:"cash_account" as const};expect(()=>validateHeirLinks(entry(100),[cash])).toThrow("unavailable");
  for(const changes of [{currency:"USD"},{date:"2026-11-30"},{typeId:crypto.randomUUID()}])expect(()=>validateHeirLinks({...entry(100),data:{...entry(100).data,...changes}},[account])).toThrow();
  expect(()=>heirStatement(account,[],"2026-11-01","2026-12-09")).toThrow("start date");expect(()=>heirStatement(account,[],"2026-12-09","2026-12-01")).toThrow("end date");
 });
 it("exports exact decimals and neutralizes formula-bearing user text",()=>{
  expect(decimalMoney(999999999999999999n,"AED")).toBe("9999999999999999.99");
  expect(decimalMoney(-29n,"AED")).toBe("-0.29");
  const named={...account,data:{...account.data,name:"=DANGEROUS()"}},r=entry(29);r.data.description='@FORMULA,"quoted"';
  const csv=heirReportCsv([heirStatement(named,[r],"2026-12-01","2026-12-09")]);expect(csv).toContain("'=DANGEROUS()");expect(csv).toContain("'@FORMULA");
  const spaced={...named,data:{...named.data,name:"  =SUM(1,2)"}};expect(heirReportCsv([heirStatement(spaced,[],"2026-12-01","2026-12-09")])).toContain("'  =SUM(1,2)");expect(csv).toContain('""quoted""');expect(csv).toContain('"0.29"');
 });
 it("includes heirs and attachment bytes in v3 restores and protects them from legacy Replace",()=>{
  const proof={id:crypto.randomUUID(),name:"heir.pdf",mime:"application/pdf",size:10};
  const attached={...account,data:{...account.data,attachment:proof}},e=entry(100);
  const files={"backup.json":strToU8(JSON.stringify({format:"duetrack",version:3,rows:[e,attached]})),["receipts/"+proof.id]:new Uint8Array(10)};
  expect(inspectBackup(zipSync(files)).backup.rows).toHaveLength(2);
  expect(restorePlan([], [e,attached],"Merge")[0].kind).toBe("heir_account");
  expect(restorePlan([account,e],[],"Replace",2)).toHaveLength(0);
  const deleted=restorePlan([account,e],[],"Replace",3);expect(deleted[0].kind).toBe("heir_entry");expect(deleted[1].kind).toBe("heir_account");
 });
});
