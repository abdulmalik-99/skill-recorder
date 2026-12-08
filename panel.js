/* global SR, chrome */
const $ = (id) => document.getElementById(id);
const KEEP = new Set(['XHR', 'Fetch', 'Document']);
const TEXTUAL = /json|text|javascript|xml|html|graphql|x-www-form-urlencoded/i;

let rec = null;       // current recording
let tabId = null;     // tab being recorded
let recording = false;
const pending = new Map(); // requestId -> request record

function newRecording(startUrl) {
  return { name: autoName(startUrl), startUrl, startedAt: Date.now(), endedAt: null, requests: [], actions: [], notes: [] };
}

function autoName(url) {
  try { return new URL(url).hostname.replace(/^www\./, '').split('.').filter((x) => !/^(com|net|org|sa|fm|io|co|gov|edu)$/.test(x)).join('-') || 'site'; }
  catch { return 'site'; }
}

function fmt(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function log(text) {
  const li = document.createElement('li');
  li.innerHTML = `<span class="t"></span><span class="x"></span>`;
  li.querySelector('.t').textContent = rec ? fmt(Date.now() - rec.startedAt) : '';
  li.querySelector('.x').textContent = text;
  $('log').prepend(li);
}

function render() {
  $('start').disabled = recording;
  $('stop').disabled = !recording;
  $('export').disabled = recording || !rec;
  $('reset').disabled = recording || !rec;
  $('dot').classList.toggle('on', recording);
  $('state').textContent = recording ? 'يسجّل…' : rec ? 'انتهى التسجيل' : 'جاهز';
  if (rec) {
    const api = rec.requests.filter((r) => !SR.isNoise(r)).length;
    $('stats').textContent = `· ${api} طلب · ${rec.actions.length} خطوة`;
  } else $('stats').textContent = '';
}

const send = (method, params = {}) => chrome.debugger.sendCommand({ tabId }, method, params);

async function onDebuggerEvent(source, method, params) {
  if (!recording || source.tabId !== tabId) return;
  try {
    if (method === 'Network.requestWillBeSent') {
      if (!KEEP.has(params.type)) return;
      const r = {
        at: Date.now(),
        method: params.request.method,
        url: params.request.url,
        type: params.type,
        requestHeaders: params.request.headers,
        postData: params.request.postData,
      };
      pending.set(params.requestId, r);
      rec.requests.push(r);
      if (params.request.hasPostData && !r.postData) {
        send('Network.getRequestPostData', { requestId: params.requestId })
          .then((d) => { r.postData = d.postData; })
          .catch(() => {});
      }
    } else if (method === 'Network.requestWillBeSentExtraInfo') {
      const r = pending.get(params.requestId);
      if (r) r.requestHeaders = { ...params.headers, ...r.requestHeaders };
    } else if (method === 'Network.responseReceived') {
      const r = pending.get(params.requestId);
      if (!r) return;
      r.status = params.response.status;
      r.mimeType = params.response.mimeType;
    } else if (method === 'Network.loadingFinished') {
      const r = pending.get(params.requestId);
      pending.delete(params.requestId);
      if (!r || !TEXTUAL.test(r.mimeType || '') || SR.isNoise(r)) return;
      const body = await send('Network.getResponseBody', { requestId: params.requestId });
      r.responseBody = body.base64Encoded ? safeAtob(body.body) : body.body;
      render();
    } else if (method === 'Network.loadingFailed') {
      const r = pending.get(params.requestId);
      if (r) r.status = r.status ?? `failed: ${params.errorText}`;
      pending.delete(params.requestId);
    } else if (method === 'Page.frameNavigated' && !params.frame.parentId) {
      rec.actions.push({ at: Date.now(), kind: 'navigate', url: params.frame.url, target: { text: params.frame.url } });
      log(`انتقل إلى ${decodeURI(params.frame.url).slice(0, 90)}`);
      render();
    }
  } catch {
    // body may be gone (redirect, cache) — skip it
  }
}

function safeAtob(b64) {
  try {
    const bin = atob(b64);
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch { return undefined; }
}

chrome.debugger.onEvent.addListener(onDebuggerEvent);
chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId === tabId && recording) {
    recording = false;
    rec.endedAt = Date.now();
    log('توقف التسجيل (انفصل المتصفح)');
    render();
  }
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg?.__sr || !recording || sender.tab?.id !== tabId) return;
  const { kind, url, at, target, value } = msg;
  rec.actions.push({ kind, url, at, target, value });
  const what = target?.text || target?.label || target?.name || target?.tag || '';
  log(kind === 'input' ? `كتب "${value}" في ${what}` : kind === 'submit' ? 'أرسل نموذج' : `ضغط: ${what}`);
  render();
});

$('start').onclick = async () => {
  $('err').textContent = '';
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !/^https?:/.test(tab.url || '')) throw new Error('افتح الموقع اللي تبي تسجّله في التبويب الحالي أول.');
    tabId = tab.id;
    rec = newRecording(tab.url);
    $('log').innerHTML = '';
    await chrome.debugger.attach({ tabId }, '1.3');
    await send('Network.enable', { maxPostDataSize: 65536 });
    await send('Page.enable');
    recording = true;
    log(`بدأ التسجيل على ${new URL(tab.url).hostname}`);
    render();
  } catch (e) {
    $('err').textContent = String(e.message || e);
    try { await chrome.debugger.detach({ tabId }); } catch {}
  }
};

$('stop').onclick = async () => {
  recording = false;
  rec.endedAt = Date.now();
  try { await chrome.debugger.detach({ tabId }); } catch {}
  log('انتهى التسجيل');
  render();
};

$('export').onclick = async () => {
  $('err').textContent = '';
  try {
    const { slug, bytes, stats } = SR.buildSkillZip(rec);
    if (!stats.requests) throw new Error('ما فيه طلبات مفيدة في التسجيل. سجّل مرة ثانية وتصفح الموقع فعلياً.');
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
    await chrome.downloads.download({ url, filename: `${slug}.skill`, saveAs: false });
    log(`تم التصدير: ${slug}.skill (${stats.requests} طلب)`);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    $('err').textContent = String(e.message || e);
  }
};

$('reset').onclick = () => {
  rec = null;
  $('log').innerHTML = '';
  render();
};

render();
