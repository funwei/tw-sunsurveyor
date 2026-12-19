const fs=require("node:fs");
const path=require("node:path");
function buildPrivateAssets(root=path.resolve(__dirname,"..")){
  const html=fs.readFileSync(path.join(root,"index.html"),"utf8");
  if(!html.includes("</head>")||html.includes('name="tw-private-mode"'))throw Error("Invalid source HTML");
  const out={"/index.html":["text/html; charset=utf-8",html.replace("</head>",'<meta name="tw-private-mode" content="1"></head>')]};
  for(const [,file] of html.matchAll(/(?:src|href)="\.\/((?:js|css)\/[a-zA-Z0-9_/-]+\.(?:js|css))(?:\?[^"]*)?"/g)){
    const source=path.join(root,file);
    if(!fs.statSync(source).isFile()||fs.realpathSync(source)!==path.join(fs.realpathSync(root),file))throw Error("Invalid asset "+file);
    out["/"+file]=[file.endsWith(".css")?"text/css; charset=utf-8":"text/javascript; charset=utf-8",fs.readFileSync(source,"utf8")];
  }
  if(Object.keys(out).length<25)throw Error("Missing browser assets");
  const payload="export default "+JSON.stringify(out)+";\n";
  if(Buffer.byteLength(payload)>2*1024*1024)throw Error("Private bundle exceeds conservative size limit");
  return payload;
}
if(require.main===module){
  const root=path.resolve(__dirname,".."),output=path.join(root,"worker/generated-private-assets.mjs");
  fs.writeFileSync(output,buildPrivateAssets(root));
  console.log("Built private browser assets");
}
module.exports={buildPrivateAssets};
