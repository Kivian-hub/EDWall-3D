const {chromium}=require("playwright-core"),assert=require("node:assert/strict");
const {spawn,spawnSync,execFileSync}=require("node:child_process");
const fs=require("node:fs"),path=require("node:path");
const moduleName=process.argv[2], kit=path.resolve(process.argv[3],"EDWall-"+moduleName);
const cwd=path.join(kit,"app"),python=path.join(kit,"runtime","python.exe");
const run=(args,options={})=>execFileSync(python,["-X","utf8","-B",...args],{cwd,...options});
const password=require("node:crypto").randomBytes(20).toString("hex");
const folder=path.join(moduleName==="Hub"?path.join(cwd,".local"):path.join(process.env.LOCALAPPDATA,"EDWall",moduleName),"Training");
const db=path.join(folder,"workspace.sqlite3");
if(moduleName!=="Handover"){
  fs.mkdirSync(folder,{recursive:true});
  assert(!fs.existsSync(db));
  execFileSync("python",["-B","windows/terminal.py",kit],{env:{...process.env,TRAINING_PASS:password},stdio:"inherit",timeout:60000});
  assert(fs.statSync(db).size>0);
  assert(fs.existsSync(path.join(folder,"reader.ready")));
}
if(moduleName==="Hub"){
  run(["-c","import pypdf,reportlab,PIL,xlsxwriter;from server._wire.supply_cycle import spreadsheet;assert spreadsheet(None,'--check').returncode==0;from server._wire.supply_fonts import font_pair;font_pair()"]);
  run(["-c",`from pathlib import Path
from tempfile import TemporaryDirectory
import json
from server._wire.supply_cycle import spreadsheet
from server._wire.supply_source import book
from server._wire.supply_preview import preview
with TemporaryDirectory() as d:
    root=Path(d)
    for project in ("NPS","KOT"):
        data={"Площадка":[["Код","X, м","Изделий"],["=1+1","79.79",48]]}
        for sub in ("V01","V02"):
            (root/project/"Supply"/sub).mkdir(parents=True)
        for suffix in ("current","V01-register","V02-register"):
            (root/f"{project}-{suffix}.json").write_text(json.dumps(data))
        assert spreadsheet(None,d,project).returncode==0
        files=list((root/project).rglob("*.xlsx"))
        assert len(files)==3
        for f in files:
            rows=book(f)["Площадка"]
            assert rows[1]==["=1+1","79.79","48"]
            preview(f.with_suffix(".png"),rows)
`]);
}
(async()=>{
 const browser=await chromium.launch({channel:"msedge",args:["--disable-background-networking","--disable-component-update","--no-first-run"]});
 try{
  for(let i=0;i<2;i++){
   const child=spawn("cmd.exe",["/d","/c","Start.cmd","--no-browser"],{cwd:kit,windowsHide:true});
   child.stderr.on("data",d=>console.error(String(d).slice(0,400)));
   try{
    const url=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error("Server timeout")),25000);
      let log="";
      child.stdout.on("data",d=>{
       log+=String(d);
       const m=log.match(/http:\/\/127\.0\.0\.1:\d+[^\r\n]*[\r\n]/);
       if(m){clearTimeout(timer);resolve(m[0].trim())}
      });
      child.once("exit",()=>{clearTimeout(timer);reject(Error("Stopped before launch "+log.slice(-180)))});
    });
    const errors=[],external=[];
    const ctx=await browser.newContext({locale:i?"ru-RU":"en-US",viewport:i?{width:1024,height:768}:{width:1440,height:900}});
    ctx.on("request",r=>{const u=new URL(r.url());if(/^https?:$/.test(u.protocol)&&u.origin!==new URL(url).origin)external.push(u.origin)});
    ctx.on("weberror",e=>errors.push(e.error().message.slice(0,100)));
    const page=await ctx.newPage();
    page.setDefaultTimeout(15000);
    assert.equal((await page.goto(url)).status(),200);
    if(moduleName!=="Handover"){
      await page.locator('input[autocomplete=username]').click();
      await page.keyboard.type("reader");
      await page.locator('input[type=password]').click();
      await page.keyboard.type(password);
      await page.keyboard.press("Enter");
      await page.locator('input[type=password]').waitFor({state:"hidden"});
      await page.locator(moduleName==="Hub"?"#language":"#logout").waitFor();
    }
    await page.locator('html[data-interface=studio]').waitFor({state:"attached"});
    await page.keyboard.press("Tab");
    const text=await page.locator("body").innerText();
    assert(text.length>25);
    assert(!/\b(?:Atlas|EIMS|INVALID_REQUEST|ACCESS_DENIED|TODO|FIXME)\b/i.test(text));
    await page.reload();
    await page.locator('html[data-interface=studio]').waitFor({state:"attached"});
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log("PASS",moduleName,i,"startup, workspace, reload, loopback only");
    await ctx.close();
   }finally{if(child.exitCode===null)spawnSync("taskkill",["/PID",String(child.pid),"/T","/F"])}
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
