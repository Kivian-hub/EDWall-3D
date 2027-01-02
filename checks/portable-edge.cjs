const {chromium}=require("playwright-core"),path=require("node:path"),{pathToFileURL}=require("node:url"),assert=require("node:assert/strict");
const entries={
  "Standard":"EDWall-Standard-Portable/EDWall-Standard Portable.html",
  "Audit":"EDWall-Audit-Portable/Audit-Portable.html",
  "Handover":"EDWall-Handover-Portable/Handover.html",
  "3D":"EDWall-3D-Portable/EDWall-3D.html",
  "Hub":"EDWall-Hub-Portable/EDWall-Hub-Portable/EDWall.html",
  "Register":"EDWall-Audit-Readers/tools/register_reader.html",
  "Sheets":"EDWall-Audit-Readers/tools/sheets_reader.html"
};
(async()=>{
 const browser=await chromium.launch({channel:"msedge",args:["--enable-unsafe-swiftshader","--no-first-run","--disable-background-networking","--disable-component-update","--no-default-browser-check"]});
 try{
 for(const [name,file] of Object.entries(entries)){
  const context=await browser.newContext({offline:true,viewport:{width:1366,height:768}});
  const p=await context.newPage();p.setDefaultTimeout(45000);
  const reached=[],errors=[];
  function note(raw){const u=new URL(raw);if(["http:","https:","ws:","wss:"].includes(u.protocol))reached.push(u.origin)}
  context.on("request",q=>note(q.url()));p.on("websocket",s=>note(s.url()));
  context.on("weberror",e=>errors.push(e.error().message.slice(0,110)));
  const url=pathToFileURL(path.resolve(process.argv[2],file)).href+"?lang=en";
  let start=Date.now();
  console.log("Opening",name);
  await p.goto(url);
  const cold=Date.now()-start;
  if(name==="3D"){
   await p.locator("#portable-start-primary").getByRole("button",{name:"Demo",exact:true}).click();
   await p.getByText("Model loaded",{exact:true}).waitFor();
   if(!await p.locator("#search").isVisible())await p.locator("#catalog-toggle-search").click();
   await p.locator("#search").click();await p.keyboard.type("V3_NE_HI");
   await p.locator(".tag-row").getByRole("button",{name:"V3_NE_HI",exact:true}).first().click();
  }
  if(name==="Standard"){
   await p.locator("#portable-sample").click();
   await p.frameLocator("iframe").locator("#sampleDismiss").click();
   await p.keyboard.press("Control+k");await p.frameLocator("iframe").locator("#paletteInput:focus").waitFor();
   await p.keyboard.press("Escape");
  }
  if(name==="Hub")await p.locator("#compatibility summary").click();
  if(name==="Handover")await p.locator("#studio-density").click();
  if(name==="Audit")await p.locator("#theme").press("End");
  await p.keyboard.press("Tab");
  const check=async()=>{
    assert.equal(await p.locator("html").getAttribute("data-interface"),"studio",name);
    const body=await p.locator("body").innerText();
    assert(body.trim().length>10);
    assert(!/\b(?:Atlas|EIMS|INVALID_REQUEST|ACCESS_DENIED|TODO|FIXME|NaN|undefined)\b/i.test(body));
    assert.equal(await p.locator("#interface").count(),0);
  };
  await check();
  if(process.env.OUT)await p.screenshot({path:path.join(process.env.OUT,name+".png")});
  await p.setViewportSize({width:1024,height:768});
  await p.reload();await check();
  console.log(name,{cold,total:Date.now()-start,external:reached,errors});
  assert.deepEqual(reached,[]);assert.deepEqual(errors,[]);
  await context.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
