/* Mohamed Tamer — portfolio behaviour
   language · theme · intro gate with the spoken greeting · reveals · form */
(function () {
  'use strict';

  var doc = document.documentElement;
  var LANG_KEY = 'mt.lang';
  var THEME_KEY = 'mt.theme';
  var ENTER_KEY = 'mt.entered';

  /* ---------------- language ---------------- */
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  function guessLang() {
    var saved = read(LANG_KEY);
    if (saved === 'ar' || saved === 'en') return saved;

    // the visitor's own browser languages first
    var langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
    for (var i = 0; i < langs.length; i++) {
      var l = String(langs[i] || '').toLowerCase();
      if (l.indexOf('ar') === 0) return 'ar';
      if (l.indexOf('en') === 0) return 'en';
    }

    // then where the device thinks it is
    try {
      var tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (tz === 'Africa/Cairo' || tz.indexOf('Africa/') === 0 && /Cairo|Alexandria/.test(tz)) return 'ar';
    } catch (e) {}

    return 'en';
  }

  function applyLang(lang, remember) {
    doc.setAttribute('data-lang', lang);
    doc.setAttribute('lang', lang);
    doc.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    var btn = document.getElementById('langBtn');
    if (btn) {
      btn.textContent = lang === 'ar' ? 'EN' : 'ع';
      btn.setAttribute('aria-label', lang === 'ar' ? 'Switch to English' : 'التبديل إلى العربية');
    }
    var audio = document.getElementById('greet');
    if (audio) {
      audio.setAttribute('src', 'assets/audio/greet-' + lang + '.mp3');
      audio.setAttribute('data-lang', lang);
      try { audio.load(); } catch (e) {}
    }
    var setBtns = document.querySelectorAll('[data-set-lang]');
    for (var i = 0; i < setBtns.length; i++) {
      setBtns[i].setAttribute('aria-pressed', setBtns[i].getAttribute('data-set-lang') === lang ? 'true' : 'false');
    }
    if (remember) store(LANG_KEY, lang);
    document.title = lang === 'ar'
      ? 'محمد تامر — مطوّر مواقع'
      : 'Mohamed Tamer — Web Developer';
  }

  /* ---------------- theme ---------------- */
  function applyTheme(theme, remember) {
    doc.setAttribute('data-theme', theme);
    var btn = document.getElementById('themeBtn');
    if (btn) btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light' : 'Switch to dark');
    if (remember) store(THEME_KEY, theme);
  }

  /* ---------------- greeting audio ---------------- */
  function greetAudio() { return document.getElementById('greet'); }

  function setVoiceState(playing) {
    var btns = document.querySelectorAll('.voice-toggle');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('data-playing', playing ? 'true' : 'false');
      btns[i].setAttribute('aria-pressed', playing ? 'true' : 'false');
      btns[i].setAttribute('aria-label', playing ? 'Stop the spoken greeting' : 'Play the spoken greeting');
      btns[i].setAttribute('title', playing ? 'Stop the spoken greeting' : 'Play the spoken greeting');
    }
  }

  function stopGreeting() {
    var audio = greetAudio();
    setVoiceState(false);
    if (!audio) return;
    try { audio.pause(); audio.currentTime = 0; } catch (e) {}
  }

  function playGreeting() {
    var audio = greetAudio();
    if (!audio) return null;
    // iOS throws if currentTime is set before the media has any data
    try { if (audio.readyState > 0) audio.currentTime = 0; } catch (e) {}
    var p = null;
    try { p = audio.play(); } catch (e) { setVoiceState(false); return null; }
    if (p && p.then) {
      p.then(function () { setVoiceState(true); })
       .catch(function () { setVoiceState(false); });
    } else { setVoiceState(true); }
    return p;
  }

  function toggleGreeting() {
    var audio = greetAudio();
    if (!audio) return;
    if (!audio.paused && !audio.ended) stopGreeting();
    else playGreeting();
  }

  /* ---------------- the greeting plays from the intro button ---------------- */
  /* The intro screen is the gesture. Its "Enter with sound" button starts the greeting
     from inside the click handler, which is the one path browsers always allow. The
     retry chain stays armed underneath, so if a browser refuses that first attempt the
     greeting still starts on the visitor's next tap, scroll or keypress. */
  function initGreetingArm() {
    var audio = greetAudio();
    if (!audio) return null;

    audio.preload = 'auto';
    try { audio.load(); } catch (e) {}

    var settled = false;
    var pending = false;
    var armed = false;
    var lastScrollTry = 0;
    // bubble phase on the document: a capture listener on window runs before the
    // browser has registered the gesture as user activation, and the play is refused
    var EVENTS = ['touchend', 'touchstart', 'pointerup', 'pointerdown', 'mousedown', 'click', 'keydown'];
    // scrolling is a trigger of its own, not just whatever gesture the browser reports
    var SCROLL_EVENTS = ['scroll', 'wheel'];

    function off() {
      var i;
      for (i = 0; i < EVENTS.length; i++) {
        document.removeEventListener(EVENTS[i], onGesture, false);
      }
      for (i = 0; i < SCROLL_EVENTS.length; i++) {
        document.removeEventListener(SCROLL_EVENTS[i], onScroll, false);
        window.removeEventListener(SCROLL_EVENTS[i], onScroll, false);
      }
    }

    function attempt(fromScroll) {
      if (settled || pending) return;
      if (!greetAudio()) return; // the element is not there yet: stay armed
      if (fromScroll) {
        // a scroll fires in bursts; one attempt per burst is enough
        var now = Date.now();
        if (now - lastScrollTry < 250) return;
        lastScrollTry = now;
      }
      if (!audio.paused) { settled = true; off(); return; }

      var p = playGreeting();
      if (!p || !p.then) { settled = true; off(); return; }
      pending = true;
      // a promise that never settles must not block the next gesture
      setTimeout(function () { pending = false; }, 1500);
      p.then(function () { pending = false; settled = true; off(); })
       .catch(function () { pending = false; /* refused: stay armed and try again */ });
    }

    function insideVoiceControl(e) {
      var t = e && e.target;
      return !!(t && t.closest && t.closest('.voice-toggle'));
    }

    function onGesture(e) {
      if (settled || pending) return;
      if (insideVoiceControl(e)) { settled = true; off(); return; }
      attempt(false);
    }

    function onScroll(e) {
      if (settled || pending) return;
      if (insideVoiceControl(e)) return;
      attempt(true);
    }

    function arm() {
      if (armed) return;
      armed = true;
      var i;
      for (i = 0; i < EVENTS.length; i++) {
        document.addEventListener(EVENTS[i], onGesture, { passive: true });
      }
      for (i = 0; i < SCROLL_EVENTS.length; i++) {
        document.addEventListener(SCROLL_EVENTS[i], onScroll, { passive: true });
        window.addEventListener(SCROLL_EVENTS[i], onScroll, { passive: true });
      }
    }

    return { arm: arm, tryNow: function () { attempt(false); } };
  }

  /* ---------------- intro gate ---------------- */
  /* The intro screen has no buttons. Any tap, click or key press comes in, and that
     same gesture starts the spoken greeting. If a browser refuses the play, the retry
     chain stays armed, so the first button pressed inside the site starts it. Nothing
     in the UI stops, mutes or replays-by-toggle the greeting. */
  function initIntro(arm) {
    var intro = document.getElementById('intro');
    if (!intro) { if (arm) arm.arm(); return; }

    var already = false;
    try { already = sessionStorage.getItem(ENTER_KEY) === '1'; } catch (e) {}

    if (already) {
      intro.classList.add('is-done');
      intro.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('is-locked');
      if (arm) arm.arm();
      return;
    }

    document.body.classList.add('is-locked');

    var entered = false;

    // the tap that comes in must not land on whatever sits under the screen
    function swallow(e) {
      if (e.target && e.target.closest && e.target.closest('.intro__langs')) return;
      e.preventDefault();
      e.stopPropagation();
    }

    function enter(withSound) {
      if (entered) return;
      entered = true;
      intro.classList.add('is-done');
      intro.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('is-locked');
      try { sessionStorage.setItem(ENTER_KEY, '1'); } catch (e) {}
      document.removeEventListener('pointerdown', onDismiss, false);
      document.removeEventListener('touchstart', onDismiss, false);
      document.removeEventListener('keydown', onDismiss, false);
      document.addEventListener('click', swallow, true);
      setTimeout(function () { document.removeEventListener('click', swallow, true); }, 600);
      if (arm) {
        arm.arm();
        if (withSound) arm.tryNow(); // the same gesture that came in starts the greeting
      }
    }

    function onDismiss(e) {
      // the language switch is the one control that stays usable on the screen
      if (e && e.target && e.target.closest && e.target.closest('.intro__langs')) return;
      enter(true);
    }

    document.addEventListener('pointerdown', onDismiss, { passive: true });
    document.addEventListener('touchstart', onDismiss, { passive: true });
    document.addEventListener('keydown', onDismiss, { passive: true });

    // never hold the page hostage
    setTimeout(function () { if (!entered) enter(false); }, 20000);
  }

  /* ---------------- reveals ---------------- */
  function initReveals() {
    var items = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
    if (!items.length) return;
    if (!('IntersectionObserver' in window)) {
      items.forEach(function (el) { el.classList.add('is-in'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in');
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.08 });
    items.forEach(function (el) { io.observe(el); });
  }

  /* ---------------- menu ---------------- */
  function initMenu() {
    var burger = document.getElementById('burger');
    var nav = document.getElementById('nav');
    if (!burger || !nav) return;

    function close() {
      nav.classList.remove('is-open');
      burger.setAttribute('aria-expanded', 'false');
    }
    burger.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.addEventListener('click', function (e) {
      if (e.target.closest('a')) close();
    });
    window.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  }

  /* ---------------- contact form ---------------- */
  function initForm() {
    var form = document.getElementById('contactForm');
    if (!form) return;
    var note = document.getElementById('formNote');
    var lang = function () { return doc.getAttribute('data-lang') === 'ar' ? 'ar' : 'en'; };

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = form.elements.name;
      var mail = form.elements.email;
      var msg = form.elements.message;
      var bad = false;

      [[name, name.value.trim() !== ''], [mail, /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail.value.trim())], [msg, msg.value.trim().length > 3]].forEach(function (pair) {
        var field = pair[0].closest('.field');
        if (!pair[1]) { bad = true; if (field) field.classList.add('is-bad'); }
        else if (field) field.classList.remove('is-bad');
      });
      if (bad) return;

      var isAr = lang() === 'ar';
      var subject = isAr
        ? 'موقع جديد — ' + name.value.trim()
        : 'New website project — ' + name.value.trim();
      var body = (isAr ? 'الاسم: ' : 'Name: ') + name.value.trim() + '\n' +
                 (isAr ? 'الإيميل: ' : 'Email: ') + mail.value.trim() + '\n\n' +
                 msg.value.trim();

      if (note) {
        note.innerHTML = isAr
          ? 'بفتح تطبيق الإيميل عندك… لو مافتحش، ابعت على <a href="mailto:mohamed043max@gmail.com">mohamed043max@gmail.com</a>'
          : 'Opening your email app… if nothing happens, write to <a href="mailto:mohamed043max@gmail.com">mohamed043max@gmail.com</a>';
      }
      window.location.href = 'mailto:mohamed043max@gmail.com?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
    });
  }

  /* ---------------- boot ---------------- */
  function boot() {
    var theme = read(THEME_KEY);
    if (!theme) {
      theme = 'dark'; // the site is dark by design; the toggle keeps a visitor's choice
    }
    applyTheme(theme, false);
    applyLang(guessLang(), false);
    var greeting = initGreetingArm();
    initIntro(greeting);
    initReveals();
    initMenu();
    initForm();

    var setLangBtns = document.querySelectorAll('[data-set-lang]');
    for (var si = 0; si < setLangBtns.length; si++) {
      setLangBtns[si].addEventListener('click', function () {
        applyLang(this.getAttribute('data-set-lang'), true);
      });
    }

    var langBtn = document.getElementById('langBtn');
    if (langBtn) langBtn.addEventListener('click', function () {
      var next = doc.getAttribute('data-lang') === 'ar' ? 'en' : 'ar';
      applyLang(next, true);
    });

    var themeBtn = document.getElementById('themeBtn');
    if (themeBtn) themeBtn.addEventListener('click', function () {
      applyTheme(doc.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);
    });

    var replay = document.getElementById('voiceBtn2');
    if (replay) replay.addEventListener('click', playGreeting); // plays only, never stops
    var greet = greetAudio();
    if (greet) {
      greet.addEventListener('ended', function () { setVoiceState(false); });
      greet.addEventListener('error', function () { setVoiceState(false); });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') stopGreeting();
    });

    var year = document.getElementById('year');
    if (year) year.textContent = String(new Date().getFullYear());
  }

  try {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  } catch (err) {
    doc.classList.remove('js');
    var intro = document.getElementById('intro');
    if (intro) intro.style.display = 'none';
  }
})();
