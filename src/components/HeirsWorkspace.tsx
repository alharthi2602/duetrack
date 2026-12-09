import {useEffect,useRef,useState,FormEvent} from "react";
import {Row,money,displayDate,amountInput,minorUnits,signedMinorUnits,heirAccountSchema,heirEntrySchema,heirCategories,errorMessage} from "../payments/model";
import {metadata,receipt} from "../attachments/service";
import {CashAttachmentField,CashAttachmentLinks} from "./CashAttachment";
import {heirAccounts,heirEntries,heirBalance,heirStatement,heirOverview,heirReportTotals,heirReportCsv,validateHeirLinks,HeirStatement} from "../heirs/rules";
export type HeirsView = "accounts" | "entries" | "reports";
type Line = HeirStatement["lines"][number] & {account:Row};

function EntryTable({lines,day,edit,remove,openProof}:{lines:Line[];day:string;edit?:(row:Row)=>void;remove?:(row:Row)=>void;openProof:(row:Row,download:boolean)=>void}){
 return <div className="heirs-table-wrap"><table className="heirs-table">
  <caption className="visually-hidden">Cash transactions and running balances</caption>
  <thead><tr><th>Date</th><th>Description</th><th>Money in</th><th>Money out</th><th>Balance</th>{edit&&<th className="no-print">Actions</th>}</tr></thead>
  <tbody>{lines.map(({row:r,balance,account})=><tr key={r.id}>
   <td>{displayDate(r.data.date)}{r.data.date>day&&<small className="scheduled">Scheduled</small>}</td>
   <td><strong>{r.data.description||r.data.category.replaceAll("_"," ")}</strong><small>{account.data.name} · {r.data.category.replaceAll("_"," ")}</small>
    {r.data.attachment&&<div className="no-print"><CashAttachmentLinks attachment={r.data.attachment} label={r.data.description||r.data.date} onView={d=>openProof(r,d)} /></div>}
   </td>
   <td className="heirs-in">{r.data.direction==="in"?money(r.data.amount,r.data.currency):"—"}</td>
   <td className="heirs-out">{r.data.direction==="out"?money(r.data.amount,r.data.currency):"—"}</td>
   <td>{money(balance,r.data.currency)}{r.data.date>day&&<small>Projected</small>}</td>
   {edit&&<td className="no-print"><div className="actions"><button aria-label={"Edit heir entry "+(r.data.description||r.data.date)} onClick={()=>edit(r)}>Edit</button><button aria-label={"Delete heir entry "+(r.data.description||r.data.date)} onClick={()=>remove?.(r)}>Delete</button></div></td>}
  </tr>)}</tbody>
 </table>{!lines.length&&<p className="heirs-empty">No transactions in this period.</p>}</div>;
}

export function HeirsWorkspace({rows,owner,day,currency,change,view,onNavigate}:{rows:Row[];owner:string;day:string;currency:string;change:(rows:Row[],files?:{id:string;blob:Blob}[])=>Promise<void>;view:HeirsView;onNavigate:(view:HeirsView)=>void}){
 const accounts=heirAccounts(rows).sort((a,b)=>a.data.name.localeCompare(b.data.name)||a.id.localeCompare(b.id));
 const [selected,setSelected]=useState("");
 const account=selected==="all"?undefined:accounts.find(a=>a.id===selected)||accounts[0];
 const [editor,setEditor]=useState<{kind:"heir_account"|"heir_entry";row?:Row;direction?:"in"|"out"}>();
 const [entryAccountId,setEntryAccountId]=useState("");
 const entryAccount=accounts.find(a=>a.id===entryAccountId);
 const [error,setError]=useState(""),[saving,setSaving]=useState(false);
 const saveLock=useRef(false);
 const [reportIds,setReportIds]=useState<string[]|null>(null);
 const [from,setFrom]=useState(""),[through,setThrough]=useState(day);
 const reportAccounts=reportIds===null?accounts:accounts.filter(a=>reportIds.includes(a.id));
 const reportFrom=from||[day.slice(0,7)+"-01",...reportAccounts.map(a=>a.data.openingDate)].sort().at(-1)||day;
 let statements:HeirStatement[]=[],reportError="";
 try{if(reportAccounts.length)statements=reportAccounts.map(a=>heirStatement(a,rows,reportFrom,through));}
 catch(e){reportError=errorMessage(e);}
 const totals=heirReportTotals(statements),overview=heirOverview(rows,day);
 const historyAccounts=account?[account]:accounts;
 const historyLines:Line[]=historyAccounts.flatMap(a=>{
  const last=[day,a.data.openingDate,...heirEntries(a.id,rows).map(r=>r.data.date)].sort().at(-1)!;
  return heirStatement(a,rows,a.data.openingDate,last).lines.map(line=>({...line,account:a}));
 }).sort((a,b)=>a.row.data.date.localeCompare(b.row.data.date)||a.row.id.localeCompare(b.row.id));
 useEffect(()=>{setEditor(undefined);setError("");},[view]);
 function begin(kind:"heir_account"|"heir_entry",row?:Row,direction:"in"|"out"="in"){
  setError("");setEditor({kind,row,direction});
  setEntryAccountId(row?.data.accountId||account?.id||accounts[0]?.id||"");
 }
 async function openProof(row:Row,download:boolean){
  setError("");
  try{
   const b=await receipt(owner,row.data.attachment),url=URL.createObjectURL(b);
   if(download){const a=document.createElement("a");a.href=url;a.download=row.data.attachment.name;a.click();}
   else window.open(url,"_blank","noopener");
   setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(e){setError(errorMessage(e));}
 }
 async function remove(row:Row){
  if(!confirm("Delete "+(row.kind==="heir_account"?row.data.name:"this heir cash entry")+"? This changes the heirs' cash balance."))return;
  setError("");
  try{
   const latest=rows.find(r=>r.id===row.id&&!r.deleted);
   if(!latest||latest.version!==row.version)throw Error("This record changed. Refresh and try again.");
   if(row.kind==="heir_account"&&heirEntries(row.id,rows).length)throw Error("Delete or move heir entries before deleting this account.");
   await change([{...latest,deleted:true}]);
  }catch(e){setError(errorMessage(e));}
 }
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!editor||saveLock.current)return;
  const f=new FormData(e.currentTarget);saveLock.current=true;setSaving(true);setError("");
  try{
   const latest=editor.row&&rows.find(r=>r.id===editor.row!.id);
   if(editor.row&&(!latest||latest.deleted||latest.version!==editor.row.version))throw Error("This record changed on another device. Reopen the editor.");
   if(latest&&!confirm("Save changes to "+(latest.kind==="heir_account"?latest.data.name:"this heir cash entry")+"?"))return;
   let attachment=latest?.data.attachment;
   if(f.get("removeAttachment"))attachment=undefined;
   const file=f.get("attachment"),files:{id:string;blob:Blob}[]=[];
   if(file instanceof File&&file.name){attachment=metadata(file);files.push({id:attachment.id,blob:file});}
   let data: Row["data"];
   if(editor.kind==="heir_account"){
    const c=String(f.get("currency"));
    data=heirAccountSchema.parse({name:f.get("name"),currency:c,openingDate:f.get("openingDate"),openingBalance:signedMinorUnits(String(f.get("openingBalance")),c),notes:f.get("notes"),attachment});
    if(latest&&heirEntries(latest.id,rows).length&&["currency","openingDate","openingBalance"].some(k=>latest.data[k]!==data[k as keyof typeof data]))throw Error("Once entries exist, use an adjustment instead of changing the opening balance, date or currency.");
   }else{
    const parent=accounts.find(a=>a.id===entryAccountId);
    if(!parent)throw Error("Choose an available heir account.");
    if(latest&&latest.data.currency!==parent.data.currency)throw Error("Move entries only between heir accounts in the same currency.");
    data=heirEntrySchema.parse({accountId:parent.id,currency:parent.data.currency,direction:f.get("direction"),amount:minorUnits(String(f.get("amount")),parent.data.currency),date:f.get("date"),category:f.get("category"),description:f.get("description"),attachment});
   }
   const row:Row={...(latest||{id:crypto.randomUUID(),version:0,deleted:false}),kind:editor.kind,data};
   validateHeirLinks(row,rows);
   await change([row],files);
   setSelected(row.kind==="heir_account"?row.id:row.data.accountId);setEditor(undefined);
  }catch(e){setError(errorMessage(e));}
  finally{saveLock.current=false;setSaving(false);}
 }
 function downloadReport(){
  const url=URL.createObjectURL(new Blob([heirReportCsv(statements)],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download="duetrack-heirs-"+reportFrom+"-"+through+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
 }
 return <div className="heirs-workspace">
  <div className="page-heading"><div><h1>The Heirs Accounts</h1><p className="muted">{view==="accounts"?"Cash managed for each heir.":view==="entries"?"Record and review heirs' money in and money out.":"Account statements and cash reports."}</p></div>
   {view!=="reports"&&<button className="primary" disabled={saving||(view==="entries"&&!accounts.length)} onClick={()=>begin(view==="accounts"?"heir_account":"heir_entry")}>{view==="accounts"?"Add account":"Add entry"}</button>}
  </div>
  <p className="preview-banner">Independent accounts. These balances and entries are separate from payment tracking, other cash accounts and coverage forecasts.</p>
  {error&&<p className="error" role="alert">{error}</p>}
  {view==="accounts"&&<section aria-label="All heirs balances">
   <p className="totals-label">All heirs · balances through {displayDate(day)} · totals by currency</p>
   {!accounts.length&&<div className="settings-card"><h2>Create your first heir account</h2><p>Enter its starting cash balance, then record money received or spent. An heir's name does not create a login.</p></div>}
   {Object.entries(overview).map(([c,t])=><div className="totals-grid heirs-overview" key={c}>
    <div className="total-card"><span>Available cash · {c}</span><strong>{money(t.balance,c)}</strong></div>
    <div className="total-card heirs-in"><span>Money in this month · {c}</span><strong>{money(t.moneyIn,c)}</strong></div>
    <div className="total-card heirs-out"><span>Money out this month · {c}</span><strong>{money(t.moneyOut,c)}</strong></div>
   </div>)}
  </section>}
  {editor&&view!=="reports"&&<section className="settings-card heirs-editor" key={editor.kind+(editor.row?.id||"new")}>
   <h2>{editor.row?"Edit ":"Add "}{editor.kind==="heir_account"?"heir account":"heir cash entry"}</h2>
   <form onSubmit={save}>
    {editor.kind==="heir_account"?<>
     <label>Heir account name<input name="name" required maxLength={60} defaultValue={editor.row?.data.name||""} /></label>
     <div className="form-grid"><label>Account currency<select name="currency" defaultValue={editor.row?.data.currency||currency}>{["AED","USD","EUR","GBP","SAR","INR","JPY","KWD"].map(c=><option key={c}>{c}</option>)}</select></label>
     <label>Opening balance date<input type="date" name="openingDate" required defaultValue={editor.row?.data.openingDate||day} /></label></div>
     <label>Opening balance<input name="openingBalance" inputMode="decimal" required defaultValue={editor.row?amountInput(editor.row.data.openingBalance,editor.row.data.currency):"0.00"} /></label>
     <label>Account notes<textarea name="notes" maxLength={2000} defaultValue={editor.row?.data.notes||""} /></label>
     <p className="muted">The opening balance includes earlier movements. Once entries exist, record corrections as dated Adjustment entries.</p>
    </>:<>
     <label>Heir account<select aria-label="Heir account" value={entryAccountId} onChange={e=>setEntryAccountId(e.target.value)} required><option value="" disabled>Choose an account</option>{accounts.map(a=><option value={a.id} key={a.id}>{a.data.name} · {a.data.currency}</option>)}</select></label>
     <div className="form-grid"><label>Money movement<select name="direction" defaultValue={editor.row?.data.direction||editor.direction}><option value="in">Money in</option><option value="out">Money out</option></select></label>
     <label>Entry amount · {entryAccount?.data.currency||currency}<input name="amount" inputMode="decimal" required defaultValue={editor.row?amountInput(editor.row.data.amount,editor.row.data.currency):""} /></label></div>
     <label>Entry date<input name="date" type="date" required min={entryAccount?.data.openingDate} defaultValue={editor.row?.data.date||day} /></label>
     <label>Entry category<select name="category" defaultValue={editor.row?.data.category||"other"}>{heirCategories.map(c=><option key={c} value={c}>{c.replaceAll("_"," ")}</option>)}</select></label>
     <label>Entry description<textarea name="description" maxLength={2000} defaultValue={editor.row?.data.description||""} /></label>
     <p className="muted">Future-dated entries are scheduled and do not change today's available cash.</p>
    </>}
    <CashAttachmentField attachment={editor.row?.data.attachment} enabled={true} />
    <div className="actions"><button type="button" disabled={saving} onClick={()=>setEditor(undefined)}>Cancel</button><button className="primary" disabled={saving}>{saving?"Saving…":editor.kind==="heir_account"?"Save heir account":"Save heir entry"}</button></div>
   </form>
  </section>}
  {view!=="reports"&&!!accounts.length&&<div className="heirs-columns">
   <nav className="heirs-account-list settings-card" aria-label="Heir accounts"><h2>Accounts</h2><button className={selected==="all"?"selected":""} onClick={()=>{setSelected("all");setEditor(undefined);}}>All accounts</button>
    {accounts.map(a=><button className={account?.id===a.id?"selected":""} key={a.id} onClick={()=>{setSelected(a.id);setEditor(undefined);}}><span>{a.data.name}</span><small>{money(heirBalance(a,rows,day),a.data.currency)}</small></button>)}
   </nav>
   <section className="settings-card heirs-account-detail">
    {account?<><h2>{account.data.name}</h2><div className="detail-amount">{money(heirBalance(account,rows,day),account.data.currency)}</div>
     <p>Opening balance: {money(account.data.openingBalance,account.data.currency)} · {displayDate(account.data.openingDate)}</p>
     {account.data.openingDate>day&&<p className="notice">Scheduled opening: this balance becomes available on {displayDate(account.data.openingDate)}.</p>}
     {account.data.notes&&<p className="heirs-notes">{account.data.notes}</p>}
     {account.data.attachment&&<CashAttachmentLinks attachment={account.data.attachment} label={account.data.name} onView={d=>void openProof(account,d)} />}
     <div className="actions no-print"><button className="primary" onClick={()=>begin("heir_entry",undefined,"in")}>Money in</button><button onClick={()=>begin("heir_entry",undefined,"out")}>Money out</button><button onClick={()=>begin("heir_account",account)}>Edit account</button><button disabled={!!heirEntries(account.id,rows).length} onClick={()=>void remove(account)}>Delete account</button></div>
    </>:<h2>All heirs' entries</h2>}
    <div className="heirs-history-heading"><h3>Cash history</h3><button onClick={()=>{setReportIds(account?[account.id]:accounts.map(a=>a.id));setFrom("");onNavigate("reports");}}>View report</button></div>
    <p className="muted">Scheduled entries are shown below; their running balances are projected. Available cash above uses today's date.</p>
    <EntryTable lines={historyLines} day={day} edit={r=>begin("heir_entry",r)} remove={r=>void remove(r)} openProof={(r,d)=>void openProof(r,d)} />
   </section>
  </div>}
  {view==="entries"&&!accounts.length&&<p>Create an account in Accounts before adding entries.</p>}
  {view==="reports"&&<>
   <section className="settings-card no-print">
    <fieldset><legend>Report accounts</legend><div className="actions"><button onClick={()=>setReportIds(accounts.map(a=>a.id))}>Select all</button><button onClick={()=>setReportIds([])}>Clear</button></div>
     {accounts.map(a=><label className="check" key={a.id}><input type="checkbox" checked={reportAccounts.some(x=>x.id===a.id)} onChange={e=>setReportIds(e.target.checked?[...reportAccounts.map(x=>x.id),a.id]:reportAccounts.filter(x=>x.id!==a.id).map(x=>x.id))} /><span>{a.data.name} · {a.data.currency}</span></label>)}
    </fieldset>
    <div className="form-grid"><label>Report from<input type="date" required value={reportFrom} onChange={e=>setFrom(e.target.value)} /></label><label>Report through<input type="date" required min={reportFrom} value={through} onChange={e=>setThrough(e.target.value)} /></label></div>
    <p className="muted">Dates are inclusive. Choose a start date on or after each selected account's opening date. Currencies are reported separately.</p>
    {!reportAccounts.length&&<p role="status">Select at least one heir account.</p>}
    {reportError&&<p className="error" role="alert">{reportError}</p>}
    <div className="actions"><button disabled={!statements.length||!!reportError} onClick={downloadReport}>Export CSV</button><button disabled={!statements.length||!!reportError} onClick={()=>window.print()}>Print / Save PDF</button></div>
   </section>
   {!!statements.length&&!reportError&&<article id="heirs-report" className="heirs-report" aria-label="Heirs account report">
    <h2>The Heirs Accounts — cash report</h2><p>{displayDate(reportFrom)} – {displayDate(through)}</p>
    {through>day&&<p className="notice">This report includes scheduled entries after today. Closing balances are projected.</p>}
    {Object.entries(totals).map(([c,t])=><section className="settings-card" key={c}><h3>{c} totals</h3><dl className="heirs-report-totals">{[["Opening balance",t.opening],["Money in",t.moneyIn],["Money out",t.moneyOut],["Closing balance",t.closing]].map(([name,value])=><div key={String(name)}><dt>{String(name)}</dt><dd>{money(value as bigint,c)}</dd></div>)}</dl></section>)}
    {statements.map(s=><section className="settings-card heirs-statement" key={s.account.id}><h3>{s.account.data.name} · {s.account.data.currency}</h3><p>Opening balance: {money(s.opening,s.account.data.currency)} · Closing balance: {money(s.closing,s.account.data.currency)}</p>
     <EntryTable lines={s.lines.map(l=>({...l,account:s.account}))} day={day} openProof={(r,d)=>void openProof(r,d)} />
    </section>)}
   </article>}
  </>}
 </div>;
}
