// J2000 bright-star positions, RA in hours, Dec in degrees. Approximate visual magnitudes.
const starChartCatalog=[["天狼星","Sirius",6.7525,-16.7161,-1.46,"大犬座"],["老人星","Canopus",6.3992,-52.6957,-0.74,"船底座"],["大角星","Arcturus",14.261,19.1824,-0.05,"牧夫座"],["織女星","Vega",18.6156,38.7837,0.03,"天琴座"],["五車二","Capella",5.2782,45.998,0.08,"御夫座"],["參宿七","Rigel",5.2423,-8.2016,0.13,"獵戶座"],["南河三","Procyon",7.655,5.225,0.34,"小犬座"],["參宿四","Betelgeuse",5.9195,7.407,0.5,"獵戶座"],["河鼓二","Altair",19.8464,8.8683,0.77,"天鷹座"],["畢宿五","Aldebaran",4.5987,16.5093,0.85,"金牛座"],["角宿一","Spica",13.4199,-11.1613,0.97,"室女座"],["北河三","Pollux",7.7553,28.0262,1.14,"雙子座"],["心宿二","Antares",16.4901,-26.432,1.06,"天蠍座"],["北河二","Castor",7.5767,31.8883,1.58,"雙子座"],["北極星","Polaris",2.5303,89.2641,1.98,"小熊座"],["天津四","Deneb",20.6905,45.2803,1.25,"天鵝座"],["軒轅十四","Regulus",10.1395,11.9672,1.35,"獅子座"],["參宿一","Alnitak",5.6793,-1.9426,1.74,"獵戶座"],["參宿二","Alnilam",5.6036,-1.2019,1.69,"獵戶座"],["參宿三","Mintaka",5.5334,-0.2991,2.23,"獵戶座"],["天璇","Merak",11.0307,56.3824,2.37,"大熊座"],["天樞","Dubhe",11.0621,61.7508,1.79,"大熊座"],["天璣","Phecda",11.8972,53.6948,2.44,"大熊座"],["仙后座 Schedar","Schedar",0.6751,56.5373,2.23,"仙后座"]];
function starChartHorizontal(A, rows, date, lat, lon) {
  if(!A||!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(+date)||Math.abs(lat)>90||Math.abs(lon)>180)return [];
  const obs=new A.Observer(lat,lon,0),t=new A.AstroTime(date),rot=A.Rotation_EQJ_EQD(t),r=Math.PI/180;
  return rows.map(([name,english,ra,dec,mag,group])=>{
    const d=dec*r,h=ra*15*r;
    const v=new A.Vector(Math.cos(d)*Math.cos(h),Math.cos(d)*Math.sin(h),Math.sin(d),t);
    const q=A.EquatorFromVector(A.RotateVector(rot,v));
    const p=A.Horizon(t,obs,q.ra,q.dec,null);
    return {name,english,mag,group,az:p.azimuth,alt:p.altitude};
  });
}
if(typeof module==="object"&&module.exports)module.exports={starChartCatalog,starChartHorizontal};
