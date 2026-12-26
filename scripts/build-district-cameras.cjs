// Match published camera coordinates to township boundaries. One candidate per district.
const fs = require("node:fs");
const atlas = require("taiwan-atlas/towns-10t.json");
const {scale, translate} = atlas.transform;
const arcs = atlas.arcs.map(arc => {
  let x=0,y=0;
  return arc.map(([dx,dy]) => {x+=dx;y+=dy;return [x*scale[0]+translate[0],y*scale[1]+translate[1]]});
});
function ring(indices) {
  return indices.flatMap(i => i<0 ? [...arcs[~i]].reverse() : arcs[i]);
}
function inside(x,y,points) {
  let yes=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++) {
    const [a,b]=points[i],[c,d]=points[j];
    if((b>y)!==(d>y) && x < (c-a)*(y-b)/(d-b)+a) yes=!yes;
  }
  return yes;
}
const districts=atlas.objects.towns.geometries.map(g=>{
  const polygons=(g.type==="Polygon"?[g.arcs]:g.arcs).map(p=>p.map(ring));
  const outer=polygons.flatMap(p=>p[0]);
  const bounds=[Math.min(...outer.map(p=>p[0])),Math.min(...outer.map(p=>p[1])),Math.max(...outer.map(p=>p[0])),Math.max(...outer.map(p=>p[1]))];
  return {county:g.properties.COUNTYNAME.replace(/台/g,"臺"),district:g.properties.TOWNNAME.replace(/台/g,"臺"),polygons,bounds,camera:null};
});
const sources=[
  ["local","臺中市政府交通局"],["tainan","臺南市政府交通局"],["keelung","基隆市政府交通處"],["thb","交通部公路局"],["freeway","交通部高速公路局"]
];
for(const [source,agency] of sources) {
  const rows=JSON.parse(fs.readFileSync("data/"+source+"-cameras.json","utf8"));
  for(const [lat,lon,url,name] of rows) {
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||typeof url!=="string")continue;
    const d=districts.find(d=>{
      const [a,b,c,e]=d.bounds;
      return lon>=a&&lon<=c&&lat>=b&&lat<=e&&d.polygons.some(p=>inside(lon,lat,p[0])&&!p.slice(1).some(h=>inside(lon,lat,h)));
    });
    if(d&&!d.camera)d.camera={lat,lon,url,name:String(name||"道路鏡頭").slice(0,120),source,agency};
  }
}
const items=districts.map(({county,district,camera})=>({county,district,camera}))
  .sort((a,b)=>(a.county+a.district).localeCompare(b.county+b.district,"zh-Hant"));
fs.writeFileSync("data/district-cameras.json",JSON.stringify({version:1,items})+"\n");
console.log("Districts:",items.length,"with candidates:",items.filter(d=>d.camera).length);
