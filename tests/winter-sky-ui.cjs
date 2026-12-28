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
    const f=u.pathname==="/"? "index.html":"."+u.pathname;
    return fs.existsSync(f)&&fs.statSync(f).isFile()?r.fulfill({path:path.resolve(f)}):r.fulfill({status:404});
   }
   if(u.hostname==="www.lightpollutionmap.info")return r.fulfill({contentType:"text/html",body:"<p>Map fixture</p>"});
   if(/leaflet\.(js|css)$/.test(u.pathname))return r.fulfill({path:require.resolve("leaflet/dist/"+path.basename(u.pathname))});
   return r.abort();
  });
  await page.goto("https://test.invalid/");
  await page.evaluate(()=>{
    planner.selectSpot(25.04,121.56,10,"測試機位");planner.selectTime("2027-01-15",1200);
    currentWxData={_received:Date.now(),_requestLat:25.04,_requestLon:121.56,
      time:["2027-01-15T18:00"],cloud_cover:[35],cloud_cover_low:[10],cloud_cover_mid:[20],
      cloud_cover_high:[40],precipitation_probability:[5]};
    readTab("weather");renderObservationPreview();
  });
  const preview=page.locator("#observationPreview");
  assert.ok(await preview.isVisible());
  const mapToggle=page.locator("#readerMapToggle");
  assert.equal(await mapToggle.getAttribute("aria-expanded"),"false");
  await mapToggle.click();
  assert.equal(await mapToggle.getAttribute("aria-expanded"),"true");
  assert.equal(await page.evaluate(()=>localStorage.getItem("tw_reader_map_folded")),"0");
  await mapToggle.click();
  assert.equal(await mapToggle.getAttribute("aria-expanded"),"false");
  assert.equal(await page.evaluate(()=>localStorage.getItem("tw_reader_map_folded")),"1");
  await preview.locator("details > summary").click();
  assert.match(await preview.locator("#observationCwa").textContent(),/CWA 觀星參考 · 21:00/);
  const lunar=await page.evaluate(()=>{
    const rs=ensureDailyAstroCache(planner.date).moonRS;
    return "所選日期 · 月升 "+(rs?.rise?.time||"當日未找到")+" · 月落 "+(rs?.set?.time||"當日未找到");
  });
  assert.ok((await preview.textContent()).includes(lunar));
  assert.equal(await preview.locator(".readerBtn[aria-label]").count(),12);
  await preview.locator("button[aria-label]").first().click();
  assert.match(await preview.locator('[role="status"]').textContent(),/總雲 35%.*10%.*20%.*40%/);
  await page.evaluate(()=>{currentWxData={...currentWxData,_requestLon:120};renderObservationPreview()});
  // A different point must never display the fixture forecast.
  assert.equal(await preview.locator("details").evaluate(el=>el.open),true);
  await preview.locator("button[aria-label]").first().click();
  assert.match(await preview.locator('[role="status"]').textContent(),/總雲 —/);
  await page.evaluate(()=>{currentWxData=null});

  await page.evaluate(()=>{readTab("weather");toggleLayerPopover()});
  const preset=page.locator("#astroLayerPreset");
  await preset.evaluate(el=>{el.value="events";el.dispatchEvent(new Event("change"))});
  assert.equal(await page.evaluate(()=>!!layerPrefs.moonEvents&&!!layerPrefs.sunrise&&!layerPrefs.milkyway),true);
  await preset.evaluate(el=>{el.value="galaxy";el.dispatchEvent(new Event("change"))});
  assert.equal(await page.evaluate(()=>!!layerPrefs.milkyway&&!layerPrefs.sun&&!layerPrefs.moonEvents),true);
  await page.evaluate(()=>toggleLayerPopover());
  await page.locator('.frame-open:visible').first().click();
  await page.locator("#frame-aim button").first().click();
  assert.match(await page.locator("#frame-info").textContent(),/對準差 方位/);
  await page.evaluate(()=>document.querySelector("#frame").close());
  await page.evaluate(()=>{planner.selectSpot(25.04,121.56,10,"測試機位");planner.selectTime("2027-01-15",1200);readTab("astro");});
  const card=page.locator("#winterSky"),select=card.locator("select");
  assert.ok(await card.isVisible());
  const night=page.locator("#astroNight");
  assert.ok(await night.isVisible());
  assert.match(await night.locator(".astro-night-summary").textContent(),/銀河拍攝窗口/);
  assert.equal(await night.locator("details").first().evaluate(el=>el.open),false);
  assert.equal(await night.locator("details.astro-night-month").evaluate(el=>el.open),false);
  assert.ok(await night.locator(".astro-night-summary button").count()>0);
  await night.locator(".astro-night-summary button").first().click();
  assert.equal(await page.evaluate(()=>astroThemeMode),"night");
  assert.match(await page.locator("#readTime").inputValue(),/^\d{2}:\d{2}$/);
  await night.locator("details.astro-night-month > summary").click();
  await page.waitForFunction(()=>document.querySelectorAll("#astroNight .astro-night-list > div").length>0);
  await night.locator("details.astro-night-month > summary").click();
  const mapHref=await card.locator(".winter-map").getAttribute("href");
  assert.match(mapHref,/lat=25.0400&lon=121.5600/);
  await card.locator(".winter-map").click();
  assert.ok(await page.locator("#winterMapDialog").isVisible());
  assert.match(await page.locator("#winterMapFrame").getAttribute("src"),/lat=25.0400/);
  await page.locator("#winterMapClose").click();
  assert.equal(await page.locator("#winterMapDialog").isVisible(),false);
  await page.waitForFunction(()=>!document.querySelector("#winterMapFrame").hasAttribute("src"));
  await card.locator(".winter-map").click();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#winterMapDialog").isVisible(),false);
  assert.equal(await card.locator(".winter-results details").getAttribute("open"),null);
  await card.locator(".winter-results summary").click();
  assert.ok(await card.locator(".winter-results button").count()>0);
  await select.selectOption("3");
  assert.equal(await page.evaluate(()=>localStorage.getItem(skyQualityKey(25.04,121.56))),"3");
  await page.locator("#winterSky .winter-results button").first().click();
  assert.equal(await page.evaluate(()=>astroThemeMode),"night");
  await page.evaluate(()=>{planner.selectSpot(24.14,121.27,3200,"另一機位");renderWinterSky()});
  assert.equal(await select.inputValue(),"");
  await page.evaluate(()=>{planner.selectSpot(25.04,121.56,10,"測試機位");renderWinterSky()});
  assert.equal(await select.inputValue(),"3");
  await select.selectOption("");
  assert.equal(await page.evaluate(()=>localStorage.getItem(skyQualityKey(25.04,121.56))),null);
  await page.evaluate(()=>{planner.selectSpot(25.04,121.56,10,"測試機位");planner.selectTime("2026-12-29",1200);readTab("astro")});
  assert.equal(await page.locator("#moonlessCalendar").isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log("winter sky UI ok",engine);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
