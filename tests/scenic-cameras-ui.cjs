// Browser check with stand-in media: proves behaviour and layout, not that a real stream plays.
const {chromium}=require("playwright-core"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const shots=process.env.SHOTS;
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
 try{
  const p=await b.newPage({viewport:{width:390,height:844},timezoneId:"Asia/Taipei"}),errors=[],embeds=[],snaps=[];
  p.on("pageerror",e=>errors.push(e.message));
  let snapOk=true;
  await p.route("**/*",r=>{
   const u=new URL(r.request().url());
   if(u.hostname==="test.invalid"){const f=u.pathname==="/"?"index.html":"."+u.pathname;return fs.existsSync(f)?r.fulfill({path:f}):r.fulfill({status:404})}
   if(/leaflet\.(js|css)$/.test(u.pathname))return r.fulfill({path:require.resolve("leaflet/dist/"+path.basename(u.pathname))});
   if(u.hostname==="www.youtube.com"){embeds.push({url:u.href,referer:r.request().headers().referer});return r.fulfill({contentType:"text/html",body:"<body style='margin:0;background:linear-gradient(#24476b,#e79a62)'>"})}
   if(u.hostname.endsWith(".thb.gov.tw")){snaps.push(u.href);return snapOk?r.fulfill({contentType:"image/svg+xml",body:"<svg xmlns='http://www.w3.org/2000/svg' width='640' height='360'><rect width='640' height='360' fill='#567'/></svg>"}):r.abort()}
   return r.abort();
  });
  await p.goto("https://test.invalid/");
  const pick=(lat,lon,label)=>p.evaluate(([a,o,l])=>{planner.selectSpot(a,o,100,l);showReading();readTab("weather")},[lat,lon,label]);
  const frames=()=>p.locator("#sceneCard iframe,#sceneDialog iframe").count();
  const fits=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll("#sceneCard *,#sceneDialog[open] *")].every(e=>{const r=e.getBoundingClientRect();return !r.width||r.right<=innerWidth+1&&r.left>=-1})),"overflow");
  await pick(23.4182,120.6698,"二延平步道隙頂");
  assert.match(await p.textContent("#sceneCard"),/二延平步道/);
  assert.equal(embeds.length,0,"nothing loads before the tap");
  await p.locator("#sceneCard").scrollIntoViewIfNeeded();
  if(shots)await p.screenshot({path:shots+"/1-card.png"});
  await p.click("#sceneCard .scene-play");await p.waitForTimeout(200);
  assert.equal(await frames(),1);assert.match(embeds[0].url,/embed\/j2L_559nCjc\?/);assert.equal(embeds[0].referer,"https://test.invalid/");
  assert.ok(!embeds.some(e=>/live_chat/.test(e.url)));
  const box=await p.locator("#sceneCard iframe").boundingBox();assert.ok(box.width>=200&&box.height>=200,"YouTube minimum size");
  await fits();if(shots)await p.screenshot({path:shots+"/2-play.png"});
  await p.evaluate(()=>refreshReadingTime());assert.equal(await frames(),1,"minute refresh keeps playing");
  await pick(22.3758,120.9083,"多良車站");assert.equal(await frames(),0,"changing spot stops");assert.match(await p.textContent("#sceneCard"),/多良車站/);
  await p.click("#sceneCard .scene-play");await p.evaluate(()=>readTab("map"));await p.waitForTimeout(50);assert.equal(await frames(),0,"leaving the page stops");
  await pick(23.4836,121.5094,"石梯坪");assert.match(await p.textContent("#sceneCard"),/施工/);assert.equal(await p.locator("#sceneCard .scene-play").count(),0);
  await pick(24.1370,121.2758,"合歡山武嶺");await p.click("#sceneCard .scene-play");await p.waitForSelector("#sceneCard img");await p.waitForFunction(()=>/道路鏡頭快照/.test(document.querySelector("#sceneCard .scene-stage").textContent));
  await p.click("#sceneCard .scene-play");snapOk=false;await p.click("#sceneCard .scene-play");await p.waitForFunction(()=>/無法載入/.test(document.querySelector("#sceneCard").textContent));
  await pick(24.5786,121.3347,"司馬庫斯");assert.match(await p.textContent("#sceneCard"),/沒有對應/);
  await p.locator("#sceneCard").scrollIntoViewIfNeeded();if(shots)await p.screenshot({path:shots+"/3-none.png"});
  await p.click("#sceneCard .scene-all");assert.equal(await p.locator("#sceneList .scene-item").count(),120);
  await fits();if(shots)await p.screenshot({path:shots+"/4-all.png"});
  snapOk=true;const plays=p.locator("#sceneList .scene-play");
  await plays.nth(0).click();await plays.nth(1).click();await p.waitForTimeout(100);assert.equal(await p.locator("#sceneList iframe,#sceneList img").count(),1,"one player at a time");
  if(shots)await p.screenshot({path:shots+"/5-allplay.png"});
  await p.fill("#sceneSearch","台東");assert.equal(await p.locator("#sceneList .scene-item").count(),15);assert.equal(await frames(),0);
  await p.click('#sceneRegions [data-region="north"]');assert.match(await p.textContent("#sceneCount"),/找不到/);
  await p.fill("#sceneSearch","");await p.context().setOffline(true);await plays.nth(0).click();assert.match(await p.textContent("#sceneList"),/目前離線/);await p.context().setOffline(false);
  await p.click("#sceneClose");assert.equal(await p.locator("#sceneList iframe").count(),0);
  for(const [w,h] of [[844,390],[1440,900],[320,640]]){
   await p.setViewportSize({width:w,height:h});await pick(23.4182,120.6698,"二延平步道隙頂");
   await p.evaluate(()=>readSize("20"));await p.click("#sceneCard .scene-play");await p.waitForTimeout(80);await fits();
   if(shots)await p.screenshot({path:shots+`/6-${w}.png`});
   await p.locator("#sceneCard .scene-all").scrollIntoViewIfNeeded();await p.waitForTimeout(250); // let cross-origin frame hit-testing settle
   await p.click("#sceneCard .scene-all");await fits();if(shots)await p.screenshot({path:shots+`/7-${w}.png`});await p.click("#sceneClose");
   await pick(24.5786,121.3347,"司馬庫斯");
  }
  assert.deepEqual(errors,[]);console.log("scenic camera UI ok");
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)});
