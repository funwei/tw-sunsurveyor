// Interactive horizon chart. North is up, east right. No device compass required.
(() => {
  const dialog=document.createElement("dialog");
  dialog.id="star-chart";
  dialog.setAttribute("aria-label","互動星圖");
  dialog.style.cssText="width:min(94vw,620px);max-height:88vh;overflow:auto;background:#101b30;color:#e3efff;border:1px solid #496381;border-radius:16px;padding:14px";
  dialog.innerHTML='<header style="display:flex;justify-content:space-between;align-items:center"><strong>互動星圖</strong><button type="button" id="sc-close">關閉</button></header><p id="sc-place"></p><label>搜尋亮星 <input id="sc-search" type="search" placeholder="例如 天狼星 / Sirius"></label><select id="sc-stars" aria-label="選擇亮星" style="width:100%;margin:6px 0"></select><canvas id="sc-canvas" width="640" height="640" style="width:100%;height:auto;display:block" aria-label="北上東右的地平星圖"></canvas><div id="sc-read" role="status"></div><p><label>時間 <input id="sc-time" type="range" min="0" max="1439" step="1" style="width:100%"></label><span id="sc-stamp"></span></p><small>北上、東右的地平投影。圓心為天頂，外圈為地平線。僅顯示亮星，未計入地形、遮蔽物與大氣折射。白天也可用於規劃。</small>';
  document.body.append(dialog);
  const el=id=>document.getElementById("sc-"+id);
  const button=document.createElement("button");
  button.type="button";button.className="btn-tool";button.textContent="開啟互動星圖";
  const root=document.getElementById("astroNight");
  if(!root)return;
  root.before(button);
  let selected="天狼星",points=[];
  const lines=[["參宿一","參宿二"],["參宿二","參宿三"],["參宿一","參宿四"],["參宿三","參宿七"],["北河二","北河三"],["天樞","天璇"],["天樞","天璣"]];
  function draw(){
    if(typeof Astronomy==="undefined"){el("read").textContent="星曆引擎尚未載入";return}
    const m=Number(el("time").value),date=new Date(Date.parse(planner.date+"T00:00:00+08:00")+m*60000);
    const {lat,lon,label}=planner.spot;
    el("place").textContent=label+" · "+lat.toFixed(4)+"°, "+lon.toFixed(4)+"°";
    el("stamp").textContent=planner.date+" "+String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0")+" UTC+8";
    const rows=starChartHorizontal(Astronomy,starChartCatalog,date,lat,lon);
    const c=el("canvas"),g=c.getContext("2d"),cx=320,cy=320,R=278;
    g.clearRect(0,0,640,640);g.fillStyle="#0a1227";g.beginPath();g.arc(cx,cy,R,0,Math.PI*2);g.fill();
    const project=p=>{const a=p.az*Math.PI/180,r=R*(90-p.alt)/90;return {x:cx+r*Math.sin(a),y:cy-r*Math.cos(a)}};
    g.strokeStyle="#33465e";g.lineWidth=1;
    for(const r of [R,R*2/3,R/3]){g.beginPath();g.arc(cx,cy,r,0,Math.PI*2);g.stroke()}
    g.fillStyle="#a6bfd8";g.font="22px system-ui";g.textAlign="center";g.textBaseline="middle";
    for(const [a,n] of [[0,"北"],[90,"東"],[180,"南"],[270,"西"]]){
      const p=project({az:a,alt:0});g.fillText(n,cx+(p.x-cx)*1.08,cy+(p.y-cy)*1.08);
    }
    points=rows.filter(p=>p.alt>=0).map(p=>({...p,...project(p)}));
    const lookup=new Map(points.map(p=>[p.name,p]));
    g.strokeStyle="#516888";g.lineWidth=1.5;
    for(const [a,b] of lines){const p=lookup.get(a),q=lookup.get(b);if(!p||!q)continue;g.beginPath();g.moveTo(p.x,p.y);g.lineTo(q.x,q.y);g.stroke()}
    for(const p of points){
      g.fillStyle=p.name===selected?"#ffd36c":"#d7e8ff";
      g.beginPath();g.arc(p.x,p.y,Math.max(2,5-p.mag*1.1),0,Math.PI*2);g.fill();
      if(p.name===selected||p.mag<1){g.font="18px system-ui";g.textAlign="left";g.fillText(p.name,p.x+7,p.y-10)}
    }
    const p=rows.find(p=>p.name===selected);
    el("read").textContent=p?p.name+" · "+p.group+" · 方位 "+p.az.toFixed(1)+"° / 仰角 "+p.alt.toFixed(1)+"°"+(p.alt<0?" · 地平線下":""):"請選擇亮星";
  }
  function options(){
    const q=el("search").value.trim().toLowerCase(),s=el("stars");
    const matches=starChartCatalog.filter(r=>[r[0],r[1],r[5]].some(v=>v.toLowerCase().includes(q)));
    s.replaceChildren(...matches.map(r=>new Option(r[0]+" · "+r[5],r[0])));
    s.value=selected;
    if(s.selectedIndex<0&&matches.length){selected=matches[0][0];s.value=selected}
    s.disabled=!matches.length;
    draw();
  }
  button.onclick=()=>{el("time").value=planner.minutes;el("search").value="";options();dialog.showModal()};
  el("close").onclick=()=>dialog.close();
  el("search").oninput=options;
  el("stars").onchange=()=>{selected=el("stars").value;draw()};
  el("time").oninput=draw;
  el("canvas").onclick=e=>{
    const rect=e.currentTarget.getBoundingClientRect(),x=(e.clientX-rect.left)*640/rect.width,y=(e.clientY-rect.top)*640/rect.height;
    const p=points.map(p=>({p,d:Math.hypot(p.x-x,p.y-y)})).sort((a,b)=>a.d-b.d)[0];
    if(p&&p.d<24){selected=p.p.name;el("search").value="";options()}
  };
})();
