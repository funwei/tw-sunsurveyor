const assert=require("node:assert/strict");
const {futureSkyRows}=require("../js/photo/winter-sky.js");
const rows=["2026-12-26","2026-12-27","2026-12-28"].map(date=>({date,windows:[{start:60,end:120},{start:1200,end:1380}]}));
const result=futureSkyRows(rows,Date.parse("2026-12-27T21:00:00+08:00"));
assert.deepEqual(result.map(r=>r.date),["2026-12-27","2026-12-28"]);
assert.deepEqual(result[0].windows,[{start:1260,end:1380}]);
assert.equal(result[1].windows[0].start,60);
assert.equal(futureSkyRows(rows,Date.parse("2026-12-29T00:00:00+08:00")).length,0);
