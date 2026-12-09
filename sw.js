// Quản lý trại gà – service worker
// Mở app tức thì: trả bản đã lưu trong máy ngay, đồng thời tải bản mới ở nền;
// nếu index.html có thay đổi thì báo app hiện nút "Tải lại".
var CACHE = 'trai-ga-v2';
// Chỉ đụng tới bộ nhớ đệm CỦA APP NÀY (tên bắt đầu bằng 'trai-ga-'): các app khác cùng tên miền github.io giữ nguyên.
var MINE = /^trai-ga-/;
// Chỉ lưu trang app và tệp của chính trang (icon, manifest) + thư viện đọc phiếu (pdf.js, tesseract) – có giới hạn số mục.
var MAX_ITEMS = 60;
function keep(url) { return url.origin === self.location.origin || /cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com/.test(url.hostname); }
function trim(c) { return c.keys().then(function (ks) { if (ks.length <= MAX_ITEMS) return; return Promise.all(ks.slice(0, ks.length - MAX_ITEMS).map(function (k) { return c.delete(k); })); }); }
self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(['./', './manifest.webmanifest', './icon-192.png']).catch(function () {}); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return MINE.test(k) && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
function sig(r) { return r ? (r.headers.get('etag') || r.headers.get('last-modified') || r.headers.get('content-length') || '') : ''; }
self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;                                      // gọi máy chủ Apps Script: không đụng tới
  if (/script\.google|googleusercontent|googleapis/.test(url.hostname)) return;
  if (url.origin === self.location.origin && /\.gs$/.test(url.pathname)) return;   // Code.gs: không lưu
  if (!keep(url)) return;                                                // trang khác: để trình duyệt tự xử lý, không lưu
  var page = req.mode === 'navigate';
  var key = page ? new Request(new URL('./', self.registration.scope).href) : req;
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(key, { ignoreSearch: page }).then(function (old) {
      var net = (page ? fetch(key.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(req)).then(function (res) {
        if (res && (res.ok || res.type === 'opaque')) {
          var changed = old && page && sig(old) !== sig(res);
          var put = c.put(key, res.clone()).then(function () { return trim(c); }).catch(function () {});
          try { e.waitUntil(put); } catch (_) { /* bỏ qua */ }
          // đợi trang mới chạy xong rồi mới báo (báo ngay thì trang cũ đang đóng nhận mất)
          if (changed) return new Promise(function (ok) { setTimeout(ok, 2000); }).then(function () {
            return self.clients.matchAll({ type: 'window' }).then(function (cl) { cl.forEach(function (x) { x.postMessage('new-version'); }); return res; });
          });
        }
        return res;
      }).catch(function () { return old || (page ? new Response('<meta charset="utf-8"><p style="font:16px sans-serif;padding:24px">Chưa có mạng và máy chưa lưu app. Hãy mở lại khi có mạng.</p>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }) : Response.error()); });
      if (old) { e.waitUntil(net); return old; }                          // có bản trong máy → mở ngay
      return net;
    });
  }));
});
