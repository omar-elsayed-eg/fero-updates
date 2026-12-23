/* Fero Shop — the public page of one shop.
 *
 * It reads the shop's storefront with no account at all: the Firestore rules let anyone read a
 * storefront that is switched on, and let anyone create an order. Nothing else of the shop is
 * reachable from here — the books, the people, the devices and the prices inside the app stay shut.
 *
 * The price on the page is its own field, set by the owner when he puts the product up. The
 * delivery price is per governorate, also set by him in the app.
 *
 * Everything here is plain JavaScript on purpose: one file, no build, no framework, no web font.
 * A customer on a cheap phone over mobile data gets the shop in one round trip.
 */
(function () {
  'use strict';

  // The shop's own Firebase project. Both are public by design: they name the project, they do not
  // authorise anything.
  var PROJECT = 'dokkan-store-7165f';
  var KEY = 'AIzaSyBNzRXfBHQ3zaW0RW6QS3o929nU6GLJMI4';
  // FERO_FS_BASE exists so the page can be rendered against the local emulator for a screenshot;
  // in the deployed page it is unset and the real project is used.
  var BASE = window.FERO_FS_BASE || ('https://firestore.googleapis.com/v1/projects/' + PROJECT +
             '/databases/(default)/documents/');

  var $ = function (id) { return document.getElementById(id); };
  var on = function (id, ev, fn) { var e = $(id); if (e) e.addEventListener(ev, fn); };

  var S = {
    slug: '', shop: '', profile: null, products: [], view: [], cart: [], current: null,
    qty: 1, size: '', color: '', gallery: [], gIndex: 0,
    q: '', cat: '', sizes: {}, colors: {}, min: '', max: '', sort: 'order', onlyFavs: false,
    gov: '', favs: {}, recent: [], sheetStack: [], sending: false, orderId: '', settled: false
  };

  /* ---------------- storage (never throws: private mode still works) ---------------- */

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsJson(k, d) { try { var r = localStorage.getItem(k); return r ? JSON.parse(r) : d; } catch (e) { return d; } }

  /* ---------------- firestore over REST ---------------- */

  function url(path) { return BASE + path + '?key=' + KEY; }

  function val(v) {
    if (!v || typeof v !== 'object') return null;
    if ('stringValue' in v) return v.stringValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('integerValue' in v) return parseInt(v.integerValue, 10);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('nullValue' in v) return null;
    if ('timestampValue' in v) return v.timestampValue;
    if ('arrayValue' in v) {
      var out = [];
      ((v.arrayValue && v.arrayValue.values) || []).forEach(function (x) { out.push(val(x)); });
      return out;
    }
    if ('mapValue' in v) {
      var o = {};
      var f = (v.mapValue && v.mapValue.fields) || {};
      Object.keys(f).forEach(function (k) { o[k] = val(f[k]); });
      return o;
    }
    return null;
  }

  function docOf(json) {
    var o = {};
    var f = (json && json.fields) || {};
    Object.keys(f).forEach(function (k) { o[k] = val(f[k]); });
    return o;
  }

  function timeoutCtl(ms) {
    try {
      var c = new AbortController();
      c._t = setTimeout(function () { try { c.abort(); } catch (e) {} }, ms);
      return c;
    } catch (e) { return { signal: null }; }
  }
  function doneCtl(c) { if (c && c._t) clearTimeout(c._t); }

  function getDoc(path) {
    var c = timeoutCtl(20000);
    return fetch(url(path), { cache: 'no-store', signal: c.signal }).then(function (r) {
      if (r.status === 404) { doneCtl(c); return null; }
      if (!r.ok) { doneCtl(c); throw new Error('GET ' + path + ' ' + r.status); }
      return r.json().then(function (j) { doneCtl(c); return docOf(j); },
                           function (e) { doneCtl(c); throw e; });
    }, function (e) { doneCtl(c); throw e; });
  }

  /* (19) a shop with more than one page of products must still show them all */
  function listDocs(path, acc, token, size, onPage) {
    acc = acc || [];
    var c = timeoutCtl(20000);
    var u = url(path) + '&pageSize=' + (size || 300) + (token ? '&pageToken=' + encodeURIComponent(token) : '');
    return fetch(u, { cache: 'no-store', signal: c.signal }).then(function (r) {
      if (r.status === 404) { doneCtl(c); return acc; }
      if (!r.ok) { doneCtl(c); throw new Error('LIST ' + path + ' ' + r.status); }
      return r.json().then(function (j) {
        doneCtl(c);
        (j.documents || []).forEach(function (d) {
          var o = docOf(d);
          o._id = (d.name || '').split('/').pop();
          acc.push(o);
        });
        if (onPage) { try { onPage(acc.slice()); } catch (e) {} }
        if (j.nextPageToken) return listDocs(path, acc, j.nextPageToken, size, onPage);
        return acc;
      }, function (e) { doneCtl(c); throw e; });
    }, function (e) { doneCtl(c); throw e; });
  }

  /* (17) the order id is made here and kept until the shop has it: a retry after a dropped
     connection rewrites the same document instead of leaving a second order behind. */
  function newId() {
    var b = '';
    try { b = (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID().replace(/-/g, '') : ''; } catch (e) {}
    if (!b) b = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    return b.slice(0, 20).toUpperCase();
  }

  function createOrder(payload, id) {
    var c = timeoutCtl(25000);
    return fetch(url('storefronts/' + S.shop + '/orders') + '&documentId=' + encodeURIComponent(id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: c.signal
    }).then(function (r) {
      if (r.ok) return r.json().then(function (j) { doneCtl(c); return j; },
                                     function (e) { doneCtl(c); throw e; });
      return r.text().then(function (t) {
        doneCtl(c);
        // the same document id again means an earlier attempt already wrote this order
        if (/ALREADY_EXISTS/.test(t)) return { name: 'orders/' + id, _already: true };
        throw new Error('ORDER ' + r.status + ' ' + t);
      }, function (e) { doneCtl(c); throw e; });
    }, function (e) { doneCtl(c); throw e; });
  }

  /* ---------------- money and text ---------------- */

  function egp(n) {
    var v = Number(n) || 0;
    var s = (Math.round(v * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
    return s + ' ج.م';
  }

  function norm(s) {
    return arabicDigits(String(s == null ? '' : s)).toLowerCase()
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')   // diacritics and tatweel
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ').trim();
  }

  /* (19) a product's photo: the letter is always underneath it. If the photo is missing, broken or
     still not decoded after a few seconds, the letter is what the customer sees — never an empty
     box. Photos stored as data: URLs are not lazy: they are already in the page. */
  function paintThumb(box, p) {
    box.innerHTML = '<span class="ini">' + esc(ini(p.name)) + '</span>';
    var src = p.photo || '';
    if (!src) return;
    var inline = String(src).indexOf('data:') === 0;
    var img = document.createElement('img');
    img.alt = p.name || '';
    img.className = 'photo';
    img.decoding = 'async';
    if (!inline) img.loading = 'lazy';
    var drop = function () { if (img.parentNode) img.parentNode.removeChild(img); };
    img.onerror = drop;
    img.src = src;
    box.appendChild(img);
    /* nothing is taken away on a timer: a photo still on its way must be allowed to arrive, and
       the letter is already underneath it. Only a real error removes the image. */
  }

  /* a card is a control, not decoration: it takes the keyboard and says what it is */
  function cardControl(c, p, open) {
    c.setAttribute('role', 'button');
    c.setAttribute('tabindex', '0');
    c.setAttribute('aria-label', (p.name || 'صنف') + ' — ' + egp(p.price));
    c.addEventListener('keydown', function (e) {
      if (e.target !== c) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  }

  function ini(name) {
    var s = String(name || '?').trim();
    return (s.charAt(0) || '?').toUpperCase();
  }

  /* the colours the shop types, shown as the colour itself */
  var COLOURS = {
    'اسود': '#1A1A1A', 'ابيض': '#FFFFFF', 'سكري': '#EFE3CF', 'بيج': '#D9C4A3',
    'رمادي': '#8A93A3', 'جراي': '#8A93A3', 'فضي': '#B9C0C9', 'احمر': '#C0392B',
    'نبيتي': '#6D1F2E', 'خمري': '#6D1F2E', 'وردي': '#E08AA0', 'بينك': '#E08AA0',
    'برتقالي': '#E07B26', 'اصفر': '#E8C53A', 'ذهبي': '#C9A227', 'اخضر': '#1E7B4F',
    'زيتي': '#556B2F', 'تركواز': '#12A3A3', 'فيروزي': '#12A3A3', 'سماوي': '#6FB3D2',
    'ازرق': '#1F4E8C', 'لبني': '#A8C8E8', 'كحلي': '#14213D', 'نيلي': '#2C3E8F',
    'بنفسجي': '#6D4C8C', 'موف': '#6D4C8C', 'بني': '#6B4B2F', 'كافيه': '#6B4B2F'
  };
  function colourOf(name) { return COLOURS[norm(name)] || ''; }

  /* ---------------- categories (5) ---------------- */

  var CATS = [
    { id: 'tshirt', label: 'تيشيرتات', words: ['تيشرت', 'تيشيرت', 't-shirt', 'tshirt', 'تي شيرت'] },
    { id: 'shirt', label: 'قمصان', words: ['قميص', 'shirt'] },
    { id: 'pants', label: 'بناطيل', words: ['بنطلون', 'جينز', 'pants', 'jeans', 'شورت'] },
    { id: 'sweat', label: 'سويت شيرت', words: ['سويت', 'هودي', 'هودى', 'sweat', 'hoodie'] },
    { id: 'jacket', label: 'جواكت', words: ['جاكت', 'جاكيت', 'jacket', 'بلوفر', 'كوت'] },
    { id: 'dress', label: 'فساتين', words: ['فستان', 'dress', 'طقم', 'سوت'] }
  ];

  /* a whole word, not a piece of one: «كوت» must not match «كوتون» */
  function hasWord(name, w) {
    var n = norm(w);
    if (/[ -]/.test(n)) return name.indexOf(n) >= 0;
    var words = name.split(/[^\u0621-\u064Aa-z0-9]+/);
    for (var i = 0; i < words.length; i++) {
      var w = words[i].replace(/^(بال|كال|فال|وال|لل|ال)/, '').replace(/(ات|ين)$/, '');
      if (w === n || words[i] === n) return true;
    }
    return false;
  }

  function catOf(p) {
    var own = p.type || p.cat || p.category || '';
    if (own) {
      var n = norm(own);
      for (var i = 0; i < CATS.length; i++) if (norm(CATS[i].label) === n) return CATS[i].id;
      return 'x:' + own;
    }
    var name = norm(p.name || '');
    for (var j = 0; j < CATS.length; j++) {
      for (var k = 0; k < CATS[j].words.length; k++) {
        if (hasWord(name, CATS[j].words[k])) return CATS[j].id;
      }
    }
    return '';
  }

  function catLabel(id) {
    if (!id) return '';
    if (id.indexOf('x:') === 0) return id.slice(2);
    for (var i = 0; i < CATS.length; i++) if (CATS[i].id === id) return CATS[i].label;
    return '';
  }

  /* ---------------- the page ---------------- */

  /* a slug and a shop id are words, not paths: nothing else reaches a URL from here */
  function safeName(v) {
    var x = String(v == null ? '' : v);
    return /^[A-Za-z0-9_-]{1,64}$/.test(x) ? x : '';
  }

  function slugFromPath() {
    // ?shop= wins when it is there: it is the form the page is proved with before it goes live
    var q = new URLSearchParams(location.search).get('shop');
    if (q) return safeName(q.replace(/^\/+|\/+$/g, ''));
    return safeName((location.pathname || '/').replace(/^\/+|\/+$/g, ''));
  }

  /* (19) every state of the page says what it is: nothing spins without a reason */
  function say(text, retry, spin) {
    stopLoadTimer();
    $('skeleton').hidden = true;
    $('state').hidden = false;
    $('grid').hidden = true;
    $('bar').hidden = true;
    $('state').querySelector('.spinner').hidden = !spin;
    $('stateText').textContent = text;
    $('stateRetry').hidden = !retry;
    S.settled = !spin;
  }

  function cacheKey() { return 'fero-cat-' + (S.slug || S.shop); }

  function stopLoadTimer() {
    if (S.loadTimer) { clearTimeout(S.loadTimer); S.loadTimer = null; }
  }

  /* (19) what the shop looked like last time shows at once, then the real thing replaces it */
  function lightCopy(list) {
    return list.map(function (p) {
      var c = {};
      Object.keys(p).forEach(function (k) {
        if (k === 'photo' || k === 'photos') return;
        c[k] = p[k];
      });
      if (p.photo && String(p.photo).indexOf('data:') !== 0) c.photo = p.photo;
      if (p.photos && p.photos.length) {
        c.photos = p.photos.filter(function (u) { return String(u).indexOf('data:') !== 0; });
      }
      return c;
    });
  }

  function loadCache() {
    var c = lsJson(cacheKey(), null);
    if (!c || !c.list || !c.list.length) return false;
    S.shop = c.shop || S.shop;
    S.profile = c.profile || null;
    S.products = c.list;
    S.catalogueLoaded = true;
    loadLocal();
    paintShop();
    buildView();
    if (S.view.length) {
      $('skeleton').hidden = true;
      $('state').hidden = true;
      $('grid').hidden = false;
      $('bar').hidden = false;
      renderGrid();
      S.settled = true;
      return true;
    }
    return false;
  }

  function saveCache(profile, list) {
    try {
      var light = lightCopy(list);
      var raw = JSON.stringify({ t: Date.now(), shop: S.shop, profile: profile, list: light });
      if (raw.length > 1600000) {                 // keep localStorage for carts and favourites
        try { localStorage.removeItem(cacheKey()); } catch (e2) {}
        return;
      }
      try { localStorage.setItem(cacheKey(), raw); } catch (e3) {
        try { localStorage.removeItem(cacheKey()); } catch (e4) {}
      }
    } catch (e) {}
  }

  function start(tries) {
    tries = tries || 0;
    S.slug = S.slug || slugFromPath();
    if (!S.slug) { say('المتجر مش موجود. اتأكد من اللينك.', false); return; }

    if (!tries) {
      var hadCache = loadCache();
      if (!hadCache) { $('skeleton').hidden = false; $('state').hidden = true; }
      stopLoadTimer();
      S.loadTimer = setTimeout(function () {
        S.loadTimer = null;
        if (!S.settled && !hadCache) say('مش قادر أوصل للمحل دلوقتي.', true);
      }, 12000);
    }
    if (tries) {
      stopLoadTimer();
      S.loadTimer = setTimeout(function () {
        S.loadTimer = null;
        if (!S.settled) say('مش قادر أوصل للمحل دلوقتي.', true);
      }, 12000);
    }

    getDoc('slugs/' + S.slug).then(function (row) {
      if (!row || !row.shop) throw new Error('NOSHOP');
      S.shop = safeName(row.shop);
      if (!S.shop) throw new Error('NOSHOP');
      loadLocal();
      return getDoc('storefronts/' + S.shop);
    }).then(function (profile) {
      if (!profile) throw new Error('NOPROFILE');
      S.profile = profile;
      if (profile.on === false) {
        S.products = []; S.view = []; S.catalogueLoaded = false;
        $('recentStrip').hidden = true;
        $('cats').hidden = true;
        try { localStorage.removeItem(cacheKey()); } catch (e) {}
        say('المتجر مقفول دلوقتي. جرّب بعدين.', false);
        return null;
      }
      /* (20) a heavy catalogue must not keep the page blank: small pages, and the first
         page is drawn as soon as it lands while the rest keeps loading. */
      var shownEarly = false;
      function showEarly(list) {
        if (shownEarly) return;
        shownEarly = true;
        if (S.products.length) return;            // a saved grid is already on screen: let it stay
        var clean = list.filter(function (p) { return p.active !== false && p.price != null; });
        if (!clean.length) return;
        S.products = clean;
        S.catalogueLoaded = true;                 // netLoaded stays false until the last page
        stopLoadTimer(); S.settled = true;
        paintShop(); buildView();
        $('skeleton').hidden = true; $('state').hidden = true;
        $('grid').hidden = false; $('bar').hidden = false;
        renderGrid();
      }
      return listDocs('storefronts/' + S.shop + '/products', [], '', 30, showEarly);
    }).then(function (rows) {
      if (rows === null) return;
      S.products = (rows || []).filter(function (p) { return p.active !== false && p.price != null; })
        .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
      S.catalogueLoaded = true;
      S.netLoaded = true;
      saveCache(S.profile, S.products);
      paintShop();
      buildView();
      if (!S.view.length) {
        stopLoadTimer(); S.settled = true;
        if (!S.products.length) { say('المحل لسه محطّش أصناف على الصفحة.', false); return; }
        $('skeleton').hidden = true;
        $('state').hidden = true;
        $('grid').hidden = false;
        $('bar').hidden = false;
        renderGrid();
        return;
      }
      stopLoadTimer();
      S.settled = true;
      $('skeleton').hidden = true;
      $('state').hidden = true;
      $('grid').hidden = false;
      $('bar').hidden = false;
      renderGrid();
      openDeepLink();
      $('offline').hidden = navigator.onLine !== false;
    }).catch(function (e) {
      var known = e && (e.message === 'NOSHOP' || e.message === 'NOPROFILE');
      if (!known && tries < 2) {
        setTimeout(function () { start(tries + 1); }, tries === 0 ? 700 : 1600);
        return;
      }
      if (known) {
        var msg = e.message === 'NOSHOP' ? 'المتجر مش موجود. اتأكد من اللينك.' : 'المحل لسه مفتحش صفحته.';
        say(msg, true);
        return;
      }
      // a dead network: if there is something saved, keep showing it and say so
      if (S.products.length) {
        stopLoadTimer();
        S.settled = true;
        $('skeleton').hidden = true;
        $('state').hidden = true;
        $('grid').hidden = false;
        $('bar').hidden = false;
        renderGrid();
        $('offline').hidden = false;
        return;
      }
      say('مش قادر أوصل للمحل دلوقتي.', true);
    });
  }

  /* (1) who the shop is: name, note, logo, phone, address, hours */
  function paintShop() {
    var p = S.profile || {};
    var label = p.name || 'المحل';
    if (/^shop[0-9a-z]{6,}$/i.test(label)) label = 'المحل';
    document.title = label + ' · Fero Shop';
    /* (636) the look is the owner's setting, written by the app to the storefront document:
       light (the original page), glass (translucent over a light wash) or dark (dark glass).
       Anything missing or unknown falls back to the light page, which is the page as it was. */
    var look = String(p.look || '');
    /* classList, not className: the page also carries isOffline while the network is down */
    document.body.classList.remove('theme-light', 'theme-glass', 'theme-dark');
    document.body.classList.add((look === 'glass' || look === 'dark') ? 'theme-' + look : 'theme-light');
    // (638) الشكل على html كمان عشان خلفية الصفحة تغطي الشاشة كلها تحت آخر عنصر
    document.documentElement.className = document.body.className;
    $('shopName').textContent = label;
    if (p.note) { $('shopNote').textContent = p.note; $('shopNote').hidden = false; }
    /* (23 Dec) the shop's own logo goes on the navy exactly as it was given: no frame, no
       plate, no rounded box, and no shape it has to be. Wide, tall or square, it shows.
       The only two reasons it stays hidden: there is no logo, or the file does not load.
       Its size is capped in CSS so it can never grow the header or push the name off. */
    var lg = $('logo');
    lg.hidden = true;
    lg.onload = function () { lg.hidden = !(lg.naturalWidth > 0 && lg.naturalHeight > 0); };
    lg.onerror = function () { lg.hidden = true; };
    if (p.logo) lg.src = p.logo;
    paintInfo(p);
    paintGovChip();
  }

  function paintInfo(p) {
    var rows = [];
    if (p.address) rows.push(['العنوان', esc(p.address)]);
    if (p.hours) rows.push(['المواعيد', esc(p.hours)]);
    if (p.deliveryDays) rows.push(['التوصيل', 'خلال ' + esc(p.deliveryDays)]);
    if (p.phone) {
      rows.push(['تليفون المحل', '<a href="tel:' + esc(p.phone) + '">' + esc(p.phone) + '</a>']);
    }
    var box = $('infoRows');
    box.innerHTML = rows.map(function (r) {
      return '<div class="infoRow"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>';
    }).join('');
    var hasPolicy = !!(p.policy || p.exchangeDays || p.deliveryDays);
    $('policyBtn').hidden = !hasPolicy;
    $('shopInfo').hidden = !rows.length && !hasPolicy;
    if (hasPolicy) $('shopInfo').hidden = false;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  /* ---------------- filtering (5, 6) ---------------- */

  function buildView() {
    var q = norm(S.q);
    var sizesOn = Object.keys(S.sizes).filter(function (k) { return S.sizes[k]; });
    var colorsOn = Object.keys(S.colors).filter(function (k) { return S.colors[k]; });
    var min = S.min === '' ? null : Number(S.min);
    var max = S.max === '' ? null : Number(S.max);

    var fv = favs();
    S.view = S.products.filter(function (p) {
      if (S.onlyFavs && !fv[p._id]) return false;
      if (S.cat && catOf(p) !== S.cat) return false;
      if (min != null && Number(p.price) < min) return false;
      if (max != null && Number(p.price) > max) return false;
      var ps = (p.sizes || []).map(norm), pc = (p.colors || []).map(norm);
      if (sizesOn.length && !sizesOn.some(function (s) { return ps.indexOf(norm(s)) >= 0; })) return false;
      if (colorsOn.length && !colorsOn.some(function (c) { return pc.indexOf(norm(c)) >= 0; })) return false;
      if (q) {
        var hay = norm(p.name) + ' ' + ps.join(' ') + ' ' + pc.join(' ') + ' ' + norm(p.note);
        var qw = q.split(' ');
        for (var qi = 0; qi < qw.length; qi++) {
          if (qw[qi] && hay.indexOf(qw[qi]) < 0) return false;
        }
      }
      return true;
    });

    if (S.sort === 'cheap') S.view.sort(function (a, b) { return a.price - b.price; });
    else if (S.sort === 'pricey') S.view.sort(function (a, b) { return b.price - a.price; });
    else if (S.sort === 'new') S.view.sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
    else S.view.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });

    paintCats();
    paintFilterCount();
    paintFavCount();
  }

  var closeDrawer = function () {};      // set in wire(): lets the category chips close the drawer

  function paintCats() {
    var seen = {};
    S.products.forEach(function (p) { var c = catOf(p); if (c) seen[c] = (seen[c] || 0) + 1; });
    var ids = Object.keys(seen);
    var box = $('cats');
    if (ids.length < 2) { box.hidden = true; return; }
    ids.sort(function (a, b) { return seen[b] - seen[a]; });
    var html = '<button class="cat' + (S.cat === '' ? ' on' : '') + '" data-cat="">الكل</button>';
    ids.forEach(function (id) {
      html += '<button class="cat' + (S.cat === id ? ' on' : '') + '" data-cat="' + esc(id) + '">' +
        esc(catLabel(id)) + '</button>';
    });
    box.innerHTML = html;
    box.hidden = false;
    Array.prototype.forEach.call(box.querySelectorAll('.cat'), function (b) {
      b.addEventListener('click', function () {
        S.cat = b.getAttribute('data-cat') || '';
        buildView(); renderGrid(); box.scrollLeft = 0;
        closeDrawer();
      });
    });
  }

  function paintFavCount() {
    var n = Object.keys(favs()).length;
    $('favCount').textContent = n;
    $('favCount').hidden = !n;
    $('favBtn').classList.toggle('on', S.onlyFavs);
    $('favBtn').setAttribute('aria-pressed', S.onlyFavs ? 'true' : 'false');
  }

  function paintFilterCount() {
    var n = Object.keys(S.sizes).filter(function (k) { return S.sizes[k]; }).length +
            Object.keys(S.colors).filter(function (k) { return S.colors[k]; }).length +
            (S.min !== '' || S.max !== '' ? 1 : 0);
    $('filterCount').textContent = n;
    $('filterCount').hidden = !n;
    if ($('filterCountTop')) { $('filterCountTop').textContent = n; $('filterCountTop').hidden = !n; }
  }

  /* ---------------- the grid ---------------- */

  function favs() { return lsJson('fero-favs-' + S.shop, {}); }
  function setFavs(o) { lsSet('fero-favs-' + S.shop, JSON.stringify(o)); }
  function recents() { return lsJson('fero-recent-' + S.shop, []); }

  function paintRecent() {
    var ids = recents();
    var byId = {};
    S.products.forEach(function (p) { byId[p._id] = p; });
    var list = ids.map(function (id) { return byId[id]; }).filter(Boolean).slice(0, 8);
    var strip = $('recentStrip'), row = $('recentRow');
    if (!list.length || S.onlyFavs) { strip.hidden = true; return; }
    row.innerHTML = '';
    list.forEach(function (x) {
      var c = document.createElement('article');
      c.className = 'card';
      var t = document.createElement('div'); t.className = 'thumb';
      paintThumb(t, x);
      var b = document.createElement('div'); b.className = 'body';
      var n = document.createElement('p'); n.className = 'nm'; n.textContent = x.name || 'صنف';
      var pr = document.createElement('div'); pr.className = 'pr'; pr.textContent = egp(x.price);
      b.appendChild(n); b.appendChild(pr);
      c.appendChild(t); c.appendChild(b);
      c.addEventListener('click', function () { openProduct(x); });
      cardControl(c, x, function () { openProduct(x); });
      row.appendChild(c);
    });
    strip.hidden = false;
  }

  function renderGrid() {
    var g = $('grid');
    var list = S.view;
    var f = favs();
    g.innerHTML = '';
    g.className = 'grid' + (list.length === 1 ? ' single' : '');
    if (!list.length) {
      var none = document.createElement('p');
      none.className = 'muted';
      none.style.gridColumn = '1 / -1';
      none.style.textAlign = 'center';
      none.textContent = S.products.length ? 'مفيش صنف بالوصف ده. جرّب تشيل الفلاتر.' : 'المحل لسه محطّش أصناف على الصفحة.';
      g.appendChild(none);
      return;
    }
    var frag = document.createDocumentFragment();
    list.forEach(function (p) {
      var c = document.createElement('article');
      c.className = 'card';

      var thumb = document.createElement('div');
      thumb.className = 'thumb';
      paintThumb(thumb, p);
      var heart = document.createElement('button');
      heart.className = 'fav' + (f[p._id] ? ' on' : '');
      heart.type = 'button';
      heart.setAttribute('aria-label', 'حفظ');
      heart.textContent = f[p._id] ? '♥' : '♡';
      heart.addEventListener('click', function (e) {
        e.stopPropagation();
        var cur = favs();
        if (cur[p._id]) delete cur[p._id]; else cur[p._id] = 1;
        setFavs(cur);
        heart.classList.toggle('on');
        heart.textContent = cur[p._id] ? '♥' : '♡';
        paintFavCount();
      });
      thumb.appendChild(heart);
      c.appendChild(thumb);

      var b = document.createElement('div');
      b.className = 'body';
      var n = document.createElement('p'); n.className = 'nm'; n.textContent = p.name || 'صنف';
      var pr = document.createElement('div'); pr.className = 'pr'; pr.textContent = egp(p.price);
      b.appendChild(n); b.appendChild(pr);
      var has = (p.sizes && p.sizes.length) || (p.colors && p.colors.length);
      if (has) {
        var op = document.createElement('div'); op.className = 'op';
        op.textContent = [].concat(p.sizes || [], p.colors || []).join(' · ');
        b.appendChild(op);
      }
      c.appendChild(b);
      c.addEventListener('click', function () { openProduct(p); });
      cardControl(c, p, function () { openProduct(p); });
      frag.appendChild(c);
    });
    g.appendChild(frag);
    paintRecent();
  }

  /* ---------------- one product (7, 8, 9, 10, 11, 12) ---------------- */

  function photosOf(p) {
    var out = [];
    if (p.photos && p.photos.length) out = p.photos.slice();
    if (p.photo && out.indexOf(p.photo) < 0) out.unshift(p.photo);
    return out.filter(Boolean);
  }

  function openProduct(p, noPush) {
    S.current = p; S.qty = 1; S.size = ''; S.color = ''; S.gIndex = 0;
    $('pName').textContent = p.name || 'صنف';
    $('pPrice').textContent = egp(p.price);
    $('pNote').textContent = p.note || '';
    $('pNote').hidden = !p.note;

    S.gallery = photosOf(p);
    $('gallery').classList.toggle('empty', !S.gallery.length);
    var track = $('gTrack');
    track.innerHTML = '';
    if (S.gallery.length) {
      S.gallery.forEach(function (u, i) {
        var img = document.createElement('img');
        img.alt = (p.name || '') + (i ? ' ' + (i + 1) : '');
        img.decoding = 'async';
        if (String(u).indexOf('data:') !== 0) img.loading = i ? 'lazy' : 'eager';
        img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); };
        img.addEventListener('click', function () { openViewer(i); });
        img.src = u;
        track.appendChild(img);
      });
    } else {
      track.innerHTML = '<span class="ini">' + esc(ini(p.name)) + '</span>';
    }
    var dots = $('gDots');
    dots.innerHTML = '';
    if (S.gallery.length > 1) {
      S.gallery.forEach(function (_, i) {
        var d = document.createElement('i');
        if (!i) d.className = 'on';
        dots.appendChild(d);
      });
      dots.hidden = false;
      track.onscroll = function () {
        var i = Math.round(Math.abs(track.scrollLeft) / Math.max(1, track.clientWidth));
        Array.prototype.forEach.call(dots.children, function (d, k) { d.className = k === i ? 'on' : ''; });
        S.gIndex = i;
      };
    } else { dots.hidden = true; track.onscroll = null; }

    // colours (9)
    var cw = $('pColorsWrap');
    $('pColors').innerHTML = '';
    if (p.colors && p.colors.length) {
      cw.hidden = false;
      p.colors.forEach(function (c) {
        var b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('aria-label', c);
        if (colourOf(c)) {
          b.className = 'sw'; b.title = c;
          b.style.background = colourOf(c);
        } else {
          b.className = 'chip'; b.textContent = c;   // a colour we do not know is shown by name
        }
        b.setAttribute('aria-pressed', 'false');
        b.addEventListener('click', function () {
          S.color = c;
          $('pColorName').textContent = c;
          Array.prototype.forEach.call($('pColors').children, function (x) {
            x.classList.remove('on'); x.setAttribute('aria-pressed', 'false');
          });
          b.classList.add('on'); b.setAttribute('aria-pressed', 'true');
        });
        $('pColors').appendChild(b);
      });
      $('pColorName').textContent = 'اختار لون';
    } else { cw.hidden = true; }

    // sizes (8)
    var sw = $('pSizesWrap');
    $('pSizes').innerHTML = '';
    if (p.sizes && p.sizes.length) {
      sw.hidden = false;
      p.sizes.forEach(function (v) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'chip'; b.textContent = sizeLabel(v);
        b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', function () {
          S.size = v;
          Array.prototype.forEach.call($('pSizes').children, function (x) {
            x.classList.remove('on'); x.setAttribute('aria-pressed', 'false');
          });
          b.classList.add('on'); b.setAttribute('aria-pressed', 'true');
        });
        $('pSizes').appendChild(b);
      });
    } else { sw.hidden = true; }
    $('pSizeHint').hidden = true;

    $('qty').textContent = '1';
    var alreadyOpen = S.sheetStack.indexOf('sheetProduct') >= 0;
    paintSimilar(p);
    markRecent(p._id);
    paintRecent();
    show('sheetProduct', noPush || alreadyOpen);
    var card = $('sheetProduct').querySelector('.sheetCard');
    if (card) card.scrollTop = 0;
    track.scrollLeft = 0;
  }

  function paintSimilar(p) {
    var mine = catOf(p);
    var others = S.products.filter(function (x) { return x._id !== p._id; });
    var same = others.filter(function (x) { return mine && catOf(x) === mine; });
    var list = (same.length ? same : others).slice(0, 8);
    var box = $('similar');
    box.innerHTML = '';
    if (list.length < 2) { $('similarWrap').hidden = true; return; }
    $('similarWrap').hidden = false;
    list.forEach(function (x) {
      var c = document.createElement('article');
      c.className = 'card';
      var t = document.createElement('div'); t.className = 'thumb';
      paintThumb(t, x);
      var b = document.createElement('div'); b.className = 'body';
      var n = document.createElement('p'); n.className = 'nm'; n.textContent = x.name || 'صنف';
      var pr = document.createElement('div'); pr.className = 'pr'; pr.textContent = egp(x.price);
      b.appendChild(n); b.appendChild(pr);
      c.appendChild(t); c.appendChild(b);
      c.addEventListener('click', function () { openProduct(x); });
      cardControl(c, x, function () { openProduct(x); });
      box.appendChild(c);
    });
  }

  function markRecent(id) {
    var r = recents().filter(function (x) { return x !== id; });
    r.unshift(id);
    lsSet('fero-recent-' + S.shop, JSON.stringify(r.slice(0, 12)));
  }

  function openViewer(i) {
    var u = S.gallery[i];
    if (!u) return;
    $('viewerImg').src = u;
    show('viewer');
  }

  /* ---------------- the size guide (8) ---------------- */

  function sizeLabel(v) {
    var s = String(v || '').trim();
    if (!s) return s;
    if (/^[0-9]+\s*x?l$/i.test(s)) return s.toUpperCase();
    return s;
  }

  function openGuide() {
    var p = S.current || {};
    var extra = p.measurements || p.sizeNote || '';
    var box = $('guideNote');
    if (extra) { box.textContent = 'مقاسات القطعة دي: ' + extra; box.hidden = false; }
    else if (p.note) { box.textContent = 'ملاحظة المحل: ' + p.note; box.hidden = false; }
    else box.hidden = true;
    show('sheetGuide');
  }

  /* ---------------- the cart (13, 14) ---------------- */

  function cartKey() { return 'fero-cart-' + S.shop; }

  function loadLocal() {
    if (S.localLoaded) { paintCart(); return; }
    S.localLoaded = true;
    var saved = lsJson(cartKey(), []);
    S.cart = Array.isArray(saved) ? saved.filter(function (l) {
      return l && l.productId && l.qty > 0 && l.name != null && isFinite(Number(l.price));
    }) : [];
    S.gov = lsGet('fero-gov-' + S.shop) || '';
    paintCart();
  }

  function saveCart() { lsSet(cartKey(), JSON.stringify(S.cart)); paintCart(); }

  function photoOf(id) {
    for (var i = 0; i < S.products.length; i++) {
      if (S.products[i]._id === id) return S.products[i].photo || '';
    }
    return '';
  }

  function subtotal() { return S.cart.reduce(function (s, l) { return s + l.price * l.qty; }, 0); }

  function deliveryOf(gov) {
    var prices = (S.profile && S.profile.delivery) || {};
    var v = prices[gov];
    return v == null ? null : Number(v);
  }

  function paintCart() {
    var n = S.cart.reduce(function (s, l) { return s + l.qty; }, 0);
    $('cartCount').textContent = n;
    $('cartTotal').textContent = egp(subtotal());
    $('cartSubtotal').textContent = egp(subtotal());

    var d = deliveryOf(S.gov);
    $('cartDelivery').textContent = d == null ? 'اختار المحافظة' : egp(d);
    $('cartGovName').textContent = S.gov ? '(' + S.gov + ')' : '';
    $('cartGrand').textContent = egp(subtotal() + (d || 0));

    var box = $('cartLines');
    box.innerHTML = '';
    if (!S.cart.length) {
      var p = document.createElement('p'); p.className = 'muted'; p.textContent = 'السلة فاضية.';
      box.appendChild(p);
      $('goCheckout').disabled = true;
      return;
    }
    $('goCheckout').disabled = false;
    S.cart.forEach(function (l, i) {
      var row = document.createElement('div'); row.className = 'line';
      var left = document.createElement('div');
      var nm = document.createElement('div'); nm.innerHTML = '<b>' + esc(l.name) + '</b>';
      var q = document.createElement('div'); q.className = 'qty';
      q.textContent = [l.size, l.color].filter(Boolean).join(' · ');
      var step = document.createElement('div');
      step.className = 'stepper';
      step.style.marginTop = '6px';
      step.innerHTML = '<button type="button" aria-label="أقل">−</button><span>' + l.qty + '</span><button type="button" aria-label="أكتر">+</button>';
      var btns = step.querySelectorAll('button');
      btns[0].addEventListener('click', function () {
        l.qty = Math.max(1, l.qty - 1); saveCart();
      });
      btns[1].addEventListener('click', function () {
        l.qty = Math.min(99, l.qty + 1); saveCart();
      });
      left.appendChild(nm); left.appendChild(q); left.appendChild(step);
      var right = document.createElement('div'); right.className = 'side';
      var pr = document.createElement('b'); pr.textContent = egp(l.price * l.qty);
      var del = document.createElement('button');
      del.className = 'mini2'; del.type = 'button'; del.textContent = 'احذف';
      del.addEventListener('click', function () { S.cart.splice(i, 1); saveCart(); });
      right.appendChild(pr); right.appendChild(del);
      row.appendChild(left); row.appendChild(right);
      box.appendChild(row);
    });
  }

  function addToCart() {
    var p = S.current;
    if (!p) return;
    var sameLine = S.cart.filter(function (l) {
      return l.productId === p._id && l.size === (S.size || '') && l.color === (S.color || '');
    })[0];
    if (!sameLine && S.cart.length >= 40) { flash('السلة كاملة (٤٠ سطر). كمّل الطلب ده الأول.'); return; }
    if (p.sizes && p.sizes.length && !S.size) { flash('اختار المقاس الأول'); return; }
    if (p.colors && p.colors.length && !S.color) { flash('اختار اللون الأول'); return; }
    var same = S.cart.filter(function (l) {
      return l.productId === p._id && l.size === (S.size || '') && l.color === (S.color || '');
    })[0];
    if (same) same.qty = Math.min(99, same.qty + S.qty);
    else {
      S.cart.push({
        productId: p._id, name: p.name || 'صنف', price: Number(p.price) || 0,
        qty: S.qty, size: S.size || '', color: S.color || ''
      });
    }
    saveCart();
    hide('sheetProduct');
    toast('اتضاف للسلة ✓');
  }

  /* (14) the shop may have changed a price or pulled an item since the cart was filled */
  function revalidateCart(forced) {
    if (!S.cart.length || (!S.netLoaded && !forced)) return '';
    var byId = {};
    S.products.forEach(function (p) { byId[p._id] = p; });
    var changed = [], gone = [];
    S.cart = S.cart.filter(function (l) {
      var p = byId[l.productId];
      if (!p) { gone.push(l.name); return false; }
      if (l.size && p.sizes && p.sizes.length && p.sizes.map(norm).indexOf(norm(l.size)) < 0) {
        gone.push(l.name + ' (' + l.size + ')'); return false;
      }
      if (l.color && p.colors && p.colors.length && p.colors.map(norm).indexOf(norm(l.color)) < 0) {
        gone.push(l.name + ' (' + l.color + ')'); return false;
      }
      if (Number(p.price) !== Number(l.price)) { changed.push(l.name); l.price = Number(p.price); }
      return true;
    });
    if (changed.length || gone.length) {
      saveCart();
      var bits = [];
      if (changed.length) bits.push('السعر اتغير في: ' + changed.join('، '));
      if (gone.length) bits.push('اتشال من الصفحة: ' + gone.join('، '));
      return bits.join(' · ');
    }
    return '';
  }

  /* ---------------- the governorate (13) ---------------- */

  function paintGovList() {
    var prices = (S.profile && S.profile.delivery) || {};
    var box = $('govList');
    box.innerHTML = '';
    (window.GOVS || []).forEach(function (g) {
      if (prices[g] == null) return;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'govItem' + (S.gov === g ? ' on' : '');
      b.innerHTML = '<span>' + esc(g) + '</span><b>' + egp(prices[g]) + '</b>';
      b.addEventListener('click', function () {
        S.gov = g;
        lsSet('fero-gov-' + S.shop, g);
        hide('sheetGov');
        paintGovChip();
        paintCart();
        paintCheckoutTotals();
      });
      box.appendChild(b);
    });
    if (!box.children.length) {
      box.innerHTML = '<p class="muted">المحل لسه محدّدش أسعار توصيل.</p>';
    }
  }

  function paintGovChip() {
    var btn = $('govBtn');
    var d = deliveryOf(S.gov);
    if (S.gov && d != null) {
      $('govName').textContent = S.gov;
      $('govPrice').textContent = egp(d);
      btn.hidden = false;
    } else {
      $('govName').textContent = 'اختار المحافظة';
      $('govPrice').textContent = '';
      btn.hidden = false;
    }
  }

  function fillGovs() {
    var sel = $('cGov');
    var prices = (S.profile && S.profile.delivery) || {};
    sel.innerHTML = '<option value="">اختر المحافظة</option>';
    (window.GOVS || []).forEach(function (g) {
      if (prices[g] == null) return;
      var o = document.createElement('option');
      o.value = g; o.textContent = g;
      if (S.gov === g) o.selected = true;
      sel.appendChild(o);
    });
  }

  /* ---------------- checkout (15, 16, 17, 18) ---------------- */

  function arabicDigits(s) {
    return String(s || '').replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); });
  }

  function cleanPhone(s) {
    var v = arabicDigits(s).replace(/\D/g, '');
    v = v.replace(/^(00)?20(?=0?1)/, '');      // 0020 1… and 20 1… lose the country code
    if (/^1\d{9}$/.test(v)) v = '0' + v;      // 10… is 010… typed without the zero
    return v;
  }

  function setErr(id, msg) {
    var e = $(id);
    if (!e) return;
    e.textContent = msg || '';
    e.hidden = !msg;
  }

  function bad(id, isBad) {
    var e = $(id);
    if (!e) return;
    e.classList.toggle('bad', !!isBad);
    if (isBad) e.setAttribute('aria-invalid', 'true');
    else e.removeAttribute('aria-invalid');
  }

  function validateStep1() {
    var ok = true;
    var name = $('cName').value.trim();
    var phone = cleanPhone($('cPhone').value);
    var gov = $('cGov').value;
    var addr = $('cAddr').value.trim();

    var firstBad = null;
    if (name.length < 2) { setErr('eName', 'اكتب اسمك (حرفين على الأقل)'); bad('cName', true); ok = false; firstBad = firstBad || 'cName'; }
    else { setErr('eName', ''); bad('cName', false); }

    if (!/^01[0125]\d{8}$/.test(phone)) {
      setErr('ePhone', 'رقم مصري ١١ رقم يبدأ بـ 010 أو 011 أو 012 أو 015');
      bad('cPhone', true); ok = false; firstBad = firstBad || 'cPhone';
    } else { setErr('ePhone', ''); bad('cPhone', false); $('cPhone').value = phone; }

    if (!gov || deliveryOf(gov) == null) { setErr('eGov', 'اختار المحافظة'); bad('cGov', true); ok = false; firstBad = firstBad || 'cGov'; }
    else { setErr('eGov', ''); bad('cGov', false); }

    if (addr.length < 5) { setErr('eAddr', 'اكتب العنوان بالتفصيل — الشارع ورقم العمارة'); bad('cAddr', true); ok = false; firstBad = firstBad || 'cAddr'; }
    else { setErr('eAddr', ''); bad('cAddr', false); }

    if (firstBad && !ok) {
      try { $(firstBad).focus(); } catch (e) {}
      $(firstBad).setAttribute('aria-invalid', 'true');
    }
    return ok;
  }

  function paintCheckoutTotals() {
    var d = deliveryOf($('cGov') ? $('cGov').value : '');
    var sub = subtotal();
    $('rItems').textContent = egp(sub);
    $('rDelivery').textContent = d == null ? '—' : egp(d);
    $('rTotal').textContent = egp(sub + (d || 0));
  }

  function stepTo(n) {
    [1, 2, 3].forEach(function (i) {
      $('step' + i).hidden = i !== n;
    });
    Array.prototype.forEach.call($('steps').children, function (li) {
      var i = Number(li.getAttribute('data-step'));
      li.className = i === n ? 'on' : (i < n ? 'done' : '');
    });
    var card = $('sheetCheckout').querySelector('.sheetCard');
    if (card) card.scrollTop = 0;
  }

  function goReview() {
    if (!S.cart.length) { flash('السلة فاضية'); return; }
    if (S.cart.length > 40) { flash('السلة فيها أكتر من ٤٠ سطر — قلّل قبل الطلب'); return; }
    var note = revalidateCart();
    if (note) { toast(note); paintCart(); if (!S.cart.length) { hide('sheetCheckout'); return; } }
    if (!validateStep1()) return;

    var gov = $('cGov').value;
    S.gov = gov; lsSet('fero-gov-' + S.shop, gov);
    paintGovChip();

    var d = deliveryOf(gov) || 0;
    var sub = subtotal();

    var box = $('reviewLines');
    box.innerHTML = '';
    S.cart.forEach(function (l) {
      var row = document.createElement('div'); row.className = 'rev';
      var src = photoOf(l.productId);
      if (src) {
        var img = document.createElement('img'); img.src = src; img.alt = ''; img.loading = 'lazy';
        row.appendChild(img);
      } else {
        var ph = document.createElement('div'); ph.className = 'ph'; ph.textContent = ini(l.name);
        row.appendChild(ph);
      }
      var meta = document.createElement('div'); meta.className = 'meta';
      meta.innerHTML = '<b>' + esc(l.name) + '</b><span>' +
        esc([l.size, l.color, '× ' + l.qty].filter(Boolean).join(' · ')) + '</span>';
      row.appendChild(meta);
      var pr = document.createElement('div'); pr.innerHTML = '<b>' + egp(l.price * l.qty) + '</b>';
      row.appendChild(pr);
      box.appendChild(row);
    });

    $('rItems').textContent = egp(sub);
    $('rDelivery').textContent = egp(d);
    $('rTotal').textContent = egp(sub + d);

    var who = [];
    who.push('<div><span>الاسم: </span>' + esc($('cName').value.trim()) + '</div>');
    who.push('<div><span>التليفون: </span>' + esc(cleanPhone($('cPhone').value)) + '</div>');
    who.push('<div><span>المحافظة: </span>' + esc(gov) + '</div>');
    who.push('<div><span>العنوان: </span>' + esc($('cAddr').value.trim()) + '</div>');
    var nt = $('cNote').value.trim();
    if (nt) who.push('<div><span>ملاحظة: </span>' + esc(nt) + '</div>');
    $('reviewWho').innerHTML = who.join('');

    setErr('eSend', '');
    stepTo(2);
  }

  /* (14/17) the page may have been open for hours: read the shop again before writing an order */
  function refreshForSend() {
    var before = deliveryOf($('cGov').value);
    var ids = [];
    S.cart.forEach(function (l) { if (ids.indexOf(l.productId) < 0) ids.push(l.productId); });
    return getDoc('storefronts/' + S.shop).then(function (prof) {
      if (!prof || prof.on === false) throw new Error('CLOSED');
      S.profile = prof;
      var after = deliveryOf($('cGov').value);
      if (before != null && after != null && Number(before) !== Number(after)) {
        throw new Error('CHANGED:سعر التوصيل اتغير لـ' + after + ' ج.م');
      }
      /* only what is in the cart: a slow phone must not download the whole catalogue to send */
      return Promise.all(ids.map(function (id) {
        return getDoc('storefronts/' + S.shop + '/products/' + encodeURIComponent(id))
          .then(function (p) { if (p && !p._id) p._id = id; return p; });
      }));
    }).then(function (rows) {
      var byId = {};
      (rows || []).forEach(function (p) {
        if (!p || p.active === false || p.price == null) return;   // gone, hidden or unpriced
        byId[p._id] = p;
      });
      var kept = [];
      var seen = {};
      S.products.forEach(function (p) {
        if (byId[p._id]) { kept.push(byId[p._id]); seen[p._id] = 1; }
        else if (ids.indexOf(p._id) < 0) { kept.push(p); seen[p._id] = 1; }   // not in the cart: leave it be
      });
      ids.forEach(function (id) {                                  // fetched but not in the local list
        if (byId[id] && !seen[id]) { kept.push(byId[id]); seen[id] = 1; }
      });
      S.products = kept;
      buildView();
      renderGrid();
      var note = revalidateCart(true);
      if (note) throw new Error('CHANGED:' + note);
      if (!S.cart.length) throw new Error('CHANGED:السلة فضيت');
    });
  }

  function send() {
    if (S.sending) return;
    if (!S.cart.length) { flash('السلة فاضية'); return; }
    if (!validateStep1()) { stepTo(1); validateStep1(); return; }
    S.sending = true;
    $('sendOrder').disabled = true;
    $('sendOrder').textContent = 'بنتأكد من المحل…';
    setErr('eSend', '');
    $('sendChoice').hidden = true;
    refreshForSend().then(function () {
      S.sending = false;
      $('sendOrder').disabled = false;
      $('sendOrder').textContent = 'ابعت الطلب';
      if ($('sheetCheckout').hidden || $('step2').hidden) return;
      doSend();
    }).catch(function (e) {
      S.sending = false;
      $('sendOrder').disabled = false;
      $('sendOrder').textContent = 'ابعت الطلب';
      var m = (e && e.message) || '';
      if (m.indexOf('CLOSED') >= 0) setErr('eSend', 'المحل قفل الصفحة دلوقتي. جرّب بعدها.');
      else if (deliveryOf($('cGov').value) == null) {
        fillGovs(); stepTo(1); setErr('eGov', 'المحافظة دي مبقاش فيها توصيل — اختار تانية');
      }
      else if (!S.cart.length) {
        hide('sheetCheckout');
        paintCart();
        $('cartNote').textContent = m.slice(8) || 'السلة اتغيرت';
        $('cartNote').hidden = false;
        show('sheetCart');
      }
      else if (m.indexOf('CHANGED:') === 0) {
        if (deliveryOf($('cGov').value) == null) { fillGovs(); stepTo(1); }
        else goReview();
        setErr('eSend', m.slice(8) + ' — راجع الطلب تاني.');
      }
      else setErr('eSend', 'مش قادر أوصل للمحل. اتأكد من النت وجرّب تاني.');
    });
  }

  function doSend() {
    if (S.sending) return;
    var name = $('cName').value.trim();
    var phone = cleanPhone($('cPhone').value);
    var gov = $('cGov').value;
    var addr = $('cAddr').value.trim();
    var note = $('cNote').value.trim();
    var d = deliveryOf(gov);
    if (name.length < 2 || !/^01[0125]\d{8}$/.test(phone) || d == null || addr.length < 5) {
      stepTo(1); validateStep1(); return;
    }
    var sub = subtotal();

    /* (17) the id is kept with the exact order it belongs to: a reload or a retry after a dropped
       connection writes the same document again; an edited order gets a fresh id. */
    var sig = JSON.stringify([name, phone, gov, addr, note, d, S.cart.map(function (l) {
      return [l.productId, l.size, l.color, l.qty, l.price];
    })]);
    var draft = S.draft || lsJson('fero-draft-' + S.shop, null);
    /* a draft that may already have reached the shop never expires on its own: dropping it would
       make the next attempt a brand-new order with no warning at all. */
    if (draft && draft.at && !draft.pending && Date.now() - draft.at > 6 * 3600 * 1000) { draft = null; S.draft = null; }
    var pending = S.unconfirmed || (draft && draft.pending);
    if (draft && draft.sig !== sig && pending && !S.allowNew) {
      S.allowNew = true;
      setErr('eSend', 'الطلب اللي فات ممكن يكون وصل المحل والرد ضاع. كلم المحل يتأكد قبل ما تبعت تاني — ولو مش وصل، دوس «ابعت الطلب» تاني.');
      return;
    }
    if (draft && draft.sig === sig) {
      S.orderId = draft.id;
      S.draft = draft;                      // a draft read back from storage is the live one again
      S.attemptedBefore = !!draft.pending;  // this exact order has been sent at least once
    } else {
      S.orderId = newId();
      S.attemptedBefore = false;
      S.allowNew = false;
      S.draft = { id: S.orderId, sig: sig, pending: true, at: Date.now() };
      lsSet('fero-draft-' + S.shop, JSON.stringify(S.draft));
    }
    var body = {
      fields: {
        customer: { mapValue: { fields: {
          name: { stringValue: name }, phone: { stringValue: phone },
          gov: { stringValue: gov }, address: { stringValue: addr },
          note: { stringValue: note }
        } } },
        items: { arrayValue: { values: S.cart.map(function (l) {
          return { mapValue: { fields: {
            productId: { stringValue: l.productId || '' },
            name: { stringValue: l.name },
            price: { doubleValue: l.price },
            qty: { integerValue: String(l.qty) },
            size: { stringValue: l.size || '' },
            color: { stringValue: l.color || '' }
          } } };
        }) } },
        subtotal: { doubleValue: sub },
        delivery: { doubleValue: d },
        total: { doubleValue: sub + d },
        status: { stringValue: 'new' },
        source: { stringValue: 'web' },
        createdAt: { integerValue: String(Date.now()) }
      }
    };

    lsSet('fero-who-' + S.shop, JSON.stringify({ name: name, phone: phone, gov: gov, address: addr, note: note }));
    var sentLines = S.cart.map(function (l) {
      return { productId: l.productId, size: l.size || '', color: l.color || '', qty: l.qty };
    });
    S.sending = true;
    $('sendOrder').disabled = true;
    $('sendOrder').textContent = 'بيبعت…';
    setErr('eSend', '');

    createOrder(body, S.orderId).then(function (doc) {
      var id = ((doc && doc.name) || '').split('/').pop() || S.orderId;
      paintReceipt(id, sub, d, gov);
      lsSet('fero-who-' + S.shop, JSON.stringify({ name: name, phone: phone, gov: gov, address: addr }));
      try { localStorage.removeItem('fero-draft-' + S.shop); } catch (e) {}
      var sent = {};
      sentLines.forEach(function (l) { sent[l.productId + '|' + l.size + '|' + l.color] = l.qty; });
      S.cart = S.cart.filter(function (l) {
        var k = l.productId + '|' + l.size + '|' + l.color;
        if (!(k in sent)) return true;              // added while the order was in flight
        l.qty -= sent[k];
        return l.qty > 0;
      });
      S.orderId = ''; S.draft = null; S.unconfirmed = false; S.allowNew = false;
      $('cNote').value = '';
      saveCart();
      if ($('sheetCheckout').hidden) show('sheetCheckout');   // the customer may have closed it
      stepTo(3);
    }).catch(function (e) {
      // the id is kept, so "جرّب تاني" cannot leave a second order behind
      var m = (e && e.message) || '';
      var wasPending = !!S.attemptedBefore;
      if (/ORDER 40[03]/.test(m)) {
        if (wasPending) {
          S.unconfirmed = true;
          setErr('eSend', 'ممكن يكون الطلب ده وصل المحل قبل كده.');
          $('sendChoice').hidden = false;
        } else {
          S.draft = null; S.orderId = '';
          try { localStorage.removeItem('fero-draft-' + S.shop); } catch (e2) {}
          setErr('eSend', 'المحل ماقبلش الطلب. كلم المحل على رقمه.');
        }
      } else if (/ORDER 40[19]/.test(m)) {
        S.unconfirmed = true;
        setErr('eSend', 'ممكن يكون الطلب وصل المحل. كلمه يأكد قبل ما تبعت تاني.');
      } else {
        S.unconfirmed = true;
        setErr('eSend', 'الطلب مبعتش. اتأكد من النت واضغط «ابعت الطلب» تاني — مش هيتكرر.');
      }
    }).then(function () {
      S.sending = false;
      $('sendOrder').disabled = false;
      $('sendOrder').textContent = 'ابعت الطلب';
    });
  }

  function paintReceipt(id, sub, d, gov) {
    var no = (id || '').slice(-6).toUpperCase();
    var shopPhone = (S.profile && S.profile.phone) || '';
    var days = (S.profile && S.profile.deliveryDays) || '';
    var rows = [];
    rows.push('<div class="rc-row"><span>رقم الطلب</span><b class="rc-no">' + esc(no) + '</b></div>');
    rows.push('<div class="rc-row"><span>المنتجات</span><b>' + egp(sub) + '</b></div>');
    rows.push('<div class="rc-row"><span>التوصيل (' + esc(gov) + ')</span><b>' + egp(d) + '</b></div>');
    rows.push('<div class="rc-row"><span>الإجمالي</span><b>' + egp(sub + d) + '</b></div>');
    rows.push('<div class="rc-row"><span>الدفع</span><b>كاش عند الاستلام</b></div>');
    if (days) rows.push('<div class="rc-row"><span>التوصيل المتوقع</span><b>' + esc(days) + '</b></div>');
    $('doneBox').innerHTML = rows.join('');
    $('doneCall').textContent = shopPhone
      ? 'المحل هيكلمك على ' + shopPhone + ' يأكد الطلب.'
      : 'المحل هيكلمك يأكد الطلب.';
  }

  /* ---------------- sheets, back button, deep links (20) ---------------- */

  var backTimer = null;

  function show(id, noPush) {
    var el = $(id);
    if (!el) return;
    el.hidden = false;
    if (el.classList.contains('sheet') || id === 'viewer') {
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      if (!el.getAttribute('aria-label')) {
        var h = el.querySelector('h2');
        el.setAttribute('aria-label', h ? h.textContent : 'نافذة');
      }
      S.lastFocus = document.activeElement;
      var firstBtn = el.querySelector('button, input, select, textarea, [tabindex]');
      if (firstBtn) { try { firstBtn.focus({ preventScroll: true }); } catch (e) {} }
    }
    var swapping = !!backTimer;      // another sheet was closing as this one opened
    if (backTimer) { clearTimeout(backTimer); backTimer = null; }
    if (!noPush) {
      S.sheetStack.push(id);
      try {
        if (swapping) history.replaceState({ fero: id }, '');
        else history.pushState({ fero: id }, '');
      } catch (e) {}
    }
  }

  function hide(id, fromPop) {
    var el = $(id);
    if (el) el.hidden = true;
    var i = S.sheetStack.lastIndexOf(id);
    if (i >= 0) S.sheetStack.splice(i, 1);
    if (backTimer) { clearTimeout(backTimer); backTimer = null; }
    if (!fromPop) {
      /* Closing by hand walks the history back so the phone's back button stays honest. It waits
         a tick: when one sheet replaces another (cart -> checkout) the next sheet pushes first,
         and a back fired in between would close it again. */
      backTimer = setTimeout(function () {
        backTimer = null;
        if (!S.sheetStack.length && history.state && history.state.fero) {
          try { history.back(); } catch (e) {}
        }
      }, 40);
    }
  }

  function closeTop() {
    var id = S.sheetStack[S.sheetStack.length - 1];
    if (!id) return;
    var el = $(id);
    if (el) el.hidden = true;
    S.sheetStack.pop();
    var back = S.lastFocus;
    S.lastFocus = null;
    if (back && back.focus && document.body.contains(back)) {
      try { back.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function openDeepLink() {
    var m = (location.hash || '').match(/^#p=(.+)$/);
    if (!m) return false;
    var id;
    try { id = decodeURIComponent(m[1]); } catch (e) { return true; }
    if (S.deepDone) return true;
    var p = S.products.filter(function (x) { return x._id === id; })[0];
    if (p) { S.deepDone = true; openProduct(p); return true; }
    return false;
  }

  function shareProduct() {
    var p = S.current;
    if (!p) return;
    var base = location.origin + '/' + (S.slug || '');
    var link = base + '#p=' + encodeURIComponent(p._id);
    var text = (p.name || 'صنف') + ' — ' + egp(p.price);
    if (navigator.share) {
      navigator.share({ title: p.name || 'Fero Shop', text: text, url: link }).catch(function () {});
      return;
    }
    var done = function () { toast('اتنسخ اللينك'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(done, function () { fallbackCopy(link); done(); });
    } else { fallbackCopy(link); done(); }
  }

  function fallbackCopy(t) {
    var ta = document.createElement('textarea');
    ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }

  function toast(text) {
    var host = $('live');
    if (!host) {
      host = document.createElement('div');
      host.id = 'live';
      host.setAttribute('role', 'status');
      host.setAttribute('aria-live', 'polite');
      document.body.appendChild(host);
    }
    host.innerHTML = '';
    var t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    host.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2200);
  }

  function flash(text) { toast(text); }

  /* ---------------- wiring ---------------- */

  function wire() {
    on('stateRetry', 'click', function () { S.settled = false; start(0); });
    var qTimer = null;
    on('q', 'input', function () {
      S.q = $('q').value;
      if (!S.products.length) return;
      if (qTimer) clearTimeout(qTimer);
      qTimer = setTimeout(function () {
        qTimer = null;
        buildView();
        $('grid').hidden = false;
        $('state').hidden = true;
        $('bar').hidden = !S.products.length;
        renderGrid();
      }, 180);
    });
    on('sortSel', 'change', function () { S.sort = $('sortSel').value; buildView(); renderGrid(); });

    /* the drawer's own history entry is left alone here: walking back now would close the sheet
       that is opening in the same click */
    on('filtersBtn', 'click', function () { drawerClose(true); paintFilters(); show('sheetFilters'); });
    on('fApply', 'click', function () {
      var min = arabicDigits($('fMin').value).trim(), max = arabicDigits($('fMax').value).trim();
      S.min = (min === '' || !isFinite(Number(min))) ? '' : String(Number(min));
      S.max = (max === '' || !isFinite(Number(max))) ? '' : String(Number(max));
      S.sizes = (fDraft && fDraft.sizes) || {};
      S.colors = (fDraft && fDraft.colors) || {};
      hide('sheetFilters');
      buildView();
      if (!S.view.length) {
        $('grid').hidden = false; $('state').hidden = true;
        renderGrid();
      } else { renderGrid(); }
      paintFilterCount();
    });
    on('fClear', 'click', function () {
      fDraft = { sizes: {}, colors: {}, min: '', max: '' };
      renderFilterChips();
    });
    on('fMin', 'input', function () { if (fDraft) fDraft.min = $('fMin').value; });
    on('fMax', 'input', function () { if (fDraft) fDraft.max = $('fMax').value; });

    on('favBtn', 'click', function () {
      drawerClose();
      S.onlyFavs = !S.onlyFavs;
      buildView();
      if (!S.view.length && S.onlyFavs) {
        renderGrid();
        toast('مفيش حاجة محفوظة لسه — دوس القلب على أي صنف');
      } else renderGrid();
    });

    on('govBtn', 'click', function () { paintGovList(); show('sheetGov'); });

    /* (23 Dec) the drawer: categories and filters in from the right edge. A touch that starts on a
       product card or a gallery strip is that element's own swipe and never opens the drawer. */
    var drawerShown = false;
    closeDrawer = function () { drawerClose(); };
    function drawerOpen() {
      var d = $('drawer'), b = $('drawerBack');
      if (!d || drawerShown) return;
      drawerShown = true;
      d.classList.add('open');
      d.setAttribute('aria-hidden', 'false');
      if (b) b.hidden = false;
      try { history.pushState({ fero: 'drawer' }, ''); } catch (e) {}
    }
    function drawerClose(fromPop) {
      var d = $('drawer'), b = $('drawerBack');
      if (!d || !drawerShown) return;
      drawerShown = false;
      d.classList.remove('open');
      d.setAttribute('aria-hidden', 'true');
      if (b) b.hidden = true;
      if (!fromPop) {
        try { if (history.state && history.state.fero === 'drawer') history.back(); } catch (e) {}
      }
    }
    on('menuBtn', 'click', function () { drawerOpen(); });
    on('drawerX', 'click', function () { drawerClose(); });
    on('drawerBack', 'click', function () { drawerClose(); });
    (function () {
      /* pointer events, not touch events: a phone sends pointerdown/move/up for a finger just as a
         desktop sends them for a mouse, so one handler serves both and the gesture is testable. */
      var startX = null, startY = null;
      document.addEventListener('pointerdown', function (e) {
        var el = e.target;
        if (el && el.closest && el.closest('.card, .gTrack, .sheet, .drawer')) { startX = null; return; }
        startX = e.clientX >= window.innerWidth - 28 ? e.clientX : null;
        startY = e.clientY;
      }, { passive: true });
      document.addEventListener('pointermove', function (e) {
        if (startX === null) return;
        var dx = startX - e.clientX;
        var dy = Math.abs(e.clientY - startY);
        if (dx > 44 && dy < 40) { startX = null; drawerOpen(); }
      }, { passive: true });
      document.addEventListener('pointerup', function () { startX = null; }, { passive: true });
      document.addEventListener('pointercancel', function () { startX = null; }, { passive: true });
    })();

    on('qtyMinus', 'click', function () { S.qty = Math.max(1, S.qty - 1); $('qty').textContent = S.qty; });
    on('qtyPlus', 'click', function () { S.qty = Math.min(99, S.qty + 1); $('qty').textContent = S.qty; });
    on('addToCart', 'click', addToCart);
    on('shareBtn', 'click', shareProduct);
    on('sizeGuideBtn', 'click', openGuide);

    on('openCart', 'click', function () {
      var note = revalidateCart();
      $('cartNote').hidden = !note;
      $('cartNote').textContent = note || '';
      paintCart();
      show('sheetCart');
    });
    on('goCheckout', 'click', function () {
      if (!S.cart.length) { flash('السلة فاضية'); return; }
      fillGovs();
      if (S.gov) $('cGov').value = S.gov;
      prefillWho();
      stepTo(1);
      paintCheckoutTotals();
      hide('sheetCart');
      show('sheetCheckout');
    });
    on('cGov', 'change', function () {
      S.gov = $('cGov').value;
      if (S.gov) lsSet('fero-gov-' + S.shop, S.gov);
      paintGovChip();
      paintCart();
      paintCheckoutTotals();
    });
    on('toReview', 'click', goReview);
    on('backToEdit', 'click', function () { stepTo(1); });
    on('sendOrder', 'click', send);
    on('choiceClear', 'click', function () {
      S.cart = []; S.orderId = ''; S.draft = null; S.unconfirmed = false; S.attemptedBefore = false;
      try { localStorage.removeItem('fero-draft-' + S.shop); } catch (e) {}
      saveCart();
      $('sendChoice').hidden = true;
      hide('sheetCheckout');
      toast('اتفضت السلة — الطلب عند المحل');
    });
    on('choiceNew', 'click', function () {
      S.draft = null; S.orderId = ''; S.unconfirmed = false; S.attemptedBefore = false; S.allowNew = true;
      try { localStorage.removeItem('fero-draft-' + S.shop); } catch (e) {}
      $('sendChoice').hidden = true;
      setErr('eSend', '');
      send();
    });
    on('policyBtn', 'click', function () {
      var p = S.profile || {};
      var bits = [];
      if (p.deliveryDays) bits.push('التوصيل: خلال ' + p.deliveryDays + '.');
      if (p.exchangeDays) bits.push('الاستبدال: خلال ' + p.exchangeDays + ' يوم من الاستلام.');
      if (p.policy) bits.push(p.policy);
      $('policyBody').textContent = bits.join('\n\n');
      show('sheetPolicy');
    });
    on('viewerClose', 'click', function () { hide('viewer'); });
    on('viewer', 'click', function (e) { if (e.target === $('viewer')) hide('viewer'); });

    Array.prototype.forEach.call(document.querySelectorAll('[data-close]'), function (b) {
      b.addEventListener('click', function () {
        var s = b.closest('.sheet');
        if (s) hide(s.id);
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.sheet'), function (s) {
      s.addEventListener('click', function (e) { if (e.target === s) hide(s.id); });
    });

    window.addEventListener('storage', function (e) {
      if (!e.key || e.key.indexOf('fero-cart-') !== 0) return;
      S.cart = lsJson(cartKey(), []) || [];
      paintCart();
    });
    window.addEventListener('popstate', function () {
      if (drawerShown) { drawerClose(true); return; }
      closeTop();
    });
    window.addEventListener('hashchange', function () { openDeepLink(); });
    window.addEventListener('online', function () {
      $('offline').hidden = true; document.body.classList.remove('isOffline');
    });
    window.addEventListener('offline', function () {
      $('offline').hidden = false; document.body.classList.add('isOffline');
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!$('viewer').hidden) { hide('viewer'); return; }
      if (drawerShown) { drawerClose(); return; }
      if (S.sheetStack.length) hide(S.sheetStack[S.sheetStack.length - 1]);
    });
  }

  function prefillWho() {
    var who = lsJson('fero-who-' + S.shop, null);
    if (!who) return;
    if (!$('cName').value) $('cName').value = who.name || '';
    if (!$('cPhone').value) $('cPhone').value = who.phone || '';
    if (!$('cAddr').value) $('cAddr').value = who.address || '';
    if (!$('cNote').value) $('cNote').value = who.note || '';
  }

  /* the chips work on a draft: closing the sheet with × must not quietly change the grid */
  var fDraft = null;

  function paintFilters() {
    fDraft = { sizes: {}, colors: {}, min: S.min, max: S.max };
    Object.keys(S.sizes).forEach(function (k) { if (S.sizes[k]) fDraft.sizes[k] = 1; });
    Object.keys(S.colors).forEach(function (k) { if (S.colors[k]) fDraft.colors[k] = 1; });
    renderFilterChips();
  }

  /* the chips are drawn from the draft only, so «امسح» can empty it without rebuilding it */
  function renderFilterChips() {
    if (!fDraft) return;
    var sizes = {}, colors = {};
    S.products.forEach(function (p) {
      (p.sizes || []).forEach(function (s) { sizes[s] = 1; });
      (p.colors || []).forEach(function (c) { colors[c] = 1; });
    });
    var sBox = $('fSizes'), cBox = $('fColors');
    sBox.innerHTML = ''; cBox.innerHTML = '';
    Object.keys(sizes).forEach(function (s) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip' + (fDraft.sizes[s] ? ' on' : ''); b.textContent = s;
      b.addEventListener('click', function () {
        fDraft.sizes[s] = !fDraft.sizes[s];
        b.classList.toggle('on', !!fDraft.sizes[s]);
      });
      sBox.appendChild(b);
    });
    Object.keys(colors).forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip' + (fDraft.colors[c] ? ' on' : ''); b.textContent = c;
      b.addEventListener('click', function () {
        fDraft.colors[c] = !fDraft.colors[c];
        b.classList.toggle('on', !!fDraft.colors[c]);
      });
      cBox.appendChild(b);
    });
    if (!sBox.children.length) sBox.innerHTML = '<span class="muted small">مفيش مقاسات مسجلة.</span>';
    if (!cBox.children.length) cBox.innerHTML = '<span class="muted small">مفيش ألوان مسجلة.</span>';
    $('fMin').value = fDraft.min; $('fMax').value = fDraft.max;
  }

  document.addEventListener('DOMContentLoaded', function () {
    wire();
    start(0);
    // a link straight to a product (#p=…) opens it once the catalogue is in
    var tries = 0;
    var t = setInterval(function () {
      tries++;
      if (!S.products.length) { if (tries > 60) clearInterval(t); return; }
      openDeepLink();
      clearInterval(t);
    }, 300);
  });
})();
