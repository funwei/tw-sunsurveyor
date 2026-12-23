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
      if (u.hostname === "test.invalid" && /^\/(js|css)\/[a-z0-9/-]+\.(js|css)$/.test(path))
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
        if(path==="/api/status")return r.fulfill({json:{version:1,cwa:"configured",ai:"configured",tdx:"incomplete",rail:"incomplete",afr:"disabled",road:"disabled",parking:"disabled"}});
        if(path.startsWith("/api/tdx/cctv/"))return r.fulfill({status:tdxFixtureStatus,json:[{CCTVID:path,PositionLat:25.12,PositionLon:121.4,VideoImageURL:"https://camera-fixture.thb.gov.tw/tdx.png"}]});
        if(path.startsWith("/api/tdx/parking/")){
          const t=Date.now(),kind=path.slice("/api/tdx/".length),meta={kind,authority:"Tourism",received:t,updated:t-1000,sourceUpdated:t-1000,count:1};
          if(path.endsWith("/catalog/Tourism"))return r.fulfill({json:{...meta,limited:false,omitted:0,rows:[{id:"park-fixture",name:"測試景區停車場",lat:25.12,lon:121.4,address:"測試地址",fare:null,restriction:null,registration:null,overnight:0,live:1}]}});
          return r.fulfill({json:{...meta,rows:[{id:"park-fixture",collected:t-1000,service:1,total:10,available:0}]}});
        }
        if(path.startsWith("/api/tdx/road/")){
          const t=Date.now(),kind=path.slice("/api/tdx/".length),planned=kind.includes("planned");
          const row={id:"road-fixture",title:"台8線 測試落石",description:"測試交通管制",type:6,subtype:603,begin:t-60000,end:null,published:t-60000,updated:t-1000,
            road:"台8線",direction:"雙向",startKM:"100",endKM:"101",start:null,endSection:null,other:null,interchange:null,
            severity:2,regulations:[1],block:2,impact:"測試封閉",lanes:null,durationStart:null,durationEnd:null,plannedStart:planned?"08:00":null,plannedEnd:planned?"17:00":null,
            plannedDates:[],plannedDays:[],detour:null,source:"測試公路"};
          return r.fulfill({json:{kind,authority:"THB",received:t,updated:t-1000,sourceUpdated:t-1000,count:2,limited:true,rows:[row]}});
        }
        if(path.startsWith("/api/tdx/rail/afr/")){
          const t=Date.now(),trainNo=path.split("/").at(-1);
          return r.fulfill({json:{kind:"afr",trainNo,received:t,updated:t-1000,sourceUpdated:t-1000,effective:day(0),expire:day(6),
            rows:[{trainNo,type:"林鐵",start:"測試起站",end:"測試迄站",days:[0,1,null,1,1,1,1,1,0,0,null],stops:[{sequence:1,id:"AFR-A",arrival:null,departure:"09:00"},{sequence:2,id:"AFR-B",arrival:"12:00",departure:null}]}]}});
        }
        if(path.startsWith("/api/tdx/rail/")){
          const t=Date.now(),live=path.includes("/live/"),date=live?null:path.split("/")[5],trainNo=path.split("/").at(-1);
          const row=live?{trainNo,type:"自強",stationId:"1000",station:"臺北",delay:0,updated:t-1000,status:1}:
            {trainNo,type:"自強",start:"臺北",end:"花蓮",extra:1,suspended:0,note:"測試",overnight:null,stops:[{sequence:1,id:"1000",name:"臺北",arrival:null,departure:"08:10",suspended:0},{sequence:2,id:"7000",name:"花蓮",arrival:"10:00",departure:null,suspended:0}]};
          return r.fulfill({json:{kind:live?"live":"timetable",date,trainNo,received:t,updated:t-1000,sourceUpdated:t-1000,rows:[row]}});
        }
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
        if(u.searchParams.get("hourly")?.split(",").length===9)outlookBatchRequests.push(u);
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
    // A visible release label is shared by both header and settings (including mobile).
    const displayedVersion=await p.locator("#appVersion").textContent();
    assert.match(displayedVersion,/^v\d+\.\d+\.\d+(?:-beta\.\d+)? · (測試版|正式版)$/);
    assert.equal(await p.locator("#settingsAppVersion").textContent(),displayedVersion);
    assert.equal(await p.locator("#appVersion").isVisible(),true);
    await p.evaluate(()=>{
      const day="2026-12-25",time=Array.from({length:24},(_,h)=>day+"T"+String(h).padStart(2,"0")+":00");
      const precipitation=Array(24).fill(0);precipitation[7]=0.3;precipitation[8]=0.2;precipitation[12]=0.1;
      const forecast={time,precipitation,precipitation_probability:Array(24).fill(15),temperature_2m:Array(24).fill(15)};
      const brief=dayBrief(forecast,day);
      if(brief.rainTiming!=="約 06:00–08:00、11:00–12:00")throw Error("hourly rain periods or stop time are incorrect: "+brief.rainTiming);
      forecast.precipitation[14]=null;
      const partial=dayBrief(forecast,day);
      if(!partial.rainTiming.includes("部分時段已知")||!partial.rainTiming.includes("其餘缺資料"))throw Error("missing hourly rain must remain unknown");
      forecast.precipitation=Array(24).fill(0);
      if(dayBrief(forecast,day).rainTiming!=="未預報達 0.1 mm/h")throw Error("zero precipitation forecast label");
    });
    console.log("PASS: hourly forecast rain amounts, approximate rain periods and missing-data handling");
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
        calls[1].reject(Error("cancelled transport"));
        await second;
        if(jmaCompareErrors.has(bKey)||jmaCompareCache.has(bKey)||jmaCompareCache.get(originalKey)!==originalCache)throw Error("cancelled JMA B altered cache or errors");
        planner.selectSpot(a.lat,a.lon,100,"測試離線");
        isBrowserOnline=false;
        await loadJmaComparison();
        if(calls.length!==2||jmaCompareFlight)throw Error("offline JMA issued request");
      }finally{
        safeJmaFetch=originalFetch;isBrowserOnline=online;
        planner.selectSpot(original.lat,original.lon,original.elev,original.label);
        renderCwaTownCache();
      }
    });
    assert.equal(jmaRequests.length,1,"race regression must not add API requests");
    console.log("PASS: JMA selection cancellation, late response isolation, same-point elevation and offline guard");
    await p.setViewportSize(viewport);
    console.log("PASS: JMA explicit query, mobile comparison, no background or out-of-domain traffic ("+(liveJmaCheck?"live API / Chromium CORS":"mocked API")+")");
    await p.evaluate(()=>{
      const spot=TAIWAN_SPOTS[0],date=new Date(Date.now()+86400000+28800000).toISOString().slice(0,10);
      const key=compareSpotKey(spot),previous=spotWeekCache.get(key),dateInput=rd("compareDate"),priorDate=dateInput.value;
      const priorView=document.body.dataset.view,priorPeriod=rd("comparePeriod").value;
      const now=Date.now(),hourly={...currentWxData,_received:now};
      const cached={hourly,receivedAt:now};
      try{
        const fresh=compareCachedEvaluation(spot,cached,date,"dawn",now);
        if(!Number.isFinite(fresh.fireScore))throw Error("fresh future compare fixture");
        const dawnEnd=Date.parse(date+"T00:00:00+08:00")+(fresh.eventMin+60)*60000;
        const past=compareCachedEvaluation(spot,{...cached,receivedAt:dawnEnd,hourly:{...hourly,_received:dawnEnd}},date,"dawn",dawnEnd);
        if(past.fireScore!==null||past.seaScore!==null||!past.summary.includes("時段已過"))throw Error("past compare recommended");
        if(compareCachedEvaluation(spot,{...cached,receivedAt:now+1,hourly:{...hourly,_received:now+1}},date,"dawn",now).fireScore!==null||
           compareCachedEvaluation(spot,{...cached,receivedAt:now-1},date,"dawn",now).fireScore!==null||
           compareCachedEvaluation(spot,{receivedAt:0},date,"dawn",now).fireScore!==null)throw Error("invalid cache ranked");
        spotWeekCache.set(key,cached);dateInput.value=date;rd("comparePeriod").value="dawn";document.body.dataset.view="photo";
        renderSpotComparePanel();
        const card=()=>[...document.querySelectorAll("article.spot-compare-card")].find(x=>x.textContent.includes(spot.name));
        const row=()=>[...rd("spotCompareSpotList").querySelectorAll("button")].find(x=>x.textContent.includes(spot.name));
        if(!card()?.textContent.includes(fresh.fireScore+"/100")||!row()?.textContent.includes("已查詢"))throw Error("fresh compare not ranked");
        cached.receivedAt=hourly._received=Date.now()-1800001;
        refreshReadingTime();
        if(!card()?.textContent.includes("快取過期")||!card()?.textContent.includes("不評分")||!row()?.textContent.includes("快取過期")||row().textContent.includes("✅"))throw Error("compare stale rank or success marker");
      }finally{
        if(previous)spotWeekCache.set(key,previous);else spotWeekCache.delete(key);
        dateInput.value=priorDate;rd("comparePeriod").value=priorPeriod;document.body.dataset.view=priorView;
        renderSpotComparePanel();
      }
    });
    console.log("PASS: point compare current age, past cutoff, failed cache and timer refresh");


    assert.equal(advancedWeatherRequests.length,0,"advanced weather must be manual");
    await p.evaluate(()=>{rd("advancedWeatherPanel").open=true;renderAdvancedWeatherPanel();});
    assert.equal(advancedWeatherRequests.length,0,"opening panel must not query");
    await p.evaluate(async()=>{
      await Promise.all([loadAdvancedWeather(),loadAdvancedWeather()]);
      const out=rd("advancedWeatherResults").textContent;
      if(!out.includes("80／120／180 m 尚無已驗證資料")||!out.includes("非海拔或現場實測")||!out.includes("100 m")||!out.includes("近靜風")||!out.includes("1013 hPa")||!out.includes("無資料"))throw Error("Advanced weather zero/missing fields");
      const key=advancedWeatherPoint(),cache=advancedWeatherCache.get(key);
      if(!cache)throw Error("Advanced weather point cache");
      await loadAdvancedWeather();
      isBrowserOnline=false;
      renderAdvancedWeatherPanel();
      if(!rd("advancedWeatherStatus").textContent.includes("離線快取")||!rd("advancedWeatherLoad").disabled)throw Error("Advanced weather offline cache");
      await loadAdvancedWeather();
      cache._received=Date.now()-1800001;
      renderAdvancedWeatherPanel();
      if(rd("advancedWeatherResults").textContent||!rd("advancedWeatherStatus").textContent.includes("離線，無有效"))throw Error("Advanced weather stale results");
      isBrowserOnline=true;rd("advancedWeatherPanel").open=false;renderAdvancedWeatherPanel();
    });
    assert.equal(advancedWeatherRequests.length,1,"advanced weather request dedup/expiry/offline");
    assert.equal(advancedWeatherRequests[0].searchParams.get("models"),"ecmwf_ifs");
    assert.equal(advancedWeatherRequests[0].searchParams.get("hourly").split(",").length,7);
    assert.equal(advancedWeatherRequests[0].searchParams.get("timezone"),"Asia/Taipei");
    console.log("PASS: advanced IFS weather on-demand, calm/missing, cache and no offline traffic");


    await p.evaluate(async()=>{
      const original=window.fetch;
      const w=currentWxData;
      const button=document.querySelector("section.spot-compare-card button");
      if(!w)throw Error("Missing forecast");
      w._received=Date.now()-31*60000;
      let posts=0;
      window.fetch=async(url,opts)=>{
        if(opts?.method==="POST")posts++;
        return new Response("error",{status:503});
      };
      try{
        await button.onclick();
        if(posts||button.disabled||!button.parentElement.textContent.includes("未送出"))throw Error("Stale AI request");
      }finally{window.fetch=original;w._received=Date.now()}
    });
    // AI: direct and weekly actions share one lock, even after cancellation.
    // All calls below are in-browser mocks and never hit the Worker.
    await p.evaluate(async()=>{
      const originalFetch=window.fetch,originalRank=weekPhotoHours,originalLoad=loadCompareOpenMeteo;
      const before=currentWxData,wasOnline=isBrowserOnline;
      const button=document.querySelector("section.spot-compare-card button"),root=button.parentElement;
      const out=root.querySelector("p"),filter=root.querySelector(".readTools button");
      const asks=()=>[...root.querySelectorAll("[data-brief-ask]")];
      let posts=0,finish;
      const future=before.time.find(s=>Date.parse(s+":00+08:00")>Date.now()+3600000);
      weekPhotoHours=()=>[{stamp:future,score:85}];
      window.fetch=async(url,options)=>{
        if(options?.method!=="POST")throw Error("unexpected request");
        posts++;return new Promise(resolve=>finish=()=>resolve(new Response(JSON.stringify({text:"模擬分析",version:2}))));
      };
      try{
        filter.onclick();
        if(asks().length!==1)throw Error("missing week action");
        const first=button.onclick();
        if(posts!==1||!button.disabled||!asks()[0].disabled)throw Error("AI lock across entry points");
        await button.onclick();asks()[0].onclick();filter.onclick();
        if(posts!==1||!asks()[0].disabled)throw Error("AI duplicate click");
        window.resetPhotoBrief();await button.onclick();
        if(posts!==1||!button.disabled)throw Error("AI reset released pending request");
        finish();await first;
        if(out.textContent||button.disabled)throw Error("canceled AI result or stuck lock");
        isBrowserOnline=false;await button.onclick();
        if(posts!==1||!out.textContent.includes("離線"))throw Error("AI offline request");
        isBrowserOnline=true;
        before._received=Date.now()-1800001;
        loadCompareOpenMeteo=async()=>({hourly:{...before,_received:Date.now()}});
        const next=button.onclick();
        await new Promise(resolve=>setTimeout(resolve,0));
        if(posts!==2||!button.disabled)throw Error("AI stale refresh canceled its own request");
        finish();await next;
        if(button.disabled||!out.textContent.includes("模擬分析"))throw Error("AI refreshed result");
      }finally{
        window.fetch=originalFetch;weekPhotoHours=originalRank;loadCompareOpenMeteo=originalLoad;isBrowserOnline=wasOnline;
        currentWxData=before;before._received=Date.now();window.resetPhotoBrief();
      }
    });
    console.log("PASS: AI shared lock, canceled result, offline and successful stale refresh");
    // A GPS fixture does not request browser location permissions or network.
    await p.evaluate(async()=>{
      const nav=Object.getOwnPropertyDescriptor(navigator,"geolocation");
      const originalElevation=fetchPointElevation,originalSet=setLocation,originalToast=showToast;
      const notice=rd("gpsNotice"),picker=rd("spotSelect"),previousValue=picker.value;
      const oldOptions=picker.innerHTML,oldHidden=notice.hidden,oldNotice=notice.querySelector("span").textContent;
      const oldRetry=notice.querySelector("button").hidden,oldUpdate=rd("updateSpotBtn").disabled,oldDelete=rd("deleteSpotBtn").disabled;
      let queue=[],calls=[],elevationCalls=0,commits=[],height=123;
      const pos=(accuracy=20,age=0)=>({timestamp:Date.now()-age,coords:{latitude:24.3,longitude:121.2,accuracy,altitude:9999,altitudeAccuracy:null}});
      Object.defineProperty(navigator,"geolocation",{configurable:true,value:{getCurrentPosition:(ok,fail,opts)=>{calls.push(opts);queue.push({ok,fail})}}});
      fetchPointElevation=async()=>{elevationCalls++;return height};
      setLocation=(...args)=>{commits.push(args);mapPickRevision++};
      showToast=()=>{};
      try{
        const a=smartLocateUser(),b=smartLocateUser();
        if(a!==b||calls.length!==1)throw Error("duplicate GPS attempt");
        queue.shift().ok(pos());await a;
        if(commits.length!==1||elevationCalls!==1||commits[0][2]!==123||!picker.options[0].textContent.includes("地形海拔推估"))throw Error("GPS must use ground elevation and commit once");
        const c=smartLocateUser();queue.shift().ok(pos(1500));
        await Promise.resolve();await Promise.resolve();
        if(queue.length!==1||calls.at(-1).enableHighAccuracy!==false)throw Error("GPS fallback not attempted");
        queue.shift().ok(pos(2000));await c;
        if(commits.length!==1||elevationCalls!==1||!notice.textContent.includes("定位精度不足")||notice.querySelector("button").hidden)throw Error("coarse GPS used as spot");
        const d=smartLocateUser();queue.shift().fail({code:1});await d;
        if(queue.length||!notice.textContent.includes("未允許定位"))throw Error("GPS permission loop");
        const e=smartLocateUser();mapPickRevision++;queue.shift().ok(pos());await e;
        if(commits.length!==1||elevationCalls!==1||!notice.hidden)throw Error("stale GPS overwrote manual selection");
        let finishDem;
        fetchPointElevation=async()=>{elevationCalls++;return new Promise(resolve=>finishDem=resolve)};
        const f=smartLocateUser();queue.shift().ok(pos());await Promise.resolve();await Promise.resolve();
        if(!finishDem)throw Error("waiting for GPS elevation");
        mapPickRevision++;finishDem(300);await f;
        if(commits.length!==1)throw Error("stale DEM overwrote manual selection");
        fetchPointElevation=async()=>null;
        const g=smartLocateUser();queue.shift().ok(pos());await g;
        if(commits.length!==2||commits[1][2]!==null||!commits[1][4].includes("海拔未取得"))throw Error("GPS invented elevation");
        if(usablePhotoLocation(pos(20,31000))||usablePhotoLocation(pos(null))||usablePhotoLocation(pos(-1)))throw Error("GPS invalid data accepted");
      }finally{
        if(nav)Object.defineProperty(navigator,"geolocation",nav);else delete navigator.geolocation;
        fetchPointElevation=originalElevation;setLocation=originalSet;showToast=originalToast;
        picker.innerHTML=oldOptions;picker.value=previousValue;notice.hidden=oldHidden;notice.querySelector("span").textContent=oldNotice;
        notice.querySelector("button").hidden=oldRetry;rd("updateSpotBtn").disabled=oldUpdate;rd("deleteSpotBtn").disabled=oldDelete;
      }
    });
    console.log("PASS: mobile GPS dedup, accuracy, denial, stale callback and DEM provenance");
    await p.setViewportSize({width:390,height:844});
    await p.evaluate(()=>{
      const before={spot:planner.spot,date:planner.date,minutes:planner.minutes,stations:cwaStationsCache,forecast:currentWxData};
      try{
        const profile=CLOUD_SEA_PROFILES[3];
        planner.selectSpot(profile.lat,profile.lon,2450,"雙層測站測試");
        planner.now();
        const now=Date.now(),stamp=planner.date+"T"+planner.clock.slice(0,2)+":00";
        const station=(entry,rh)=>normalizeCwaStationObservation({
          StationId:entry[0],StationName:entry[1],GeoInfo:{StationAltitude:entry[4],Coordinates:[{CoordinateName:"WGS84",StationLatitude:entry[2],StationLongitude:entry[3]}]},
          ObsTime:{DateTime:new Date(now-600000).toISOString()},WeatherElement:{AirTemperature:15,RelativeHumidity:rh,WindSpeed:2,WindDirection:45,Weather:"晴",VisibilityDescription:">30"}
        },"O-A0003-001",now);
        currentWxData={_source:"Open-Meteo",_received:now,time:[stamp],temperature_2m:[20],dew_point_2m:[12],relative_humidity_2m:[60],cloud_cover_low:[60],cloud_cover_mid:[20],cloud_cover_high:[30],visibility:[20000]};
        cwaStationsCache=[station(profile.high[0],65),station(profile.low[0],92)];
        renderCloudSeaBadge();
        const card=document.getElementById("cloudSeaBadge");
        if(card.hidden||card.dataset.level!=="green"||!card.textContent.includes("資料信心：較高（觀測資料）")||!card.textContent.includes("LCL 約 1000 m")||!card.textContent.includes("能見度 20 km"))throw Error("cloud sea complete fixture: "+card.textContent);
        if(card.scrollWidth>card.clientWidth)throw Error("cloud sea card overflow");
        cwaStationsCache=[station(profile.high[0],95)];
        renderCloudSeaBadge();
        if(card.dataset.level!=="orange"||!card.textContent.includes("白牆風險"))throw Error("white wall guard");
        for(const nearby of CLOUD_SEA_PROFILES.slice(4)){
          planner.selectSpot(nearby.lat,nearby.lon,nearby.name==="塔塔加遊客中心"?2610:nearby.high[0][4]-100,nearby.name);
          cwaStationsCache=[station(nearby.high[0],65),station(nearby.low[0],92)];
          renderCloudSeaBadge();
          if(card.hidden||card.dataset.level!=="yellow"||!card.textContent.includes("資料信心：低")||!card.textContent.includes("地形代表性未經實地驗證")||card.scrollWidth>card.clientWidth)throw Error("limited mountain evidence");
        }
        planner.selectSpot(profile.lat,profile.lon,2450,"雙層測站測試");
        const tomorrow=new Date(Date.parse(planner.date+"T00:00Z")+86400000).toISOString().slice(0,10);
        planner.selectTime(tomorrow,planner.minutes);
        renderCloudSeaBadge();
        if(card.dataset.level!=="neutral"||!card.textContent.includes("不套用"))throw Error("forecast time separation");
      }finally{
        planner.selectSpot(before.spot.lat,before.spot.lon,before.spot.elev,before.spot.label);
        planner.selectTime(before.date,before.minutes);
        cwaStationsCache=before.stations;currentWxData=before.forecast;renderCloudSeaBadge();
      }
    });
    await p.evaluate(()=>setMapTarget(planner.spot.lat+0.01,planner.spot.lon+0.05,820,"test"));
    await p.click(".frame-open:visible",{timeout:3000});
    await p.selectOption("#frame-sensor","23.5,15.6");
    await p.selectOption("#frame-pose","vertical");
    await p.selectOption("#frame-mm","200");
    assert.ok(await p.evaluate(()=>cameraLens().horizontal<cameraLens().vertical));
    await p.click("#frame-aim button:last-child",{timeout:2000});
    await p.click("#frame-find",{timeout:2000});
    await p.waitForFunction(()=>/符合/.test(document.querySelector("#frame-results").textContent),null,{timeout:10000});
    await p.click("#frame-close");
    await p.evaluate(()=>{clearTarget();rd("frame-sensor").selectedIndex=0;rd("frame-pose").selectedIndex=0;rd("focalSelect").value="24"});
    await p.click(".outlook-open:visible",{timeout:3000});
    await p.waitForSelector("#ol-status:has-text('全台摘要取得')",{timeout:3000});
    await p.selectOption("#ol-period","best");
    assert.equal(await p.locator("#ol-period option").count(),15);
    assert.equal(await p.locator(".ol-options button").count(),3);
    await p.selectOption("#ol-period",{index:2});
    await p.selectOption("#ol-mode","sea");
    assert.equal(await p.locator("#ol-list button").count(),spots.length);
    assert.match(await p.innerText("#ol-count"),new RegExp("可排名 "+(spots.length-4)+" 個"));
    for(const [query,reason] of [
      ["五分山氣象雷達站","逐時資料不足"],
      ["大屯山助航站觀景台",longWarning],
      ["玉里客城鐵橋","預報資料異常"],
      ["二延平步道隙頂","雲海未評估"],
    ]){
      await p.fill("#ol-search",query);
      assert.equal(await p.locator("#ol-list button").count(),1,query);
      assert.equal(await p.locator("#ol-card > .ol-sea").innerText(),"—",query);
      assert.ok((await p.innerText("#ol-card")).includes(reason),query);
      assert.match(await p.innerText("#ol-count"),/可排名 0 個/);
      assert.ok(await p.evaluate(()=>document.querySelector("#outlook").scrollWidth<=document.querySelector("#outlook").clientWidth),"warning overflow "+query);
      assert.ok(await p.evaluate(()=>document.querySelector("#ol-card").scrollWidth<=document.querySelector("#ol-card").clientWidth),"card overflow "+query);
    }
    await p.fill("#ol-search","都蘭海廢之手");
    assert.equal(await p.locator("#ol-card > .ol-sea").innerText(),"0");
    assert.match(await p.innerText("#ol-count"),/可排名 1 個/);
    await p.fill("#ol-search","合歡山武嶺");
    await p.locator("#ol-list button").first().click({timeout:2000});
    assert.match(await p.innerText("#ol-card"),/72/);
    const saveButton=p.locator("#ol-card button").filter({hasText:"暫存出景預報"});
    assert.ok(await saveButton.isEnabled());
    await saveButton.click();
    assert.match(await p.innerText("#ol-card"),/已暫存/);
    await saveButton.click();
    assert.equal(await p.evaluate(()=>validationRows.length),1,"same forecast must not duplicate");
    const recorded=await p.evaluate(()=>validationRows[0]);
    assert.equal(recorded.source,"om-summary");
    assert.equal(recorded.fire,68);assert.equal(recorded.sea,72);
    assert.equal(recorded.observations.fire,null);
    assert.ok(await p.evaluate(()=>document.querySelector("#outlook").scrollWidth<=document.querySelector("#outlook").clientWidth));
    await p.click("#ol-card button:first-of-type",{timeout:3000});
    assert.equal(await p.evaluate(()=>planner.date),day(1));
    await p.evaluate(()=>{readTab("photo");rd("validationPanel").open=true;renderValidationJournal()});
    assert.match(await p.innerText("#validationCount"),/1 筆預報/);
    assert.match(await p.innerText("#validationRows"),/合歡山武嶺/);
    assert.ok(await p.locator("#validationRows select").first().isDisabled(),"future observation disabled");
    assert.ok(await p.evaluate(()=>rd("validationPanel").scrollWidth<=rd("validationPanel").clientWidth),"validation log overflow");
    const downloadPromise=p.waitForEvent("download");
    await p.click("#validationExport");
    const download=await downloadPromise;
    assert.equal(download.suggestedFilename(),"tw-sunsurveyor-validation.json");
    const downloaded=JSON.parse(fs.readFileSync(await download.path(),"utf8"));
    assert.equal(downloaded.records.length,1);assert.equal(downloaded.records[0].fire,68);
    assert.ok(!JSON.stringify(downloaded).includes("apiKey"));
    const historical=await p.evaluate(()=>{
      const date=new Date(Date.now()+28800000-86400000).toISOString().slice(0,10);
      const saved=Date.parse(date+"T00:00:00+08:00"),spot=compareSpotKey(TAIWAN_SPOTS[0]);
      return validationStringify([validationCapture({spot,date,minute:420,period:"dawn",source:"om-summary",received:saved-60000,fire:0,sea:80,astro:null,risk:"none"},saved)]);
    });
    await p.setInputFiles("#validationImport",{name:"local.json",mimeType:"application/json",buffer:Buffer.from(historical)});
    await p.waitForFunction(()=>validationRows.length===2);
    assert.match(await p.innerText("#validationStatus"),/未傳送任何資料/);
    const pastRow=p.locator(".validation-entry").filter({hasText:"五分山氣象雷達站"});
    await pastRow.locator("select").first().selectOption("not-seen");
    assert.match(await p.innerText("#validationCount"),/1 筆已填觀測/);
    assert.equal(await p.evaluate(()=>validationRows.find(x=>x.fire===0).observations.fire.state),"not-seen");
    const observationDetails=await p.evaluate(()=>{
      const r=validationRows.find(x=>x.fire===0);
      return {time:r.date+"T07:00",logged:r.observations.fire.logged};
    });
    assert.match(await pastRow.innerText(),/實際觀測：未提供/);
    await pastRow.locator('input[type="datetime-local"]').fill(observationDetails.time);
    await pastRow.getByLabel("證據來源（選填）").selectOption("in-person");
    await pastRow.getByRole("button",{name:"儲存觀測時間及來源"}).click();
    const observed=await p.evaluate(()=>validationRows.find(x=>x.fire===0).observations.fire);
    assert.equal(observed.observed,Date.parse(observationDetails.time+":00+08:00"));
    assert.equal(observed.logged,observationDetails.logged);
    assert.equal(observed.evidence,"in-person");
    assert.match(await pastRow.innerText(),/證據來源：現場目視/);

    await p.locator("#validationPanel summary").filter({hasText:"預報與實際觀測對照"}).click();
    assert.match(await p.innerText("#validationSummary"),/未滿 80 分：\d+ 筆｜看到 0／未看到 1/);
    assert.match(await p.innerText("#validationSummary"),/時段未結束 1/);
    assert.ok(await p.evaluate(()=>rd("validationPanel").scrollWidth<=rd("validationPanel").clientWidth),"validation summary overflow");
    await p.setInputFiles("#validationImport",{name:"bad.json",mimeType:"application/json",buffer:Buffer.from('{"schema":"bad","records":[]}')});
    await p.waitForFunction(()=>rd("validationStatus").textContent.includes("匯入失敗"));
    assert.equal(await p.evaluate(()=>validationRows.length),2);
    const privacy=await p.evaluate(()=>({
      storage:[...Object.keys(localStorage),...Object.keys(sessionStorage)].filter(k=>/validation/i.test(k)),
      counts:validationRows.length
    }));
    assert.deepEqual(privacy.storage,[]);assert.equal(privacy.counts,2);
    await p.evaluate(()=>{
      rd("railPanel").open=true;renderRailPanel();
      if(!rd("railControls").hidden||!rd("railStatus").textContent.includes("私人後端"))throw Error("public rail must not use API");
      rd("railPanel").open=false;
      rd("railNoticePanel").open=true;
      const noticeNow=Date.parse("2026-12-20T12:00:00+08:00");
      rd("railNoticeDate").value="2026-12-25";renderRailNoticePanel(noticeNow);
      const noticeOut=rd("railNoticeResults");
      if(!noticeOut.textContent.includes("5372")||!noticeOut.textContent.includes("5208")||noticeOut.querySelector("button")||noticeOut.querySelectorAll("a").length!==2)throw Error("public dated notice");
      if(!rd("railNoticePanel").textContent.includes("已過期"))throw Error("old livery warning");
      rd("railNoticeDate").value="2026-12-13";renderRailNoticePanel(noticeNow);
      if(noticeOut.children.length||!rd("railNoticeStatus").textContent.includes("過期"))throw Error("expired notice");
      rd("railNoticeDate").value="2026-12-26";renderRailNoticePanel(noticeNow);
      if(noticeOut.children.length||!rd("railNoticeStatus").textContent.includes("不代表"))throw Error("no inferred special train");
      rd("railNoticePanel").open=false;
      rd("afrPanel").open=true;renderAfrPanel();
      if(!rd("afrControls").hidden||!rd("afrStatus").textContent.includes("官方時刻表"))throw Error("public AFR");
      rd("afrPanel").open=false;
      rd("railLightPanel").open=true;renderRailLightPanel();
      if(!rd("railLightOutput").textContent.includes("太陽"))throw Error("public rail light");
      rd("railLightBegin").value="06:00";rd("railLightEnd").value="06:30";railLightEdited();
      if(!rd("railLightWindow").textContent.includes("尚未核對"))throw Error("rail section confirmation");
      rd("railLightConfirmed").checked=true;renderRailLightPanel();
      if(!rd("railLightWindow").textContent.includes("不是機位通過時間"))throw Error("public rail light window");
      rd("railLightPanel").open=false;
    });
    await p.evaluate(()=>{
      readTab("weather");rd("roadPanel").open=true;renderRoadPanel();
      if(!rd("roadControls").hidden||!rd("roadStatus").textContent.includes("未查詢 TDX"))throw Error("public road must not use API");
      rd("roadPanel").open=false;
      rd("parkingPanel").open=true;renderParkingPanel();
      if(!rd("parkingControls").hidden||!rd("parkingStatus").textContent.includes("公開版未查詢 TDX"))throw Error("public parking");
      rd("parkingPanel").open=false;
    });
    await p.evaluate(()=>{rd("validationPanel").open=false;readTab("map")});
    console.log("PASS: private forecast journal, dedupe, local download/import, temporal observation and no persistent record");
    for(const [toggle,panel] of [["searchToggle","mapSearchDock"],["quickToggle","quickTools"]]){
      assert.equal(await p.isVisible("#"+panel),false);
      await p.click("#"+toggle);
      assert.ok(await p.isVisible("#"+panel));
      await p.click("#"+toggle);
      assert.equal(await p.isVisible("#"+panel),false);
    }
    await p.click("#stageHudToggle");
    await p.click("#spotAstro");
    assert.ok(await p.isVisible("#legendSun"));
    await p.click("[data-tab=photo]");
    await p.click("#mapFirePanel summary");
    await p.selectOption("#fireDay",day(2));
    await p.selectOption("#mapFirePhase","rise");
    await p.fill("#fireTravel","480");
    await p.waitForFunction(()=>rd("mapFireRows").innerText.includes("10%"),null,{timeout:5000});
    assert.equal(await p.locator("#mapFireRows tr").count(),4);
    assert.ok((await p.innerText("#fireDeparture")).includes("最晚 "+day(1).slice(5)));
    await p.selectOption("#mapFirePhase","set");
    assert.ok((await p.innerText("#mapFireHeading")).includes(day(2)+" 日落"));
    await p.selectOption("#fireDay",day(1));
    await p.click("#mapFirePanel summary");
    // Simulate a morning-only cache, then move the clock to the opposite
    // bearing. The old 50 km value must not appear or affect the new score.
    await p.evaluate(()=>{
      const {lat,lon}=planner.spot, date=planner.date, minutes=planner.minutes;
      const rise=getRemoteProbePoint(lat,lon,date,360),set=getRemoteProbePoint(lat,lon,date,1080);
      if(!rise||!set||rise.key===set.key)throw Error("distinct solar probes");
      const saved=currentWxData, before=[wxCache.get(rise.key),wxCache.get(set.key)];
      const data={_received:Date.now(),_source:"Open-Meteo",time:[date+"T06:00",date+"T18:00"],
        temperature_2m:[20,20],relative_humidity_2m:[60,60],dew_point_2m:[10,10],
        precipitation_probability:[0,0],cloud_cover:[50,50],cloud_cover_low:[10,10],
        cloud_cover_mid:[30,30],cloud_cover_high:[50,50],visibility:[20000,20000],
        wind_speed_10m:[10,10],wind_direction_10m:[90,90]};
      try{
        wxCache.set(rise.key,{...data,cloud_cover_low:[17,17]});wxCache.delete(set.key);
        currentWxData=data;planner.selectTime(date,360);renderHourlyWeather();
        if(!rd("remoteProbeLabel").textContent.includes("日出")||!rd("remoteProbeValue").textContent.includes("17%"))throw Error("morning probe cache");
        planner.selectTime(date,1080);renderHourlyWeather();
        if(!rd("remoteProbeLabel").textContent.includes("日落")||!rd("remoteProbeValue").textContent.includes("無有效快取")||remoteWxData)throw Error("morning value leaked to dusk");
        wxCache.set(set.key,{...data,cloud_cover_low:[101,101],cloud_cover_high:[-1,-1]});renderHourlyWeather();
        if(!rd("remoteProbeValue").textContent.includes("缺資料"))throw Error("invalid cloud display");
        wxCache.set(set.key,{...data,cloud_cover_low:[85,85]});renderHourlyWeather();
        if(!rd("remoteProbeValue").textContent.includes("85%"))throw Error("dusk cache missing");
      }finally{
        for(const [i,k] of [rise.key,set.key].entries()){
          wxCache.delete(k);if(before[i])wxCache.set(k,before[i]);
        }
        currentWxData=saved;planner.selectTime(date,minutes);updateAll(true);
      }
    });
    await p.click("[data-tab=weather]");
    await p.click("[data-tab=photo]", { timeout: 2000 });
    for (const i of ids) await p.evaluate((i) => inspectCompareSpot("builtin:" + i), i);
    const result = await p.evaluate(() =>
      [...document.querySelectorAll("article.spot-compare-card")].map((x) => x.innerText.slice(0, 340)),
    );

    assert.equal(result.length, 6);
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [1440, 900],
    ]) {
      await p.setViewportSize({ width, height });
      // Every reading tab uses the same interactive map. Verify real bounds
      // and the map's Leaflet size after layout changes, not only display CSS.
      for(const view of ["weather","astro","photo"]){
        await p.click('[data-tab="'+view+'"]');
        await p.waitForFunction(()=>{
          const el=rd("mapContainer"),sz=map.getSize();
          return el.clientWidth>0&&el.clientHeight>0&&sz.x===el.clientWidth&&sz.y===el.clientHeight;
        });
        const boxes=await p.evaluate(()=>{
          const rect=s=>{const r=document.querySelector(s).getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height}};
          return {map:rect("#visualStage"),panel:rect(".control-panel"),nav:rect("#readingNav"),summary:rect(".split-summary"),same:document.querySelectorAll("#mapContainer").length===1};
        });
        const {map:m,panel:d,nav:n,summary:k}=boxes;
        assert.ok(boxes.same&&m.w>=200&&m.h>=200&&d.w>=250&&d.h>=200,"split usable "+JSON.stringify(boxes));
        if(width<height&&width<=820)assert.ok(Math.abs(m.h/(m.h+d.h)-0.44)<0.02,"expanded portrait map ratio "+JSON.stringify(boxes));
        assert.ok(m.b<=n.t+1&&d.b<=n.t+1,"split nav overlap "+JSON.stringify(boxes));
        assert.ok(m.b<=d.t+1||d.r<=m.l+1,"split map/data overlap "+JSON.stringify(boxes));
        assert.ok(k.t>=d.t-1&&k.b<=d.b+1,"summary offscreen "+JSON.stringify(boxes));
        const controls=await p.evaluate(()=>{
          const box=id=>{const r=rd(id).getBoundingClientRect();return {l:r.left,r:r.right,t:r.top,b:r.bottom,w:r.width}};
          const grid=document.querySelector(".split-date").getBoundingClientRect();
          return {date:box("readDate"),time:box("readTime"),left:grid.left,right:grid.right};
        });
        const {date,time,left,right}=controls;
        assert.ok([date,time].every(x=>x.w>0&&x.l>=left-1&&x.r<=right+1),"date controls overflow "+JSON.stringify(controls));
        assert.ok(date.r<=time.l+1||date.b<=time.t+1,"date/time overlap "+JSON.stringify(controls));
        if(width<=480)assert.ok(date.b<=time.t+1,"narrow native controls must stack");
      }
      await p.evaluate(()=>{
        restoreSpotView();layerPrefs.sun=true;layerPrefs.fov=true;
        chooseHour("07:00");
        const ray=()=>overlayGroup.getLayers().find(l=>l.options?.color==="#fbbf24")?.getLatLngs()?.map(x=>[x.lat,x.lng]);
        const first=ray();
        chooseHour("17:00");
        if(!first||JSON.stringify(first)===JSON.stringify(ray())||!ray())throw Error("split sun line did not follow time");
        if(!overlayGroup.getLayers().some(l=>l.options?.color==="#06b6d4"))throw Error("split FOV missing");
        if(rd("readTime").value!=="17:00"||!rd("compactForecastState").textContent.includes("17:00"))throw Error("split timeline desync");
        const sample={_received:Date.now(),_source:"Open-Meteo",time:[planner.date+"T17:00"],cloud_cover_low:[0],cloud_cover_mid:[null],cloud_cover_high:[120],precipitation_probability:[55],wind_speed_10m:[10],visibility:[30520]};
        renderCompactWeather(sample,planner.date,"17:00");
        if(rd("compactLow").textContent!=="0%"||rd("compactMid").textContent!=="—"||rd("compactHigh").textContent!=="—"||rd("compactRain").textContent!=="55%"||rd("compactVisibility").textContent!=="30.52 km")throw Error("split number guard");
        sample._received=Date.now()-31*60000;renderCompactWeather(sample,planner.date,"17:00");
        if(rd("compactLow").textContent!=="—"||rd("compactVisibility").textContent!=="—"||!rd("compactForecastState").textContent.includes("過期"))throw Error("split stale value");
        renderCompactWeather(currentWxData,planner.date,planner.clock);
      });
      // Preserve the user's manually panned view as well as the underlying
      // selected (potentially GPS) coordinates across every shared-map layout.
      const oldMapView=await p.evaluate(()=>({center:map.getCenter(),zoom:map.getZoom()}));
      const anchor=await p.evaluate(()=>{
        map.setView([planner.spot.lat+0.008,planner.spot.lon+0.006],15,{animate:false});
        const center=map.getCenter(),spot=planner.spot,marker=observerMarker.getLatLng();
        return {center:{lat:center.lat,lng:center.lng},zoom:map.getZoom(),spot:[spot.lat,spot.lon],marker:[marker.lat,marker.lng]};
      });
      const checkMapAnchor=async(label)=>{
        await p.waitForFunction(()=>{
          const el=rd("mapContainer"),size=map.getSize();
          return el.clientWidth>0&&el.clientHeight>0&&size.x===el.clientWidth&&size.y===el.clientHeight;
        });
        // Include the deferred mobile-tab refresh, not merely the first frame.
        await p.waitForTimeout(100);
        const actual=await p.evaluate(({center,zoom})=>{
          const now=map.getCenter(),spot=planner.spot,marker=observerMarker.getLatLng();
          return {shift:map.project(now,zoom).distanceTo(map.project(center,zoom)),zoom:map.getZoom(),spot:[spot.lat,spot.lon],marker:[marker.lat,marker.lng]};
        },anchor);
        assert.ok(actual.shift<=3,label+" map center drift (pixels): "+actual.shift);
        assert.equal(actual.zoom,anchor.zoom,label+" zoom changed");
        assert.deepEqual(actual.spot,anchor.spot,label+" selected GPS/spot coordinates changed");
        assert.deepEqual(actual.marker,anchor.marker,label+" observer marker moved");
      };
      await p.click("#readerMapToggle");
      assert.equal(await p.locator("#visualStage").isVisible(),false);
      assert.equal(await p.locator("#readerMapToggle").getAttribute("aria-expanded"),"false");
      await p.click('[data-tab="astro"]');
      assert.equal(await p.locator("#visualStage").isVisible(),false);
      await p.waitForTimeout(100);
      const hiddenSize=await p.evaluate(()=>({x:map.getSize().x,y:map.getSize().y}));
      assert.ok(hiddenSize.x>0&&hiddenSize.y>0,"folded map discarded its last visible size");
      await p.click('[data-tab="map"]');
      assert.equal(await p.locator("#visualStage").isVisible(),true);
      await checkMapAnchor("folded data to map");
      await p.click('[data-tab="photo"]');
      assert.equal(await p.locator("#visualStage").isVisible(),false);
      await p.click("#readerMapToggle");
      assert.equal(await p.locator("#visualStage").isVisible(),true);
      assert.equal(await p.locator("#readerMapToggle").getAttribute("aria-expanded"),"true");
      await checkMapAnchor("reopened shared map");
      await p.click('[data-tab="weather"]');
      await checkMapAnchor("weather");
      await p.click('[data-tab="astro"]');
      await checkMapAnchor("astro");
      await p.click('[data-tab="map"]');
      await checkMapAnchor("full map");
      await p.evaluate(({center,zoom})=>map.setView(center,zoom,{animate:false}),oldMapView);
      assert.equal(await p.locator(".control-panel").isVisible(),false);
      assert.equal(await p.locator("#foldBtn").isVisible(),true);
      const skyCards=await p.locator(".sky-planner-card").count();
      assert.equal(skyCards,3,"mobile map should expose Sun, Moon and Milky Way cards");
      await p.setViewportSize({width:390,height:844});
      const skyLayout=await p.evaluate(()=>{
        const strip=document.querySelector(".sky-planner-strip"),cards=[...document.querySelectorAll(".sky-planner-card")];
        return {stripWidth:strip.clientWidth,widths:cards.map(c=>c.getBoundingClientRect().width),
          textFits:cards.every(c=>[...c.querySelectorAll("span,small")].every(el=>el.scrollWidth<=el.clientWidth+1)),
          hint:document.querySelector(".sky-planner-hint")?.textContent||"",
          lastCard:cards[2].getBoundingClientRect().width};
      });
      assert(skyLayout.widths.every(w=>w<=skyLayout.stripWidth+1),"mobile sky cards must fit the viewport without exposing clipped cards");
      assert(skyLayout.textFits,"mobile sky card values must remain readable without ellipsis");
      assert.match(skyLayout.hint,/左右滑動.*月亮.*銀河/,"the carousel must explain how to reach the remaining sky cards");
      await p.locator(".sky-planner-strip").evaluate(el=>el.scrollTo({left:el.scrollWidth,behavior:"instant"}));
      await p.waitForFunction(()=>document.querySelector(".sky-planner-strip").scrollLeft>0);
      await p.setViewportSize({width:1280,height:720});
      await p.waitForFunction(()=>rd("skySunPosition").textContent.includes("方位")&&!rd("skySunPosition").textContent.includes("—°"));
      await p.waitForFunction(()=>rd("skyMoonEvents").textContent.includes("照明")&&!rd("skyMoonEvents").textContent.includes("—%"));
      await p.waitForFunction(()=>rd("skyGcPosition").textContent.includes("方位")&&!rd("skyGcPosition").textContent.includes("—°"));
      // Selecting another planned time must update the sky cards with the existing ephemeris.
      const skyTimeBefore=await p.locator("#timeDisplay").textContent();
      await p.evaluate(()=>chooseHour("18:00"));
      const skyAfter=await p.evaluate(()=>{
        const hh=String(Math.floor(planner.minutes/60)).padStart(2,"0"),mm=String(planner.minutes%60).padStart(2,"0");
        const date=new Date(Date.parse(`${planner.date}T${hh}:${mm}:00+08:00`));
        const sun=getSunPosition(planner.spot.lat,planner.spot.lon,date);
        return {time:rd("timeDisplay").textContent,card:rd("skySunPosition").textContent,expected:`方位 ${sun.az.toFixed(0)}° · 仰角 ${sun.alt.toFixed(1)}°`};
      });
      assert.notEqual(skyAfter.time,skyTimeBefore,"time control should change");
      assert.equal(skyAfter.card,skyAfter.expected,"sky card should recalculate for the selected time");
      // All timeline states reserve exactly the rendered height (incl. nav).
      const timelineCheck=async(folded,expected)=>{
        await p.waitForFunction(({folded,expected})=>{
          const m=rd("visualStage").getBoundingClientRect(), n=rd("readingNav").getBoundingClientRect(), t=document.querySelector(".timeline-bar"),r=t.getBoundingClientRect();
          const height=folded?0:r.height;
          return Math.abs(height-expected)<=1&&Math.abs(m.bottom-(n.top-height))<=1&&(folded||Math.abs(r.bottom-n.top)<=1);
        },{folded,expected});
        const layering=await p.evaluate(()=>{
          const z=s=>Number(getComputedStyle(document.querySelector(s)).zIndex);
          return [z(".timeline-bar"),z("#readingNav"),z("#cctvPreviewModal"),z("#camModal"),z("#toastBox")];
        });
        assert.ok(layering.every((z,i)=>i===0||z>layering[i-1]),"timeline/nav/modal/satellite/toast ordering "+layering);
      };
      await timelineCheck(false,height<=490?124:178);
      await p.click("#spotNudgeToggle");
      await timelineCheck(false,height<=490?174:228);
      await p.click("#spotNudgeToggle");
      await timelineCheck(false,height<=490?124:178);
      await p.click("#foldBtn");
      await timelineCheck(true,0);
      await p.click("#foldBtn");
      await timelineCheck(false,height<=490?124:178);
      await p.click('[data-tab="photo"]');
      await p.evaluate(
        async ({ ids, towns, dates }) => {
          const chk = (v, msg) => {
            if (!v) throw Error(msg);
          };
          for (const date of dates)
            for (const period of ["dawn", "dusk"]) {
              document.querySelector("#compareDate").value = date;
              document.querySelector("#comparePeriod").value = period;
              renderSpotComparePanel();
              const cards = [...document.querySelectorAll("article.spot-compare-card")].map(
                (x) => x.innerText,
              );
              for (const i of ids) {
                const c = cards.find((x) => x.includes(towns[i][0]));
                chk(
                  c &&
                    c.includes(towns[i][1] + towns[i][2]) &&
                    c.includes("18°C") &&
                    c.includes("降雨機率 0%") &&
                    c.includes(date) &&
                    c.includes("條件分數"),
                  c,
                );
              }
              chk(document.documentElement.scrollWidth <= innerWidth, "overflow");
            }
          await Promise.all([inspectCompareSpot("builtin:0"), inspectCompareSpot("builtin:1")]);
          chk(planner.spot.lat === TAIWAN_SPOTS[1].lat, "race");
          for (const i of ids) {
            const spot = TAIWAN_SPOTS[i];
            planner.selectSpot(spot.lat, spot.lon, spot.elev, spot.name);
            renderCwaNearestStations();
            chk(
              document.querySelector("#cwaStationsList").innerText.includes(towns[i][2]),
              "missing station " + i,
            );
          }
          const a = TAIWAN_SPOTS[1];
          planner.selectSpot(a.lat, a.lon, a.elev, a.name);
          readTab("weather");
          renderCwaNearestStations();
          chk(document.querySelector("#cwaStationsList").innerText.includes("北投區"), "station");
          readTab("map");
          if (!forecastCloudOverlayActive) toggleForecastCloudOverlay();
        },
        { ids, towns, dates: [0, 1, 2, 6].map(day) },
      );
      await p.waitForFunction(() => regionalWindCache.length > 0, null, { timeout: 5000 });
      const rays = await p.evaluate(() => [
        document.querySelectorAll('path[stroke="#facc15"],path[stroke="#f43f5e"]').length,
        forecastCloudOverlayActive,
        regionalWindCache.length,
      ]);
      assert(rays[0] >= 2 && rays[1] && rays[2], JSON.stringify(rays));
      await p.evaluate(async () => {
        const assertMap = (x, label) => {
          if (!x) throw Error(label);
        };
        map.invalidateSize({ animate: false });
        const origin = planner.spot;
        const zoom = map.getZoom();
        const center = map.getCenter();
        const prev = localStorage.getItem(STORAGE_KEY_BASEMAP);
        switchBaseMap("googleHybrid");
        for (const z of [8, 14, 20]) {
          map.setView([origin.lat, origin.lon], z, { animate: false });
          const px = map.latLngToContainerPoint(
            projectDestination(origin.lat, origin.lon, 90, mapGuideDistance(90)),
          );
          const x = map.latLngToContainerPoint([origin.lat, origin.lon]).x;
          const width = map.getSize().x;
          assertMap(
            Math.abs(px.x - x - (width - x) * mapGuideFraction()) < 3,
            "ray zoom " + z + " " + [px.x, x, width],
          );
        }
        map.setView(center, zoom, { animate: false });
        switchBaseMap(prev);
        const stamp = windFieldHour();
        const field = regionalWindCache[0];
        const testField = {
          ...field,
          modelPoints: field.modelPoints.map(() => ({ lat: center.lat, lon: center.lng })),
        };
        changeForecastCloudField("cloud_cover_low");
        renderRegionalWind(testField, stamp);
        assertMap(
          weatherGridKey && document.querySelector("#regionalWindStatus").textContent.includes("低雲"),
          "low clouds",
        );
        renderRegionalWind(testField, "2099-12-31T12:00");
        assertMap(!weatherGridKey && !regionalWindView, "stale grid");
        assertMap(
          weatherIndexForStamp({ time: ["2026-01-01T00:00"] }, "2026-01-01T01:00") === -1,
          "wrong hour",
        );
        renderRegionalWind(testField, stamp);
        const pt = map.getCenter();
        map.fire("click", { latlng: pt });
        await Promise.all([...weatherPointRequests.values()]);
        await new Promise((r) => requestAnimationFrame(r));
        assertMap(
          planner.spot === origin &&
            document.querySelector(".weather-point-card")?.innerText.includes("總雲量") && document.querySelector(".weather-point-card")?.innerText.includes("15 km"),
          "popup",
        );
        await new Promise(r=>setTimeout(r,500));
        const card = document.querySelector(".weather-point-card strong");
        const bounds = card.getBoundingClientRect();
        const hit = document.elementFromPoint(bounds.left + 10, bounds.top + 7);
        assertMap(card.contains(hit), "popup heading obscured: " + JSON.stringify([innerWidth,innerHeight,bounds,hit?.className,map.getSize()]));
        const mins = planner.minutes;
        planner.selectTime(planner.date, (mins + 60) % 1440);
        updateAll(true);
        assertMap(!activeWeatherPopup, "popup time");
        assertMap(!document.getElementById("visualStage").classList.contains("inspect-point"), "toolbar restore");
        planner.selectTime(planner.date, mins);
        setMapContentMode("weather");
        renderRegionalWind(field, stamp);
        assertMap(regionalWindView?.particles.length > 0 && regionalWindFrame !== null, "wind motion");
        setWeatherLayer("clouds");
        assertMap(regionalWindFrame === null, "stop wind");
        setMapContentMode("spot");
        assertMap(!weatherGridKey && !regionalWindView, "close layers");
        readTab("photo");
      });
    }
    await p.evaluate(async () => {
      if (weatherPointKey(25.001, 121) === weatherPointKey(25.002, 121)) throw Error("point cache");
      planner.selectTime("2026-12-31", 1439);
      if (planner.clock !== "23:59" || planner.date !== "2026-12-31") throw Error("clock");
      planner.selectTime("2027-01-01", 0);
      if (planner.clock !== "00:00" || planner.date !== "2027-01-01") throw Error("midnight");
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
      localStorage.setItem("tw_ss_tdx_id","test-id");
      sessionStorage.setItem("tw_ss_tdx_secret","test-secret");
    });
    privateFixture=true;
    await p.goto("https://test.invalid/");
    await p.waitForFunction(()=>typeof privateMode!=="undefined"&&privateMode&&currentWxData&&freshForecast(currentWxData));
    await p.evaluate(async()=>{
      if(cwaApiKey||tdxCredentials.id||tdxCredentials.secret||!cwaAvailable())throw Error("Private mode leaked local credentials");
      await refreshCwaObservations(true);
      if(cwaStationsCache?.length<1)throw Error("Private CWA station relay not used");
      openSettingsModal();
      if(!document.getElementById("localApiSettings").hidden||document.getElementById("privateApiInfo").hidden)throw Error("Private credentials not hidden");
    });
    await p.setViewportSize({width:390,height:844});
    assert.equal(await p.locator("#cwaKeyInput").isVisible(),false);
    assert.equal(await p.locator("#tdxSecretInput").isVisible(),false);
    assert.equal(await p.locator("#privateApiInfo").isVisible(),true);
    assert.ok(!privateRequests.some(r=>r.path==="/api/status"),"Private configuration status must not auto-query");
    await p.evaluate(async()=>{
      await Promise.all([checkPrivateStatus(),checkPrivateStatus()]);
      const out=rd("privateStatusResult").textContent;
      if(!out.includes("邀請身分已驗證")||!out.includes("CWA：設定具備，連線待實測")||!out.includes("TDX 道路鏡頭：設定不完整")||!out.includes("阿里山林鐵：未啟用"))throw Error("Private config diagnostic");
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
    const railCalls=()=>privateRequests.filter(r=>r.path.startsWith("/api/tdx/rail/"));
    assert.equal(railCalls().length,0);
    await p.evaluate(async()=>{
      readTab("photo");rd("railPanel").open=true;renderRailPanel();
      rd("railDate").value=railToday(Date.now()+RAIL_DAY);rd("railTrainNo").value="0123";renderRailPanel();
      if(!rd("railLiveLoad").disabled||rd("railScheduleLoad").disabled)throw Error("rail date controls");
      await requestRail("timetable");
      if(!rd("railResults").textContent.includes("08:10")||!rd("railResults").textContent.includes("加班車"))throw Error("rail schedule");
      if(rd("railSectionControls").hidden||rd("railSectionUse").disabled)throw Error("rail timetable section");
      railLightUseSection();
      if(rd("railLightConfirmed").checked||!rd("railLightSource").textContent.includes("0123 次表定區間"))throw Error("rail light source");
      rd("railLightConfirmed").checked=true;renderRailLightPanel();
      if(!rd("railLightWindow").textContent.includes("08:10–10:00")||!rd("railLightWindow").textContent.includes("不是機位通過時間"))throw Error("rail light bracket");
      const choice=railCache.get("timetable/"+rd("railDate").value+"/0123"),received=choice.received;
      choice.received=Date.now()-900001;renderRailLightPanel();
      if(!rd("railLightSource").textContent.includes("過期")||rd("railLightWindow").textContent)throw Error("rail light stale timetable");
      choice.received=received;rd("railLightPanel").open=false;

      await requestRail("timetable");
      rd("railDate").value=railToday();renderRailPanel();
      if(rd("railLiveLoad").disabled||rd("railResults").textContent.includes("08:10"))throw Error("rail exact date");
      await requestRail("live");
      if(!rd("railLiveResult").textContent.includes("0 分鐘")||!rd("railLiveResult").textContent.includes("非 GPS"))throw Error("rail live");
      rd("railDate").value=railToday(Date.now()+RAIL_DAY);renderRailPanel();
      if(!rd("railLiveResult").textContent.includes("非今日")||!rd("railLiveLoad").disabled)throw Error("rail future live");
      rd("railDate").value=railToday();railCache.get("live/"+railToday()+"/0123").received=Date.now()-31000;renderRailPanel();
      if(!rd("railLiveResult").textContent.includes("逾30秒")||rd("railLiveResult").textContent.includes("0 分鐘"))throw Error("rail expiry");
      rd("railPanel").open=false;
    });
    assert.equal(railCalls().length,2);assert.ok(railCalls().every(r=>r.method==="GET"&&!r.search&&!r.auth));
    assert.deepEqual(privateDirectRequests,[]);assert.deepEqual(errors,[]);
    console.log("PASS: private railway manual queries, date identity, cache and expired live data");
    await p.evaluate(async()=>{
      rd("afrPanel").open=true;rd("afrTrainNo").value="01";renderAfrPanel();
      await requestAfr();await requestAfr();
      const out=rd("afrResults");
      if(!out.textContent.includes("09:00")||!out.textContent.includes("不代表指定日期營運")||!out.textContent.includes("未知 三"))throw Error("AFR general timetable");
      afrCache.get("01").received=Date.now()-900001;renderAfrPanel();
      if(out.textContent.includes("09:00")||!out.textContent.includes("已過"))throw Error("AFR expired");
      rd("afrPanel").open=false;
    });
    assert.equal(railCalls().length,3);
    assert.equal(railCalls().filter(r=>r.path.includes("/afr/")).length,1);
    assert.deepEqual(privateDirectRequests,[]);assert.deepEqual(errors,[]);
    console.log("PASS: AFR general timetable manual only, unknown weekday and expiry");
    await p.evaluate(()=>{
      rd("railNoticePanel").open=true;
      rd("railNoticeDate").value="2026-12-25";
      renderRailNoticePanel(Date.parse("2026-12-20T12:00:00+08:00"));
      const out=rd("railNoticeResults");
      if(out.querySelectorAll("button").length!==2||!out.textContent.includes("不發送"))throw Error("private rail notice preparation");
      rd("railNoticeDate").value="2027-01-01";renderRailNoticePanel(Date.parse("2026-12-20T12:00:00+08:00"));
      if(out.querySelector("button")||!out.textContent.includes("5372"))throw Error("notice outside TDX horizon");
      rd("railNoticePanel").open=false;
    });
    assert.equal(railCalls().length,3);
    console.log("PASS: official notices manual preparation, horizon and no API calls");
    const roadCalls=()=>privateRequests.filter(r=>r.path.startsWith("/api/tdx/road/"));
    assert.equal(roadCalls().length,0);
    await p.evaluate(async()=>{
      readTab("weather");rd("roadPanel").open=true;renderRoadPanel();
      if(rd("roadControls").hidden||rd("roadLoad").disabled)throw Error("road controls");
      await loadRoadEvents();const out=rd("roadResults");
      if(!out.textContent.includes("全封閉")||!out.textContent.includes("落石")||!out.textContent.includes("回傳可能不完整"))throw Error("road closure / coverage");
      if(out.scrollWidth>out.clientWidth+1)throw Error("road overflow");
      rd("roadFilter").value="台9線";renderRoadPanel();
      if(!out.textContent.includes("不代表路線無事故")||out.textContent.includes("全封閉"))throw Error("road local filter");
      rd("roadFilter").value="";renderRoadPanel();await loadRoadEvents();
      rd("roadKind").value="road/planned/Highway";renderRoadPanel();
      if(out.textContent.includes("全封閉"))throw Error("road exact dataset");
      await loadRoadEvents();if(!out.textContent.includes("不推算本刻")||!out.textContent.includes("08:00"))throw Error("road planned");
      roadCache.get("road/planned/Highway").received=Date.now()-900001;renderRoadPanel();
      if(!out.textContent.includes("過期")||out.textContent.includes("全封閉"))throw Error("road expiry");
      rd("roadPanel").open=false;
    });
    assert.equal(roadCalls().length,2);assert.ok(roadCalls().every(r=>r.method==="GET"&&!r.search&&!r.auth));
    assert.deepEqual(privateDirectRequests,[]);assert.deepEqual(errors,[]);
    console.log("PASS: private road events, closure, local filter, coverage and expiry");
    const parkingCalls=()=>privateRequests.filter(r=>r.path.startsWith("/api/tdx/parking/"));
    assert.equal(parkingCalls().length,0);
    await p.evaluate(async()=>{
      readTab("weather");planner.selectSpot(25.12,121.4,5,"測試停車機位");
      rd("parkingPanel").open=true;renderParkingPanel();
      if(rd("parkingControls").hidden||rd("parkingLoad").disabled)throw Error("parking controls");
      await loadParkingCatalog();const out=rd("parkingResults");
      if(!out.textContent.includes("測試景區停車場")||!out.textContent.includes("直線 0.00 km"))throw Error("parking candidate");
      await requestParking("park-fixture");
      if(!out.textContent.includes("小客車空位 0 / 10"))throw Error("parking zero");
      parkingCache.get("parking/live/Tourism/park-fixture").received=Date.now()-31000;renderParkingPanel();
      if(out.textContent.includes("小客車空位 0 / 10")||!out.textContent.includes("空位未知"))throw Error("parking expiry");
      if(out.scrollWidth>out.clientWidth+1)throw Error("parking overflow");
      planner.selectSpot(23,120,5,"其他機位");renderParkingPanel();
      if(out.textContent.includes("測試景區停車場"))throw Error("parking stale spot");
      rd("parkingPanel").open=false;
    });
    assert.equal(parkingCalls().length,2);assert.ok(parkingCalls().every(r=>r.method==="GET"&&!r.search&&!r.auth));
    assert.deepEqual(privateDirectRequests,[]);assert.deepEqual(errors,[]);
    console.log("PASS: private tourism parking, local distance, zero, expiry and manual queries");
    const privateTdxCalls=()=>privateRequests.filter(r=>r.path.startsWith("/api/tdx/cctv/"));
    assert.equal(privateTdxCalls().length,0,"private TDX must not load in background");
    await p.evaluate(()=>{openSettingsModal();requestPrivateTdxCctv()});
    await p.waitForFunction(()=>tdxState==="ready" && !tdxRequest);
    assert.equal(privateTdxCalls().length,3);
    assert.ok(privateTdxCalls().some(r=>r.path==="/api/tdx/cctv/Freeway"));
    assert.ok(privateTdxCalls().some(r=>r.path==="/api/tdx/cctv/Highway"));
    assert.ok(privateTdxCalls().every(r=>!r.search&&!r.auth&&r.method==="GET"));
    await p.evaluate(()=>{
      if(tdxCameras.length!==3||tdxCredentials.id||tdxCredentials.secret)throw Error("TDX relay");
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
