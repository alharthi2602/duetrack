import {test,expect,Page} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {unzipSync,strFromU8,strToU8,zipSync} from "fflate";
async function open(page:Page){
 await page.clock.install({time:new Date("2026-12-09T08:00:00Z")});
 await page.goto("/");await page.getByRole("button",{name:"Explore the local preview"}).click();
 await page.getByRole("combobox",{name:"Workspace",exact:true}).selectOption("heirs");
}
async function nav(page:Page,view:"accounts"|"entries"|"reports"|"settings"){
 const mobile=page.viewportSize()!.width<=800;
 if(view==="settings"&&mobile){await page.getByRole("button",{name:"Settings",exact:true}).click();return;}
 const names={accounts:"Accounts",entries:mobile?"Entries":"Cash entries",reports:"Reports",settings:"Settings & backup"};
 await page.locator(mobile?".mobile-nav":".sidebar").getByRole("button",{name:names[view],exact:true}).click();
}
async function addAccount(page:Page,name:string,amount:string,proof=false){
 await nav(page,"accounts");await page.getByRole("button",{name:"Add account",exact:true}).click();
 await page.getByLabel("Heir account name").fill(name);await page.getByLabel("Opening balance",{exact:true}).fill(amount);await page.getByLabel("Opening balance date").fill("2026-12-01");
 if(proof)await page.getByLabel("Cash attachment",{exact:true}).setInputFiles({name:"heir-bank.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n%%EOF")});
 await page.getByRole("button",{name:"Save heir account",exact:true}).click();await expect(page.locator(".heirs-editor")).toHaveCount(0);
}
async function addEntry(page:Page,direction:"in"|"out",amount:string,date:string,description:string,proof=false){
 await page.getByRole("button",{name:direction==="in"?"Money in":"Money out",exact:true}).click();
 await page.getByLabel("Entry amount").fill(amount);await page.getByLabel("Entry date",{exact:true}).fill(date);await page.getByLabel("Entry description").fill(description);
 if(proof)await page.getByLabel("Cash attachment",{exact:true}).setInputFiles({name:"heir-entry.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n%%EOF")});
 await page.getByRole("button",{name:"Save heir entry",exact:true}).click();await expect(page.locator(".heirs-editor")).toHaveCount(0);
}
test("heirs balances, scheduled entries, subset reports, CSV and print stay independent",async({page})=>{
 await open(page);await addAccount(page,"Heir A","135000.00");await addEntry(page,"in","20000.00","2026-12-03","Funds received");await addEntry(page,"out","5000.00","2026-12-05","Expense payment");await addEntry(page,"in","1234.00","2027-01-01","Scheduled receipt");
 await expect(page.locator(".heirs-account-detail .detail-amount")).toContainText("150,000.00");await expect(page.getByText("Scheduled",{exact:true})).toBeVisible();
 await addAccount(page,"Heir B","120000.00");await addAccount(page,"Heir C","80000.00");
 await expect(page.locator(".heirs-overview").getByText(/350,000.00/)).toBeVisible();
 await page.getByRole("combobox",{name:"Workspace",exact:true}).selectOption("payments");await expect(page.locator(".payment-row")).toHaveCount(0);await expect(page.locator(".summary-value strong")).toContainText("0.00");
 const mobile=page.viewportSize()!.width<=800;
 await page.locator(mobile?".mobile-nav":".sidebar").getByRole("button",{name:mobile?"Cash":"Cash ledger",exact:true}).click();
 await expect(page.getByRole("combobox",{name:"Cash account",exact:true}).locator("option")).toHaveCount(1);
 await page.getByRole("combobox",{name:"Workspace",exact:true}).selectOption("heirs");await nav(page,"reports");
 await page.getByLabel("Report through").fill("2026-12-31");await expect(page.getByRole("article",{name:"Heirs account report"})).toContainText("350,000.00");
 const choices=page.getByRole("group",{name:"Report accounts",exact:true});await choices.getByRole("button",{name:"Clear",exact:true}).click();await expect(page.getByText("Select at least one heir account.")).toBeVisible();
 await choices.getByRole("checkbox",{name:"Heir A · AED",exact:true}).check();await choices.getByRole("checkbox",{name:"Heir B · AED",exact:true}).check();await expect(page.locator("#heirs-report")).toContainText("270,000.00");
 const downloaded=page.waitForEvent("download");await page.getByRole("button",{name:"Export CSV",exact:true}).click();const csv=await readFile((await(await downloaded).path())!,"utf8");
 expect(csv).toContain("Heir A");expect(csv).toContain("Heir B");expect(csv).not.toContain("Heir C");expect(csv).toContain("150000.00");
 await page.evaluate(()=>{window.print=()=>{document.documentElement.dataset.heirsPrinted="yes";};});await page.getByRole("button",{name:"Print / Save PDF",exact:true}).click();await expect(page.locator("html")).toHaveAttribute("data-heirs-printed","yes");
 await page.emulateMedia({media:"print"});await expect(page.locator("#heirs-report")).toBeVisible();await expect(page.getByRole("button",{name:"Print / Save PDF",exact:true})).not.toBeVisible();await page.emulateMedia({media:"screen"});
 for(const width of [360,390,412,844]){await page.setViewportSize({width,height:width===844?390:850});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
});
test("heirs attachments, editing, backup and legacy restore preserve private cash history",async({page,context})=>{
 await open(page);await addAccount(page,"Heir A","1000.00",true);await addEntry(page,"out","100.00","2026-12-05","Maintenance",true);
 const proof=page.getByRole("region",{name:"Attachment for Maintenance",exact:true});
 await context.setOffline(true);let download=page.waitForEvent("download");await proof.getByRole("button",{name:"Download attachment",exact:true}).click();expect((await download).suggestedFilename()).toBe("heir-entry.pdf");
 await page.getByRole("button",{name:"Edit heir entry Maintenance",exact:true}).click();await page.getByLabel("Entry amount").fill("150.00");page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Save heir entry",exact:true}).click();await expect(page.locator(".heirs-account-detail .detail-amount")).toContainText("850.00");
 await context.setOffline(false);await nav(page,"settings");download=page.waitForEvent("download");await page.getByRole("button",{name:"Export backup",exact:true}).click();const backupPath=(await(await download).path())!,files=unzipSync(await readFile(backupPath)),manifest=JSON.parse(strFromU8(files["backup.json"]));expect(manifest.version).toBe(3);expect(manifest.rows.some((r:any)=>r.kind==="heir_account")).toBe(true);
 await nav(page,"accounts");page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Delete heir entry Maintenance",exact:true}).click();await expect(page.locator(".heirs-account-detail .detail-amount")).toContainText("1,000.00");
 await nav(page,"settings");await page.getByLabel("Import backup").setInputFiles(backupPath);await expect(page.getByText("1 heir accounts · 1 heir entries")).toBeVisible();page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Replace",exact:true}).click();await nav(page,"accounts");await expect(page.locator(".heirs-account-detail .detail-amount")).toContainText("850.00");await expect(proof.getByText("heir-entry.pdf")).toBeVisible();
 const legacy={...manifest,version:2,rows:manifest.rows.filter((r:any)=>r.kind!=="heir_account"&&r.kind!=="heir_entry")};
 await nav(page,"settings");await page.getByLabel("Import backup").setInputFiles({name:"legacy.zip",mimeType:"application/zip",buffer:Buffer.from(zipSync({"backup.json":strToU8(JSON.stringify(legacy))}))});page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Replace",exact:true}).click();await nav(page,"accounts");await expect(page.locator(".heirs-account-detail .detail-amount")).toContainText("850.00");
 await page.reload();await page.getByRole("button",{name:"Explore the local preview"}).click();await page.getByRole("combobox",{name:"Workspace",exact:true}).selectOption("heirs");await expect(page.locator(".heirs-account-detail .detail-amount")).toContainText("850.00");
 await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 await context.setOffline(true);await page.reload();
 await page.getByRole("button",{name:"Explore the local preview"}).click();
 await page.getByRole("combobox",{name:"Workspace",exact:true}).selectOption("heirs");
 await expect(page.locator(".heirs-account-detail .detail-amount")).toContainText("850.00");
 await expect(page.getByRole("region",{name:"Attachment for Maintenance",exact:true}).getByText("heir-entry.pdf")).toBeVisible();
 await context.setOffline(false);
});
