// Browser check with stand-in media: proves behaviour and layout, not that a real stream plays.
const pw=require("playwright-core"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const shots=process.env.SHOTS;
(async()=>{
 const engine=process.env.BROWSER==="webkit"?"webkit":"chromium";
 const b=await pw[engine].launch({executablePath:engine==="chromium"?process.env.CHROMIUM_PATH:undefined,headless:true});
 try{
  const p=await b.newPage({...(engine==="webkit"?{...pw.devices["iPhone 13"]}:{}),viewport:{width:390,height:844},timezoneId:"Asia/Taipei"}),errors=[],embeds=[],snaps=[];
  p.on("pageerror",e=>errors.push(e.message));
  let snapOk=true,yt="play",status=null;
  // Stand-in player speaking the same postMessage protocol as YouTube's embed.
  const player=mode=>"<body style='margin:0;background:linear-gradient(#24476b,#e79a62)'><script>addEventListener('message',e=>{const d=JSON.parse(e.data),say=m=>e.source.postMessage(JSON.stringify(m),e.origin);if(d.event!=='listening')return;"+(mode==="play"?"say({event:'onStateChange',info:1})":mode==="error"?"say({event:'onError',info:5})":mode==="blocked"?"say({event:'onError',info:150})":"")+"})</script>";
  await p.route("**/*",r=>{
   const u=new URL(r.request().url());
   if(status&&u.pathname.endsWith("scenic-camera-status.json"))return r.fulfill({json:status});
   if(u.hostname==="test.invalid"){const f=u.pathname==="/"?"index.html":"."+u.pathname;return fs.existsSync(f)?r.fulfill({path:f}):r.fulfill({status:404})}
   if(/leaflet\.(js|css)$/.test(u.pathname))return r.fulfill({path:require.resolve("leaflet/dist/"+path.basename(u.pathname))});
   if(u.hostname==="www.youtube.com"){embeds.push({url:u.href,referer:r.request().headers().referer});return r.fulfill({contentType:"text/html",body:player(yt)})}
   if(u.hostname.endsWith(".thb.gov.tw")){snaps.push(u.href);return snapOk?r.fulfill({contentType:"image/svg+xml",body:"<svg xmlns='http://www.w3.org/2000/svg' width='640' height='360'><rect width='640' height='360' fill='#567'/></svg>"}):r.abort()}
   return r.abort();
  });
  await p.goto("https://test.invalid/");
  const pick=(lat,lon,label)=>p.evaluate(([a,o,l])=>{planner.selectSpot(a,o,100,l);showReading();readTab("weather")},[lat,lon,label]);
  const frames=()=>p.locator("#sceneCard iframe,#sceneDialog iframe").count();
  const fits=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll("#sceneCard *,#sceneDialog[open] *")].every(e=>{const r=e.getBoundingClientRect();return !r.width||r.right<=innerWidth+1&&r.left>=-1})),"overflow");
  await pick(23.4182,120.6698,"二延平步道隙頂");
  assert.match(await p.locator("#sceneCard .scene-play").getAttribute("aria-label"),/二延平步道/);
  assert.equal(embeds.length,0,"nothing loads before the tap");
  // The button must be on screen right after choosing a spot, on every data page.
  // 393x693 is the usable area inside iPhone browser toolbars, measured from the owner's screenshot.
  for(const [w,h] of [[393,693],[390,844],[844,390]])for(const v of ["weather","astro","photo","weather"]){
   await p.setViewportSize({width:w,height:h});
   await p.evaluate(x=>readTab(x),v);await p.waitForTimeout(60);
   assert.ok(await p.evaluate(()=>{const r=document.querySelector("#sceneCard .scene-play").getBoundingClientRect(),n=document.querySelector("#readingNav").getBoundingClientRect();return r.top>=0&&r.bottom<=n.top&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.classList.contains("scene-play")}),"button hidden on "+v+" "+w+"x"+h);
   if(shots&&h===693)await p.screenshot({path:shots+"/8-"+v+".png"});
  }
  await p.setViewportSize({width:390,height:844});
  if(shots)await p.screenshot({path:shots+"/1-card.png"});
  await p.click("#sceneCard .scene-play");await p.waitForTimeout(200);
  assert.equal(await frames(),1);assert.match(embeds[0].url,/embed\/j2L_559nCjc\?/);assert.equal(embeds[0].referer,"https://test.invalid/");
  assert.ok(!embeds.some(e=>/live_chat/.test(e.url)));
  const box=await p.locator("#sceneCard iframe").boundingBox();assert.ok(box.width>=200&&box.height>=200,"YouTube minimum size");
  await fits();if(shots)await p.screenshot({path:shots+"/2-play.png"});
  await p.evaluate(()=>refreshReadingTime());assert.equal(await frames(),1,"minute refresh keeps playing");
  await pick(22.3758,120.9083,"多良車站");assert.equal(await frames(),0,"changing spot stops");assert.match(await p.locator("#sceneCard .scene-play").getAttribute("aria-label"),/多良車站/);
  await p.click("#sceneCard .scene-play");await p.evaluate(()=>readTab("map"));await p.waitForTimeout(50);assert.equal(await frames(),0,"leaving the page stops");
  await pick(23.4836,121.5094,"石梯坪");await p.click("#sceneCard .scene-play");assert.match(await p.textContent("#sceneStages"),/施工，暫停提供，可能沒有畫面|直播播放中/);await p.click("#sceneCard .scene-play");
  await pick(24.1370,121.2758,"合歡山武嶺");await p.click("#sceneCard .scene-play");await p.waitForSelector("#sceneCard img");await p.waitForFunction(()=>/道路鏡頭快照/.test(document.querySelector("#sceneCard .scene-stage").textContent));
  await p.click("#sceneCard .scene-play");snapOk=false;await p.click("#sceneCard .scene-play");await p.waitForFunction(()=>/無法載入/.test(document.querySelector("#sceneCard").textContent));
  await pick(24.5786,121.3347,"司馬庫斯");assert.equal(await p.locator("#sceneCard .scene-play,#sceneCard .scene-link").count(),0,"no camera, no button");assert.ok(await p.locator("#sceneCard .scene-all:not(.scene-near)").isVisible());
  await p.locator("#sceneCard").scrollIntoViewIfNeeded();if(shots)await p.screenshot({path:shots+"/3-none.png"});
  await p.click("#sceneCard .scene-all:not(.scene-near)");assert.ok(await p.locator("#sceneList .scene-item").count() >= 126);
  await p.locator("#sceneIncludeRoads").check();
  await p.fill("#sceneSearch","臺北市中正區");
  await p.waitForFunction(()=>document.querySelector("#sceneList").textContent.includes("中正區（暫無）"));
  assert.match(await p.textContent("#sceneList"),/暫無已確認的公開鏡頭/);
  await p.fill("#sceneSearch","臺南市中西區");
  await p.waitForFunction(()=>document.querySelector("#sceneList").textContent.includes("臺南市政府交通局"));
  assert.ok(await p.locator("#sceneList .scene-play").count()>0,"Tainan stream can be opened");
  await p.fill("#sceneSearch","基隆市仁愛區");
  await p.waitForFunction(()=>document.querySelector("#sceneList").textContent.includes("基隆市政府交通處"));
  assert.ok(await p.locator("#sceneList .scene-play").count()>0,"Keelung stream can be opened");
  await p.fill("#sceneSearch","臺中市西屯區");
  assert.ok(await p.locator("#sceneList .scene-item").count()>0);
  await p.locator("#sceneIncludeRoads").uncheck(); await p.fill("#sceneSearch","");
  await p.fill("#sceneSearch","石桌"); assert.ok(await p.locator("#sceneList .scene-item").count() >= 3,"Shizhao aliases"); await p.fill("#sceneSearch","");
  await p.click("#sceneClose"); await p.click("#sceneCard button:has-text(\"附近影像\")"); assert.ok(await p.locator("#sceneUseGPS").isVisible(),"nearby GPS control"); assert.equal(await p.locator("#sceneIncludeRoads").isChecked(),false); await p.locator("#sceneIncludeRoads").check(); assert.equal(await p.locator("#sceneIncludeRoads").isChecked(),true); await p.click("#sceneClose"); await p.click("#sceneCard .scene-all:not(.scene-near):first-of-type").catch(async()=>{await p.locator("#sceneCard .scene-all:not(.scene-near)").first().click()});
  await fits();if(shots)await p.screenshot({path:shots+"/4-all.png"});
  assert.ok(await p.evaluate(()=>[...document.querySelectorAll("#sceneList .scene-item")].every(e=>e.querySelector(".scene-play")||e.querySelector(".scene-pause")?.textContent)),"every camera without a player explains why");
  snapOk=true;const plays=p.locator("#sceneList .scene-play");
  await plays.nth(0).click();await plays.nth(1).click();await p.waitForTimeout(100);assert.equal(await p.locator("#sceneList iframe,#sceneList img").count(),1,"one player at a time");
  if(shots)await p.screenshot({path:shots+"/5-allplay.png"});
  await p.fill("#sceneSearch","台東");assert.ok(await p.locator("#sceneList .scene-item").count() >= 15); assert.ok(await p.evaluate(()=>[...document.querySelectorAll("#sceneList .scene-item")].every(e=>e.textContent.replace(/台/g,"臺").includes("臺東"))));assert.equal(await frames(),0);
  await p.click('#sceneRegions [data-region="north"]');assert.match(await p.textContent("#sceneCount"),/找不到/);
  await p.fill("#sceneSearch","");await p.context().setOffline(true);await plays.nth(0).click();assert.match(await p.textContent("#sceneList"),/目前離線/);await p.context().setOffline(false);await p.waitForFunction(()=>navigator.onLine); // the browser reports the change with a delay
  await p.click("#sceneClose");assert.equal(await p.locator("#sceneList iframe").count(),0);
  // Lifecycle: the same rules must hold for the card and the all-Taiwan list.
  await p.setViewportSize({width:390,height:844});
  const media=()=>p.locator("#sceneCard iframe,#sceneCard img,#sceneDialog iframe,#sceneDialog img").count();
  const hidden=()=>p.evaluate(()=>{Object.defineProperty(document,"hidden",{value:true,configurable:true});document.dispatchEvent(new Event("visibilitychange"));delete document.hidden;document.dispatchEvent(new Event("visibilitychange"))});
  const startCard=async()=>{await pick(24.5786,121.3347,"司馬庫斯");await pick(22.3758,120.9083,"多良車站");await p.locator("#sceneCard .scene-play").evaluate(b=>b.click())};
  const startList=async()=>{await pick(22.3758,120.9083,"多良車站");await p.evaluate(()=>{const d=document.querySelector("#sceneDialog");if(!d.open)document.querySelector("#sceneCard .scene-all:not(.scene-near)").click()});await p.locator("#sceneList .scene-play").first().evaluate(b=>b.click())};
  // Start the next player before the browser dispatches the previous close event.
  for(const reopen of [false,true]){
   await startList();
   await p.evaluate(async reopen=>{
    const dialog=document.querySelector("#sceneDialog");
    const closed=new Promise(resolve=>dialog.addEventListener("close",resolve,{once:true}));
    dialog.close();
    if(reopen)document.querySelector("#sceneCard .scene-all:not(.scene-near)").click();
    document.querySelector(reopen?"#sceneList .scene-play":"#sceneCard .scene-play").click();
    await closed;
   },reopen);
   const host=reopen?"#sceneList":"#sceneCard";
   assert.equal(await p.locator(host+" iframe,"+host+" img").count(),1,"late close must not stop "+host);
   if(reopen)await p.keyboard.press("Escape");
   else await p.locator("#sceneCard .scene-play").evaluate(b=>b.click());
   await p.locator("#sceneDialog iframe,#sceneDialog img").first().waitFor({state:"detached",timeout:2000});
   assert.equal(await media(),0,"explicit stop still works");
  }
  for(const [where,start] of [["card",startCard],["list",startList]]){
   const before=embeds.length+snaps.length;
   for(const [how,act] of [["spot change",()=>pick(23.4182,120.6698,"二延平步道隙頂")],["page change",()=>p.evaluate(()=>readTab("map"))],["background",hidden],["pagehide",()=>p.evaluate(()=>dispatchEvent(new Event("pagehide")))]]){
    await start();assert.equal(await media(),1,where+" starts one player");
    await p.evaluate(()=>refreshReadingTime());assert.equal(await media(),1,where+" survives the minute refresh");
    await act();await p.waitForTimeout(80);assert.equal(await media(),0,where+" stops on "+how);
    const count=embeds.length+snaps.length;await p.waitForTimeout(150);assert.equal(embeds.length+snaps.length,count,where+" makes no request after "+how);
   }
   assert.ok(embeds.length+snaps.length>before);
  }
  await startList();await p.keyboard.press("Escape");await p.waitForTimeout(80);assert.equal(await media(),0,"Esc stops the list player");
  // A stopped snapshot must cancel its 10 s timer, not report a failure later.
  await p.evaluate(()=>{const set=window.setTimeout,clear=window.clearTimeout;window.__pending=new Set();window.setTimeout=(f,ms,...a)=>{const id=set(f,ms,...a);if(ms===10000)window.__pending.add(id);return id};window.clearTimeout=id=>{window.__pending.delete(id);clear(id)}});
  await pick(24.1370,121.2758,"合歡山武嶺");await p.evaluate(()=>{const b=document.querySelector("#sceneCard .scene-play");b.click();if(!window.__pending.size)throw Error("timer expected");b.click();if(window.__pending.size)throw Error("timer leaked")});
  assert.equal(await media(),0);
  const failed=embeds.length;await pick(23.4182,120.6698,"二延平步道隙頂");await p.waitForTimeout(80);assert.equal(embeds.length,failed,"never autoloads");
  for(const c of await p.locator("#sceneCard a.scene-link").all())assert.match(await c.getAttribute("href"),/^https:\/\/www\.taiwan\.net\.tw\//);
  await p.locator("#sceneCard .scene-play").evaluate(b=>b.click());assert.ok(await p.locator("#sceneCard .scene-link").isVisible(),"official page offered while playing");await p.locator("#sceneCard .scene-play").evaluate(b=>b.click());
  for(const [w,h] of [[844,390],[1440,900],[320,640]]){
   await p.setViewportSize({width:w,height:h});await pick(23.4182,120.6698,"二延平步道隙頂");
   await p.evaluate(()=>readSize("20"));await p.click("#sceneCard .scene-play");await p.waitForTimeout(80);await fits();
   if(shots)await p.screenshot({path:shots+`/6-${w}.png`});
   await p.locator("#sceneCard .scene-all:not(.scene-near)").scrollIntoViewIfNeeded();await p.waitForTimeout(250); // let cross-origin frame hit-testing settle
   await p.click("#sceneCard .scene-all:not(.scene-near)");await fits();if(shots)await p.screenshot({path:shots+`/7-${w}.png`});await p.click("#sceneClose");
   await pick(24.5786,121.3347,"司馬庫斯");
  }
  // Faults mark themselves and clear themselves.
  await p.setViewportSize({width:390,height:844});
  const noteText=()=>p.textContent("#sceneStages .scene-stage .scene-note"),says=re=>p.waitForFunction(x=>new RegExp(x).test(document.querySelector("#sceneStages .scene-note")?.textContent||""),re.source);
  await p.evaluate(()=>{const set=window.setTimeout;window.setTimeout=(f,ms,...a)=>set(f,ms===30000?300:ms,...a)});
  const why=name=>p.evaluate(n=>{document.querySelector(".scene-all").click();document.querySelector('#sceneRegions [data-region="all"]').click();const e=[...document.querySelectorAll("#sceneList .scene-item")].find(x=>x.querySelector("b").textContent===n);const t=e.querySelector(".scene-pause").textContent;document.querySelector("#sceneDialog").close();return t},name);
  yt="error";await pick(22.3758,120.9083,"多良車站");await p.click("#sceneCard .scene-play");await says(/影像故障。30 秒後自動重試/);
  yt="play";await says(/直播播放中/);assert.equal(await frames(),1,"recovers without a tap");await p.click("#sceneCard .scene-play");
  assert.equal(await why("多良車站"),"","mark removed after recovery");
  yt="error";await p.click("#sceneCard .scene-play");await says(/影像故障/);await p.click("#sceneCard .scene-play");
  assert.match(await why("多良車站"),/^故障（\d\d:\d\d 測得），可再試$/);
  const quiet=embeds.length;await p.waitForTimeout(500);assert.equal(embeds.length,quiet,"closing cancels the retry");
  await p.evaluate(()=>{const f=JSON.parse(localStorage.tw_ss_scene_faults);for(const k in f)f[k]-=31*60000;localStorage.tw_ss_scene_faults=JSON.stringify(f)});
  await p.reload();assert.equal(await why("多良車站"),"","old fault marks expire");
  yt="silent";await pick(23.4182,120.6698,"二延平步道隙頂");await p.click("#sceneCard .scene-play");await p.waitForTimeout(200);assert.match(await noteText(),/載入中/);await p.click("#sceneCard .scene-play");assert.equal(await why("二延平步道"),"","no signal is not a fault");
  // Site status file: maintenance ends, IDs change, videos vanish; bad files are ignored.
  yt="play";status={version:1,updated:new Date().toISOString(),items:{"南投縣/金龍山":{state:"ok",video:"AAAAAAAAAAA"},"臺東縣/多良車站":{state:"ok",video:"BBBBBBBBBBB"},"嘉義縣/二延平步道":{state:"gone"},"臺東縣/三仙台":{state:"ok",video:"<bad>"}}};
  await p.reload();await p.waitForTimeout(200);
  assert.equal(await why("金龍山"),"","maintenance note clears once the official page has a video");assert.match(await why("二延平步道"),/已失效/);
  await pick(22.3758,120.9083,"多良車站");await p.click("#sceneCard .scene-play");await says(/播放中/);assert.match(embeds.at(-1).url,/BBBBBBBBBBB/);await p.click("#sceneCard .scene-play");
  status={version:1,items:"broken"};await p.reload();await p.waitForTimeout(200);assert.match(await why("金龍山"),/維護中/);status=null;
  yt="blocked";status=null;await pick(23.4182,120.6698,"二延平步道隙頂");
  await p.click("#sceneCard .scene-play");await says(/來源不允許嵌入/);
  const blockedCount=embeds.length;await p.waitForTimeout(500);assert.equal(embeds.length,blockedCount,"blocked errors do not retry");
  await p.click("#sceneCard .scene-play");
  status={version:1,updated:"2000-01-01T00:00:00Z",items:{"嘉義縣/二延平步道":{state:"ok",video:"BBBBBBBBBBB"}}};
  await p.reload();await pick(23.4182,120.6698,"二延平步道隙頂");yt="play";await p.click("#sceneCard .scene-play");await says(/播放中/);
  assert.doesNotMatch(embeds.at(-1).url,/BBBBBBBBBBB/,"stale status ignored");await p.click("#sceneCard .scene-play");
  assert.deepEqual(errors,[]);console.log("scenic camera UI ok ("+engine+")");
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)});
