// Mobile-emulated, touch-only audio test over CDP (no deps).
// usage: node touchtest.js <url> [--ios-currenttime] [--slow] [--label NAME]
const { spawn } = require('child_process');
const fs = require('fs');

const url = process.argv[2];
const iosThrow = process.argv.includes('--ios-currenttime');
const slow = process.argv.includes('--slow');
const early = process.argv.includes('--early');
const mouse = process.argv.includes('--mouse');
const scrollMode = process.argv.includes('--scroll');
const wheelMode = process.argv.includes('--wheel');
const scrollTap = process.argv.includes('--scroll-tap');
const enterMode = process.argv.includes('--enter');
const labelArg = process.argv.indexOf('--label');
const label = labelArg > -1 ? process.argv[labelArg + 1] : 'run';

const port = 9700 + Math.floor(Math.random() * 200);
const profile = '/tmp/chrome-touch-' + port;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const chrome = spawn('google-chrome', [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-sandbox',
  '--disable-dev-shm-usage', '--mute-audio',
  '--user-data-dir=' + profile,
  '--remote-debugging-port=' + port,
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  let ws;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      ws = (await r.json()).webSocketDebuggerUrl;
      if (ws) break;
    } catch (e) {}
    await sleep(200);
  }
  if (!ws) throw new Error('chrome did not start');

  const sock = new WebSocket(ws);
  await new Promise((res, rej) => { sock.onopen = res; sock.onerror = rej; });

  let id = 0;
  const pending = new Map();
  const events = [];
  sock.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    else if (msg.method) events.push(msg);
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const mid = ++id;
    pending.set(mid, (msg) => msg.error ? rej(new Error(method + ': ' + msg.error.message)) : res(msg.result));
    sock.send(JSON.stringify({ id: mid, method, params, sessionId }));
  });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = sessionId;

  await send('Page.enable', {}, S);
  await send('Runtime.enable', {}, S);
  await send('Network.enable', {}, S);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }, S);
  if (!mouse) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, S);
  await send('Emulation.setUserAgentOverride', { userAgent: UA, platform: 'iPhone' }, S);

  // instrument every play() call so we can see what the promise actually did
  const patch = `
    window.__plays = [];
    (function(){
      var orig = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        var rec = { at: Math.round(performance.now()), readyState: this.readyState, preload: this.preload, src: this.getAttribute('src'), via: window.__lastEvent ? window.__lastEvent.type : null };
        window.__plays.push(rec);
        var p = orig.apply(this, arguments);
        if (p && p.then) {
          p.then(function () { rec.outcome = 'resolved'; rec.t = Math.round(this.currentTime * 100) / 100; }.bind(this))
           .catch(function (e) { rec.outcome = 'rejected: ' + (e && e.name) + ' ' + (e && e.message || ''); });
        } else { rec.outcome = 'no-promise'; }
        return p;
      };
      ${iosThrow ? `
      var d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
      Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
        configurable: true,
        get: d.get,
        set: function (v) {
          if (this.readyState === 0) { window.__plays.push({ at: Math.round(performance.now()), currentTimeSet: 'threw InvalidStateError (iOS behaviour)' }); throw new DOMException('The object is in an invalid state.', 'InvalidStateError'); }
          return d.set.call(this, v);
        }
      });` : ''}
    })();
    window.__touches = 0;
    window.addEventListener('touchstart', function(){ window.__touches++; }, true);
    window.__lastEvent = null;
    ['scroll','wheel','touchstart','touchmove','touchend','pointerdown','pointerup','mousedown','click','keydown']
      .forEach(function(type){
        window.addEventListener(type, function(){ window.__lastEvent = { type: type, at: Math.round(performance.now()) }; }, true);
      });
  `;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: patch }, S);

  if (slow) {
    await send('Network.emulateNetworkConditions', {
      offline: false, latency: 400, downloadThroughput: 40 * 1024, uploadThroughput: 40 * 1024,
    }, S);
  }

  await send('Page.navigate', { url }, S);
  await sleep(early ? 700 : 3500);

  const read = async () => {
    const r = await send('Runtime.evaluate', {
      expression: `(function(){
        var a = document.getElementById('greet');
        return JSON.stringify({
          hasAudio: !!a,
          src: a && a.getAttribute('src'),
          preload: a && a.preload,
          readyState: a && a.readyState,
          networkState: a && a.networkState,
          paused: a && a.paused,
          duration: a && (isNaN(a.duration) ? 'NaN' : a.duration),
          error: a && a.error && a.error.code,
          plays: window.__plays || [],
          touches: window.__touches || 0,
          lastEvent: window.__lastEvent,
          scrollY: Math.round(window.scrollY),
          activation: navigator.userActivation ? {active: navigator.userActivation.isActive, ever: navigator.userActivation.hasBeenActive} : null,
          intro: (function(){ var i = document.getElementById('intro'); if(!i) return null;
            var cs = getComputedStyle(i);
            return { done: i.classList.contains('is-done'), display: cs.display, visibility: cs.visibility, opacity: cs.opacity }; })(),
          locked: document.body.classList.contains('is-locked'),
          portrait: (function(){ var im = document.querySelector('.hero__portrait img'); if(!im) return null;
            return { natural: im.naturalWidth + 'x' + im.naturalHeight, complete: im.complete,
                     box: Math.round(im.getBoundingClientRect().width) + 'x' + Math.round(im.getBoundingClientRect().height),
                     visible: im.getBoundingClientRect().width > 0 }; })()
        });
      })()`, returnByValue: true,
    }, S);
    return JSON.parse(r.result.value);
  };

  const before = await read();

  // a real gesture: trusted input only
  async function tap(x, y) {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x, y: y, radiusX: 10, radiusY: 10, force: 1 }] }, S);
    await sleep(80);
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, S);
  }
  async function thumbScroll() {
    // what a thumb actually does: press, drag the page up, lift
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 700, radiusX: 12, radiusY: 12, force: 1 }] }, S);
    await sleep(60);
    for (const y of [660, 600, 540, 480, 420, 360]) {
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195, y: y, radiusX: 12, radiusY: 12, force: 1 }] }, S);
      await sleep(45);
    }
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, S);
  }
  async function wheel() {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 195, y: 500, deltaX: 0, deltaY: 320 }, S);
  }
  async function click(x, y) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x, y: y, button: 'left', clickCount: 1 }, S);
    await sleep(60);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x, y: y, button: 'left', clickCount: 1 }, S);
  }

  async function tapEnter() {
    const r = await send('Runtime.evaluate', {
      expression: `(function(){ var b = document.getElementById('enterSound'); if(!b) return 'none';
        var r = b.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width/2, y: r.y + r.height/2, w: r.width, h: r.height }); })()`,
      returnByValue: true,
    }, S);
    const box = JSON.parse(r.result.value);
    if (box === 'none') throw new Error('no enter button');
    await tap(box.x, box.y);
    return box;
  }

  if (enterMode) {
    const box = await tapEnter();
    console.log('tapped enter at', JSON.stringify(box));
  } else if (scrollMode || scrollTap) {
    await thumbScroll();
  } else if (wheelMode) {
    await wheel();
  } else if (mouse) {
    await click(195, 420);
  } else {
    await tap(195, 420);
  }
  await sleep(2500);

  const after = await read();

  // second gesture, to see whether a rejected play retries
  if (enterMode) {
    // no second gesture needed: the button press is the whole path
  } else if (scrollTap) {
    await tap(200, 500);
  } else if (scrollMode) {
    // no second gesture: the point is whether the scroll alone started it
  } else if (wheelMode) {
    await click(200, 500);
  } else if (mouse) {
    await click(200, 500);
  } else {
    await tap(200, 500);
  }
  await sleep(2000);

  const after2 = await read();

  console.log(JSON.stringify({ label, url, iosThrow, slow, early, scrollMode, wheelMode, scrollTap, before, after, after2 }, null, 2));

  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  chrome.kill();
  process.exit(0);
}

main().catch((e) => { console.error('FAIL', e.message); chrome.kill(); process.exit(1); });
