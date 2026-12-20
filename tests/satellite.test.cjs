const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('js/ui/satellite.js', 'utf8');

function fixture({online = true, saver = true} = {}) {
  const requests = [], timers = new Map(), intervals = new Map(), nodes = new Map();
  let seq = 0;
  class MockImage {
    constructor() { this.naturalWidth = 0; this.removed = false; }
    set src(value) { this._src = value; requests.push(this); }
    get src() { return this._src || ''; }
    removeAttribute() { this.removed = true; this._src = ''; }
    load(width = 100) { this.naturalWidth = width; this.onload?.(); }
    fail() { this.onerror?.(); }
  }
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {
      hidden: false, disabled: false, checked: id === 'chkSatDataSaver' && saver,
      style: {removeProperty(key) { delete this[key]; }},
      removeAttribute(key) { delete this[key]; },
      replaceChildren(...items) { this.items = items; }
    });
    return nodes.get(id);
  };
  const context = vm.createContext({
    Image: MockImage, AbortController, navigator: {onLine: online},
    Option: class {constructor(text,value){this.text=text;this.value=value;}},
    document: {getElementById: node, querySelectorAll: () => [], addEventListener() {}},
    planner: {spot: {lat:25,lon:121}},
    closeModal() {}, openModal() {},
    setTimeout(fn) { const id=++seq;timers.set(id,fn);return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn) { const id=++seq;intervals.set(id,fn);return id; },
    clearInterval(id) { intervals.delete(id); }
  });
  vm.runInContext(source, context);
  return {requests,timers,intervals,node,context,run: js=>vm.runInContext(js,context)};
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('preload cancellation settles once, removes src and releases handlers/timer', async () => {
  const f = fixture(), p = f.run('var c=new AbortController(); preloadImageObj("https://example.test/a",20,c.signal)');
  const im = f.requests[0], late = im.onload;
  f.run('c.abort()');
  assert.equal(await p, null);
  assert.equal(im.removed, true);
  assert.equal(im.onload, null);
  assert.equal(im.onerror, null);
  assert.equal(f.timers.size, 0);
  late();
  assert.equal(f.requests.length, 1);
  assert.equal(await f.run('preloadImageObj("https://example.test/b",20,c.signal)'), null);
  assert.equal(f.requests.length, 1);
});

test('timeout and malformed image fail cleanly', async () => {
  const f = fixture(), p = f.run('preloadImageObj("https://example.test/a",20)');
  [...f.timers.values()][0]();
  assert.equal(await p,null);
  assert.ok(f.requests[0].removed);
  const q = f.run('preloadImageObj("https://example.test/b",20)');
  f.requests[1].load(0);
  assert.equal(await q,null);
  assert.ok(f.requests[1].removed);
  assert.equal(f.timers.size, 0);
});

test('first valid latest image cancels slower alternative without discarding winner', async () => {
  const f = fixture();
  const p = f.run('firstSatImage(["https://example.test/a","https://example.test/b"],new AbortController().signal)');
  f.requests[1].load();
  assert.equal(await p,f.requests[1]);
  assert.equal(f.requests[0].removed,true);
  assert.equal(f.requests[1].removed,false);
  assert.equal(f.timers.size,0);
});

test('rapid region change and close cancel prior requests; stale callbacks cannot show wrong image', async () => {
  const f = fixture();
  const first = f.run('renderModalSatImage()');
  const old = f.requests.slice(), late = old[0].onload;
  const second = f.run('cwaSatRegion="LCC";renderModalSatImage()');
  assert.ok(old.every(im=>im.removed));
  late(); await first;
  assert.match(f.node('cwaSatImgHeaderBar').textContent,/東亞.*載入中/);
  f.requests.at(-1).load();
  await second;
  assert.match(f.node('cwaSatImgHeaderBar').textContent,/東亞/);
  assert.equal(f.node('satStandaloneImg').hidden,false);
  f.run('closeCamModal()');
  assert.equal(f.node('satStandaloneImg').hidden,true);
  assert.equal(f.node('satStandaloneImg').src,undefined);
  assert.equal(f.run('satAnimFrames.length'),0);
  assert.equal(f.timers.size,0);
});

test('offline stays idle, explicit retry restores image, display failure exposes retry', async () => {
  const f=fixture({online:false});
  await f.run('renderModalSatImage()');
  assert.equal(f.requests.length,0);
  assert.match(f.node('satLoadStatusPill').textContent,/離線/);
  assert.equal(f.node('satHelp').hidden,false);
  f.context.navigator.onLine=true;
  const p=f.run('renderModalSatImage()');
  f.requests[0].load(); await p;
  assert.match(f.node('satLoadStatusPill').textContent,/單張/);
  f.node('satStandaloneImg').onerror();
  assert.match(f.node('satLoadStatusPill').textContent,/顯示失敗/);
  assert.equal(f.node('satHelp').hidden,false);
  assert.equal(f.node('satStandaloneImg').hidden,true);
});

test('historical batches are bounded, repeated play is deduplicated, stop cancels autoplay', async () => {
  const f=fixture();
  const p=f.run('renderModalSatImage(true)');
  f.requests[0].load(); await tick();
  assert.equal(f.requests.length,7);
  f.run('cwaSatPlay();cwaSatPlay();cwaSatStop()');
  assert.equal(f.requests.length,7);
  // Nineteen historical frames, failures included, loaded in batches of at most five.
  for(let offset=2; offset<21; offset+=5) {
    const batch=f.requests.slice(offset);
    assert.ok(batch.length<=5);
    batch.forEach((im,i)=>i===0?im.load():im.fail());
    await tick();
  }
  await p;
  assert.equal(f.requests.length,21);
  assert.match(f.node('satLoadStatusPill').textContent,/4\/19 張.*部分缺圖/);
  assert.equal(f.run('satAnimPlaying'),false);
  assert.equal(f.intervals.size,0);
  assert.equal(f.timers.size,0);
});

test('switch to Windy during history cancels batch and never starts next one', async () => {
  const f=fixture();
  const p=f.run('renderModalSatImage(true)');
  f.requests[0].load(); await tick();
  assert.equal(f.requests.length,7);
  f.run('switchCamOverlay("clouds")'); await p;
  assert.equal(f.requests.length,7);
  assert.ok(f.requests.slice(2).every(im=>im.removed));
  assert.equal(f.timers.size,0);
  assert.equal(f.node('satImgWrap').hidden,true);
  assert.equal(f.node('camIframe').hidden,false);
});

test('invalid range does not load and speed always stays in allowed bounds', () => {
  const f=fixture();
  f.run('setCwaSatHours(500);onCwaSatSpeedChange("99")');
  assert.equal(f.requests.length,0);
  assert.equal(f.run('cwaSatHours'),3);
  assert.equal(f.run('cwaSatSpeedSec'),2);
  f.run('onCwaSatSpeedChange("0.01")');
  assert.equal(f.run('cwaSatSpeedSec'),0.2);
  f.run('onCwaSatSpeedChange("bad")');
  assert.equal(f.run('cwaSatSpeedSec'),0.5);
});
