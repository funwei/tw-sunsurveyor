Warning: truncated output (original token count: 25544)
Total output lines: 1540

require("./future-sky.cjs");
const { chromium } = require("playwright-core"),
  fs = require("fs"),
  assert = require("assert"),
  towns = {
    0: ["[新北瑞芳] 五分山氣象雷達站 (雲海/銀河/琉璃光)", "新北市", "瑞芳區"],
    1: ["[台北北投] 大屯山助航站觀景台 (雲海/夕陽/琉璃光)", "台北市", "北投區"],
    11: ["[南投仁愛] 合歡山武嶺與主峰 (高山銀河/雲海)", "南投縣", "仁愛鄉"],
    12: ["[嘉義阿里山] 二延平步道隙頂 (茶園雲海/夕陽)", "嘉義縣", "阿里山鄉"],
    16: ["[花蓮玉里] 玉里客城鐵橋 (花東線水田倒影)", "花蓮縣", "玉里鎮"],
    17: ["[台東東河] 都蘭海廢之手 (太平洋銀河中心)", "台東縣", "東河鄉"],
  },
  ids = [0, 1, 11, 12, 16, 17],
  codes = ["071", "063", "023", "031", "043", "039"];
const spots = require("node:vm").runInNewContext(fs.readFileSync("js/data/spots.js","utf8")+";TAIWAN_SPOTS");
const uniquePoints = new Set(spots.map(({lat,lon})=>lat+"_"+lon));
assert.equal(uniquePoints.size,spots.length,"duplicate fixture coordinates");
const longWarning="山區濃霧與稜線水霧，請先確認現場能見度。"+ "long-warning-".repeat(24);
(async () => {
  await require("./target-hour.cjs")();
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
  try {
    const p = await b.newPage({ timezoneId: "Asia/Taipei" }),
      errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    const day = (n) => new Date(Date.now() + 28800000 + n * 86400000).toISOString().slice(0, 10);
    const hourly = {
      time: Array.from(
        { length: 168 },
        (_, i) => day(Math.floor(i / 24)) + "T" + String(i % 24).padStart(2, "0") + ":00",
      ),
    };
    const weatherFixture = {
      temperature_2m:15,relative_humidity_2m:60,dew_point_2m:8,precipitation_probability:10,
      cloud_cover:25,cloud_cover_low:10,cloud_cover_mid:10,cloud_cover_high:10,
      visibility:15000,wind_speed_10m:10,wind_direction_10m:270,weather_code:0,
      wind_gusts_10m:15,precipitation:0
    };
    for (const [k,value] of Object.entries(weatherFixture)) hourly[k] = Array(168).fill(value);
    const points = {
      0: { lat: 25.0805, lon: 121.7812 },
      1: { lat: 25.1764, lon: 121.5222 },
      11: { lat: 24.137, lon: 121.2758 },
      12: { lat: 23.4182, lon: 120.6698 },
      16: { lat: 23.3228, lon: 121.3155 },
      17: { lat: 22.8715, lon: 121.2278 },
    };
    const observationTime=new Date(Date.now()-61*60000+28800000).toISOString().slice(0,19)+"+08:00";
    const stations = ids.map((i) => ({
      StationName: towns[i][2],
      StationId: "FIX"+String(i).padStart(3,"0"),
      GeoInfo: {
        StationAltitude: 100,
        Coordinates: [
          { CoordinateName: "WGS84", StationLatitude: points[i].lat, StationLongitude: points[i].lon },
        ],
      },
      ObsTime: { DateTime: observationTime },
      WeatherElement: {
        AirTemperature: 20,
        RelativeHumidity: i===0?"80invalid":80,
        WindSpeed: 2,
        Now: { Precipitation: 0 },
      },
    }));
    let privateFixture=false;
    // Only the JMA feature PR or an explicitly opted-in run uses the live endpoint;
    // normal push/main regression remains deterministic and uses no real weather calls.
    const liveJmaCheck=process.env.JMA_LIVE_CHECK==="1"||process.env.GITHUB_HEAD_REF==="feat/jma-msm-on-demand";
    const cameraRequests=[],advancedWeatherRequests=[],jmaRequests=[];
    const cameraFixture=[[25.0805,121.7812,"https://camera-fixture.thb.gov.tw/good.png","測試可用影像"],[25.0806,121.7812,"https://camera-fixture.thb.gov.tw/fail.png","測試無法預覽"],
      ...Array.from({length:43},(_,i)=>[25.081+i*0.0001,121.7812,"https://camera-fixture.thb.gov.tw/later"+i+".png","候選"+i]),null];
    const privateRequests=[], privateDirectRequests=[];
    let tdxFixtureStatus=200,outlookFixtureStatus=200;
    const outlookBatchRequests=[],outlookSummaryRequests=[];
    await p.route("**/*", async (r) => {
      const u = new URL(r.request().url()),
        path = u.pathname;
      if (u.hostname === "test.invalid" && /^\/(js|css)\/[a-z0-9/-]+(?:\.[a-z0-9-]+)*\.(js|css)$/.test(path))
        return r.fulfill({ path: path.slice(1) });
      if(path==="/data/thb-cameras.json")return r.fulfill({json:cameraFixture});
      if(u.hostname==="camera-fixture.thb.gov.tw"){
        cameraRequests.push(path);
        if(path==="/good.png")return r.fulfill({contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=","base64")});
        return r.fulfill({status:503,body:"Unavailable"});
      }
      if (path === "/data/photo-outlook.json") {
        outlookSummaryRequests.push(path);
        if(outlookFixtureStatus!==200)return r.fulfill({status:outlookFixtureStatus,body:"Unavailable"});
        const samples = Object.fromEntries(spots.map(({lat,lon},i)=>{
          const normal={min:380,fire:68,sea:72,warning:""};
          const period=i===0?{...normal,fire:null,sea:null}:
            i===1?{...normal,fire:99,sea:99,warning:longWarning}:
            i===16?{...normal,fire:999,sea:999}:
            i===12?{...normal,sea:101}:
            i===17?{...normal,fire:0,sea:0}:normal;
          return [lat+"_"+lon,{elev:900,periods:Array(14).fill(period)}];
        }));
        return r.fulfill({json:{received:Date.now(),days:Array.from({length:7},(_,i)=>day(i)),points:samples}});
      }
      if(privateFixture && u.hostname === "test.invalid" && path.startsWith("/api/")) {
        privateRequests.push({path,search:u.search,method:r.request().method(),auth:r.request().headers().authorization});
        if(path==="/api/status")return r.fulfill({json:{version:1,cwa:"configured",ai:"configured",tdx:"incomplete"}});
        if(path.startsWith("/api/tdx/cctv/"))return r.fulfill({status:tdxFixtureStatus,json:[{CCTVID:path,PositionLat:25.12,PositionLon:121.4,VideoImageURL:"https://camera-fixture.thb.gov.tw/tdx.png"}]});
        if(path==="/api/brief") return r.fulfill({status:429,json:{code:"daily_quota"}});
        if(path==="/api/cwa/F-D0047-095") return r.fulfill({json:{success:"true",records:{Locations:[{Location:[{
          LocationName:"測試海岸沿海",Geocode:"65000010",Latitude:25.12,Longitude:121.4,
          WeatherElement:[{Time:[{DataTime:day(1)+"T06:00:00+08:00",ElementValue:[{WaveHeight:1.8,WavePeriod:9,WaveDirection:"東北",WindSpeed:0,WindDirection:"北"}]}]}]
        }]}]}}});
        if(path==="/api/cwa/F-A0021-001") return r.fulfill({json:{success:"true",records:{TideForecasts:{Location:[{
          LocationId:"01010101",LocationName:"測試海岸",Latitude:"25.12",Longitude:"121.40",
          TimePeriods:{Daily:[{Date:day(0),TideRange:"中",Time:[
            {DateTime:day(0)+"T06:14:00+08:00",Tide:"乾潮",TideHeights:{AboveLocalMSL:-10,AboveChartDatum:0,AboveTWVD:null}},
            {DateTime:day(0)+"T12:34:00+08:00",Tide:"滿潮",TideHeights:{AboveLocalMSL:120,AboveChartDatum:230,AboveTWVD:101}}
          ]}]}
        }]}}}});
      }
      if(privateFixture && (u.hostname==="opendata.cwa.gov.tw"||u.hostname.endsWith(".workers.dev")||u.hostname==="tdx.transportdata.tw")) {
        privateDirectRequests.push(u.hostname);return r.abort();
      }
      if (u.hostname === "test.invalid" && !path.startsWith("/api/"))
        return privateFixture ? r.fulfill({body:fs.readFileSync("index.html","utf8").replace("</head>",'<meta name="tw-private-mode" content="1"></head>'),contentType:"text/html"}) :
          r.fulfill({ path: "index.html", contentType: "text/html" });
      if (path.endsWith("leaflet.js") || path.endsWith("leaflet.css"))
        return r.fulfill({ path: require.resolve("leaflet/dist/" + path.split("/").pop()) });
      if (path.endsWith("towns-10t.json"))
        return r.fulfill({ path: require.resolve("taiwan-atlas/towns-10t.json") });
      if (path.includes("O-A")) return r.fulfill({ json: { records: { Station: stations } } });
      if (path.includes("F-D0047")) {
        const i = ids[codes.indexOf(path.slice(-3))];
        if (i == null) return r.abort();
        const [_, county, town] = towns[i];
        const WeatherElement = Object.entries({
          平均溫度: { Temperature: "18" },
          平均相對濕度: { RelativeHumidity: 80 },
          "12小時降雨機率": { ProbabilityOfPrecipitation: "0" },
          天氣現象: { Weather: "晴" },
        }).map(([ElementName, v]) => ({
          ElementName,
          Time: Array.from({ length: 16 }, (_, j) => ({
            StartTime: day(Math.floor(j / 2) - 1) + (j % 2 ? "T18" : "T06") + ":00:00+08:00",
            EndTime: day(Math.floor((j + 1) / 2) - 1) + (j % 2 ? "T06" : "T18") + ":00:00+08:00",
            ElementValue: [v],
          })),
        }));
        return r.fulfill({
          json: {
            records: {
              Locations: [
                { LocationsName: county, Location: [{ LocationName: town, WeatherElement }] },
              ],
            },
          },
        });
      }
      if(path.endsWith("/forecast")&&u.searchParams.get("hourly")?.includes("wind_speed_100m")){
        advancedWeatherRequests.push(u);
        const time=hourly.time,values={wind_speed_100m:0,wind_direction_100m:270,pressure_msl:1013,cape:0,total_column_integrated_water_vapour:32,shortwave_radiation:250};
        return r.fulfill({json:{latitude:+u.searchParams.get("latitude"),longitude:+u.searchParams.get("longitude"),utc_offset_seconds:28800,hourly:{time,...Object.fromEntries(Object.entries(values).map(([k,v])=>[k,time.map(()=>v)]))},hourly_units:{wind_speed_100m:"km/h",wind_direction_100m:"°",pressure_msl:"hPa",cape:"J/kg",total_column_integrated_water_vapour:"kg/m²",shortwave_radiation:"W/m²"}}});
      }
      if(path==="/v1/jma"){
        jmaRequests.push(u);
        if(liveJmaCheck)return r.continue(); // real Chromium cross-origin fetch, not APIRequestContext
        const time=hourly.time.slice(0,72);
        return r.fulfill({json:{latitude:+u.searchParams.get("latitude"),longitude:+u.searchParams.get("longitude"),utc_offset_seconds:28800,hourly_units:{temperature_2m:"°C",relative_humidity_2m:"%",precipitation:"mm",cloud_cover:"%",cloud_cover_low:"%",cloud_cover_mid:"%",cloud_cover_high:"%",wind_speed_10m:"km/h",wind_direction_10m:"°"},hourly:{time,...Object.fromEntries(u.searchParams.get("hourly").split(",").map(k=>[k,time.map(()=>weatherFixture[k])]))}}});
      }
      if (path.endsWith("/forecast")) {
        if(u.searchParams.get("hourly") === "temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,wind_speed_10m,wind_direction_10m")outlookBatchRequests.push(u);
        let a = u.searchParams
          .get("latitude")
          .split(",")
          .map((v, i) => ({
            latitude: +v,
            longitude: +u.searchParams.get("longitude").split(",")[i],
            utc_offset_seconds:28800,
            hourly_units:{temperature_2m:"°C",relative_humidity_2m:"%",dew_point_2m:"°C",precipitation_probability:"%",cloud_cover:"%",cloud_cover_low:"%",cloud_cover_mid:"%",cloud_cover_high:"%",visibility:"m",wind_speed_10m:"km/h",wind_direction_10m:"°",weather_code:"wmo code",wind_gusts_10m:"km/h",precipitation:"mm"},
            hourly,
          }));
        return r.fulfill({ json: a.length === 1 ? a[0] : a });
      }
      return r.abort();
    });
    await p.goto("https://test.invalid/");
    await p.waitForFunction(()=>document.querySelector("#readingNow .readHero")?.textContent.includes("月升"));
    const moonEvents=await p.evaluate(()=>{
      const rs=ensureDailyAstroCache(planner.date).moonRS;
      const text=document.querySelector("#readingNow .readHero").textContent;
      return {rise:text.includes("月升 "+(rs.rise?.time||"未找到")),
        set:text.includes("月落 "+(rs.set?.time||"未找到"))};
    });
    assert.deepEqual(moonEvents,{rise:true,set:true},"daily moon events must match selected date");
    // A visible release label is shared by both header and settings (including mobile).
    const displayedVersion=await p.locator("#appVersion").textContent();
    assert.match(displayedVersion,/^v\d+\.\d+\.\d+(?:-beta\.\d+)? · (測試版|正式版)$/);
    assert.equal(await p.locator("#settingsAppVersion").textContent(),displayedVersion);
    assert.equal(await p.locator("#appVersion").isVisible(),true);
    await p.evaluate(()=>{
      const day="2026-12-25",time=Array.from({length:25},(_,h)=>h===24?"2026-12-26T00:00":day+"T"+String(h).padStart(2,"0")+":00");
      const precipitation=Array(25).fill(0);precipitation[7]=0.3;precipitation[8]=0.2;precipitation[12]=0.1;
      const forecast={time,precipitation,precipitation_probability:Array(25).fill(15),temperature_2m:Array(25).fill(15)};
      const brief=dayBrief(forecast,day);
      if(brief.rainTiming!=="約 06:00–08:00、11:00–12:00")throw Error("hourly rain periods or stop time are incorrect: "+brief.rainTiming);
      forecast.precipitation[14]=null;
      const partial=dayBrief(forecast,day);
      if(!partial.rainTiming.includes("部分時段已知")||!partial.rainTiming.includes("其餘缺資料"))throw Error("missing hourly rain must remain unknown");
      forecast.precipitation=Array(25).fill(0);
      if(dayBrief(forecast,day).rainTiming!=="未預報達 0.1 mm/h")throw Error("zero precipitation forecast label");
      forecast.precipitation[0]=5;forecast.precipitation[24]=10;forecast.precipitation_probability[24]=90;
      const midnight=dayBrief(forecast,day);
      if(midnight.sum!=="10.0 mm"||midnight.pop!=="90%"||midnight.peak!=="最高值 隔日 00:00"||midnight.rainTiming!=="約 23:00–12-26 00:00")throw Error("midnight rain assigned to wrong calendar day");
      forecast.time.pop();
      if(dayBrief(forecast,day).sum!=="—"||dayBrief(forecast,day).pop!=="—")throw Error("partial last day must not display full daily quantities");
    });
    console.log("PASS: hourly forecast rain amounts, approximate rain periods and missing-data handling");
    if(errors.length)throw Error("page errors before CWA summary: "+errors.join(" | "));
    await p.waitForSelector("#cwaObservationSummary", { timeout: 5000 });
    assert.deepEqual(errors, []);
    await p.evaluate(() => {
      if (!document.body.innerText.includes("尚未設定")) throw Error("missing key");
      openSettingsModal();
      const originalSetItem = Storage.prototype.setItem;
      const originalRefresh = refreshCwaObservations;
      const originalTownUpdate = updateTownNow;
      try {
        Object.defineProperty(Storage.prototype, "setItem", {
          configurable: true,
          writable: true,
          value(key, value) {
            if (key === STORAGE_KEY_CWA_API) throw new DOMException("storage denied", "QuotaExceededError");
            return originalSetItem.call(this, key, value);
          }
        });
        refreshCwaObservations = async () => {};
        updateTownNow = () => {};
        rd("cwaKeyInput").value = "CWA-storage-failure-fixture";
        saveCwaKey();
        if (!cwaApiKey || !rd("toastBox").textContent.includes("未能儲存")) throw Error("CWA storage failure reported as saved");
        if (rd("settingsModal").style.display !== "flex") throw Error("CWA settings closed after storage failure");
      } finally {
        Object.defineProperty(Storage.prototype, "setItem", {configurable:true,writable:true,value:originalSetItem});
        refreshCwaObservations = originalRefresh;
        updateTownNow = originalTownUpdate;
      }
      console.log("PASS: CWA storage failure is explicit and remains session-only");
      cwaApiKey = "fixture";
      return refreshCwaObservations(true);
    });
    assert.equal(await p.evaluate(()=>cwaStationsCache.length),ids.length,"duplicate CWA stations");
    assert.ok(await p.evaluate(()=>cwaStationsCache.every(st=>st._dataset==="O-A0003-001")),"equal-time source preference");
    assert.equal(await p.evaluate(()=>cwaStationsCache.find(st=>st.StationId==="FIX000").WeatherElement.RelativeHumidity),null);
    assert.match(await p.innerText("#cwaObservationSummary"),/觀測過期/);
    await p.evaluate(()=>{
      // Synthetic weekly CWA bulletin with its observed shortened first validity slot.
      const spot=planner.spot,key=compareSpotKey(spot),id="F-D0047-071",oldDistrict=districts.get(key),oldWeek=weeks.get(id);
      const date="2026-12-26",next="2026-12-27",a=date+"T12:00:00+08:00",b=date+"T18:00:00+08:00",end=next+"T06:00:00+08:00";
      const time=(StartTime,EndTime,ProbabilityOfPrecipitation)=>({StartTime,EndTime,ElementValue:[{ProbabilityOfPrecipitation}]});
      try{
        districts.set(key,{id,county:"測試縣市",town:"測試區"});
        weeks.set(id,{received:Date.now(),expires:Date.now()+60000,list:[{county:"測試縣市",locationName:"測試區",
          WeatherElement:[{ElementName:"12小時降雨機率",Time:[time(a,b,"81"),time(b,end,"31")]}]}]});
        renderCwaTownCache(date,"15:00");
        const text=()=>rd("townWeekNow").innerText;
        if(!text().includes("12 小時降雨機率 81%")||!text().includes("CWA 資料有效時段 6 小時")||!/2026\/12\/26\s+12:00:00/.test(text()))throw Error("CWA first shortened PoP slot missing from rendered card");
        renderCwaTownCache(date,"18:00");
        if(!text().includes("12 小時降雨機率 31%")||text().includes("12 小時降雨機率 81%"))throw Error("CWA half-open PoP boundary");
      }finally{
        if(oldDistrict)districts.set(key,oldDistrict);else districts.delete(key);
        if(oldWeek)weeks.set(id,oldWeek);else weeks.delete(id);
        renderCwaTownCache();
      }
    });
    console.log("PASS: CWA first 6-hour validity slot and exact 18:00 boundary in rendered source card");
    await p.evaluate(async()=>{
      const originalLoad=loadCwaWeekForecast,originalWeather=fetchWeatherForecast,oldFlight=lastManualCwaWeatherFlight;
      const calls=[],weatherFlight=Promise.resolve();
      try{
        loadCwaWeekForecast=async(spot,signal,force)=>{calls.push(force);throw Error("HTTP 503")};
        fetchWeatherForecast=()=>weatherFlight;
        const a=forceReloadWeather(),b=forceReloadWeather();
        await Promise.all([a,b]);
        if(a!==b||calls.length!==1||calls[0]!==true)throw Error("manual CWA refresh did not bypass cache once");
      }finally{
        loadCwaWeekForecast=originalLoad;fetchWeatherForecast=originalWeather;
        lastManualCwaWeatherFlight=oldFlight;spotWeekErrors.delete(compareSpotKey(planner.spot));
        renderCwaTownCache();
      }
    });
    console.log("PASS: manual refresh triggers CWA independently and de-duplicates double taps");
    await p.evaluate(()=>{
      const now=Date.parse("2026-06-01T00:00:00+08:00"),date="2026-06-01",rs={rise:{min:375},set:{min:1050}},time=["2026-06-01T05:00","2026-06-01T06:00","2026-06-01T07:00","2026-06-01T17:00","2026-06-01T18:00"];
      const w={_received:now,time,precipitation_probability:[0,0,90,0,0],cloud_cover_low:[0,0,0,20,20],temperature_2m:[20,20,20,20,20],dew_point_2m:[10,10,10,10,10],relative_humidity_2m:[60,60,60,60,60]};
      const first=lightBrief(w,date,rs,now);
      if(!first.includes("優先考慮夕光")||!first.includes("雲雨風險"))throw Error("Twilight ignored neighbouring forecast hour");
      w.relative_humidity_2m[4]=null;
      const missing=lightBrief(w,date,rs,now);
      if(missing.includes("優先考慮")||!missing.includes("缺資料"))throw Error("Twilight recommended incomplete window");
      if(!rd("homeLight").textContent.includes("前後整點"))throw Error("Twilight method missing from displayed card");
    });
    console.log("PASS: complete twilight-window forecast coverage and fog-aware recommendation");

    await p.evaluate(async()=>{
      const original=loadStationReports, initial=cwaStationsCache, received=cwaLastFetchTime;
      const status=()=>rd("cwaStatusLabel").textContent;
      const summary=()=>rd("cwaObservationSummary").textContent;
      let calls=0,release;
      try{
        loadStationReports=()=>{calls++;return new Promise(resolve=>{release=resolve})};
        const a=refreshCwaObservations(true),b=refreshCwaObservations(true);
        if(a!==b||calls!==1||!rd("cwaRefresh").disabled)throw Error("CWA duplicate refresh");
        release([{status:"rejected",reason:Error("HTTP 503")},{status:"rejected",reason:Error("HTTP 503")}]);
        await a;
        if(cwaStationsCache!==initial||cwaLastFetchTime!==received||!status().includes("更新失敗")||!summary().includes("上次成功資料")||rd("cwaRefresh").disabled)throw Error("CWA failed refresh lost cached observation");
        isBrowserOnline=false;
        await refreshCwaObservations(true);
        if(calls!==1||!status().includes("離線")||!rd("cwaRefresh").disabled)throw Error("CWA offline attempted refresh");
        let refused=false;try{await requestCwa("O-A0001-001",new AbortController())}catch(e){refused=e.message.includes("離線")}
        if(!refused)throw Error("CWA dataset offline guard");
        cwaLastFetchTime=Date.now()-301000;refreshReadingTime();
        if(!summary().includes("快取過期")||!status().includes("快取過期")||calls!==1)throw Error("CWA stale cache not labelled in both views without request");
        isBrowserOnline=true;
        loadStationReports=async()=>[{status:"fulfilled",value:[{}]},{status:"fulfilled",value:initial}];
        // Use original normalized station shape/valid WGS84 coordinates, so the other source succeeds.
        await refreshCwaObservations(true);
        if(!cwaStationsCache?.length||!status().includes("部分測站資料暫缺")||!status().includes("O-A0001-001")||stationRefreshFailed)throw Error("CWA partial report diagnostics");
      }finally{
        isBrowserOnline=true;loadStationReports=original;
        await refreshCwaObservations(true);
      }
    });
    console.log("PASS: CWA duplicate refresh, offline guard, retained stale cache and partial source diagnostics");
    await p.waitForFunction(()=>currentWxData&&freshForecast(currentWxData));
    await p.evaluate(() => {
      const saved = {
        lat: targetLat, lon: targetLon, elev: targetElev, hasTarget,
        metrics: targetGeoMetrics, name: aimName, az: rd("camAzSlider").value,
        center: map.getCenter(), zoom: map.getZoom(),
      };
      try {
        const spot = planner.spot;
        [targetLat, targetLon] = projectDestination(spot.lat, spot.lon, 315, 2);
        targetElev = spot.elev;
        hasTarget = true;
        targetGeoMetrics = computeGeodesicMetrics(spot.lat, spot.lon, spot.elev, targetLat, targetLon, targetElev);
        viewAim();
        if (Number(rd("camAzSlider").value) !== Math.round(targetGeoMetrics.az) % 360)
          throw Error("view target did not point camera and FOV at the target");
      } finally {
        targetLat = saved.lat; targetLon = saved.lon; targetElev = saved.elev;
        hasTarget = saved.hasTarget; targetGeoMetrics = saved.metrics; aimName = saved.name;
        rd("camAzSlider").value = saved.az;
        map.setView(saved.center, saved.zoom, { animate: false });
        updateAll(true);
      }
    });
    console.log("PASS: viewing a target aligns the camera and FOV bearing");
    await p.evaluate(()=>{
      const original=loadCwaWeekForecast,w=currentWxData,received=w._received;
      let calls=0;
      try{
        loadCwaWeekForecast=async()=>{calls++;throw Error("timer must not request CWA")};
        w._received=Date.now()-1800001;
        refreshReadingTime();
        if(!rd("dataModeBanner").textContent.includes("過期"))throw Error("expired weather banner after resume");
        if(calls||!rd("compactForecastState").textContent.includes("資料過期"))throw Error("timer fetched town forecast when point forecast expired");
        if(rd("townWeekNow").textContent.includes("載入中"))throw Error("cache-only town view incorrectly loading");
      }finally{loadCwaWeekForecast=original;w._received=received;renderHourlyWeather()}
    });
    console.log("PASS: minute tick updates both CWA views and expired forecast without API traffic");
    assert.equal(jmaRequests.length,0,"JMA must be manual");
    await p.evaluate(async()=>{
      const original=getTerrainHorizonForAz,originalFetch=safeOpenMeteoFetch;
      const {lat,lon,elev}=planner.spot,day=planner.date;
      const when=new Date(Date.parse(day+"T00:00:00+08:00")+planner.minutes*60000);
      const az=Number(rd("camAzSlider").value);
      const key="100km1_"+lat.toFixed(3)+"_"+lon.toFixed(3)+"_91",saved=demCache.get(key);
      try{
        let rejectOld,finish;
        const old=new Promise((_,reject)=>rejectOld=reject);
        getTerrainHorizonForAz=()=>old;
        const prior=updateDirectionalDemAnalytics(lat,lon,elev,when,day,{az:10},{az:20});
        demCache.delete(key);
        safeOpenMeteoFetch=()=>new Promise(resolve=>finish=resolve);
        rd("ridgeAngleText").textContent="old";
        const pending=computeTerrainHorizon(lat,lon,elev,91);
        if(rd("ridgeAngleText").textContent!=="—"||rd("demProfileSvg").childElementCount)throw Error("old terrain while awaiting new profile");
        rd("effectiveSunText").textContent="new";
        rejectOld(Error("obsolete direction"));await prior;
        if(rd("effectiveSunText").textContent!=="new")throw Error("obsolete terrain error overwrote new selection");
        finish({});await pending;
      }finally{
        getTerrainHorizonForAz=original;safeOpenMeteoFetch=originalFetch;
        if(saved)demCache.set(key,saved);
        await computeTerrainHorizon(lat,lon,elev,az);
      }
    });
    const viewport=p.viewportSize();
    await p.setViewportSize({width:390,height:844});
    await p.evaluate(()=>openSettingsModal());
    assert.equal(await p.locator("#settingsAppVersion").isVisible(),true);
    assert.equal(await p.locator("#settingsAppVersion").textContent(),displayedVersion);
    await p.evaluate(()=>closeModal("settingsModal"));
    await p.evaluate(()=>{
      if(!jmaDomain(planner.spot.lat,planner.spot.lon))throw Error("JMA fixture outside domain");
      renderCwaTownCache();
      const panel=rd("jmaForecastPanel");
      if(!panel||!panel.textContent.includes("尚未查詢"))throw Error("missing JMA comparison card");
      panel.querySelector("button").click();
    });
    await p.waitForFunction(()=>!jmaCompareFlight);
    const jmaPanelText=await p.locator("#jmaForecastPanel").textContent();
    assert.match(jmaPanelText,/取得 /, "JMA browser request did not return usable data: "+jmaPanelText);
    assert.match(await p.locator("#jmaForecastPanel").textContent(),/降雨機率 —/);
    assert.equal(jmaRequests.length,1);
    assert.equal(jmaRequests[0].searchParams.get("models"),"jma_msm");
    await p.evaluate(async()=>{
      const box=rd("townWeekNow"),panel=rd("jmaForecastPanel");
      if(box.clientWidth&&box.scrollWidth>box.clientWidth+2)throw Error("JMA comparison overflows mobile card");
      if(!panel.querySelector("button").disabled)throw Error("JMA fresh cache is not disabled");
      const original=planner.spot;
      try{
        planner.selectSpot(22,120.74,0,"恆春");
        if(planner.spot.lat!==22||planner.spot.lon!==120.74)throw Error("Hengchun fixture not selected");
        renderCwaTownCache();
        if(!rd("jmaForecastPanel").textContent.includes("範圍外")||rd("jmaForecastPanel").querySelector("button"))throw Error("Hengchun must not use another model");
        await loadJmaComparison();
      }finally{planner.selectSpot(original.lat,original.lon,original.elev,original.label);renderCwaTownCache()}
    });
    assert.equal(jmaRequests.length,1,"unsupported point or repaint issued JMA request");
    // Use controlled delayed responses, including an abort-insensitive transport,
    // to exercise the actual shared planner selection path without extra API traffic.
    await p.evaluate(async()=>{
      const original=planner.spot,originalFetch=safeJmaFetch,online=isBrowserOnline;
      const originalKey=weatherPointKey(original.lat,original.lon),originalCache=jmaCompareCache.get(originalKey);
      const a={lat:25.115,lon:121.615},b={lat:25.125,lon:121.625};
      const aKey=weatherPointKey(a.lat,a.lon),bKey=weatherPointKey(b.lat,b.lon),calls=[];
      try{
        safeJmaFetch=(_url,_timeout,signal)=>new Promise((resolve,reject)=>calls.push({signal,resolve,reject}));
        planner.selectSpot(a.lat,a.lon,100,"測試機位 A");
        const first=loadJmaComparison(),taskA=jmaCompareFlight;
        if(calls.length!==1||!taskA||taskA.key!==aKey)throw Error("JMA A did not start");
        planner.selectSpot(a.lat,a.lon,200,"更新同機位海拔");
        if(jmaCompareFlight!==taskA||calls[0].signal.aborted)throw Error("same coordinates cancelled JMA");
        planner.selectSpot(b.lat,b.lon,100,"測試機位 B");
        renderCwaTownCache();
        if(!calls[0].signal.aborted||jmaCompareFlight!==null||calls.length!==1)throw Error("switch alone did not cancel JMA immediately");
        if(rd("jmaForecastPanel").textContent.includes("載入中")||!rd("jmaForecastPanel").textContent.includes("尚未查詢"))throw Error("old JMA loading state at B");
        const second=loadJmaComparison(),taskB=jmaCompareFlight;
        if(calls.length!==2||!taskB||taskB.key!==bKey)throw Error("explicit JMA B did not start");
        calls[0].resolve({}); // deliberately arrives after cancellation
        await first;
        if(jmaCompareFlight!==taskB||jmaCompareCache.has(aKey)||jmaCompareErrors.has(aKey))throw Error("late JMA A altered active request or cache");
        planner.selectSpot(original.lat,original.lon,original.elev,original.label);
        if(!calls[1].signal.aborted||jmaCompareFlight!==null)throw Error("JMA B not cancelled on return");
        calls[1].reject(Error("cancelled transp…10544 tokens truncated… if (planner.clock !== "00:00" || planner.date !== "2027-01-01") throw Error("midnight");
      planner.now();
      const before = planner.spot;
      const retry = retryDeadline(new Response(null, { headers: { "Retry-After": "120" } }));
      if (retry - Date.now() < 119000) throw Error("Retry-After");
      if (!Object.isFrozen(before) || !TAIWAN_SPOTS.length || new Set(TAIWAN_SPOTS.map(s=>s.lat+"_"+s.lon)).size!==TAIWAN_SPOTS.length) throw Error("spots");
      lastSaveModalCandidates = [{ lat: 24, lon: 120, title: "fixture", elev: 100 }];
      await selectSaveModalCandidate(0);
      if (planner.spot !== before || saveDraft.lat !== 24) throw Error("draft");
      const tiny = {
        WeatherElement: [
          { Time: [{ StartTime: "2026-12-18T23:00:00+08:00", EndTime: "2026-12-19T06:00:00+08:00" }] },
        ],
      };
      if (
        !getCwaPeriod(tiny, TAIWAN_SPOTS[0], "2026-12-18", 1381) ||
        getCwaPeriod(tiny, TAIWAN_SPOTS[0], "2026-12-19", 360)
      )
        throw Error("interval");
      const orig = window.fetch,
        timer = window.setTimeout;
      for (const [mode, msg] of [
        [401, "授權"],
        [500, "500"],
        ["parse", "解析"],
        ["network", "網路"],
        ["missing", "暫無資料"],
        ["timeout", "逾時"],
        [429, "限流"],
      ]) {
        cwaFailures.clear();
        window.fetch = async (url, { signal }) => {
          if (mode === "timeout")
            return new Promise((_, reject) => signal.addEventListener("abort", () => reject(Error())));
          if (mode === "network") throw TypeError();
          return new Response(mode === "parse" ? "!" : JSON.stringify({ records: { Station: [] } }), {
            status: typeof mode === "number" ? mode : 200,
          });
        };
        window.setTimeout = (fn, n) => timer(fn, n === 15000 ? 10 : n);
        let m = "";
        try {
          await fetchCwaDataset("O-A0001-001");
        } catch (e) {
          m = e.message;
        }
        if (!m.includes(msg)) throw Error(mode + " " + m);
      }
      if (!cwaRetryAt || Date.now() >= cwaRetryAt) throw Error("retry");
      window.fetch = orig;
      window.setTimeout = timer;
    });
    // Weak network: old data cannot leak back into detailed hourly/week cards,
    // manual refresh offline preserves other caches, and actual network events
    // update the UI without initiating a fresh request.
    await p.evaluate(async()=>{
      const origFetch=window.fetch,originalData=currentWxData,originalOnline=isBrowserOnline;
      const key=weatherPointKey(planner.spot.lat,planner.spot.lon);
      const date=planner.date,clock=planner.clock.slice(0,2)+":00";
      const probe={_source:"Open-Meteo",_received:Date.now(),time:[date+"T"+clock],temperature_2m:[42.7],wind_speed_10m:[20],wind_direction_10m:[100],cloud_cover_low:[77],relative_humidity_2m:[87],precipitation_probability:[67]};
      const keepKey=weatherPointKey(22.34567,120.34567);
      let calls=0;
      try{
        wxCache.set(key,probe);wxCache.set(keepKey,probe);currentWxData=probe;
        showReading();
        if(!rd("readingNow").textContent.includes("42.7°C"))throw Error("fixture detailed data");
        Object.defineProperty(navigator,"onLine",{configurable:true,value:false});
        window.fetch=async(url,options)=>{if(/open-meteo|api\.met\.no/.test(String(url))){calls++;throw Error("unexpected fetch")}return origFetch(url,options)};
        window.dispatchEvent(new Event("offline"));
        if(isBrowserOnline||!rd("compactForecastState").textContent.includes("離線"))throw Error("offline event");
        forceReloadWeather();
        if(!wxCache.has(key)||!wxCache.has(keepKey)||currentWxData!==probe)throw Error("offline refresh cleared valid data");
        if(await fetchHourlyWithFallback(planner.spot.lat,planner.spot.lon)!==probe)throw Error("offline cache");
        let failed=false;
        try{await fetchHourlyWithFallback(21.23456,119.12345)}catch(e){failed=e.message.includes("離線")}
        if(!failed||calls)throw Error("offline network attempt");
        probe._received=Date.now()-31*60000;
        renderHourlyWeather();
        if(!rd("mapWindStatus").textContent.includes("過期")||rd("readingNow").textContent.includes("42.7°C")||rd("readingNow").textContent.includes("77%")||rd("hourRows").textContent.includes("67%")||!rd("readingNow").textContent.includes("預報資料過期")||rd("compactLow").textContent!=="—")throw Error("stale detailed data");
        Object.defineProperty(navigator,"onLine",{configurable:true,value:true});
        window.dispatchEvent(new Event("online"));
        if(!isBrowserOnline||rd("compactForecastState").textContent.includes("離線")||calls)throw Error("online event");
      }finally{
        delete navigator.onLine;window.fetch=origFetch;isBrowserOnline=originalOnline;
        wxCache.delete(key);wxCache.delete(keepKey);currentWxData=originalData;
        if(originalData&&freshForecast(originalData))wxCache.set(key,originalData);
        renderHourlyWeather();
      }
    });
    assert.deepEqual(errors, []);
    await p.evaluate(async()=>{
      // A primary-model outage preserves a valid same-point IFS snapshot,\n      // rather than replacing it with a reduced backup; double clicks share one flight.
      if(activeWeatherRequest)await activeWeatherRequest.promise;
      const original=currentWxData,origFetch=window.fetch,previousCooldown=openMeteoCooldownUntil;
      const spot=planner.spot,key=weatherPointKey(spot.lat,spot.lon);
      const time=planner.date+"T"+planner.clock.slice(0,2)+":00";
      const prior={_source:"Open-Meteo",_received:Date.now(),time:[time],temperature_2m:[24.7],cloud_cover_low:[32]};
      wxCache.set(key,prior);currentWxData=prior;let calls=0,metCalls=0;
      try{
        openMeteoCooldownUntil=0;
        window.fetch=async(url,options)=>{
          if(/open-meteo|api\.met\.no/.test(String(url))){
            calls++;
            if(String(url).includes("api.met.no"))metCalls++;
            return new Response(null,{status:503});
          }
          return origFetch(url,options);
        };
        const f=forceReloadWeather(),g=forceReloadWeather();
        if(f!==g||!activeWeatherRequest)throw Error("duplicate weather refresh");
        if(wxCache.get(key)!==prior)throw Error("refresh discarded valid snapshot");
        await Promise.all([f,g]);
        if(currentWxData!==prior||wxCache.get(key)!==prior||!lastWxErrorMsg||calls!==2||metCalls!==0)throw Error("failed refresh lost IFS data or multiplied requests");
        if(!rd("compactForecastState").textContent.includes("更新未完整成功")||!rd("compactForecastState").textContent.includes("保留有效資料")||!rd("dataModeBanner").textContent.includes("保留有效機位資料"))throw Error("failure feedback");
      }finally{
        window.fetch=origFetch;openMeteoCooldownUntil=previousCooldown;
        wxCache.delete(key);currentWxData=original;lastWxErrorMsg="";
        if(original&&freshForecast(original))wxCache.set(key,original);
        renderHourlyWeather();
      }
    });
    assert.deepEqual(errors,[]);
    console.log("PASS: refresh retains same-point cache and joins duplicate requests");
    // Future-hour gap: reproduce a sparse same-point cache on the reader,
    // then select the date and wait for the targeted IFS recovery.
    await p.evaluate(async()=>{
      if(activeWeatherRequest)await activeWeatherRequest.promise;
      const original=currentWxData,oldDate=planner.date,oldMinutes=planner.minutes;
      const spot=planner.spot,key=weatherPointKey(spot.lat,spot.lon),oldCache=wxCache.get(key);
      const origFetch=window.fetch,previousCooldown=openMeteoCooldownUntil;
      const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
      const future=new Date(Date.parse(today+"T00:00Z")+3*86400000).toISOString().slice(0,10);
      const target=future+"T17:00",first=today+"T12:00";
      const prior={_source:"MET Norway",_received:Date.now(),time:[first],temperature_2m:[21]};
      let calls=0;
      try{
        openMeteoCooldownUntil=0;missingHourAttempts.delete(key);
        wxCache.set(key,prior);currentWxData=prior;planner.selectTime(future,17*60+40);
        renderHourlyWeather();
        if(!rd("dataModeBanner").textContent.includes("MET Norway · 該時段缺資料"))throw Error("banner reports missing hour as ready");
        if(!rd("readingNow").textContent.includes("MET Norway · 該時段缺資料")||!rd("readingNow").textContent.includes("手動更新機位預報")||rd("readingNow").textContent.includes("21°C"))throw Error("sparse hour status");
        window.fetch=async(url,options)=>{
          const u=new URL(String(url));
          if(u.hostname==="api.open-meteo.com"&&u.pathname==="/v1/forecast"&&u.searchParams.get("latitude")===spot.lat.toFixed(3)&&u.searchParams.get("longitude")===spot.lon.toFixed(3)){
            calls++;
            return new Response(JSON.stringify({latitude:spot.lat,longitude:spot.lon,utc_offset_seconds:28800,hourly:{time:[first,target],temperature_2m:[21,17.5]},hourly_units:{temperature_2m:"°C"}}));
          }
          return origFetch(url,options);
        };
        chooseDay(future);
        if(activeWeatherRequest)await activeWeatherRequest.promise;
        if(!rd("dataModeBanner").textContent.includes("Open-Meteo · ECMWF IFS")||rd("dataModeBanner").textContent.includes("缺資料"))throw Error("banner did not recover with IFS");
        if(calls!==1||!rd("readingNow").textContent.includes("17.5°C")||!rd("readingNow").textContent.includes("Open-Meteo · ECMWF IFS"))throw Error("future hour did not recover");
        chooseDay(future);
        if(activeWeatherRequest)await activeWeatherRequest.promise;
        if(calls!==1)throw Error("repeated date fetched complete cache");
      }finally{
        window.fetch=origFetch;openMeteoCooldownUntil=previousCooldown;missingHourAttempts.delete(key);
        wxCache.delete(key);if(oldCache)wxCache.set(key,oldCache);
        planner.selectTime(oldDate,oldMinutes);currentWxData=original;renderHourlyWeather();
      }
    });
    assert.deepEqual(errors,[]);
    console.log("PASS: future date recovers exact missing hour and shows forecast source");

    await p.evaluate(()=>{
      const old=customSpots,raw=localStorage.getItem(STORAGE_KEY_CUSTOM_SPOTS),selection=rd("spotSelect").value;
      const select=selectSpotFromDropdown,set=Storage.prototype.setItem;
      try{
        selectSpotFromDropdown=()=>{};
        openSaveSpotModal();
        if(document.activeElement!==rd("saveSpotNameInput"))throw Error("name input not focused");
        rd("saveSpotNameInput").value="阿里山觀星測試";
        Storage.prototype.setItem=function(k,v){if(k===STORAGE_KEY_CUSTOM_SPOTS)throw Error("quota");return set.call(this,k,v)};
        confirmSaveCustomSpot();
        if(rd("saveSpotError").hidden||rd("saveSpotNameInput").value!=="阿里山觀星測試")throw Error("save error must preserve name");
        Storage.prototype.setItem=set;
        confirmSaveCustomSpot();
        if(JSON.parse(localStorage.getItem(STORAGE_KEY_CUSTOM_SPOTS))[0].name!=="阿里山觀星測試")throw Error("custom name not persisted");
        if(restoreCustomSpotList(localStorage.getItem(STORAGE_KEY_CUSTOM_SPOTS)).spots[0].name!=="阿里山觀星測試")throw Error("custom name not restored");
      }finally{
        Storage.prototype.setItem=set;selectSpotFromDropdown=select;closeModal("saveModal");customSpots=old;
        if(raw===null)localStorage.removeItem(STORAGE_KEY_CUSTOM_SPOTS);else localStorage.setItem(STORAGE_KEY_CUSTOM_SPOTS,raw);
        rebuildSpotSelect(selection);
      }
    });
    console.log("PASS: named custom spot save, failure feedback and restore");
    await p.evaluate(async()=>{
      const old=customSpots,oldRaw=localStorage.getItem(STORAGE_KEY_CUSTOM_SPOTS),oldSelection=rd("spotSelect").value;
      const a={name:"測試原收藏",lat:25,lon:121,elev:0,az:0,focal:"24"},b={name:"<img src=x>測試新收藏",lat:25.1,lon:121.1,elev:null,az:90,focal:"70"};
      const file=rows=>({target:{files:[new File([JSON.stringify(rows)],"spots.json",{type:"application/json"})],value:""}});
      try{
        commitCustomSpots([a]);rebuildSpotSelect("custom:0");openSettingsModal();
        await handleImportSpotsJson(file([a,{...b,lat:"invalid"}]));
        if(!rd("spotImportStatus").textContent.includes("匯入失敗")||customSpots.length!==1||!rd("spotImportConfirm").disabled)throw Error("invalid spot import");
        await handleImportSpotsJson(file([a,b,b]));
        if(customSpots.length!==1||rd("spotImportConfirm").disabled||!rd("spotImportStatus").textContent.includes("新增 1 筆、略過 2 筆"))throw Error("preview spot import");
        confirmSpotImport();
        if(customSpots.length!==2||customSpots[0].name!==a.name||customSpots[1].elev!==null||rd("spotSelect").querySelector("img"))throw Error("safe merged spot");
        const persisted=localStorage.getItem(STORAGE_KEY_CUSTOM_SPOTS);
        const oldSet=Storage.prototype.setItem;
        await handleImportSpotsJson(file([{...b,name:"另一機位"}]));
        Storage.prototype.setItem=function(key,value){if(key===STORAGE_KEY_CUSTOM_SPOTS)throw Error("quota");return oldSet.call(this,key,value)};
        try{confirmSpotImport()}finally{Storage.prototype.setItem=oldSet}
        if(customSpots.length!==2||localStorage.getItem(STORAGE_KEY_CUSTOM_SPOTS)!==persisted||!rd("spotImportStatus").textContent.includes("儲存失敗"))throw Error("spot storage failure");
        cancelSpotImport();
      }finally{
        closeModal("settingsModal");customSpots=old;
        if(oldRaw===null)localStorage.removeItem(STORAGE_KEY_CUSTOM_SPOTS);else localStorage.setItem(STORAGE_KEY_CUSTOM_SPOTS,oldRaw);
        rebuildSpotSelect(oldSelection);
      }
    });
    assert.deepEqual(errors,[]);
    console.log("PASS: custom spot file validation, preview, safe merge and local storage failure");
    console.log("PASS: browser workflow, diverse and degraded data, three viewport sizes and weak network");
    // CCTV discovery only loads catalog metadata; media is selected explicitly.
    await p.setViewportSize({width:390,height:844});
    await p.evaluate(()=>{
      readTab("map");restoreSpotView();map.setView([25.0805,121.7812],13,{animate:false});
      roadState="idle";roadCameras=[];layerPrefs.cctv=true;renderCctvMarkers();
    });
    await p.waitForFunction(()=>roadState==="ready"&&cctvLayerGroup.getLayers().length===40);
    assert.deepEqual(cameraRequests,[],"camera discovery must not fetch media");
    await p.evaluate(()=>cctvLayerGroup.getLayers().find(m=>m.getTooltip().getContent().textContent.includes("測試可用影像")).fire("click"));
    await p.waitForFunction(()=>rd("cctvPreviewStatus").textContent.includes("剛取得畫面"));
    assert.equal(await p.locator("#cctvMedia img").isVisible(),true);
    assert.equal(cameraRequests.length,1);
    assert.ok((await p.getAttribute("#cctvExtLink","href")).endsWith("/good.png"));
    await p.evaluate(()=>closeCctvModal());
    await p.evaluate(()=>cctvLayerGroup.getLayers().find(m=>m.getTooltip().getContent().textContent.includes("測試無法預覽")).fire("click"));
    await p.waitForFunction(()=>rd("cctvPreviewStatus").textContent.includes("影像無法預覽"));
    assert.equal(await p.locator("#cctvPreviewModal").isVisible(),true);
    assert.equal(await p.locator("#cctvExtLink").isVisible(),true);
    assert.ok((await p.getAttribute("#cctvExtLink","href")).endsWith("/fail.png"));
    assert.equal(await p.evaluate(()=>cctvLayerGroup.getLayers().length),40,"failed camera should retain fallback marker");
    const count=cameraRequests.length;
    await p.click("#cctvRetry");
    await p.waitForFunction(()=>rd("cctvPreviewStatus").textContent.includes("影像無法預覽"));
    assert.equal(cameraRequests.length,count+1);
    await p.evaluate(async()=>{
      await openCctvPreview({name:"HTTP 測試",pageUrl:"http://camera-fixture.thb.gov.tw/legacy",imgUrl:"http://camera-fixture.thb.gov.tw/legacy",source:"TDX",lat:25,lon:121});
      if(!rd("cctvPreviewStatus").textContent.includes("不支援安全")||!rd("cctvExtLink").textContent.includes("HTTP 未加密")||!rd("cctvRetry").hidden)throw Error("HTTP camera guard");
      closeCctvModal();layerPrefs.cctv=false;renderCctvMarkers();readTab("photo");
    });
    assert.equal(cameraRequests.length,count+1,"HTTP media must not be requested");
    assert.deepEqual(errors,[]);
    console.log("PASS: camera on-demand preview, fallback, retry and mixed content guard");
    // Satellite changes must never revive a cancelled image or wrong region.
    // Simulate an offline navigator without disabling mocked application traffic.
    const satRoutes=[];
    const satelliteFixture=async r=>{
      satRoutes.push(r.request().url());
      return r.fulfill({contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=","base64")});
    };
    await p.route("https://www.cwa.gov.tw/Data/satellite/**",satelliteFixture);
    await p.route("https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Observation/**",satelliteFixture);
    await p.evaluate(()=>{
      Object.defineProperty(navigator,"onLine",{configurable:true,value:false});
      openCamModal("cwa_sat");
    });
    assert.match(await p.innerText("#satLoadStatusPill"),/離線/);
    assert.equal(await p.locator("#satHelp").isVisible(),true);
    assert.equal(satRoutes.length,0,"offline must not request satellite");
    await p.evaluate(()=>{delete navigator.onLine;});
    await p.locator("#satHelp button").click();
    await p.waitForFunction(()=>document.getElementById("satStandaloneImg").naturalWidth>0 && !document.getElementById("satStandaloneImg").hidden);
    assert.match(await p.innerText("#satLoadStatusPill"),/單張/);
    await p.locator('input[name="cwaSatRegion"][value="LCC"]').check();
    await p.waitForFunction(()=>document.getElementById("cwaSatImgHeaderBar").textContent.includes("東亞") && document.getElementById("satStandaloneImg").naturalWidth>0);
    await p.evaluate(()=>{
      closeCamModal();
      if(satLoadController||satAnimFrames.length||document.getElementById("satStandaloneImg").hasAttribute("src"))throw Error("Satellite close must cancel and clear");
    });
    await p.unroute("https://www.cwa.gov.tw/Data/satellite/**",satelliteFixture);
    await p.unroute("https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Observation/**",satelliteFixture);
    assert.deepEqual(errors,[]);
    console.log("PASS: mobile satellite offline retry, region switch and close cleanup");
    // A separate private-mode reload uses same-origin API without reading
    // even pre-existing browser credentials. All network requests are mocked.
    await p.setViewportSize({width:1100,height:800});
    await p.evaluate(()=>{
      localStorage.setItem("tw_sunsurveyor_cwa_apikey_v1","CWA-test-do-not-use");
    });
    privateFixture=true;
    await p.goto("https://test.invalid/");
    await p.waitForFunction(()=>typeof privateMode!=="undefined"&&privateMode&&currentWxData&&freshForecast(currentWxData));
    await p.evaluate(async()=>{
      if(cwaApiKey||!cwaAvailable())throw Error("Private mode leaked local credentials");
      await refreshCwaObservations(true);
      if(cwaStationsCache?.length<1)throw Error("Private CWA station relay not used");
      openSettingsModal();
      if(!document.getElementById("localApiSettings").hidden||document.getElementById("privateApiInfo").hidden)throw Error("Private credentials not hidden");
    });
    await p.setViewportSize({width:390,height:844});
    assert.equal(await p.locator("#cwaKeyInput").isVisible(),false);
    assert.equal(await p.locator("#privateApiInfo").isVisible(),true);
    assert.ok(!privateRequests.some(r=>r.path==="/api/status"),"Private configuration status must not auto-query");
    await p.evaluate(async()=>{
      await Promise.all([checkPrivateStatus(),checkPrivateStatus()]);
      const out=rd("privateStatusResult").textContent;
      if(!out.includes("邀請身分已驗證")||!out.includes("CWA：設定具備，連線待實測")||!out.includes("TDX 道路鏡頭：設定不完整"))throw Error("Private config diagnostic");
      if(out.includes("test-secret")||out.includes("CWA-test-do-not-use"))throw Error("Private status leaked stored credentials");
      isBrowserOnline=false;await checkPrivateStatus();isBrowserOnline=true;
    });
    assert.equal(privateRequests.filter(r=>r.path==="/api/status").length,1,"one manual diagnostic only");

    await p.evaluate(async()=>{
      closeModal("settingsModal");
      const button=document.querySelector("section.spot-compare-card button");
      await button.onclick();
      if(!button.parentElement.textContent.includes("上午8點"))throw Error("Private AI quota message");
    });
    assert.ok(privateRequests.some(r=>r.path==="/api/cwa/O-A0001-001"));
    assert.ok(privateRequests.some(r=>r.path==="/api/brief"&&r.method==="POST"));
    assert.ok(privateRequests.every(r=>!r.search));
    assert.deepEqual(privateDirectRequests,[]);
    assert.deepEqual(errors,[]);
    console.log("PASS: private mobile mode and same-origin CWA/AI without client keys");
    assert.ok(!privateRequests.some(r=>r.path==="/api/cwa/F-A0021-001"),"tide must not fetch in background");
    await p.evaluate(async()=>{
      planner.selectSpot(25.12,121.4,5,"測試海岸");
      planner.selectTime(new Date(Date.now()+28800000).toISOString().slice(0,10),360);
      document.getElementById("tidePanel").open=true;
      await loadTideForecast();
      const out=document.getElementById("tideResults");
      if(!out.textContent.includes("06:14")||!out.textContent.includes("-10 cm")||!out.textContent.includes("不是所選時刻的潮高"))throw Error("Tide result");
      if(!out.textContent.includes("日月升落與潮汐")||!out.textContent.includes("月出")||!out.textContent.includes("月落"))throw Error("Tide astronomy rows");
      const savedOnline=isBrowserOnline,cache=tideCache;
      try{
        isBrowserOnline=false;renderTidePanel();
        if(!rd("tideLoad").disabled||!rd("tideStatus").textContent.includes("離線快取"))throw Error("Tide offline cache");
        tideCache=null;await loadTideForecast();
        if(!rd("tideStatus").textContent.includes("離線，無有效潮汐快取")||out.textContent)throw Error("Tide offline no data");
      }finally{isBrowserOnline=savedOnline;tideCache=cache;renderTidePanel()}
      document.getElementById("tideDatum").value="chart";renderTidePanel();
      if(!out.textContent.includes("0 cm")||out.textContent.includes("-10 cm"))throw Error("Tide datum");
      document.getElementById("tideDatum").value="twvd";renderTidePanel();
      if(!out.textContent.includes("暫無資料"))throw Error("Tide missing datum");
      const changed=new Date(Date.now()+28800000+86400000).toISOString().slice(0,10);
      planner.selectTime(changed,360);renderTidePanel();
      if(!out.textContent.includes("該日無有效")||out.textContent.includes("06:14"))throw Error("Tide date coverage");
      planner.selectSpot(25.12,121.4,700,"測試山區");renderTidePanel();
      if(!document.getElementById("tideStatus").textContent.includes("高海拔")||out.textContent!=="")throw Error("Tide elevation guard");
      if(out.scrollWidth>out.clientWidth+1)throw Error("Tide overflow");
    });
    assert.equal(privateRequests.filter(r=>r.path==="/api/cwa/F-A0021-001").length,1);
    assert.deepEqual(privateDirectRequests,[]);
    assert.deepEqual(errors,[]);
    console.log("PASS: on-demand tide, reference datum, missing date and mountain guard");
    const marineCalls=()=>privateRequests.filter(r=>r.path==="/api/cwa/F-D0047-095");
    assert.equal(marineCalls().length,0);
    await p.evaluate(async()=>{
      planner.selectSpot(25.12,121.4,5,"測試海岸");
      const tomorrow=new Date(Date.now()+28800000+86400000).toISOString().slice(0,10);
      planner.selectTime(tomorrow,420);
      rd("marinePanel").open=true;renderMarinePanel();
      if(!rd("marineStatus").textContent.includes("按載入"))throw Error("marine on demand");
      await loadMarineForecast();
      const out=rd("marineResults");
      if(!out.textContent.includes("1.8 m")||!out.textContent.includes("9 秒")||!out.textContent.includes("0 m/s")||!out.textContent.includes("東北")||!out.textContent.includes("60 分鐘"))throw Error("marine sample");
      if(!rd("marineStatus").textContent.includes("發布 未提供"))throw Error("marine issue unavailable");
      planner.selectTime(tomorrow,720);renderMarinePanel();
      if(!out.textContent.includes("無相距")||out.textContent.includes("1.8 m"))throw Error("marine does not interpolate");
      await loadMarineForecast();
      planner.selectSpot(25.12,121.4,700,"測試高山");renderMarinePanel();
      if(!rd("marineStatus").textContent.includes("高海拔")||out.textContent!=="")throw Error("marine altitude");
      planner.selectSpot(25.12,121.4,5,"測試海岸");
      marineCache.received=Date.now()-6*3600000;renderMarinePanel();
      if(!rd("marineStatus").textContent.includes("過期")||out.textContent!=="")throw Error("marine expired");
      rd("marinePanel").open=false;
    });
    assert.equal(marineCalls().length,1);
    assert.ok(marineCalls().every(r=>r.method==="GET"&&!r.search&&!r.auth));
    assert.deepEqual(privateDirectRequests,[]);assert.deepEqual(errors,[]);
    console.log("PASS: on-demand coastal forecast, missing issue time, 3-hour sample and expiry guard");
    const privateTdxCalls=()=>privateRequests.filter(r=>r.path.startsWith("/api/tdx/cctv/"));
    assert.equal(privateTdxCalls().length,0,"private TDX must not load in background");
    await p.evaluate(()=>{openSettingsModal();requestPrivateTdxCctv()});
    await p.waitForFunction(()=>tdxState==="ready" && !tdxRequest);
    assert.equal(privateTdxCalls().length,3);
    assert.ok(privateTdxCalls().some(r=>r.path==="/api/tdx/cctv/Freeway"));
    assert.ok(privateTdxCalls().some(r=>r.path==="/api/tdx/cctv/Highway"));
    assert.ok(privateTdxCalls().every(r=>!r.search&&!r.auth&&r.method==="GET"));
    await p.evaluate(()=>{
      if(tdxCameras.length!==3)throw Error("TDX relay");
      closeModal("settingsModal");map.setView([23.5,120.8],10);updateAll(true);
    });
    await p.waitForTimeout(300);assert.equal(privateTdxCalls().length,3,"map pans must not spend TDX quota");
    await p.evaluate(()=>{disablePrivateTdxCctv();if(tdxCameras.length||hasTdxCredentials())throw Error("TDX disable");});
    tdxFixtureStatus=503;
    await p.evaluate(()=>requestPrivateTdxCctv());
    await p.waitForFunction(()=>tdxState==="failed"&&!tdxRequest);
    assert.equal(privateTdxCalls().length,6);
    assert.match(await p.locator("#privateTdxStatus").textContent(),/尚未啟用/);
    await p.evaluate(()=>{updateAll(true);disablePrivateTdxCctv()});
    assert.equal(privateTdxCalls().length,6);
    assert.deepEqual(privateDirectRequests,[]);assert.deepEqual(errors,[]);
    console.log("PASS: private TDX on-demand, no client keys, disable and no repeated request");
    // A failed shared summary is not authorization for a per-visitor nationwide scan.
    privateFixture=false;outlookFixtureStatus=503;
    await p.setViewportSize({width:1200,height:800});
    await p.goto("https://test.invalid/");
    await p.waitForFunction(()=>currentWxData&&freshForecast(currentWxData));
    await p.evaluate(()=>{
      localStorage.removeItem("tw_outlook_week_v1");
      const original=window.setInterval;
      window.setInterval=(fn,ms,...args)=>{
        if(ms===60000)window.testOutlookTick=fn;
        return original(fn,ms,...args);
      };
    });
    const beforeSummary=outlookSummaryRequests.length,beforeBatch=outlookBatchRequests.length;
    await p.click(".outlook-open:visible");
    await p.waitForFunction(()=>rd("ol-status").textContent.includes("摘要暫不可用")&&!rd("ol-refresh").disabled);
    assert.equal(outlookSummaryRequests.length,beforeSummary+1);
    assert.equal(outlookBatchRequests.length,beforeBatch,"automatic summary failure started all-spot API");
    await p.evaluate(()=>{window.testOutlookTick();window.testOutlookTick()});
    assert.equal(outlookSummaryRequests.length,beforeSummary+1,"timer hammered shared JSON");
    assert.equal(outlookBatchRequests.length,beforeBatch);
    await p.evaluate(async()=>{
      const original=loadCompareOpenMeteo;let calls=0,finish;
      const check=()=>[...rd("ol-card").querySelectorAll("button")].find(b=>/單點查詢|查詢中/.test(b.textContent));
      loadCompareOpenMeteo=async()=>{calls++;return new Promise(resolve=>finish=()=>resolve({hourly:{...currentWxData,_received:Date.now()}}))};
      try{
        const a=check().onclick();
        if(!check().disabled||!rd("ol-refresh").disabled||calls!==1)throw Error("outlook single-point lock");
        window.testOutlookTick();await check().onclick();await rd("ol-refresh").onclick();
        if(!check().disabled||calls!==1)throw Error("outlook rerender released request lock");
        finish();await a;
        if(check().disabled||rd("ol-refresh").disabled)throw Error("outlook lock not released");
      }finally{loadCompareOpenMeteo=original}
    });
    await p.click("#ol-refresh");
    await p.waitForFunction(()=>rd("ol-status").textContent.includes("全台摘要取得")&&!rd("ol-refresh").disabled);
    assert.equal(outlookBatchRequests.length-beforeBatch,Math.ceil(spots.length/20),"only explicit full refresh may issue batches");
    await p.click("#ol-close");
    assert.deepEqual(errors,[]);
    console.log("PASS: shared-summary failure and timer do not batch; one manual-only batch sequence and single-point lock");
    await p.close();
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
