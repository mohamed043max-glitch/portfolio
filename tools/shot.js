// Minimal CDP screenshot driver (no deps; Node 22 global WebSocket)
// usage: node shot.js <url> <out.png> [width] [height] [full|viewport] [jsFile]
const { spawn } = require('child_process');
const fs = require('fs');

const [, , url, out, w = '1440', h = '900', mode = 'full', jsFile] = process.argv;
const width = parseInt(w, 10), height = parseInt(h, 10);
const port = 9300 + Math.floor(Math.random() * 300);
const profile = '/tmp/chrome-shot-' + port;

const chrome = spawn('google-chrome', [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--mute-audio',
  '--disable-dev-shm-usage', '--force-device-scale-factor=1',
  '--user-data-dir=' + profile,
  '--remote-debugging-port=' + port,
  '--window-size=' + width + ',' + height,
  'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWs() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/json/list');
      const list = await r.json();
      const page = list.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch (e) {}
    await sleep(120);
  }
  throw new Error('no devtools');
}

(async () => {
  const wsUrl = await getWs();
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else if (msg.method) events.push(msg);
  });
  await new Promise((r) => ws.addEventListener('open', r));
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: width < 600
  });
  await send('Page.navigate', { url });
  // wait for load + a settle
  for (let i = 0; i < 60; i++) {
    const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    if (st.result.value === 'complete') break;
    await sleep(150);
  }
  await sleep(1600);

  if (jsFile) {
    const code = fs.readFileSync(jsFile, 'utf8');
    const res = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) console.error('EVAL ERROR', JSON.stringify(res.exceptionDetails.exception && res.exceptionDetails.exception.description));
    else if (res.result && res.result.value !== undefined) console.log('eval:', JSON.stringify(res.result.value).slice(0, 400));
    await sleep(900);
  }

  let clip;
  if (mode === 'full') {
    const m = await send('Page.getLayoutMetrics');
    const cs = m.cssContentSize || m.contentSize;
    clip = { x: 0, y: 0, width: Math.ceil(cs.width), height: Math.ceil(cs.height), scale: 1 };
    await sleep(200);
  }
  const shot = await send('Page.captureScreenshot', {
    format: 'png', captureBeyondViewport: mode === 'full', ...(clip ? { clip } : {})
  });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  const m2 = await send('Page.getLayoutMetrics');
  console.log('saved', out, 'page height', Math.round((m2.cssContentSize || m2.contentSize).height));
  ws.close();
  chrome.kill();
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); chrome.kill(); process.exit(1); });
