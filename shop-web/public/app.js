/* Fero Shop — the public page of one shop.
 *
 * It reads the shop's storefront with no account at all: the Firestore rules let anyone read a
 * storefront that is switched on, and let anyone create an order. Nothing else of the shop is
 * reachable from here — the books, the people, the devices and the prices inside the app stay shut.
 *
 * The price on the page is its own field (storefrontPrice), set by the owner when he puts the
 * product up. The delivery price is per governorate, also set by him in the app.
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
  var state = { shop: '', profile: null, products: [], cart: [], current: null, qty: 1, size: '', color: '' };

  /* ---------- firestore over REST ---------- */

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

  function getDoc(path) {
    return fetch(url(path), { cache: 'no-store' }).then(function (r) {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('GET ' + path + ' ' + r.status);
      return r.json().then(docOf);
    });
  }

  function listDocs(path) {
    return fetch(url(path) + '&pageSize=300', { cache: 'no-store' }).then(function (r) {
      if (r.status === 404) return [];
      if (!r.ok) throw new Error('LIST ' + path + ' ' + r.status);
      return r.json().then(function (j) {
        return (j.documents || []).map(function (d) {
          var o = docOf(d);
          o._id = (d.name || '').split('/').pop();
          return o;
        });
      });
    });
  }

  function createOrder(payload) {
    return fetch(url('storefronts/' + state.shop + '/orders'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error('ORDER ' + r.status + ' ' + t); });
      return r.json();
    });
  }

  /* ---------- money ---------- */

  function egp(n) {
    var v = Number(n) || 0;
    var s = (Math.round(v * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
    return s + ' ج.م';
  }

  /* ---------- the page ---------- */

  function slugFromPath() {
    var p = (location.pathname || '/').replace(/^\/+|\/+$/g, '');
    if (!p) {
      var q = new URLSearchParams(location.search).get('shop');
      return q ? q.replace(/^\/+|\/+$/g, '') : '';
    }
    return p;
  }

  /* (626) كل نداء بيقول هو بيعرض إيه بالظبط: النقطة بتلف وقت التحميل بس. أول نسخة كانت
     بتعرض السبينر مع أي رسالة نهائية (retry=false)، فالصفحة كانت تفضل تلف على «المحل لسه
     محطش أصناف» للأبد. */
  var settled = false;

  function say(text, retry, spin) {
    $('state').hidden = false;
    $('grid').hidden = true;
    $('bar').hidden = true;
    $('state').querySelector('.spinner').hidden = !spin;
    $('stateText').textContent = text;
    $('stateRetry').hidden = !retry;
    settled = !spin;
  }

  /* (627) الزبون اللي يشوف «مش قادر أوصل» بيمشي. بنحاول تاني لوحدنا (٣ محاولات بفاصل قصير)
     قبل ما نعرض الخطأ، والخطأ بيظهر بس لما المحل ما يوصلش فعلاً. */
  function start(tries) {
    tries = tries || 0;
    var slug = slugFromPath();
    if (!slug) { say('المتجر مش موجود. اتأكد من اللينك.', false); return; }
    if (!tries) say('لحظة…', false, true);
    /* (626) حارس: أي مسار ما وصلش لقرار (شبكة ساقعة، رد مش متوقع) بيقفل السبينر برسالة. */
    setTimeout(function () {
      if (!settled) say('مش قادر أوصل للمحل دلوقتي.', true);
    }, 12000);
    getDoc('slugs/' + slug).then(function (row) {
      if (!row || !row.shop) throw new Error('NOSHOP');
      state.shop = row.shop;
      return getDoc('storefronts/' + state.shop);
    }).then(function (profile) {
      if (!profile) throw new Error('NOPROFILE');
      state.profile = profile;
      if (profile.on === false) { say('المتجر مقفول دلوقتي. جرّب بعدين.', false); return; }
      // (626) اسم المحل بس. رقم المحل (shopXXXX) مش بيتعرض للزبون أبداً.
      var shopLabel = profile.name || 'المحل';
      if (/^shop[0-9a-z]{6,}$/i.test(shopLabel)) shopLabel = 'المحل';
      document.title = shopLabel + ' · Fero Shop';
      $('shopName').textContent = shopLabel;
      if (profile.logo) { $('logo').src = profile.logo; $('logo').hidden = false; }
      if (profile.note) { $('shopNote').textContent = profile.note; $('shopNote').hidden = false; }
      return listDocs('storefronts/' + state.shop + '/products');
    }).then(function (rows) {
      /* (626) رد فاضي أو null معناه «مفيش أصناف»، مش «استنى»: السبينر يقف والرسالة تظهر. */
      state.products = (rows || []).filter(function (p) { return p.active !== false && p.price != null; })
        .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
      if (!state.products.length) { say('المحل لسه محطّش أصناف على الصفحة.', false); return; }
      $('state').hidden = true;
      $('grid').hidden = false;
      $('bar').hidden = false;
      renderGrid();
      loadCart();
    }).catch(function (e) {
      var known = e && (e.message === 'NOSHOP' || e.message === 'NOPROFILE');
      if (!known && tries < 2) {
        setTimeout(function () { start(tries + 1); }, tries === 0 ? 700 : 1600);
        return;
      }
      var msg = e && e.message === 'NOSHOP' ? 'المتجر مش موجود. اتأكد من اللينك.'
              : e && e.message === 'NOPROFILE' ? 'المحل لسه مفتحش صفحته.'
              : 'مش قادر أوصل للمحل دلوقتي.';
      say(msg, true);
    });
  }

  function ini(name) {
    var s = String(name || '?').trim();
    return (s.charAt(0) || '?').toUpperCase();
  }

  function renderGrid() {
    var g = $('grid');
    g.innerHTML = '';
    g.className = 'grid';
    var q = ($('q') && $('q').value || '').trim().toLowerCase();
    var list = state.products.filter(function (p) {
      return !q || String(p.name || '').toLowerCase().indexOf(q) >= 0;
    });
    // (626) صنف واحد أو اتنين مش بيبوا شكلهم مكسور: عمود واحد في النص بدل خانتين فاضيين.
    if (list.length === 1) g.className = 'grid single';
    if (!list.length) {
      var none = document.createElement('p');
      none.className = 'muted';
      none.style.gridColumn = '1 / -1';
      none.style.textAlign = 'center';
      none.textContent = q ? 'مفيش صنف بالاسم ده.' : 'المحل لسه محطّش أصناف على الصفحة.';
      g.appendChild(none);
      return;
    }
    list.forEach(function (p) {
      var c = document.createElement('article');
      c.className = 'card';
      // (626) صورة المنتج لو موجودة، ولو مفيش صورة بيتحط مربع فيه أول حرف — مش أيقونة صورة مكسورة.
      var thumb = document.createElement('div');
      thumb.className = 'thumb';
      if (p.photo) {
        var img = document.createElement('img');
        img.loading = 'lazy'; img.alt = p.name || '';
        img.onerror = function () { thumb.innerHTML = '<span class="ini">' + ini(p.name) + '</span>'; };
        img.src = p.photo;
        thumb.appendChild(img);
      } else {
        thumb.innerHTML = '<span class="ini">' + ini(p.name) + '</span>';
      }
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
      g.appendChild(c);
    });
  }

  /* ---------- one product ---------- */

  function openProduct(p) {
    state.current = p; state.qty = 1; state.size = ''; state.color = '';
    $('pPhoto').src = p.photo || '';
    $('pPhoto').hidden = !p.photo;
    $('pName').textContent = p.name || 'صنف';
    $('pNote').textContent = p.note || '';
    $('pNote').hidden = !p.note;
    chips('pSizes', p.sizes, function (v) { state.size = v; });
    chips('pColors', p.colors, function (v) { state.color = v; });
    $('qty').textContent = '1';
    show('sheetProduct');
  }

  function chips(id, values, pick) {
    var box = $(id);
    box.innerHTML = '';
    if (!values || !values.length) { box.hidden = true; return; }
    box.hidden = false;
    values.forEach(function (v) {
      var b = document.createElement('button');
      b.className = 'chip'; b.type = 'button'; b.textContent = v;
      b.addEventListener('click', function () {
        Array.prototype.forEach.call(box.children, function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        pick(v);
      });
      box.appendChild(b);
    });
  }

  /* ---------- the cart ---------- */

  function cartKey() { return 'fero-cart-' + state.shop; }

  function loadCart() {
    try { state.cart = JSON.parse(localStorage.getItem(cartKey()) || '[]') || []; } catch (e) { state.cart = []; }
    paintCart();
  }

  function saveCart() {
    try { localStorage.setItem(cartKey(), JSON.stringify(state.cart)); } catch (e) {}
    paintCart();
  }

  function paintCart() {
    var n = state.cart.reduce(function (s, l) { return s + l.qty; }, 0);
    $('cartCount').textContent = n;
    var barTotal = $('cartTotal');
    if (barTotal) barTotal.textContent = egp(state.cart.reduce(function (s, l) { return s + l.price * l.qty; }, 0));
    var sub = state.cart.reduce(function (s, l) { return s + l.price * l.qty; }, 0);
    $('cartSubtotal').textContent = egp(sub);
    var box = $('cartLines');
    box.innerHTML = '';
    if (!state.cart.length) {
      var p = document.createElement('p'); p.className = 'muted'; p.textContent = 'السلة فاضية.';
      box.appendChild(p);
    }
    state.cart.forEach(function (l, i) {
      var row = document.createElement('div'); row.className = 'line';
      var left = document.createElement('div');
      var nm = document.createElement('div'); nm.textContent = l.name;
      var q = document.createElement('div'); q.className = 'qty';
      q.textContent = [l.size, l.color, '× ' + l.qty].filter(Boolean).join(' · ');
      left.appendChild(nm); left.appendChild(q);
      var right = document.createElement('div');
      var pr = document.createElement('b'); pr.textContent = egp(l.price * l.qty);
      var del = document.createElement('button'); del.textContent = 'احذف';
      del.className = 'btn ghost'; del.style.padding = '6px 12px'; del.style.marginTop = '6px';
      del.addEventListener('click', function () { state.cart.splice(i, 1); saveCart(); });
      right.appendChild(pr); right.appendChild(document.createElement('br')); right.appendChild(del);
      row.appendChild(left); row.appendChild(right);
      box.appendChild(row);
    });
  }

  function addToCart() {
    var p = state.current;
    if (!p) return;
    if (p.sizes && p.sizes.length && !state.size) { alert('اختار المقاس'); return; }
    if (p.colors && p.colors.length && !state.color) { alert('اختار اللون'); return; }
    state.cart.push({
      productId: p._id, name: p.name || 'صنف', price: Number(p.price) || 0,
      qty: state.qty, size: state.size || '', color: state.color || ''
    });
    saveCart();
    hide('sheetProduct');
    // (627) «ضيف للسلة» مش بينقل للدفع: الزبون يكمل يتفرج ويضيف تاني، والشريط تحت هو طريق الدفع.
    var toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = 'اتضاف للسلة ✓';
    document.body.appendChild(toast);
    setTimeout(function () { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 1600);
  }

  /* ---------- checkout ---------- */

  function fillGovs() {
    var sel = $('cGov');
    sel.innerHTML = '<option value="">اختر المحافظة</option>';
    var prices = (state.profile && state.profile.delivery) || {};
    window.GOVS.forEach(function (g) {
      if (prices[g] == null) return;         // a governorate the shop does not deliver to is not offered
      var o = document.createElement('option');
      o.value = g; o.textContent = g;
      sel.appendChild(o);
    });
  }

  function deliveryFor(gov) {
    var prices = (state.profile && state.profile.delivery) || {};
    var v = prices[gov];
    return v == null ? null : Number(v);
  }

  function paintCheckout() {
    var sub = state.cart.reduce(function (s, l) { return s + l.price * l.qty; }, 0);
    var d = deliveryFor($('cGov').value);
    $('sumItems').textContent = egp(sub);
    $('deliveryLine').hidden = d == null;
    if (d != null) $('deliveryPrice').textContent = egp(d);
    $('sumDelivery').textContent = d == null ? '—' : egp(d);
    $('sumTotal').textContent = egp(sub + (d || 0));
  }

  function send() {
    var name = $('cName').value.trim();
    var phone = $('cPhone').value.trim().replace(/[^\d]/g, '');
    var gov = $('cGov').value;
    var addr = $('cAddr').value.trim();
    var note = $('cNote').value.trim();
    var d = deliveryFor(gov);
    if (name.length < 2) { alert('اكتب اسمك'); return; }
    if (!/^01\d{9}$/.test(phone)) { alert('رقم التليفون لازم يكون 11 رقم ويبدأ بـ01'); return; }
    if (!gov || d == null) { alert('اختار المحافظة'); return; }
    if (addr.length < 5) { alert('اكتب العنوان بالتفصيل'); return; }
    var sub = state.cart.reduce(function (s, l) { return s + l.price * l.qty; }, 0);
    var body = {
      fields: {
        customer: { mapValue: { fields: {
          name: { stringValue: name }, phone: { stringValue: phone },
          gov: { stringValue: gov }, address: { stringValue: addr },
          note: { stringValue: note }
        } } },
        items: { arrayValue: { values: state.cart.map(function (l) {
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
    $('sendOrder').disabled = true;
    createOrder(body).then(function (doc) {
      var id = ((doc && doc.name) || '').split('/').pop();
      // (627) رقم المحل هو اللي بيظهر للزبون، مش رقمه هو — ولو المحل مسجلش رقم، السطر يتكتب من غيره.
      var shopPhone = (state.profile && state.profile.phone) || '';
      $('doneLine').innerHTML = 'رقم الطلب <b>' + ((id || '').slice(-6).toUpperCase() || '—') + '</b>.' +
        (shopPhone ? ' المحل هيكلمك على ' + shopPhone + ' يأكد الطلب.' : '');
      state.cart = []; saveCart();
      hide('sheetCheckout');
      show('sheetDone');
    }).catch(function (e) {
      alert('الطلب مبعتش. اتأكد من النت وجرّب تاني.');
      $('sendOrder').disabled = false;
    });
  }

  /* ---------- sheets ---------- */

  function show(id) { $(id).hidden = false; }
  function hide(id) { $(id).hidden = true; }

  function wire() {
    $('stateRetry').addEventListener('click', start);
    if ($('q')) $('q').addEventListener('input', function () {
      if (state.products && state.products.length) renderGrid();
    });
    $('qtyMinus').addEventListener('click', function () { state.qty = Math.max(1, state.qty - 1); $('qty').textContent = state.qty; });
    $('qtyPlus').addEventListener('click', function () { state.qty = Math.min(99, state.qty + 1); $('qty').textContent = state.qty; });
    $('addToCart').addEventListener('click', addToCart);
    $('openCart').addEventListener('click', function () { paintCart(); show('sheetCart'); });
    $('goCheckout').addEventListener('click', function () {
      if (!state.cart.length) { alert('السلة فاضية'); return; }
      fillGovs(); paintCheckout(); hide('sheetCart'); show('sheetCheckout');
    });
    $('cGov').addEventListener('change', paintCheckout);
    $('sendOrder').addEventListener('click', send);
    Array.prototype.forEach.call(document.querySelectorAll('[data-close]'), function (b) {
      b.addEventListener('click', function () { hide(b.closest('.sheet').id); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.sheet'), function (s) {
      s.addEventListener('click', function (e) { if (e.target === s) s.hidden = true; });
    });
  }

  document.addEventListener('DOMContentLoaded', function () { wire(); start(); });
})();
