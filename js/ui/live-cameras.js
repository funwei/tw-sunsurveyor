(function () {
  "use strict";

  const LIVE_CAMERA_SOURCES = [
    {name:"陽明山",place:"陽明山國家公園",region:"north",kinds:["sky","sunset"],view:"山區天空、草原與遠眺",agency:"陽明山國家公園管理處",url:"https://www.ymsnp.gov.tw/ch/sglarticle/live-cam-overview"},
    {name:"東北角海岸",place:"龍洞灣、外澳等",region:"north",kinds:["sky","sea","sunset"],view:"海岸天空、海況與日落",agency:"東北角及宜蘭海岸國家風景區管理處",url:"https://www.necoast-nsa.gov.tw/Live-Streaming.aspx?a=3296&l=1"},
    {name:"八仙山",place:"台中和平",region:"central",kinds:["sky"],view:"山林與天候",agency:"林業保育署",url:"https://www.forest.gov.tw/0010158"},
    {name:"阿里山小笠原平台",place:"嘉義阿里山",region:"central",kinds:["sky","sunset"],view:"日出、群山與天空",agency:"林業保育署",url:"https://www.forest.gov.tw/0010156"},
    {name:"二延平步道",place:"嘉義隙頂",region:"central",kinds:["sky","sunset"],view:"雲海、夕陽與遠景",agency:"阿里山國家風景區管理處",url:"https://www.ali-nsa.net/zh-tw/live-camera/5"},
    {name:"生力農場",place:"嘉義隙頂",region:"central",kinds:["sky","sunset"],view:"山景、雲瀑與茶園",agency:"阿里山國家風景區管理處",url:"https://www.ali-nsa.net/zh-tw/live-camera/6"},
    {name:"二寮觀日平台",place:"台南左鎮",region:"south",kinds:["sky","sunset"],view:"晨曦、雲海與平原",agency:"西拉雅國家風景區管理處",url:"https://www.siraya-nsa.gov.tw/zh-tw/service/live-camera/1"},
    {name:"墾丁觀海樓",place:"屏東墾丁",region:"south",kinds:["sky","sea","sunset"],view:"三面海景、天空與夕陽",agency:"林業保育署",url:"https://www.forest.gov.tw/0010159"},
    {name:"太平山景觀平台",place:"宜蘭大同",region:"east",kinds:["sky","sunset"],view:"高山景觀與雲海",agency:"林業保育署",url:"https://www.forest.gov.tw/0010162"},
    {name:"石梯坪",place:"花蓮豐濱",region:"east",kinds:["sky","sea","sunset"],view:"海岸地形、太平洋與日出",agency:"東部海岸國家風景區管理處",url:"https://www.eastcoast-nsa.gov.tw/zh-tw/service/live-camera/6/"},
    {name:"帆船鼻",place:"台東綠島",region:"east",kinds:["sky","sea","sunset"],view:"海岬草原、海景與日出",agency:"東部海岸國家風景區管理處",url:"https://www.eastcoast-nsa.gov.tw/zh-tw/service/live-camera/18/"}
  ];
  const REGIONS = [["all","全台"],["north","北部"],["central","中部"],["south","南部"],["east","東部"]];
  const KINDS = [["all","全部"],["sky","天空／雲況"],["sunset","日出／夕陽"],["sea","海景"]];
  let selectedRegion = "all", selectedKind = "all";

  function makeFilterButton(label, group, value, selected) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "live-camera-filter";
    button.textContent = label;
    button.dataset.value = value;
    button.setAttribute("aria-pressed", String(selected));
    button.addEventListener("click", function () {
      if (group === "region") selectedRegion = value;
      else selectedKind = value;
      renderLiveCameraPanel();
    });
    return button;
  }

  function renderLiveCameraPanel() {
    const panel = document.getElementById("liveCameraPanel");
    if (!panel || !panel.open) return;
    const regionBox = document.getElementById("liveCameraRegions");
    const kindBox = document.getElementById("liveCameraKinds");
    const list = document.getElementById("liveCameraList");
    const status = document.getElementById("liveCameraStatus");
    if (!regionBox || !kindBox || !list || !status) return;

    regionBox.replaceChildren(...REGIONS.map(([value,label]) => makeFilterButton(label,"region",value,selectedRegion===value)));
    kindBox.replaceChildren(...KINDS.map(([value,label]) => makeFilterButton(label,"kind",value,selectedKind===value)));
    const items = LIVE_CAMERA_SOURCES.filter(camera =>
      (selectedRegion === "all" || camera.region === selectedRegion) &&
      (selectedKind === "all" || camera.kinds.includes(selectedKind))
    );
    list.replaceChildren();
    for (const camera of items) {
      const card = document.createElement("article");
      card.className = "live-camera-card";
      const title = document.createElement("strong");
      title.className = "live-camera-name";
      title.textContent = camera.name;
      const place = document.createElement("div");
      place.className = "live-camera-place";
      place.textContent = camera.place + "｜" + camera.view;
      const source = document.createElement("div");
      source.className = "live-camera-source";
      source.textContent = "官方來源：" + camera.agency;
      const link = document.createElement("a");
      link.className = "readerBtn live-camera-link";
      link.href = camera.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "開啟官方影像";
      card.append(title,place,source,link);
      list.append(card);
    }
    status.textContent = "顯示 " + items.length + " 個官方影像入口。影像只在官方頁開啟，本頁不預載影片。";
  }

  window.renderLiveCameraPanel = renderLiveCameraPanel;
  window.liveCameraCatalog = LIVE_CAMERA_SOURCES;
})();