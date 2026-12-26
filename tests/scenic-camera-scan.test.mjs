import test from "node:test";
import assert from "node:assert/strict";
import { selectStatus, tooManyChanges } from "../scripts/scan-scenic-cameras.mjs";
const page = { status: 200, body: "x".repeat(600) };
const old = { state: "ok", video: "AAAAAAAAAAA" };
test("temporary failures retain previous status", () => {
  for (const p of [{status:503,body:""}, {status:200,body:"captcha".repeat(100)}, page]) {
    for (const checks of [[], [{status:403,id:"AAAAAAAAAAA"}], [{status:429,id:"AAAAAAAAAAA"}]]) {
      const r = selectStatus(p, checks, old, old.video);
      assert.equal(r.item, old); assert.equal(r.uncertain, true);
    }
  }
});
test("only a validated unambiguous or previously known video is selected", () => {
  const good = {status:200, valid:true, id:"BBBBBBBBBBB", title:"live"};
  assert.equal(selectStatus(page,[good],old,old.video).item.video,good.id);
  assert.equal(selectStatus(page,[good,{...good,id:"CCCCCCCCCCC"}],old,old.video).item,old);
  assert.equal(selectStatus(page,[{...good,id:old.video},good],old,old.video).item.video,old.video);
});
test("mass changes are blocked", () => {
  assert.equal(tooManyChanges({a:old,b:old},{a:{state:"gone"}},2),true);
  assert.equal(tooManyChanges({a:old},{a:old},2),false);
});
