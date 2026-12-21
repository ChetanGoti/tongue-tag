// First-party, anonymous statistics. Sends a random visitor number, what was played and how it
// went. Never sends camera pictures, face points or anything typed. Off when the browser asks
// not to be tracked (Global Privacy Control / Do Not Track) or the player switches it off.
// Event names and fields are listed in server/collector.mjs, which refuses anything else.

const ENDPOINT = './api/events';
const uuid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

function environment() {
  const ua = navigator.userAgent, touch = matchMedia('(pointer: coarse)').matches;
  const short = Math.min(screen.width, screen.height);
  const os = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iOS' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox'
    : /OPR\//.test(ua) ? 'Opera' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Other';
  let ref = '';
  try { const u = new URL(document.referrer); if (u.host !== location.host) ref = u.host; } catch { /* no referrer */ }
  const q = new URLSearchParams(location.search);
  return {device: !touch ? 'desktop' : short >= 600 ? 'tablet' : 'phone', os, browser, lang: navigator.language.slice(0, 5),
          ref, source: (q.get('utm_source') || '').slice(0, 40), campaign: (q.get('utm_campaign') || '').slice(0, 40)};
}

export class Analytics {
  constructor() {
    this.blocked = navigator.globalPrivacyControl === true || navigator.doNotTrack === '1';
    this.queue = []; this.session = uuid(); this.failures = 0; this.quietUntil = 0;
    this.waiting = false;      // true until a first-time visitor has read the privacy notice: nothing is sent
    this.env = environment();
    setInterval(() => this.flush(), 8000);
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { this.track('leave', {seconds: Math.round(performance.now() / 1000)}); this.flush(true); } });
  }

  get on() { return !this.blocked && localStorage.getItem('tt-stats') !== 'off'; }
  set on(v) {
    localStorage.setItem('tt-stats', v ? 'on' : 'off');
    if (!v) { this.queue = []; localStorage.removeItem('tt-visitor'); }
  }

  visitor() {
    let id = localStorage.getItem('tt-visitor');
    if (!id) { id = uuid(); localStorage.setItem('tt-visitor', id); }
    return id;
  }

  track(name, props = {}) {
    if (!this.on || this.failures >= 3) return;      // no collector on this host: stop trying
    this.queue.push({n: name, t: Date.now(), p: props});
    if (this.queue.length >= 20) this.flush();
    if (this.queue.length > 200) this.queue.shift();
  }

  flush(leaving = false) {
    if (!this.queue.length || !this.on || this.waiting || (!leaving && Date.now() < this.quietUntil)) return;
    const events = this.queue.splice(0, 20);
    const body = JSON.stringify({v: 1, visitor: this.visitor(), session: this.session, sent: Date.now(), env: this.env, events});
    if (leaving) { navigator.sendBeacon(ENDPOINT, new Blob([body], {type: 'application/json'})); return; }
    fetch(ENDPOINT, {method: 'POST', headers: {'content-type': 'application/json'}, body}).then((r) => {
      if (r.status === 429) { this.quietUntil = Date.now() + 60e3; this.queue.unshift(...events); return; }   // busy: try again in a minute
      if (!r.ok) throw new Error(r.status);
      this.failures = 0;
    }).catch(() => { this.failures++; if (this.failures < 3) this.queue.unshift(...events); });
  }
}
