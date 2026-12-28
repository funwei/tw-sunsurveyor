const pw=require("playwright-core"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
(async()=>{
 const engine=process.env.BROWSER==="webkit"?"webkit":"chromium";
 const browser=await pw[engine].launch({executablePath:engine==="chromium"?process.env.CHROMIUM_PATH:undefined,headless:true});
 try{
  const page=await browser.newPage({...pw.devices["iPhone 13"],timezoneId:"Asia/Taipei"});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",r=>{
   const u=new URL(r.request().url());
   if(u.hostname==="test.invalid"){
    const f=u.pathname==="/"?"index.html":"."+u.pathname;
    return fs.existsSync(f)&&fs.statSync(f).isFile()?r.fulfill({path:path.resolve(f)}):r.fulfill({status:404});
   }
   if(/leaflet\.(js|css)$/.test(u.pathname))return r.fulfill({path:require.resolve("leaflet/dist/"+path.basename(u.pathname))});
   return r.abort();
  });
  await page.goto("https://test.invalid/");
  const usefulNight="2030-01-15";
  await page.evaluate(date=>{
   astroNightMonth=()=>[{date,coreWindows:[{start:date+"T20:00",end:date+"T22:00",peakTime:date+"T21:00",peakAltitude:35}],winterWindows:[]}];astroNightKey="";
   planner.selectSpot(25.04,121.56,10,"測試機位");planner.selectTime(date,1200);readTab("astro");
  },usefulNight);
  const mapToggle=page.locator("#readerMapToggle");
  assert.equal(await mapToggle.getAttribute("aria-expanded"),"false");
  await mapToggle.click();assert.equal(await mapToggle.getAttribute("aria-expanded"),"true");
  await mapToggle.click();assert.equal(await mapToggle.getAttribute("aria-expanded"),"false");
  assert.equal(await page.evaluate(()=>localStorage.getItem("tw_reader_map_folded")),"1");
  await page.evaluate(()=>readTab("weather"));
  assert.equal(await page.locator("#weekForecast").evaluate(el=>el.open),false,"weekly details are collapsed by default");
  await page.locator("#weekForecast > summary").click();
  assert.equal(await page.locator("#weekForecast").evaluate(el=>el.open),true);
  assert.equal(await page.locator("#weekRows > button").count(),7);
  await page.locator("#weekForecast > summary").click();
  await page.evaluate(()=>readTab("astro"));
  assert.equal(await page.locator(".frame-open,#frame,#winterSky,#winterMapDialog,#observationPreview").count(),0,
    "approximate framing, winter sky and observation cards are removed from the mobile flow");
  assert.equal(await page.locator(".radar-finder-card").isVisible(),false,"week comparison is removed from the mobile flow");
  const night=page.locator("#astroNight");
  assert.ok(await night.isVisible());
  assert.match(await night.locator(".astro-night-summary").textContent(),/銀河拍攝窗口/);
  assert.ok(await night.locator(".astro-night-summary button").count()>0);
  await night.locator(".astro-night-summary button").first().click();
  assert.equal(await page.evaluate(()=>astroThemeMode),"night");
  assert.match(await page.locator("#readTime").inputValue(),/^\d{2}:\d{2}$/);
  await page.locator("#astroNight details.astro-night-month > summary").click();
  await page.waitForFunction(()=>document.querySelectorAll("#astroNight .astro-night-list > div").length>0);
  await page.evaluate(()=>{planner.selectSpot(25.04,121.56,10,"測試機位");planner.selectTime("2026-12-29",1200);readTab("astro")});
  assert.equal(await page.locator("#moonlessCalendar").isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log("winter sky UI ok",engine);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
