/* Handoff funnel helpers, on every page (Dec 26 2026).
   - Carries the lead id from an email link (?l=) into localStorage, so time on site is counted per lead.
   - Time on site: one beacon per page when it's hidden or closed, keyed by lead id. Nothing sent without a lead id.
   - Meta pixel slot: stays off until PIXEL_ID is filled in.
   - Flags for parts that aren't live yet. ?funnel=1 on any page previews them in that browser only. */
(function () {
  var HO = window.HO = window.HO || {};
  HO.ENDPOINT = 'https://script.google.com/macros/s/AKfycbyKjlOzj3mMTQH7h-Zfn9RVoqlbDA0ZaeIy0lXaEQxHMpAaohFVYHPN29nLZRv7vBtKjQ/exec';
  HO.PIXEL_ID = '';            // Meta pixel ID goes here (Events Manager > Data sources). Empty = no pixel.
  HO.FLAGS = {
    home150: true,             // home page shows $150 struck through next to $99
    signup: true               // "Get $99/mo instead of $150" email box for visitors who never filled the form
  };
  HO.PAY99 = 'https://buy.stripe.com/00wdR9gRw34U3Td6D52oE0e';
  HO.PAY150 = 'https://buy.stripe.com/eVqbJ1fNsdJyexRf9B2oE0f';
  HO.BOOK = 'https://calendar.app.google/x9bPju4vi61FBud66';
  var LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var q = new URLSearchParams(location.search);
  try {
    if (q.get('funnel') === '1') localStorage.setItem('ho_funnel', '1');
    if (q.get('funnel') === '0') localStorage.removeItem('ho_funnel');
    if (localStorage.getItem('ho_funnel') === '1') { HO.FLAGS.home150 = true; HO.FLAGS.signup = true; }
  } catch (e) {}

  HO.lead = function () {
    try { return localStorage.getItem('ho_lead') || ''; } catch (e) { return ''; }
  };
  HO.setLead = function (id) {
    if (!/^[a-f0-9]{12,40}$/.test(id || '')) return;
    try { localStorage.setItem('ho_lead', id); } catch (e) {}
  };
  // Random browser id for the signup caps (the backend can't see IPs). Not tied to a person.
  HO.bid = function () {
    var b = ''; try { b = localStorage.getItem('ho_b') || ''; if (!b) { b = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('ho_b', b); } } catch (e) {}
    return b;
  };
  HO.post = function (obj) {
    if (LOCAL) return;
    try { navigator.sendBeacon(HO.ENDPOINT, JSON.stringify(obj)); } catch (e) {}
  };
  // ?l= was taken out of the address bar by the snippet in the page head (before the pixel); fall back to the URL on pages without it
  HO.urlLead = typeof window.HO_LEAD_FROM_URL === 'string' ? window.HO_LEAD_FROM_URL : q.get('l');
  HO.setLead(HO.urlLead);

  // Time on site, per page view, sent when the page is hidden (covers tab switch, close and phone lock)
  var shown = Date.now(), total = 0, sent = 0;
  function flush() {
    if (document.visibilityState === 'hidden') { total += Date.now() - shown; }
    var secs = Math.round(total / 1000) - sent;
    var id = HO.lead();
    if (id && secs >= 3) { HO.post({ event: 'beacon', l: id, secs: secs, path: location.pathname }); sent += secs; }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush(); else shown = Date.now();
  });
  window.addEventListener('pagehide', function () { if (document.visibilityState !== 'hidden') { total += Date.now() - shown; shown = Date.now(); } flush(); });

  // Meta pixel slot
  if (HO.PIXEL_ID && !LOCAL) {
    !function (f, b, e, v, n, t, s) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments) };
      if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; t = b.createElement(e); t.async = !0;
      t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s) }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init', HO.PIXEL_ID); window.fbq('track', 'PageView');
  }

  // Home page: $150 struck through (flag) and the $99 signup box (flag)
  document.addEventListener('DOMContentLoaded', function () {
    if (HO.FLAGS.home150) document.querySelectorAll('[data-price99]').forEach(function (el) {
      if (!el.querySelector('s')) el.insertAdjacentHTML('afterbegin', '<s style="color:#ff5a5a;margin-right:.3em">$150</s>');
    });
    var box = document.getElementById('ho-signup');
    if (box && HO.FLAGS.signup) {
      box.hidden = false;
      var f = box.querySelector('form'), msg = box.querySelector('.ho-msg');
      f.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var email = f.email.value.trim(), btn = f.querySelector('button');
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.textContent = 'That email doesn\'t look right.'; return; }
        btn.disabled = true; btn.textContent = 'Saving...';
        var src = ''; try { src = localStorage.getItem('ho_src') || ''; } catch (e) {}
        var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
        var b = HO.bid();
        var hp = f.querySelector('[name=website]');  // hidden box only bots fill
        fetch(HO.ENDPOINT, { method: 'POST', body: JSON.stringify({ event: 'signup', email: email, tz: tz, b: b, website: hp ? hp.value : '', source: 'site ' + location.pathname + (src ? ' | first: ' + src : '') }) })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (j.ok && j.result && j.result.checkEmail) {  // already signed up: no offer page for a typed-in address
              f.style.display = 'none'; msg.textContent = 'Thanks! That email is already on our list, so watch your inbox for our note.'; return;
            }
            if (!j.ok) { btn.disabled = false; btn.textContent = 'Get $99/mo'; msg.textContent = /Too many|full for today/.test(j.error || '') ? j.error : 'Something went wrong. Try again in a moment.'; return; }
            if (!j.result.leadId) throw new Error();
            HO.setLead(j.result.leadId);
            location.href = '/offer/?l=' + j.result.leadId;
          })
          .catch(function () { btn.disabled = false; btn.textContent = 'Get $99/mo'; msg.textContent = 'Something went wrong. Try again in a moment.'; });
      });
    }
  });
})();
