// Measured load timings for a URL over CDP. usage: node perf.js <url> [--slow4g] [--label NAME]
const { spawn } = require('child_process');
const fs = require('fs');
const url = process.argv[2];
const slow4g = process.argv.includes('--slow4g');
const li = process.argv.indexOf('--label');
const label = li > -1 ? process.argv[li + 1] : 'run';
const port = 9600 + Math.floor(Math.random() * 300);
const profile = '/tmp/chrome-perf-' + port;
const chrome = spawn('google-chrome', ['--headless=new','--disable-gpu','--hide-scrollbars','--no-sandbox','--disable-dev-shm-usage','--user-data-dir='+profile,'--remote-debugging-port='+port], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  let ws;
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); ws = (await r.json()).webSocketDebuggerUrl; if (ws) break; } catch (e) {} await sleep(200); }
  if (!ws) throw new Error('chrome did not start');
  const sock = new WebSocket(ws);
  await new Promise((res, rej) => { sock.onopen = res; sock.onerror = rej; });
  let id = 0; const pend = new Map(); const net = [];
  sock.onmessage = m => {
    const msg = JSON.parse(m.data);
    if (msg.id && pend.has(msg.id)) { pend.get(msg.id)(msg); pend.delete(msg.id); }
    else if (msg.method === 'Network.loadingFinished') net.push(msg.params);
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const mid = ++id; pend.set(mid, msg => msg.error ? rej(new Error(method + ': ' + msg.error.message)) : res(msg.result));
    sock.send(JSON.stringify({ id: mid, method, params, sessionId }));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: S } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, S);
  await send('Runtime.enable', {}, S);
  await send('Network.enable', {}, S);
  await send('Network.setCacheDisabled', { cacheDisabled: true }, S);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }, S);
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', platform: 'iPhone' }, S);
  if (slow4g) await send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: Math.round(1.6 * 1024 * 1024 / 8), uploadThroughput: Math.round(750 * 1024 / 8) }, S);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__lcp = 0; window.__cls = 0;
    try { new PerformanceObserver(function(l){ var e=l.getEntries(); var last=e[e.length-1]; if(last) window.__lcp=Math.round(last.startTime); }).observe({type:'largest-contentful-paint', buffered:true}); } catch(e){}
    try { new PerformanceObserver(function(l){ l.getEntries().forEach(function(e){ if(!e.hadRecentInput) window.__cls += e.value; }); }).observe({type:'layout-shift', buffered:true}); } catch(e){}
  ` }, S);
  await send('Page.navigate', { url }, S);
  await sleep(slow4g ? 15000 : 6000);
  const r = await send('Runtime.evaluate', { expression: `(function(){
    var n = performance.getEntriesByType('navigation')[0] || {};
    var paint = {}; performance.getEntriesByType('paint').forEach(function(p){ paint[p.name] = Math.round(p.startTime); });
    var res = performance.getEntriesByType('resource');
    return JSON.stringify({
      fcp: paint['first-contentful-paint'] || null,
      lcp: window.__lcp || null,
      cls: Math.round((window.__cls||0)*1000)/1000,
      domContentLoaded: Math.round(n.domContentLoadedEventEnd || 0),
      load: Math.round(n.loadEventEnd || 0),
      transferKB: Math.round((n.transferSize||0)/1024),
      resourceCount: res.length,
      resourceKB: Math.round(res.reduce(function(a,x){return a+(x.transferSize||0);},0)/1024),
      audio: (function(){var a=document.getElementById('greet'); return a? {src:a.getAttribute('src'), readyState:a.readyState} : null;})(),
      resources: res.map(function(x){ return { f: x.name.split('/').slice(-2).join('/'), kb: Math.round((x.transferSize||0)/1024), t: Math.round(x.responseEnd||0) }; }).sort(function(a,b){return b.kb-a.kb;}).slice(0,14)
    });
  })()`, returnByValue: true }, S);
  const totalKB = Math.round(net.reduce((a, x) => a + (x.encodedDataLength || 0), 0) / 1024);
  console.log(JSON.stringify({ label, url, slow4g, measured: JSON.parse(r.result.value), networkRequests: net.length, networkKB: totalKB }, null, 2));
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  chrome.kill(); process.exit(0);
})().catch(e => { console.error('FAIL', e.message); chrome.kill(); process.exit(1); });
