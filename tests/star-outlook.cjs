const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync("js/photo/outlook-data.js","utf8"),ctx);
const samples=[20,21,22].map(h=>({stamp:"2027-01-01T"+h+":00",cloud:10,rain:5}));
const clear=()=>({sun:-20,moon:-5,illum:80});
assert.equal(ctx.assessStarNight(samples,clear).hours,3);
assert.equal(ctx.assessStarNight(samples,()=>({sun:-20,moon:30,illum:80})),null);
assert.equal(ctx.assessStarNight(samples.map(x=>({...x,cloud:null})),clear),null);
assert.equal(ctx.assessStarNight([samples[0],samples[2]],clear),null);
assert.equal(ctx.assessStarNight(samples.map(x=>({...x,rain:80})),clear),null);
console.log("PASS: star outlook requires complete consecutive dark moonless samples");

assert.equal(ctx.starMoonImpact(-1,95),"below");
assert.equal(ctx.starMoonImpact(30,5),"weak");
assert.equal(ctx.starMoonImpact(3,90),"weak");
assert.equal(ctx.starMoonImpact(30,90),"strong");
assert.equal(ctx.starMoonImpact(30,null),null);
assert.equal(ctx.assessStarNight(samples,()=>({sun:-20,moon:30,illum:5})).moon,"weak");
