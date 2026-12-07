/* =========================================================
   ceptall · i18n engine — KO / EN / JA / ES / ZH
   detect: ?lang= → localStorage → navigator.language → en
   ========================================================= */
window.CeptallI18N = (function () {
  "use strict";

  var LANGS = ["ko", "en", "ja", "es", "zh"];
  var FALLBACK = "en";
  var STORE_KEY = "ceptall_lang";
  var LABEL = { ko: "🇰🇷 KO", en: "🇺🇸 EN", ja: "🇯🇵 JA", es: "🇪🇸 ES", zh: "🇨🇳 ZH" };
  var NATIVE = { ko: "한국어", en: "English", ja: "日本語", es: "Español", zh: "中文" };

  var dicts = {};
  var current = "ko";
  var listeners = [];

  function normalize(v) {
    if (!v) return null;
    var s = String(v).toLowerCase().replace(/_/g, "-");
    var base = s.split("-")[0];
    return LANGS.indexOf(base) !== -1 ? base : null;
  }

  function fromQuery() {
    try {
      var p = new URLSearchParams(location.search);
      var raw = p.get("lang");
      if (!raw) return null;
      var n = normalize(raw);
      return n || FALLBACK; /* an unknown ?lang= still means "not Korean" */
    } catch (e) { return null; }
  }
  function fromStore() {
    try { return normalize(localStorage.getItem(STORE_KEY)); } catch (e) { return null; }
  }
  function fromBrowser() {
    var list = (navigator.languages && navigator.languages.length)
      ? navigator.languages
      : [navigator.language];
    for (var i = 0; i < list.length; i++) {
      var n = normalize(list[i]);
      if (n) return n;
    }
    return null;
  }

  function detect() {
    var q = fromQuery();
    if (q) return { lang: q, persist: true };
    var s = fromStore();
    if (s) return s;
    var b = fromBrowser();
    if (b) return b;
    /* Korean is not the fallback: anything unsupported is shown in English */
    return FALLBACK;
  }

  function dict() { return dicts[current] || dicts.ko || {}; }

  function raw(key) {
    var v = dict()[key];
    if (v === undefined) v = (dicts.ko || {})[key];
    return v;
  }

  function t(key, vars) {
    var s = raw(key);
    if (s === undefined || s === null) s = key;
    if (typeof s !== "string") return String(s);
    if (vars) {
      for (var k in vars) {
        if (Object.prototype.hasOwnProperty.call(vars, k)) {
          s = s.split("{" + k + "}").join(vars[k]);
        }
      }
    }
    return s;
  }

  function apply(root) {
    var scope = root || document;
    var i, nodes;

    nodes = scope.querySelectorAll("[data-i18n]");
    for (i = 0; i < nodes.length; i++) {
      nodes[i].textContent = t(nodes[i].getAttribute("data-i18n"));
    }
    nodes = scope.querySelectorAll("[data-i18n-html]");
    for (i = 0; i < nodes.length; i++) {
      nodes[i].innerHTML = t(nodes[i].getAttribute("data-i18n-html"));
    }
    nodes = scope.querySelectorAll("[data-i18n-attr]");
    for (i = 0; i < nodes.length; i++) {
      var spec = nodes[i].getAttribute("data-i18n-attr").split(":");
      if (spec.length === 2) nodes[i].setAttribute(spec[0], t(spec[1]));
    }
    nodes = scope.querySelectorAll("[data-i18n-ph]");
    for (i = 0; i < nodes.length; i++) {
      nodes[i].setAttribute("placeholder", t(nodes[i].getAttribute("data-i18n-ph")));
    }

    document.documentElement.lang = current;
    if (document.documentElement.getAttribute("data-title-key")) {
      document.title = t(document.documentElement.getAttribute("data-title-key"));
    }
  }

  function syncUrl() {
    try {
      var p = new URLSearchParams(location.search);
      p.set("lang", current);
      var qs = p.toString();
      history.replaceState(history.state, "", location.pathname + (qs ? "?" + qs : ""));
    } catch (e) { /* ignore */ }
  }

  /* Build a same-page URL that keeps the current query (lang, menu, challenge…)
     and sets/removes only the keys given. Null deletes a key. */
  function queryVars(obj) {
    try {
      var p = new URLSearchParams(location.search);
      for (var k in obj) {
        if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
        if (obj[k] === null || obj[k] === undefined) p.delete(k);
        else p.set(k, obj[k]);
      }
      var qs = p.toString();
      return location.pathname + (qs ? "?" + qs : "");
    } catch (e) { return location.pathname; }
  }

  function syncHeight() {
    if (typeof window.ceptallSyncHeight === "function") {
      try { window.ceptallSyncHeight(); } catch (e) { /* ignore */ }
    }
  }

  function setLang(lang, byUser) {
    var n = normalize(lang) || FALLBACK;
    current = n;
    try { localStorage.setItem(STORE_KEY, n); } catch (e) { /* ignore */ }
    if (byUser) syncUrl();
    apply();
    var sel = document.getElementById("lang-select");
    if (sel && sel.value !== n) sel.value = n;
    if (document.documentElement.getAttribute("data-title-key")) {
      document.title = t(document.documentElement.getAttribute("data-title-key"));
    }
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](n); } catch (e) { /* ignore */ }
    }
    syncHeight();
    setTimeout(syncHeight, 80);
    setTimeout(syncHeight, 400);
    return n;
  }

  function mount(hostSel) {
    var host = typeof hostSel === "string" ? document.querySelector(hostSel) : hostSel;
    if (!host || host.querySelector(".lang-sel")) return;
    var sel = document.createElement("select");
    sel.className = "lang-sel";
    sel.id = "lang-select";
    sel.setAttribute("aria-label", "Language · 언어");
    NATIVE[current] && sel.setAttribute("title", NATIVE[current]);
    for (var i = 0; i < LANGS.length; i++) {
      var l = LANGS[i];
      var o = document.createElement("option");
      o.value = l;
      o.textContent = LABEL[l];
      o.title = NATIVE[l];
      if (l === current) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener("change", function () {
      sel.setAttribute("title", NATIVE[sel.value] || "");
      setLang(sel.value, true);
    });
    host.innerHTML = "";
    host.appendChild(sel);
  }

  function init(opts) {
    opts = opts || {};
    dicts = window.CEPTALL_STRINGS || {};
    var d = detect();
    current = d.lang;
    if (d.persist) { try { localStorage.setItem(STORE_KEY, current); } catch (e) { /* ignore */ } }
    apply();
    if (opts.mount) mount(opts.mount);
    return current;
  }

  return {
    LANGS: LANGS,
    init: init,
    mount: mount,
    setLang: setLang,
    get: function () { return current; },
    t: t,
    raw: raw,
    apply: apply,
    queryVars: queryVars,
    syncUrl: syncUrl,
    syncHeight: syncHeight,
    onChange: function (fn) { if (typeof fn === "function") listeners.push(fn); },
    label: function (l) { return LABEL[l] || l; }
  };
})();
