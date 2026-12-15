/**
 * Quản lý trại gà — máy chủ dùng chung cho nhiều người.
 * © Toàn bộ bản quyền thuộc Mai Xuân Lâm.
 *
 * CÀI ĐẶT (một lần): Google Sheet → Tiện ích mở rộng → Apps Script → dán TOÀN BỘ file này thay nội dung cũ → Lưu
 *   → chọn hàm capQuyen → Chạy → Cho phép → Triển khai → Quản lý việc triển khai → ✏️ → Phiên bản mới → Triển khai.
 * TỰ CẬP NHẬT: từ đó chỉ cần tải Code.gs mới lên GitHub (cùng chỗ index.html). Máy chủ tự kiểm tra GitHub
 *   5 phút một lần; thấy SERVER_VERSION khác bản đang dán thì chạy bản trên GitHub. Không phải dán lại, không phải
 *   Triển khai lại. Muốn áp dụng ngay: chạy hàm napLaiNgay. GitHub lỗi / bản mới lỗi → chạy bản tốt gần nhất.
 * Tài khoản, mật khẩu, cài đặt nằm trong Script Properties – dán lại file này không mất gì.
 *
 * Google Sheet là nơi lưu dữ liệu chung. Script này:
 *  - Phát chính ứng dụng (file Index.html) tại địa chỉ /exec để cả nhóm cùng mở một đường dẫn.
 *  - Cho app ĐỌC số liệu từ tab (để mọi máy luôn thấy số mới nhất của nhau).
 *  - Cho app GHI số liệu vào tab:
 *      E = Chết/Loại | F = Trứng nguyên | G = Đỏ | H = Trứng vỡ | I = Huỷ | M = Ghi chú
 *    Không đụng tới các cột công thức (D, L...).
 *  - Lưu "Số gà đầu kỳ" dùng chung trong Script Properties.
 *  - Phân quyền (máy chủ kiểm tra từng yêu cầu):
 *      admin = xem + sửa/xóa mọi thứ;  viewer = chỉ xem;
 *      entry = gửi số liệu của bất kỳ ngày nào CHƯA được duyệt (không quá hôm nay) để admin duyệt; ngày đã ghi vào sổ thì không sửa được; chỉ thấy số liệu do chính mình nhập trong 7 ngày gần đây.
 *    Cột N ghi "Người nhập" để biết ai nhập từng ngày.
 *  - Hai tab XUẤT HÀNG và THU CHI: admin và viewer xem được, chỉ admin ghi; tài khoản nhập liệu bị từ chối.
 */

// 1) PHÂN QUYỀN — TÀI KHOẢN VÀ MẬT KHẨU QUẢN LÝ NGAY TRONG APP (Menu → Đăng nhập → "Quản lý tài khoản").
//    Danh sách tài khoản lưu trong Script Properties (khoá 'users', mật khẩu đã mã hoá) nên dán lại Code.gs
//    KHÔNG làm mất tài khoản, KHÔNG phải nhập lại mật khẩu.
//    Lần chạy đầu tiên (chưa có danh sách): tự lấy các mã điền ở 4 khối dưới (bỏ qua mã mẫu "DOI-MA-...").
//    Nếu không có quản trị viên nào thì tạo sẵn tài khoản Quản trị với mật khẩu "admin" — đăng nhập rồi đổi ngay.
//    Sau lần đầu, 4 khối dưới KHÔNG còn tác dụng (để nguyên mã mẫu cũng được).
//    Vai trò: Quản trị (toàn quyền) · Quản lý (như quản trị, không xem nhật ký đăng nhập, không quản lý tài khoản)
//             · Chỉ xem · Nhập liệu (gửi số liệu chờ duyệt). Tên mỗi người không trùng nhau.
const ADMINS = {
  'DOI-MA-QUAN-TRI': 'Quản trị'
};
const MANAGERS = {
  'DOI-MA-QUAN-LY': 'Quản lý'
};
const VIEWERS = {
  'DOI-MA-XEM-1': 'Nhân viên 1',
  'DOI-MA-XEM-2': 'Nhân viên 2'
};
const ENTRIES = {
  'DOI-MA-NHAP-1': 'Nhập liệu 1'
};
const DEFAULT_PASS = 'admin';
const APP_URL = 'https://maixuanlam123-star.github.io/Trang-trai-QuangNinh-1/';
const SERVER_VERSION = '15/12/2026-b';   // tăng mỗi lần sửa Code.gs – app hiện ở cuối menu để biết máy chủ đã nhận bản mới
const DEFAULT_FLOCK = 38950;   // Số gà đầu kỳ mặc định khi chưa ai lưu

const ROLE_KEYS = ['admin', 'mgr', 'viewer', 'entry'];
function passHash_(salt, pass) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + String(pass), Utilities.Charset.UTF_8));
}
function newSalt_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 16); }
function userMake_(name, role, pass) { const salt = newSalt_(); return { id: newSalt_(), name: name, role: role, salt: salt, hash: passHash_(salt, pass), def: pass === DEFAULT_PASS ? 1 : 0 }; }
let usersMemo_ = null;
function usersLoad_() {
  if (usersMemo_) return usersMemo_;
  const p = PropertiesService.getScriptProperties();
  let list = null; const rawUsers = p.getProperty('users');
  try { list = JSON.parse(rawUsers || 'null'); } catch (e) { list = null; }
  // Danh sách tài khoản bị hỏng: KHÔNG tự tạo lại admin/admin (ai cũng biết mật khẩu này). Không ai đăng nhập được
  // cho tới khi chủ trại chạy hàm datLaiMatKhau trong Apps Script.
  if (rawUsers && rawUsers !== '[]' && !Array.isArray(list)) { usersMemo_ = []; return usersMemo_; }
  if (!Array.isArray(list) || !list.length) {   // lần đầu: lấy từ 4 khối mã trong code (bỏ mã mẫu), thiếu quản trị thì tạo admin/admin
    list = [];
    const seen = {};
    [[ADMINS, 'admin'], [MANAGERS, 'mgr'], [VIEWERS, 'viewer'], [ENTRIES, 'entry']].forEach(function (b) {
      Object.keys(b[0]).forEach(function (code) {
        const name = String(b[0][code] || '').trim();
        if (!code || /^DOI-MA-/i.test(code) || !name || seen[code]) return;
        seen[code] = 1; list.push(userMake_(name, b[1], code));
      });
    });
    if (!list.some(function (u) { return u.role === 'admin'; })) list.unshift(userMake_(list.some(function (u) { return u.name === 'Quản trị'; }) ? 'Quản trị viên' : 'Quản trị', 'admin', DEFAULT_PASS));
    p.setProperty('users', JSON.stringify(list));
  }
  usersMemo_ = list;
  return list;
}
function usersSave_(list) { usersMemo_ = list; PropertiesService.getScriptProperties().setProperty('users', JSON.stringify(list)); }
// ===== PHIÊN ĐĂNG NHẬP (A11) =====
// Đăng nhập bằng mật khẩu → máy chủ cấp MÃ PHIÊN ngẫu nhiên 's1.' + 64 ký tự; app chỉ lưu mã phiên, KHÔNG lưu mật khẩu.
// Lưu ở Script Properties khoá 'ss:<băm mã phiên>' (không lưu mã gốc): { u: id người, v: dấu mật khẩu, t: lúc tạo, a: lần dùng gần nhất, d: mã máy, n: tên máy }.
// Phiên hết hiệu lực khi: đổi mật khẩu / quản trị đặt lại mật khẩu / datLaiMatKhau (dấu mật khẩu đổi), xoá tài khoản,
// đăng xuất, "Đăng xuất các máy khác", hoặc không dùng quá SESS_DAYS ngày.
const SESS_PREFIX = 's1.', SESS_DAYS = 90, SESS_MAX = 300;
const whoOf_ = function (u) { return { role: u.role === 'mgr' ? 'admin' : u.role, mgr: u.role === 'mgr', name: u.name, id: u.id, def: !!u.def }; };
function sessKey_(sid) { return 'ss:' + Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(sid), Utilities.Charset.UTF_8)).replace(/[^A-Za-z0-9]/g, '').slice(0, 32); }
function sessMark_(u) { return String(u.salt || '').slice(0, 8) + (u.def ? 'd' : ''); }
function sessNew_(u, body) {
  const sid = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase(), now = Date.now(), p = PropertiesService.getScriptProperties();
  const rec = { u: u.id, v: sessMark_(u), t: now, a: now, d: cleanText_(body && body.did, 16), n: cleanText_(body && body.dev, 40) };
  p.setProperty(sessKey_(sid), JSON.stringify(rec));
  try { if (Math.random() < 0.1) sessPurge_(null, ''); } catch (e) { /* dọn sau */ }
  return SESS_PREFIX + sid;
}
// xoá phiên: hết hạn / không còn hợp lệ (who = null), hoặc mọi phiên của một người trừ phiên keepKey
function sessPurge_(uid, keepKey) {
  const p = PropertiesService.getScriptProperties(), all = p.getProperties(), users = usersLoad_(), now = Date.now(), keys = Object.keys(all).filter(function (k) { return k.indexOf('ss:') === 0; });
  let n = 0;
  keys.sort(function (a, b) { return (JSON.parse(all[a] || '{}').a || 0) - (JSON.parse(all[b] || '{}').a || 0); });
  keys.forEach(function (k, i) {
    let r = null; try { r = JSON.parse(all[k]); } catch (e) { r = null; }
    const u = r && users.find(function (x) { return x.id === r.u; });
    const dead = !r || !u || sessMark_(u) !== r.v || now - (r.a || 0) > SESS_DAYS * 864e5 || keys.length - i > SESS_MAX;
    if (dead || (uid && r.u === uid && k !== keepKey)) { p.deleteProperty(k); try { CacheService.getScriptCache().remove(k); } catch (e) { /* bỏ qua */ } n++; }
  });
  return n;
}
function sessWho_(token) {
  const sid = String(token).slice(SESS_PREFIX.length);
  if (!/^[0-9a-f]{64}$/.test(sid)) return null;
  const k = sessKey_(sid), p = PropertiesService.getScriptProperties();
  let c = null; try { c = CacheService.getScriptCache(); } catch (e) { c = null; }   // không có bộ nhớ đệm thì đọc thẳng Script Properties
  let raw = null; try { raw = c && c.get(k); } catch (e) { raw = null; }
  if (!raw) raw = p.getProperty(k);
  if (!raw) return null;
  let r = null; try { r = JSON.parse(raw); } catch (e) { return null; }
  const u = usersLoad_().find(function (x) { return x.id === r.u; }), now = Date.now();
  if (!u || sessMark_(u) !== r.v || now - (r.a || 0) > SESS_DAYS * 864e5) { p.deleteProperty(k); try { if (c) c.remove(k); } catch (e) { /* bỏ qua */ } return null; }
  if (now - (r.a || 0) > 864e5) { r.a = now; raw = JSON.stringify(r); p.setProperty(k, raw); }   // ghi "lần dùng gần nhất" tối đa 1 lần/ngày
  try { if (c) c.put(k, raw, 600); } catch (e) { /* bỏ qua */ }
  const w = whoOf_(u); w.sess = k; return w;
}
function roleOf_(token) {
  const t = String(token || '');
  if (!t) return null;
  if (t.indexOf(SESS_PREFIX) === 0) return sessWho_(t);   // mã phiên: không thử như mật khẩu
  const list = usersLoad_();
  const who = whoOf_;
  for (let i = 0; i < list.length; i++) {
    const u = list[i];
    if (u.hash === passHash_(u.salt, t)) return who(u);
  }
  // Mật khẩu tạo trên iPad/iPhone trước bản 10/12: bàn phím tự viết HOA chữ đầu hoặc thêm DẤU CÁCH cuối khi lưu,
  // còn lúc đăng nhập thì không → không khớp. Thử thêm các dạng đó (chỉ khi gõ đúng y hệt không khớp tài khoản nào).
  const cap = t.charAt(0).toUpperCase() + t.slice(1), variants = [t + ' ', cap, cap + ' ', ' ' + t].filter(function (x, k, a) { return x !== t && a.indexOf(x) === k; });
  for (let i = 0; i < list.length; i++) {
    const u = list[i];
    for (let k = 0; k < variants.length; k++) {
      if (u.hash === passHash_(u.salt, variants[k])) {
        return who(u);
      }
    }
  }
  return null;
}
// Quản lý tài khoản (chỉ Quản trị, không phải Quản lý) + tự đổi mật khẩu (mọi người)
function usersAct_(who, action, body) {
  const list = usersLoad_().slice(), clean = function (v) { return cleanText_(v, 40); };
  const passOk = function (pw) { pw = String(pw || ''); if (pw.length < 6) return 'mật khẩu phải có ít nhất 6 ký tự.'; if (pw.length > 64) return 'mật khẩu quá dài.'; return ''; };
  const used = function (pw, exceptId) { return list.some(function (u) { return u.id !== exceptId && u.hash === passHash_(u.salt, pw); }); };
  const view = function () { return list.map(function (u) { return { id: u.id, name: u.name, role: u.role, def: !!u.def, me: u.id === who.id }; }); };
  if (action === 'passChange') {
    const me = list.find(function (u) { return u.id === who.id; }), pw = String(body.pass || '').trim();
    if (!me) return reject_('không thấy tài khoản.');
    const e = passOk(pw); if (e) return reject_(e);
    if (pw === DEFAULT_PASS) return reject_('hãy chọn mật khẩu khác "' + DEFAULT_PASS + '".');
    if (used(pw, me.id)) return reject_('mật khẩu này trùng với tài khoản khác, hãy chọn mật khẩu khác.');
    me.salt = newSalt_(); me.hash = passHash_(me.salt, pw); me.def = 0; usersSave_(list);
    return out_({ ok: true, sess: sessNew_(me, body) });   // mọi phiên cũ của người này hết hiệu lực (dấu mật khẩu đổi); máy đang dùng nhận phiên mới
  }
  if (who.role !== 'admin' || who.mgr) return out_({ ok: false, error: 'Chỉ quản trị viên mới quản lý được tài khoản.' });
  if (action === 'usersList') return out_({ ok: true, users: view() });
  if (action === 'userSave') {
    const u = body.user || {}, name = clean(u.name), role = ROLE_KEYS.indexOf(u.role) >= 0 ? u.role : '', pw = String(u.pass || '').trim();
    if (!name) return reject_('chưa nhập tên.');
    if (!role) return reject_('vai trò không hợp lệ.');
    const cur = u.id ? list.find(function (x) { return x.id === u.id; }) : null;
    if (u.id && !cur) return reject_('không thấy tài khoản (có thể đã bị xoá).');
    if (list.some(function (x) { return x !== cur && x.name.toLowerCase() === name.toLowerCase(); })) return reject_('tên "' + name + '" đã có, mỗi người một tên riêng.');
    if (!cur && !pw) return reject_('chưa nhập mật khẩu cho tài khoản mới.');
    if (pw) { const e = passOk(pw); if (e) return reject_(e); if (used(pw, cur ? cur.id : '')) return reject_('mật khẩu này trùng với tài khoản khác, hãy chọn mật khẩu khác.'); }
    if (cur && cur.role === 'admin' && role !== 'admin' && list.filter(function (x) { return x.role === 'admin'; }).length < 2) return reject_('phải còn ít nhất một quản trị viên.');
    if (cur) { cur.name = name; cur.role = role; if (pw) { cur.salt = newSalt_(); cur.hash = passHash_(cur.salt, pw); cur.def = pw === DEFAULT_PASS ? 1 : 0; } }
    else list.push(userMake_(name, role, pw));
    usersSave_(list);
    const res = { ok: true, users: view() };
    if (cur && pw && cur.id === who.id) res.sess = sessNew_(cur, body);   // tự đặt mật khẩu mới cho chính mình: phiên cũ hết, nhận phiên mới
    return out_(res);
  }
  if (action === 'userDel') {
    const cur = list.find(function (x) { return x.id === String(body.id || ''); });
    if (!cur) return reject_('không thấy tài khoản.');
    if (cur.id === who.id) return reject_('không xoá được chính tài khoản đang đăng nhập.');
    if (cur.role === 'admin' && list.filter(function (x) { return x.role === 'admin'; }).length < 2) return reject_('phải còn ít nhất một quản trị viên.');
    usersSave_(list.filter(function (x) { return x !== cur; }));
    try { sessPurge_(cur.id, ''); } catch (e) { /* phiên của người bị xoá vẫn tự hết vì không còn tài khoản */ }
    return out_({ ok: true, users: list.filter(function (x) { return x !== cur; }).map(function (u) { return { id: u.id, name: u.name, role: u.role, def: !!u.def, me: u.id === who.id }; }) });
  }
  return reject_('thao tác không hợp lệ.');
}

// 2) Tên tab và vị trí cột.
const SHEET_NAME = 'TRANG TRẠI Q.NINH-QB';
const FIRST_ROW = 3;
const COL = { date: 1, deaths: 5, white: 6, red: 7, broken: 8, huy: 9, notes: 13, by: 14 };
const TZ_VN = 'Asia/Ho_Chi_Minh';

// ===== Bộ nhớ đệm (CacheService) =====
// Đọc Google Sheet rất chậm (vài giây), nên kết quả đọc được nhớ lại ~45 giây và dùng chung cho mọi người.
// Mỗi lần ai đó GHI (qua app) thì đổi "đời" bộ nhớ đệm -> mọi người thấy số mới ngay.
// Nếu bạn sửa thẳng trong Google Sheet, app sẽ thấy sau tối đa ~45 giây.
const CACHE_SECONDS = 21600;   // 6 giờ (tối đa của Google). An toàn vì mọi lần ghi (qua app, hoặc sửa tay trong Sheet → onEdit) đều đổi "đời" (gen) nên dữ liệu cũ không bao giờ được dùng lại. Trước 10/12-d là 10 phút → mở app sau 10 phút luôn phải dựng lại sổ Trang trại (3–4 giây).
// "Đời" dữ liệu TÁCH THEO NHÓM (A15–A17): F = sổ Trang trại (+ hàng chờ duyệt), S = Xuất hàng / Thu chi, L = Xét nghiệm.
// Ghi vào nhóm nào chỉ đổi đời nhóm đó → các máy chỉ tải lại đúng phần đã đổi. Khoá 'gen' (chung) vẫn giữ: bản Code.gs cũ
// đang dán trong Apps Script có onEdit chỉ đổi 'gen' → mọi nhóm đều ghép 'gen' vào nên sửa tay trong Sheet vẫn làm mới tất cả.
const GEN_KEYS = { F: 'genF', S: 'genS', L: 'genL' };
function genRead_() {
  try {
    const c = CacheService.getScriptCache(), m = c.getAll(['gen', 'genF', 'genS', 'genL']) || {}, put = {}, mk = function () { return String(Date.now()) + Math.floor(Math.random() * 1000); };
    ['gen', 'genF', 'genS', 'genL'].forEach(function (k) { if (!m[k]) { m[k] = mk(); put[k] = m[k]; } });
    if (Object.keys(put).length) c.putAll(put, 21600);
    return m;
  } catch (e) { return { gen: '0', genF: '0', genS: '0', genL: '0' }; }
}
// đời của từng nhóm: F = gen.genF; S = gen.genF.genS (số trứng Xuất hàng lấy từ sổ Trang trại); L = gen.genL; '' = cả ba (cho app cũ)
function cacheGen_(kind) {
  const m = genRead_();
  if (kind === 'F') return m.gen + '.' + m.genF;
  if (kind === 'S') return m.gen + '.' + m.genF + '.' + m.genS;
  if (kind === 'L') return m.gen + '.' + m.genL;
  return m.gen + '.' + m.genF + '.' + m.genS + '.' + m.genL;
}
function bumpGen_(kinds) {   // không truyền nhóm = đổi tất cả
  try {
    const v = String(Date.now()) + Math.floor(Math.random() * 1000), put = {};
    if (!kinds || !kinds.length) put.gen = v; else kinds.forEach(function (k) { if (GEN_KEYS[k]) put[GEN_KEYS[k]] = v; });
    CacheService.getScriptCache().putAll(put, 21600);
  } catch (e) { /* bỏ qua */ }
}
// Ai đó sửa thẳng trong Google Sheet -> đổi đời nhóm tương ứng ngay để app thấy số mới (Google tự gọi hàm này mỗi lần sửa ô bằng tay)
function onEdit(e) {
  let n = ''; try { n = e && e.range ? e.range.getSheet().getName() : ''; } catch (err) { n = ''; }
  bumpGen_(n === SHEET_NAME ? ['F'] : (n === SHEET_SALES || n === SHEET_FIN) ? ['S'] : n === SHEET_LAB ? ['L'] : null);
}
function cacheGet_(name, gen) {
  try {
    const c = CacheService.getScriptCache(), k = name + gen, n = Number(c.get(k + '#n'));
    if (!n) return null;
    const keys = []; for (let i = 0; i < n; i++) keys.push(k + '#' + i);
    const m = c.getAll(keys); let text = '';
    for (let i = 0; i < n; i++) { const part = m[k + '#' + i]; if (part === undefined || part === null) return null; text += part; }
    return JSON.parse(text);
  } catch (e) { return null; }
}
function cachePut_(name, gen, obj, ttl) {
  try {
    const text = JSON.stringify(obj), k = name + gen, put = {}, size = 30000; let n = 0;
    for (let i = 0; i < text.length; i += size) put[k + '#' + (n++)] = text.slice(i, i + size);
    put[k + '#n'] = String(n);
    CacheService.getScriptCache().putAll(put, ttl || CACHE_SECONDS);
  } catch (e) { /* quá lớn hoặc lỗi: bỏ qua, lần sau đọc lại Sheet */ }
}
// Khối số liệu tab trứng (ngày + cột E..N) đọc từ Sheet hoặc từ bộ nhớ đệm
function listRaw_(ss, sheet, fresh) {
  const gen = cacheGen_('F'), hit = fresh ? null : cacheGet_('listRaw', gen);
  if (hit) return hit;
  // MỘT lần đọc cột A..N (trước đây 3 lần: giá trị A, chữ hiển thị A, khối E..N) – mỗi lần đọc Google Sheet mất vài trăm ms tới vài giây
  const count = Math.max(0, sheet.getLastRow() - FIRST_ROW + 1);
  const all = count ? sheet.getRange(FIRST_ROW, 1, count, COL.by).getValues() : [];
  const colA = all.map(function (r) { return r[0]; });
  const needDisp = colA.some(function (v) { return !(v instanceof Date) && typeof v !== 'number' && v !== '' && v !== null; });
  const disp = needDisp ? sheet.getRange(FIRST_ROW, 1, count, 1).getDisplayValues() : null;
  const tz = pickTz_(ss, colA);
  const keys = colA.map(function (v, i) { return keyOf_(v, disp ? disp[i][0] : '', tz); });
  const block = all.map(function (r) { return r.slice(COL.deaths - 1, COL.by); });
  const raw = { count: count, keys: keys, block: block };
  cachePut_('listRaw', gen, raw);
  return raw;
}

function todayVn_() { return Utilities.formatDate(new Date(), TZ_VN, 'yyyy-MM-dd'); }
function addDays_(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}
function loadSubs_(props) {
  try { const s = JSON.parse(props.getProperty('submissions') || '{}'); return s && typeof s === 'object' ? s : {}; } catch (err) { return {}; }
}
// Các ngày ĐÃ có số liệu trong sổ (đã được duyệt / quản trị viên đã nhập): tài khoản nhập liệu không được sửa nữa.
// Lưu trong Script Properties 'lockedDates' để đường nhanh không phải mở Sheet; làm mới mỗi lần 'list', cập nhật khi duyệt.
function lockedFrom_(dates, block) {
  const out = [];
  block.forEach(function (r, i) {
    const key = dates.keys[i], white = r[COL.white - COL.deaths];
    if (key && white !== '' && white !== null && isFinite(Number(white))) out.push(key);
  });
  return out;
}
function loadLocked_(props) {
  const raw = props.getProperty('lockedDates');
  if (raw === null) {
    const ss = SpreadsheetApp.getActiveSpreadsheet(), sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) return [];
    const dates = readDates_(ss, sheet);
    const block = dates.count ? sheet.getRange(FIRST_ROW, COL.deaths, dates.count, COL.by - COL.deaths + 1).getValues() : [];
    const list = lockedFrom_(dates, block);
    props.setProperty('lockedDates', JSON.stringify(list));
    return list;
  }
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a : []; } catch (err) { return []; }
}
function saveSubs_(props, subs) { props.setProperty('submissions', JSON.stringify(subs)); props.setProperty('subsVer', String((Number(props.getProperty('subsVer')) || 0) + 1)); }
// Kiểm tra số liệu nhập liệu gửi lên; trả về chuỗi lỗi hoặc ''
function checkEntry_(sheet, row, r) {
  const v = [r.whiteEggs, r.redEggs, r.brokenEggs, r.deaths].map(Number);
  if (v.some(function (x) { return !isFinite(x) || x < 0 || x > 1000000; })) return 'số liệu không hợp lệ.';
  const prevFlock = row - 1 >= FIRST_ROW ? Number(sheet.getRange(row - 1, 4).getValue()) : NaN;
  if (isFinite(prevFlock) && v[3] > prevFlock) return 'số gà chết lớn hơn số gà hiện có (' + prevFlock + ').';
  return '';
}
// Ghi một bản nhập liệu đã được duyệt vào sổ: chỉ Chết / Trứng nguyên / Đỏ / Vỡ + ghi chú + người nhập (giữ cột Huỷ)
function writeEntryRow_(sheet, row, r, by) {
  if (!String(sheet.getRange(2, COL.by).getValue() || '').trim()) sheet.getRange(2, COL.by).setValue('Người nhập');
  if (!String(sheet.getRange(2, COL.notes).getValue() || '').trim()) sheet.getRange(2, COL.notes).setValue('Ghi chú');
  sheet.getRange(row, COL.deaths, 1, 4).setValues([[Math.floor(Number(r.deaths)), Math.floor(Number(r.whiteEggs)), Math.floor(Number(r.redEggs)) || '', Math.floor(Number(r.brokenEggs)) || '']]);
  sheet.getRange(row, COL.notes).setValue(lit_(String(r.notes || '').slice(0, 240)));
  sheet.getRange(row, COL.by).setValue(lit_(by));
  SpreadsheetApp.flush();
}
function reject_(message) { return out_({ ok: false, error: 'Không được lưu: ' + message }); }

function out_(obj) {
  lastOut_ = obj;
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Mở địa chỉ /exec trên trình duyệt -> hiện ứng dụng. Có ?token=... -> kiểm tra kết nối.
function doGetTrong_(e) {
  const params = (e && e.parameter) || {};
  if (params.token !== undefined) return handle_(params.token, { action: 'ping' });
  let page;
  try { page = HtmlService.createHtmlOutputFromFile('Index').getContent(); }
  catch (err) { return HtmlService.createHtmlOutput('<meta http-equiv="refresh" content="0;url=' + APP_URL + '"><a href="' + APP_URL + '">Mở Quản lý trại gà</a>'); }   // máy chủ không chứa trang: chuyển sang GitHub Pages
  const html = page
    .replace("const DEFAULT_SYNC_URL = '';", "const DEFAULT_SYNC_URL = '" + ScriptApp.getService().getUrl() + "';");
  return HtmlService.createHtmlOutput(html)
    .setTitle('Quản lý trại gà')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doPostTrong_(e) {
  let body;
  const raw = e && e.postData ? String(e.postData.contents || '') : '';
  if (!raw || raw.length > 40e6) return out_({ ok: false, error: 'Dữ liệu gửi lên không hợp lệ' });
  try {
    body = JSON.parse(raw);
  } catch (err) {
    return out_({ ok: false, error: 'Dữ liệu gửi lên không hợp lệ' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return out_({ ok: false, error: 'Dữ liệu gửi lên không hợp lệ' });
  if (body.action !== undefined && (typeof body.action !== 'string' || !/^[A-Za-z]{2,20}$/.test(body.action))) return out_({ ok: false, error: 'Thao tác không hợp lệ' });
  return handle_(typeof body.token === 'string' ? body.token : '', body);
}

function num_(v) {
  const n = Math.floor(Number(v));
  return isFinite(n) && n > 0 ? n : 0;
}

function pad_(n) { return (n < 10 ? '0' : '') + n; }

// Chọn múi giờ mà ô ngày hiển thị đúng 00:00 (tránh lệch ngày do khác múi giờ giữa Sheet và script).
function pickTz_(ss, dateValues) {
  const sample = dateValues.filter(function (v) { return v instanceof Date; })[0];
  const candidates = [ss.getSpreadsheetTimeZone(), Session.getScriptTimeZone(), 'Asia/Ho_Chi_Minh', 'UTC'];
  if (!sample) return candidates[0];
  for (let i = 0; i < candidates.length; i++) {
    if (Utilities.formatDate(sample, candidates[i], 'HH:mm') === '00:00') return candidates[i];
  }
  return candidates[0];
}

// Chuyển giá trị ô ở cột A thành 'yyyy-MM-dd' (nhận ô ngày thật, số seri, hoặc chữ dd/mm/yyyy).
function keyOf_(value, display, tz) {
  if (value instanceof Date) return Utilities.formatDate(value, tz, 'yyyy-MM-dd');
  if (typeof value === 'number' && value > 30000 && value < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
    return d.getUTCFullYear() + '-' + pad_(d.getUTCMonth() + 1) + '-' + pad_(d.getUTCDate());
  }
  const text = String(display || value || '').trim();
  let m = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (m) return m[3] + '-' + pad_(Number(m[2])) + '-' + pad_(Number(m[1]));
  m = text.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  if (m) return m[1] + '-' + pad_(Number(m[2])) + '-' + pad_(Number(m[3]));
  return null;
}

function readDates_(ss, sheet) {
  const count = Math.max(0, sheet.getLastRow() - FIRST_ROW + 1);
  const range = count ? sheet.getRange(FIRST_ROW, COL.date, count, 1) : null;
  const values = range ? range.getValues() : [];
  const displays = range ? range.getDisplayValues() : [];
  const tz = pickTz_(ss, values.map(function (r) { return r[0]; }));
  const rowOf = {};
  const keys = [];
  values.forEach(function (r, i) {
    const key = keyOf_(r[0], displays[i][0], tz);
    keys.push(key);
    if (key && !rowOf[key]) rowOf[key] = FIRST_ROW + i;
  });
  return { count: count, rowOf: rowOf, keys: keys, values: values, displays: displays, tz: tz };
}

// ===== Hai tab mới: XUẤT HÀNG và THU CHI (chỉ admin và viewer xem được; chỉ admin ghi) =====
const SHEET_SALES = 'XUẤT HÀNG';
const SHEET_FIN = 'THU CHI';
// XUẤT HÀNG: A ngày | B trứng trắng | C đơn giá | D tiền trắng | E trứng vỡ | F trứng đỏ | G đơn giá đỏ | H tiền đỏ | I tổng tiền | K..N bảng theo đợt, O tên đợt
// THU CHI:  chi = A ngày, B nội dung, C thành tiền, D mục chi phí;  thu = F ngày, G nội dung, H thành tiền;  góp vốn = I..L (công thức, chỉ đọc)
const FIN_ACTIONS = { finList: 0, labList: 0, labFile: 0, labAdd: 1, labDel: 1, salesSet: 1, periodSet: 1, periodClear: 1, finAdd: 1, finEdit: 1, finClear: 1, tcCfgSet: 1, dupOkAdd: 1 };

function dateKeyAny_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  return keyOf_(v, '', tz);
}
// Số trứng trắng / đỏ từng ngày ở tab TRANG TRẠI (nguồn của cột Số lượng ở tab XUẤT HÀNG)
function farmEggs_(ss, tz) {
  const sh = ss.getSheetByName(SHEET_NAME), map = {};
  if (!sh) return map;
  const n = Math.max(0, sh.getLastRow() - FIRST_ROW + 1);
  if (!n) return map;
  sh.getRange(FIRST_ROW, 1, n, COL.red).getValues().forEach(function (x) {
    const k = dateKeyAny_(x[0], tz);
    if (!k || map[k]) return;
    const w = Number(x[COL.white - 1]), r = Number(x[COL.red - 1]);
    if ((isFinite(w) && w > 0) || (isFinite(r) && r > 0)) map[k] = { white: isFinite(w) ? Math.round(w) : 0, red: isFinite(r) ? Math.round(r) : 0 };
  });
  return map;
}
// ===== Tự nối cột Số lượng (trắng, đỏ) của tab XUẤT HÀNG với số trứng ở tab TRANG TRẠI =====
// Ô số lượng đang trống / bằng 0 / nối sai dòng -> đặt công thức tra theo NGÀY sang tab TRANG TRẠI (Sheet tự cập nhật, không phụ thuộc app).
// Nếu công thức không ra đúng số (ví dụ ngày ở hai tab khác kiểu) -> ghi thẳng số và đánh dấu ghi chú để lần sau tự cập nhật.
const AUTO_NOTE = 'Tự lấy từ tab TRANG TRẠI';
function salesQtyFormula_(row, farmCol) {
  const s = "'" + SHEET_NAME.replace(/'/g, "''") + "'!", look = 'INDEX(' + s + '$' + farmCol + ':$' + farmCol + ';MATCH($A' + row + ';' + s + '$A:$A;0))';
  return '=IFERROR(IF(' + look + '>0;' + look + ';"");"")';
}
function salesLinkPlan_(v, f, notes, eggs, tz, today) {
  let pre = true; try { pre = PropertiesService.getScriptProperties().getProperty('qtyPre') !== '0'; } catch (e) { /* mặc định bật */ }
  const plan = [], lo = shiftKey_(today, -7), hi = shiftKey_(today, 45);
  v.forEach(function (x, i) {
    const key = dateKeyAny_(x[0], tz);
    if (!key) return;
    const fe = eggs[key];
    [[1, 'white'], [5, 'red']].forEach(function (p) {
      const idx = p[0], want = fe ? fe[p[1]] : 0, cur = x[idx], fx = String(f[i][idx] || ''), curN = cur === '' || cur === null ? 0 : Number(cur);
      const isAuto = fx.indexOf('MATCH(') >= 0;
      if (fx) {
        if (want > 0 && curN !== want) {
          if (isAuto) plan.push({ i: i, idx: idx, want: want, mode: 'value' });
          else if (!curN) plan.push({ i: i, idx: idx, want: want, mode: 'formula' });
        }
      } else if (cur === '' || cur === null || curN === 0) {
        if (want > 0 || (pre && key >= lo && key <= hi)) plan.push({ i: i, idx: idx, want: want, mode: 'formula' });
      } else if (String(notes[i][idx] || '') === AUTO_NOTE && want > 0 && curN !== want) {
        plan.push({ i: i, idx: idx, want: want, mode: 'value' });
      }
    });
  });
  return plan;
}
function shiftKey_(key, days) {
  const d = new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) + days * 86400000);
  return d.toISOString().slice(0, 10);
}
// Đọc tab XUẤT HÀNG, sửa các ô số lượng lệch; trả về số ô đã sửa. Gọi khi đang giữ khóa ghi.
function salesRelink_(ss, sheet, tz) {
  const n = Math.max(0, sheet.getLastRow() - FIRST_ROW + 1);
  if (!n) return 0;
  const rng = sheet.getRange(FIRST_ROW, 1, n, 7);
  const plan = salesLinkPlan_(rng.getValues(), rng.getFormulas(), rng.getNotes(), farmEggs_(ss, tz), tz, todayVn_());
  if (!plan.length) return 0;
  const cell = function (a) { return sheet.getRange(FIRST_ROW + a.i, a.idx + 1); };
  const fmt = function (c, a) { try { sheet.getRange(FIRST_ROW, a.idx + 1).copyTo(c, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false); } catch (e) { c.setNumberFormat('#,##0'); } };
  const asValue = function (a) { const c = cell(a); c.setValue(a.want); c.setNote(AUTO_NOTE); fmt(c, a); };
  plan.forEach(function (a) {
    if (a.mode === 'value') { asValue(a); return; }
    const c = cell(a); c.setFormula(salesQtyFormula_(FIRST_ROW + a.i, a.idx === 1 ? 'F' : 'G')); if (a.want > 0) { c.setNote(''); fmt(c, a); }
  });
  SpreadsheetApp.flush();
  // kiểm tra lại: công thức phải ra đúng số trứng của ngày đó, không thì ghi thẳng số
  const after = sheet.getRange(FIRST_ROW, 1, n, 7).getValues();
  plan.forEach(function (a) {
    if (a.mode !== 'formula') return;
    const got = after[a.i][a.idx];
    if (a.want > 0 && Number(got) !== a.want) asValue(a);
    else if (a.want === 0 && got !== '' && got !== null && Number(got) !== 0) {   // công thức báo lỗi -> bỏ, và thôi không đặt sẵn công thức nữa
      cell(a).clearContent(); try { PropertiesService.getScriptProperties().setProperty('qtyPre', '0'); } catch (e) { /* bỏ qua */ }
    }
  });
  SpreadsheetApp.flush();
  return plan.length;
}
// Ngày dạng yyyy-MM-dd và có thật trên lịch (31/02 bị từ chối), năm 2000–2100
function isDate_(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v == null ? '' : v));
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3], t = new Date(Date.UTC(y, mo - 1, d));
  return y >= 2000 && y <= 2100 && t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}
// Chữ người dùng nhập bắt đầu bằng = + - @ thì thêm dấu ' để Google Sheet giữ nguyên là chữ, không hiểu thành công thức
function lit_(v) { const t = String(v == null ? '' : v); return /^[=+\-@]/.test(t) ? "'" + t : t; }
function money_(v) { const n = Number(v); return isFinite(n) ? Math.round(n) : 0; }
function cleanText_(v, n) { return String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n); }
function dateCell_(iso, ss) {
  const tz = ss.getSpreadsheetTimeZone();
  return Utilities.parseDate(iso + ' 12:00:00', tz, 'yyyy-MM-dd HH:mm:ss');
}
function lastRowOf_(sheet, cols) {
  const n = Math.max(0, sheet.getLastRow() - FIRST_ROW + 1);
  if (!n) return FIRST_ROW - 1;
  const vals = sheet.getRange(FIRST_ROW, 1, n, 8).getValues();
  let last = FIRST_ROW - 1;
  vals.forEach(function (r, i) { if (cols.some(function (c) { return r[c - 1] !== '' && r[c - 1] !== null; })) last = FIRST_ROW + i; });
  return last;
}

function finList_(ss, who, fresh) {
  const gen = cacheGen_('S'), hit = fresh ? null : cacheGet_('finList', gen);
  if (hit) { hit.role = who.role; hit.today = todayVn_(); hit.gen = gen; return out_(hit); }
  const res = finListBuild_(ss, who);
  if (res && res.ok) { res.gen = gen; cachePut_('finList', gen, res); }
  return out_(res);
}
function finListBuild_(ss, who) {
  const sales = ss.getSheetByName(SHEET_SALES), fin = ss.getSheetByName(SHEET_FIN);
  if (!sales || !fin) return { ok: false, error: 'Không thấy tab "' + SHEET_SALES + '" hoặc "' + SHEET_FIN + '" trong file' };
  const tz = ss.getSpreadsheetTimeZone();
  const out = { ok: true, role: who.role, sales: [], periods: [], periodTotal: null, chi: [], thu: [], holders: [], today: todayVn_(), tcCfg: tcCfgRead_(), dupOk: dupOkRead_() };

  const sn = Math.max(0, sales.getLastRow() - FIRST_ROW + 1);
  if (sn) {
    let r = sales.getRange(FIRST_ROW, 1, sn, 15), v = r.getValues(), f = r.getFormulas();
    let notes = sales.getRange(FIRST_ROW, 1, sn, 7).getNotes();
    // tab XUẤT HÀNG có ô số lượng lệch với tab TRANG TRẠI -> sửa ngay trong Sheet rồi đọc lại
    try {
      if (salesLinkPlan_(v, f, notes, farmEggs_(ss, tz), tz, todayVn_()).length) {
        const lock = LockService.getScriptLock(), had = lock.hasLock();
        if (had || lock.tryLock(8000)) {
          try { salesRelink_(ss, sales, tz); } finally { if (!had) lock.releaseLock(); }
          r = sales.getRange(FIRST_ROW, 1, sn, 15); v = r.getValues(); f = r.getFormulas(); notes = sales.getRange(FIRST_ROW, 1, sn, 7).getNotes();
        }
      }
    } catch (e) { /* không sửa được thì vẫn trả số liệu, app tự lấy số trứng từ tab TRANG TRẠI */ }
    const lab = sales.getRange(FIRST_ROW, 12, sn, 1).getDisplayValues();
    const dateOfRow = {};
    v.forEach(function (x, i) { const k = dateKeyAny_(x[0], tz); if (k) dateOfRow[FIRST_ROW + i] = k; });
    // Bảng thống kê theo đợt ở bên phải tab (K: STT, L: ngày, M: số quả, N: thành tiền) — chỉ đọc
    v.forEach(function (x, i) {
      const label = String(lab[i][0] || '').trim();
      if (!label && (x[12] === '' || x[12] === null)) return;
      const m = String(f[i][12] || '').match(/sum\(\s*B(\d+)\s*:\s*B(\d+)\s*\)/i);
      out.periods.push({ row: FIRST_ROW + i, stt: x[10] === '' ? '' : String(x[10]), label: label, qty: money_(x[12]), amount: money_(x[13]), name: String(x[14] || '').trim(),
        from: m ? (dateOfRow[+m[1]] || '') : '', to: m ? (dateOfRow[+m[2]] || '') : '', open: /-\s*$/.test(label) });
    });
    const pt = sales.getRange(2, 13, 1, 2).getValues()[0];
    if (pt[0] !== '' || pt[1] !== '') out.periodTotal = { qty: money_(pt[0]), amount: money_(pt[1]) };
    const eggs = farmEggs_(ss, tz);
    v.forEach(function (x, i) {
      const key = dateKeyAny_(x[0], tz);
      if (!key) return;
      // ô số lượng trống (chưa có số, hoặc công thức không ra kết quả) thì lấy số trứng của ngày đó từ tab TRANG TRẠI
      const fe = eggs[key] || { white: 0, red: 0 };
      const qty = (x[1] === '' || Number(x[1]) === 0) && fe.white > 0 ? fe.white : money_(x[1]), red = (x[5] === '' || Number(x[5]) === 0) && fe.red > 0 ? fe.red : money_(x[5]);
      out.sales.push({
        row: FIRST_ROW + i, date: key, qty: qty, price: money_(x[2]), broken: money_(x[4]), red: red, redPrice: money_(x[6]),
        qtyLinked: !!f[i][1] || notes[i][1] === AUTO_NOTE, redLinked: !!f[i][5] || notes[i][5] === AUTO_NOTE
      });
    });
  }

  const fn = Math.max(0, fin.getLastRow() - FIRST_ROW + 1);
  if (fn) {
    const r = fin.getRange(FIRST_ROW, 1, fn, 12), v = r.getValues(), d = r.getDisplayValues();
    v.forEach(function (x, i) {
      const row = FIRST_ROW + i;
      if (x[2] !== '' && x[2] !== null && isFinite(Number(x[2])) && (String(x[1]).trim() || Number(x[2]))) {
        out.chi.push({ row: row, date: dateKeyAny_(x[0], tz) || '', dateText: String(d[i][0] || ''), text: String(x[1] || ''), amount: money_(x[2]), cat: String(x[3] || '').trim() });
      }
      if (x[7] !== '' && x[7] !== null && isFinite(Number(x[7])) && (String(x[6]).trim() || Number(x[7]))) {
        out.thu.push({ row: row, date: dateKeyAny_(x[5], tz) || '', dateText: String(d[i][5] || ''), text: String(x[6] || ''), amount: money_(x[7]) });
      }
    });
    // Bảng góp vốn (I..L, hàng 3..): chỉ đọc kết quả công thức
    for (let i = 0; i < Math.min(v.length, 12); i++) {
      const name = String(v[i][8] || '').trim();
      if (!name || /^total$/i.test(name)) continue;
      if (v[i][9] === '' || !isFinite(Number(v[i][9]))) continue;
      out.holders.push({ name: name, total: money_(v[i][9]), pct: Math.round(Number(v[i][10]) * 100) / 100, share: money_(v[i][11]) });
    }
    const top = fin.getRange(1, 1, 1, 10).getValues()[0];
    out.sheetTotals = { chi: money_(top[2]), thu: money_(top[7]), left: money_(top[9]) };
  }
  return out;
}

// ===== Tab XÉT NGHIỆM (kết quả xét nghiệm kháng thể HI: AI, ND...) =====
// Tự tạo tab khi có kết quả đầu tiên. Mỗi dòng một kết quả; có thể xem/sửa thẳng trong Sheet.
const SHEET_LAB = 'XÉT NGHIỆM';
const LAB_FOLDER = 'Trại gà - Phiếu xét nghiệm';   // thư mục Google Drive chứa tệp PDF/ảnh gốc
const LAB_HEAD = ['Mã', 'Ngày lấy mẫu', 'Ngày trả KQ', 'Loại XN', 'Mã mẫu lab', 'Nơi gửi', 'Nhà/đàn', 'Tuổi (tuần)', 'Vaccine', 'Ngày chủng cuối', 'Ngày sau chủng', 'Số mẫu', 'GMT', 'CV %', '% đạt', 'Phân bố hiệu giá', 'Ghi chú', 'Người nhập', 'Tệp gốc (Drive)'];
function labSheet_(ss, create) {
  let sh = ss.getSheetByName(SHEET_LAB);
  if (!sh && create) {
    sh = ss.insertSheet(SHEET_LAB);
    sh.getRange(1, 1, 1, LAB_HEAD.length).setValues([LAB_HEAD]);
    try { sh.setFrozenRows(1); sh.getRange(1, 1, 1, LAB_HEAD.length).setFontWeight('bold'); } catch (e) { /* bỏ qua */ }
  }
  return sh;
}
function labList_(ss, who, fresh) {
  const gen = cacheGen_('L'), hit = fresh ? null : cacheGet_('labList', gen);
  if (hit) { hit.role = who.role; hit.today = todayVn_(); hit.gen = gen; return out_(hit); }
  const sh = labSheet_(ss, false), tz = ss.getSpreadsheetTimeZone(), labs = [];
  const n = sh ? Math.max(0, sh.getLastRow() - 1) : 0;
  if (n) {
    sh.getRange(2, 1, n, LAB_HEAD.length).getValues().forEach(function (x, i) {
      if (!String(x[0] || '').trim() || !dateKeyAny_(x[1], tz)) return;
      let dist = {}; try { const d = JSON.parse(String(x[15] || '{}')); if (d && typeof d === 'object') dist = d; } catch (e) { dist = {}; }
      const f = function (v) { const z = Number(v); return v === '' || v === null || !isFinite(z) ? null : z; };
      labs.push({ row: 2 + i, id: String(x[0]), sampleDate: dateKeyAny_(x[1], tz) || '', reportDate: dateKeyAny_(x[2], tz) || '', type: String(x[3] || ''), labCode: String(x[4] || ''), farm: String(x[5] || ''), house: String(x[6] || ''),
        age: f(x[7]) || 0, vaccine: String(x[8] || ''), lastVac: dateKeyAny_(x[9], tz) || '', dpv: f(x[10]) || 0, n: f(x[11]) || 0, gmt: f(x[12]), cv: f(x[13]), pctOk: f(x[14]), dist: dist, note: String(x[16] || ''), by: String(x[17] || ''), file: String(x[18] || '') ? 1 : 0 });
    });
  }
  const res = { ok: true, labs: labs, role: who.role, today: todayVn_(), gen: gen };
  cachePut_('labList', gen, res);
  return out_(res);
}
function labWrite_(ss, who, action, body) {
  if (action === 'labDel') {
    const sh = labSheet_(ss, false), id = String(body.id || ''), n = sh ? Math.max(0, sh.getLastRow() - 1) : 0;
    if (!id || !n) return reject_('không thấy kết quả cần xóa.');
    const ids = sh.getRange(2, 1, n, 1).getValues();
    for (let i = 0; i < n; i++) if (String(ids[i][0]) === id) { sh.getRange(2 + i, 1, 1, LAB_HEAD.length).clearContent(); return out_({ ok: true, row: 2 + i }); }
    return reject_('không thấy kết quả cần xóa (có thể đã xóa).');
  }
  const items = (Array.isArray(body.items) ? body.items : (body.lab ? [body.lab] : [])).slice(0, 20);
  if (!items.length) return reject_('chưa có kết quả nào để lưu.');
  const tz = ss.getSpreadsheetTimeZone(), clean = [];
  for (let k = 0; k < items.length; k++) {
    const it = items[k] || {}, tag = items.length > 1 ? ' (kết quả ' + (k + 1) + ')' : '';
    const sd = String(it.sampleDate || ''), rd = String(it.reportDate || ''), lv = String(it.lastVac || '');
    if (!isDate_(sd)) return reject_('ngày lấy mẫu không hợp lệ' + tag + '.');
    if ((rd && !isDate_(rd)) || (lv && !isDate_(lv))) return reject_('ngày không hợp lệ' + tag + '.');
    const type = cleanText_(it.type, 16).toUpperCase();
    if (!type) return reject_('chưa chọn loại xét nghiệm' + tag + '.');
    const dist = {}, dk = Object.keys(it.dist && typeof it.dist === 'object' ? it.dist : {});
    for (let j = 0; j < dk.length; j++) { const t = Number(dk[j]), c = Number(it.dist[dk[j]]); if (isFinite(t) && t >= 0 && t <= 20 && isFinite(c) && c > 0 && c <= 1000) dist[Math.round(t)] = Math.round(c); }
    const num = function (v, max) { if (v === '' || v === null || v === undefined) return ''; const z = Number(v); return isFinite(z) && z >= 0 && z <= max ? Math.round(z * 100) / 100 : ''; };
    const gmt = num(it.gmt, /ELISA/.test(type) ? 1000000 : 20);   // HI: log2 (≤ 20); ELISA: hiệu giá titer (hàng nghìn)
    if (gmt === '' && !Object.keys(dist).length) return reject_('cần có GMT hoặc phân bố hiệu giá' + tag + '.');
    clean.push({ sd: sd, rd: rd, lv: lv, type: type, code: cleanText_(it.labCode, 40), farm: cleanText_(it.farm, 120), house: cleanText_(it.house, 60), age: num(it.age, 200), vaccine: cleanText_(it.vaccine, 80),
      dpv: num(it.dpv, 2000), n: num(it.n, 1000), gmt: gmt, cv: num(it.cv, 200), pctOk: num(it.pctOk, 100), dist: JSON.stringify(dist), note: cleanText_(it.note, 200), fk: it.fileK === undefined || it.fileK === null ? '' : String(it.fileK) });
  }
  const fileIds = {}; let fileErr = '';
  (Array.isArray(body.files) ? body.files : []).slice(0, 10).forEach(function (f) {   // lưu tệp gốc (PDF/ảnh) vào Google Drive để xem lại
    if (fileErr || !f || !f.b64 || String(f.b64).length > 14e6) return;
    try { fileIds[String(f.k)] = labFolder_().createFile(Utilities.newBlob(Utilities.base64Decode(String(f.b64)), cleanText_(f.mime, 80) || 'application/octet-stream', cleanText_(f.name, 120) || 'phieu-xet-nghiem')).getId(); }
    catch (e) { fileErr = 'Chưa lưu được tệp gốc vào Google Drive (' + (e && e.message || e) + '). Trong Apps Script hãy chạy hàm capQuyenDrive một lần để cấp quyền.'; }
  });
  const sh = labSheet_(ss, true), n = Math.max(0, sh.getLastRow() - 1), all = n ? sh.getRange(2, 1, n, LAB_HEAD.length).getValues() : [];
  if (Object.keys(fileIds).length) try { if (!String(sh.getRange(1, LAB_HEAD.length).getValue() || '')) sh.getRange(1, LAB_HEAD.length).setValue(LAB_HEAD[LAB_HEAD.length - 1]); } catch (e) { /* bỏ qua */ }
  let last = 1; all.forEach(function (x, i) { if (String(x[0] || '').trim()) last = 2 + i; });
  const saved = [];
  clean.forEach(function (c) {
    let row = 0, id = '';
    if (c.code) for (let i = 0; i < all.length; i++) {   // cùng mã mẫu + loại + nhà: ghi đè, không nhân đôi
      const x = all[i];
      if (String(x[0] || '').trim() && String(x[4]) === c.code && String(x[3]).toUpperCase() === c.type && String(x[6]).toLowerCase().replace(/\s+/g, '') === c.house.toLowerCase().replace(/\s+/g, '')) { row = 2 + i; id = String(x[0]); break; }
    }
    const updated = !!row;
    if (!row) { row = ++last; id = Utilities.formatDate(new Date(), TZ_VN, 'yyMMddHHmmss') + row; }
    sh.getRange(row, 1, 1, LAB_HEAD.length).setValues([[id, dateCell_(c.sd, ss), c.rd ? dateCell_(c.rd, ss) : '', lit_(c.type), lit_(c.code), lit_(c.farm), lit_(c.house), c.age, lit_(c.vaccine), c.lv ? dateCell_(c.lv, ss) : '', c.dpv, c.n, c.gmt, c.cv, c.pctOk, c.dist, lit_(c.note), lit_(who.name), (c.fk !== '' && fileIds[c.fk]) || (updated ? String(all[row - 2][18] || '') : '')]]);
    try { sh.getRange(row, 2, 1, 2).setNumberFormat('dd/MM/yyyy'); sh.getRange(row, 10).setNumberFormat('dd/MM/yyyy'); } catch (e) { /* bỏ qua */ }
    saved.push({ id: id, row: row, updated: updated });
    all[row - 2] = [id, '', '', c.type, c.code, '', c.house];
  });
  return out_({ ok: true, saved: saved, fileErr: fileErr });
}
function labFolder_() {
  const it = DriveApp.getFoldersByName(LAB_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(LAB_FOLDER);
}
function labFile_(ss, body) {   // trả tệp gốc của một kết quả (chỉ tệp đã gắn với kết quả trong tab XÉT NGHIỆM)
  const sh = labSheet_(ss, false), id = String(body.id || ''), n = sh ? Math.max(0, sh.getLastRow() - 1) : 0;
  if (!id || !n) return reject_('không thấy kết quả.');
  const vals = sh.getRange(2, 1, n, LAB_HEAD.length).getValues();
  for (let i = 0; i < n; i++) if (String(vals[i][0]) === id) {
    const fid = String(vals[i][18] || '');
    if (!fid) return reject_('kết quả này chưa có tệp gốc.');
    try { const f = DriveApp.getFileById(fid), b = f.getBlob(); return out_({ ok: true, name: f.getName(), mime: b.getContentType(), b64: Utilities.base64Encode(b.getBytes()) }); }
    catch (e) { return reject_('không mở được tệp gốc trên Google Drive (' + (e && e.message || e) + ').'); }
  }
  return reject_('không thấy kết quả (có thể đã xóa).');
}
// Chạy hàm này MỘT LẦN trong trình soạn Apps Script (chọn capQuyenDrive → Chạy) để cấp quyền lưu tệp xét nghiệm vào Google Drive.
function capQuyenDrive() { labFolder_(); }

// ===== Cài đặt khấu hao của tab Tài chính (dùng chung mọi máy, lưu trong Script Properties) =====
// { cats: { "<tên mục chi>": số tháng (0 = chi phí vận hành) }, salv: { "<nhóm>": giá trị thu hồi cuối kỳ (đ) }, texts: [ { key: "<chữ trong nội dung>", months: số tháng } ] }
function dupOkRead_() { try { const v = JSON.parse(PropertiesService.getScriptProperties().getProperty('dupOk') || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
function tcCfgRead_() {
  try { const v = PropertiesService.getScriptProperties().getProperty('tcCfg'); return v ? JSON.parse(v) : null; } catch (e) { return null; }
}
function tcCfgClean_(c) {
  const out = { rearCap: !!(c && c.rearCap === true), cats: {}, salv: {}, salvF: {}, texts: [] }, num = function (v) { const n = Math.round(Number(v)); return isFinite(n) && n >= 0 && n <= 600 ? n : null; };
  if (c && c.cats && typeof c.cats === 'object') Object.keys(c.cats).slice(0, 200).forEach(function (k) { const n = num(c.cats[k]); if (n !== null && String(k).trim()) out.cats[String(k).trim().slice(0, 120)] = n; });
  if (c && c.salv && typeof c.salv === 'object') Object.keys(c.salv).slice(0, 200).forEach(function (k) { const n = Math.round(Number(c.salv[k])); if (isFinite(n) && n > 0 && n < 1e13 && String(k).trim()) out.salv[String(k).trim().slice(0, 140)] = n; });
  if (c && c.salvF && typeof c.salvF === 'object') Object.keys(c.salvF).slice(0, 50).forEach(function (k) { const f = c.salvF[k] || {}, p = Number(f.p), w = Number(f.w), n = Math.round(Number(f.n) || 0); if (String(k).trim() && p > 0 && p < 1e8 && w > 0 && w < 1000) out.salvF[String(k).trim().slice(0, 140)] = { p: p, w: w, n: n > 0 && n < 1e8 ? n : 0 }; });   // công thức thu hồi: đơn giá/kg × kg/con × số gà (0 = tự lấy gà còn lại)
  if (c && Array.isArray(c.texts)) c.texts.slice(0, 50).forEach(function (t) { const k = String(t && t.key || '').trim().slice(0, 80), n = num(t && t.months); if (k && n !== null) out.texts.push({ key: k, months: n }); });
  return out;
}

function finWrite_(ss, who, action, body) {
  if (who.role !== 'admin') return out_({ ok: false, error: 'Chỉ quản trị viên mới được sửa hai trang Xuất hàng và Thu chi' });

  if (action === 'dupOkAdd') {   // "Các khoản này đều đúng" ở Kiểm tra số liệu: lưu chung cho mọi máy
    const set = dupOkRead_();
    (Array.isArray(body.keys) ? body.keys : []).slice(0, 100).forEach(function (k) { k = String(k || '').slice(0, 200); if (k && set.indexOf(k) < 0) set.push(k); });
    let keep = set.slice(-600); while (keep.length && JSON.stringify(keep).length > 8000) keep = keep.slice(1);   // Script Properties: mỗi khoá tối đa 9 KB
    PropertiesService.getScriptProperties().setProperty('dupOk', JSON.stringify(keep));
    return out_({ ok: true, dupOk: keep });
  }

  if (action === 'tcCfgSet') {
    const cfg = tcCfgClean_(body.cfg);
    PropertiesService.getScriptProperties().setProperty('tcCfg', JSON.stringify(cfg));
    return out_({ ok: true, tcCfg: cfg });
  }

  if (action === 'labAdd' || action === 'labDel') return labWrite_(ss, who, action, body);

  if (action === 'salesSet') {
    const sheet = ss.getSheetByName(SHEET_SALES);
    if (!sheet) return out_({ ok: false, error: 'Không thấy tab "' + SHEET_SALES + '"' });
    const tz = ss.getSpreadsheetTimeZone();
    const n = Math.max(0, sheet.getLastRow() - FIRST_ROW + 1);
    const rng = n ? sheet.getRange(FIRST_ROW, 1, n, 9) : null;
    const vals = rng ? rng.getValues() : [], forms = rng ? rng.getFormulas() : [];
    const rowOf = {}; vals.forEach(function (x, i) { const k = dateKeyAny_(x[0], tz); if (k && rowOf[k] === undefined) rowOf[k] = i; });
    const num = function (x) { const v = Number(x); return isFinite(v) && v >= 0 && v <= 1e9 ? Math.round(v) : null; };
    let targets = [];
    if (body.range) {   // đặt cùng một đơn giá cho nhiều ngày
      const a = String(body.range.from || ''), b = String(body.range.to || '');
      if (!isDate_(a) || !isDate_(b) || a > b) return reject_('khoảng ngày không hợp lệ.');
      Object.keys(rowOf).forEach(function (k) { if (k >= a && k <= b) targets.push({ date: k, price: body.price, redPrice: body.redPrice }); });
      if (targets.length > 400) return reject_('khoảng ngày quá dài.');
    } else {
      targets = (body.rows || []).slice(0, 60);
    }
    // Gom mọi thay đổi rồi ghi theo từng dải ô liền nhau (1 lần ghi cho cả dải) -> nhanh hơn nhiều so với ghi từng ô
    let updated = 0; const missing = [], dirty = {};   // dirty[cột] = { chỉ số dòng: giá trị }
    const put = function (i, col, val) { (dirty[col] = dirty[col] || {})[i] = val; };
    targets.forEach(function (t) {
      const i = rowOf[String(t.date)];
      if (i === undefined) { missing.push(t.date); return; }
      const row = FIRST_ROW + i;
      if (t.clear === true) {   // nút Xóa ở sổ xuất hàng: xóa đơn giá (trắng, đỏ) và trứng vỡ của ngày; số lượng lấy từ tab trứng giữ nguyên
        put(i, 3, ''); put(i, 5, ''); put(i, 7, '');
        updated++; return;
      }
      const price = t.price === undefined || t.price === '' || t.price === null ? null : num(t.price);
      const redPrice = t.redPrice === undefined || t.redPrice === '' || t.redPrice === null ? null : num(t.redPrice);
      if (price !== null) { put(i, 3, price); if (!forms[i][3]) sheet.getRange(row, 4).setFormula('=B' + row + '*C' + row); }
      if (redPrice !== null) { put(i, 7, redPrice); if (!forms[i][7]) sheet.getRange(row, 8).setFormula('=F' + row + '*G' + row); }
      if ((price !== null || redPrice !== null) && !forms[i][8]) sheet.getRange(row, 9).setFormula('=D' + row + '+H' + row);
      if (t.broken !== undefined) { const b = num(t.broken); if (b !== null) put(i, 5, b || ''); }
      // Số lượng chỉ ghi khi ô là số nhập tay; ô đang lấy tự động từ tab trứng thì giữ nguyên công thức
      if (t.qty !== undefined && !forms[i][1]) { const q = num(t.qty); if (q !== null) put(i, 2, q); }
      if (t.red !== undefined && !forms[i][5]) { const q = num(t.red); if (q !== null) put(i, 6, q || ''); }
      updated++;
    });
    Object.keys(dirty).forEach(function (col) {
      const idx = Object.keys(dirty[col]).map(Number).sort(function (x, y) { return x - y; });
      let s0 = 0;
      for (let k = 1; k <= idx.length; k++) {
        if (k < idx.length && idx[k] === idx[k - 1] + 1) continue;
        const run = idx.slice(s0, k), rg = sheet.getRange(FIRST_ROW + run[0], Number(col), run.length, 1);
        rg.setValues(run.map(function (i) { return [dirty[col][i]]; }));
        if (col !== '5') rg.setNumberFormat('#,##0');   // dấu phân cách hàng nghìn như các ô cũ
        s0 = k;
      }
    });
    return out_({ ok: true, updated: updated, missing: missing });
  }

  if (action === 'periodSet' || action === 'periodClear') {
    const sh = ss.getSheetByName(SHEET_SALES);
    if (!sh) return out_({ ok: false, error: 'Không thấy tab "' + SHEET_SALES + '"' });
    const n = Math.max(0, sh.getLastRow() - FIRST_ROW + 1), tz = ss.getSpreadsheetTimeZone();
    const dv = n ? sh.getRange(FIRST_ROW, 1, n, 1).getValues() : [], rows = {};
    dv.forEach(function (x, i) { const k = dateKeyAny_(x[0], tz); if (k && !rows[k]) rows[k] = FIRST_ROW + i; });
    const colL = n ? sh.getRange(FIRST_ROW, 11, n, 3).getValues() : [];
    let row = Math.floor(Number(body.row));
    if (action === 'periodClear') {
      if (!(row >= FIRST_ROW) || row > sh.getLastRow()) return reject_('dòng không hợp lệ.');
      sh.getRange(row, 12, 1, 4).clearContent();
      return out_({ ok: true, row: row });
    }
    const from = String(body.from || ''), to = body.to ? String(body.to) : '';
    if (!isDate_(from) || (to && !isDate_(to))) return reject_('ngày không hợp lệ.');
    if (to && to < from) return reject_('ngày kết thúc phải sau ngày bắt đầu.');
    const today = todayVn_(), startRow = rows[from];
    if (!startRow) return reject_('không có dòng ngày ' + from.split('-').reverse().join('/') + ' trong tab XUẤT HÀNG.');
    let endRow;
    if (to) { endRow = rows[to]; if (!endRow) return reject_('không có dòng ngày ' + to.split('-').reverse().join('/') + ' trong tab XUẤT HÀNG.'); }
    else { const last = Object.keys(rows).filter(function (k) { return k <= today && k >= from; }).sort().pop(); endRow = last ? rows[last] : startRow; }
    if (!(row >= FIRST_ROW)) {   // đợt mới: dùng dòng trống đầu tiên của bảng, nếu hết thì nối thêm
      row = 0;
      for (let i = 0; i < colL.length; i++) { if (String(colL[i][1]).trim() === '' && (colL[i][2] === '' || colL[i][2] === null)) { row = FIRST_ROW + i; break; } }
      if (!row) row = sh.getLastRow() + 1;
    }
    const pd = function (iso) { return iso.slice(8) + '/' + iso.slice(5, 7); };
    // ghi gọn: ít lệnh gọi vào Sheet nhất có thể (mỗi lệnh mất vài trăm mili giây)
    const ci = row - FIRST_ROW, oldStt = ci >= 0 && ci < colL.length ? String(colL[ci][0]).trim() : '';
    let stt = oldStt; if (stt === '') { let mx = 0; colL.forEach(function (r) { const v = Number(r[0]); if (isFinite(v) && v > mx) mx = v; }); stt = mx + 1; }
    sh.getRange(row, 11, 1, 2).setValues([[stt, pd(from) + '-' + (to ? pd(to) : '')]]);
    sh.getRange(row, 13, 1, 2).setFormulas([['=sum(B' + startRow + ':B' + endRow + ')', '=sum(I' + startRow + ':I' + endRow + ')']]);
    if (body.name !== undefined) {   // cột O: tên đợt do người dùng đặt
      if (String(sh.getRange(1, 15).getValue()).trim() === '') sh.getRange(1, 15).setValue('Tên đợt');
      sh.getRange(row, 15).setValue(lit_(cleanText_(body.name, 60)));
    }
    return out_({ ok: true, row: row });
  }

  const sheet = ss.getSheetByName(SHEET_FIN);
  if (!sheet) return out_({ ok: false, error: 'Không thấy tab "' + SHEET_FIN + '"' });
  const kind = body.kind === 'thu' ? 'thu' : (body.kind === 'chi' ? 'chi' : '');
  if (!kind) return reject_('loại phải là thu hoặc chi.');
  const cols = kind === 'chi' ? { date: 1, text: 2, amount: 3, cat: 4 } : { date: 6, text: 7, amount: 8, cat: 0 };

  if (action === 'finAdd' || action === 'finEdit') {
    const date = String(body.date || '');
    const text = cleanText_(body.text, 200), cat = cleanText_(body.cat, 60), amount = Number(body.amount);
    if (!isDate_(date)) return reject_('ngày không hợp lệ.');
    if (!text) return reject_('chưa có nội dung.');
    if (!isFinite(amount) || amount <= 0 || amount > 1e12) return reject_('số tiền không hợp lệ.');
    let row;
    if (action === 'finAdd') {
      row = lastRowOf_(sheet, kind === 'chi' ? [1, 2, 3] : [6, 7, 8]) + 1;
    } else {
      row = Math.floor(Number(body.row));
      if (!(row >= FIRST_ROW) || row > sheet.getLastRow()) return reject_('dòng không hợp lệ.');
      if (sheet.getRange(row, cols.amount).getFormula()) return reject_('ô tiền của dòng này là công thức, hãy sửa trực tiếp trong Sheet.');
      const moved = finRowMoved_(sheet, row, cols, body.old, ss); if (moved) return reject_(moved);
    }
    if (action === 'finAdd' && row > FIRST_ROW) {   // dòng mới giống dòng ngay trên: phông, căn lề, định dạng số/ngày
      try {
        const w = kind === 'chi' ? 4 : 3;
        sheet.getRange(row - 1, cols.date, 1, w).copyTo(sheet.getRange(row, cols.date, 1, w), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      } catch (e) { /* không chép được định dạng thì dùng định dạng mặc định bên dưới */ }
    }
    // ghi cả dòng bằng 2 lệnh (giá trị + định dạng) thay vì 5–6 lệnh riêng lẻ: nhanh hơn rõ rệt
    const w = kind === 'chi' ? 4 : 3, rng = sheet.getRange(row, cols.date, 1, w);
    rng.setValues([kind === 'chi' ? [dateCell_(date, ss), lit_(text), Math.round(amount), lit_(cat)] : [dateCell_(date, ss), lit_(text), Math.round(amount)]]);
    rng.setNumberFormats([kind === 'chi' ? ['dd/MM/yyyy', 'General', '#,##0', 'General'] : ['dd/MM/yyyy', 'General', '#,##0']]);
    return out_({ ok: true, row: row });
  }

  if (action === 'finClear') {   // chỉ xóa nội dung ô, KHÔNG xóa hàng (các công thức góp vốn tham chiếu theo số dòng)
    const row = Math.floor(Number(body.row));
    if (!(row >= FIRST_ROW) || row > sheet.getLastRow()) return reject_('dòng không hợp lệ.');
    if (sheet.getRange(row, cols.amount).getFormula()) return reject_('ô tiền của dòng này là công thức, hãy sửa trực tiếp trong Sheet.');
    const moved = finRowMoved_(sheet, row, cols, body.old, ss); if (moved) return reject_(moved);
    const w = kind === 'chi' ? 4 : 3;
    sheet.getRange(row, cols.date, 1, w).clearContent();
    return out_({ ok: true, row: row });
  }
  return reject_('thao tác không hợp lệ.');
}

// App gửi kèm khoản cũ (ngày, nội dung, số tiền) khi sửa/xoá theo số dòng. Dòng trong Sheet đã khác (bị chèn, sắp xếp,
// người khác vừa sửa) thì từ chối để không ghi nhầm sang khoản khác. App cũ không gửi thì bỏ qua kiểm tra.
// B07: sửa / xoá một dòng BẮT BUỘC kèm nội dung cũ đầy đủ (ngày, nội dung, số tiền, và mục với khoản chi); kiểm tra dưới khoá ghi.
// Hai dòng giống hệt nhau (cùng ngày, nội dung, tiền, mục) thì sửa dòng nào cũng cho cùng một kết quả trong sổ.
function finRowMoved_(sheet, row, cols, old, ss) {
  const reload = 'App đang dùng bản cũ hoặc thiếu thông tin dòng cần sửa. Hãy tải lại app rồi mở lại khoản cần sửa.';
  if (!old || typeof old !== 'object' || old.text === undefined || old.amount === undefined || old.date === undefined || (cols.cat && old.cat === undefined)) return reload;
  const w = cols.cat ? 4 : 3, v = sheet.getRange(row, cols.date, 1, w).getValues()[0], tz = ss.getSpreadsheetTimeZone();
  const norm = function (t) { return String(t == null ? '' : t).replace(/\s+/g, ' ').trim().toLowerCase(); };
  const sameDate = (dateKeyAny_(v[0], tz) || '') === String(old.date || '') || (!old.date && !dateKeyAny_(v[0], tz));
  const sameText = norm(v[1]) === norm(old.text);
  const sameAmt = Math.round(Number(v[2]) || 0) === Math.round(Number(old.amount) || 0);
  const sameCat = !cols.cat || norm(v[3]) === norm(old.cat);
  return sameDate && sameText && sameAmt && sameCat ? '' : 'dòng này trong Sheet đã thay đổi (có thể do chèn/sắp xếp dòng hoặc người khác vừa sửa). App đã tải lại số liệu, hãy mở lại khoản cần sửa.';
}

// Kiểm tra máy chủ (Menu → Đăng nhập → "Kiểm tra máy chủ", chỉ quản trị): đo từng bước để biết chỗ nào chậm
function diag_(who) {
  if (who.role !== 'admin') return out_({ ok: false, error: 'Chỉ quản trị / quản lý mới kiểm tra được máy chủ.' });
  const t = [], mark = function (name, f) { const a = Date.now(); let v = ''; try { v = f(); } catch (e) { v = 'LỖI: ' + (e && e.message || e); } t.push({ b: name, ms: Date.now() - a, v: v }); return v; };
  mark('Bắt đầu xử lý (sau khi nạp code + kiểm tra mật khẩu)', function () { return (Date.now() - T0_) + ' ms'; });
  mark('Ghi nhật ký đăng nhập đang chờ', function () { const n = accRead_(PropertiesService.getScriptProperties()).length; accFlush_(); return n + ' dòng'; });
  const ss = mark('Mở Google Sheet', function () { return SpreadsheetApp.getActiveSpreadsheet(); });
  if (ss && ss.getSheets) {
    t[t.length - 1].v = 'OK';
    mark('Các tab (số dòng có dữ liệu / tổng số dòng)', function () { return ss.getSheets().map(function (sh) { return sh.getName() + ': ' + sh.getLastRow() + '/' + sh.getMaxRows() + ' dòng, ' + sh.getLastColumn() + ' cột'; }).join(' · '); });
    const sh = ss.getSheetByName(SHEET_NAME);
    if (sh) {
      const n = Math.max(0, sh.getLastRow() - FIRST_ROW + 1);
      mark('Đọc tab Trang trại (cột A..N, ' + n + ' dòng)', function () { return n ? sh.getRange(FIRST_ROW, 1, n, COL.by).getValues().length + ' dòng' : 'trống'; });
      mark('Dựng sổ Trang trại (không dùng bộ nhớ đệm)', function () { const r = listRaw_(ss, sh, true); return r.count + ' dòng, ' + r.keys.filter(Boolean).length + ' ngày'; });
    }
    const fs = ss.getSheetByName(SHEET_FIN);
    if (fs) mark('Đọc tab Thu chi', function () { return fs.getRange(FIRST_ROW, 1, Math.max(1, fs.getLastRow() - FIRST_ROW + 1), 12).getValues().length + ' dòng'; });
  }
  mark('Script Properties', function () { const p = PropertiesService.getScriptProperties().getProperties(), k = Object.keys(p); return k.length + ' khoá, ' + Math.round(k.reduce(function (a, x) { return a + x.length + String(p[x]).length; }, 0) / 1024) + ' KB / 500 KB'; });
  mark('Bộ nhớ đệm', function () { const c = CacheService.getScriptCache(), g = genRead_(); return 'đời: chung ' + g.gen + ' · Trang trại ' + g.genF + ' · Thu chi ' + g.genS + ' · Xét nghiệm ' + g.genL + (c.get('listBusy') ? ' · đang dựng sổ Trang trại' : '') + (cacheGet_('listLastadmin', '') ? ' · có bản Trang trại gần nhất' : ' · CHƯA có bản Trang trại nào'); });
  mark('Số lần nhập sai mật khẩu (15 phút)', function () { return String(CacheService.getScriptCache().get('fail:*') || 0); });
  return out_({ ok: true, srv: SERVER_VERSION, total: Date.now() - T0_, steps: t });
}

// Nhật ký đăng nhập ghi theo LÔ: mỗi lần đăng nhập chỉ thêm vào hàng đợi (Script Properties, khoá DocumentLock riêng
// nên không phải chờ các thao tác ghi số liệu) → đăng nhập KHÔNG phải mở Google Sheet. Đủ 15 dòng, hoặc khi quản trị mở
// Nhật ký đăng nhập / Kiểm tra máy chủ / khi máy chủ đọc Sheet để dựng sổ, thì ghi cả lô vào tab bằng MỘT lệnh.
const ACC_Q = 'accQ';
function accLock_() { try { const l = LockService.getDocumentLock && LockService.getDocumentLock(); return l && l.tryLock(3000) ? l : null; } catch (e) { return null; } }
function accRead_(p) { try { const q = JSON.parse(p.getProperty(ACC_Q) || '[]'); return Array.isArray(q) ? q : []; } catch (e) { return []; } }
function accWrite_(rows) {
  if (!rows || !rows.length) return;
  const sh = accessSheet_(SpreadsheetApp.getActiveSpreadsheet());
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 6).setValues(rows);
  if (sh.getLastRow() > 3000) sh.deleteRows(2, 1000);   // giữ tối đa ~2000 dòng gần nhất
}
function accQueue_(row) {
  const lk = accLock_(); if (!lk) return false;
  try {
    const p = PropertiesService.getScriptProperties(), q = accRead_(p); q.push(row);
    if (q.length >= 15 || JSON.stringify(q).length > 7000) { try { accWrite_(q); p.deleteProperty(ACC_Q); return true; } catch (e) { /* ghi lô lỗi: giữ lại trong hàng đợi */ } }
    p.setProperty(ACC_Q, JSON.stringify(q.slice(-60)));
    return true;
  } catch (e) { return false; } finally { lk.releaseLock(); }
}
function accFlush_() {
  const lk = accLock_(); if (!lk) return;
  try { const p = PropertiesService.getScriptProperties(), q = accRead_(p); if (q.length) { accWrite_(q); p.deleteProperty(ACC_Q); } } catch (e) { /* lần sau ghi */ } finally { lk.releaseLock(); }
}

// ===== Nhật ký đăng nhập (chỉ quản trị xem được trong app; nằm ở tab "NHẬT KÝ ĐĂNG NHẬP") =====
const ACCESS_SHEET = 'NHẬT KÝ ĐĂNG NHẬP';
const ROLE_VN = { admin: 'Quản trị', viewer: 'Chỉ xem', entry: 'Nhập liệu' };
function accessSheet_(ss) {
  let sh = ss.getSheetByName(ACCESS_SHEET);
  if (!sh) {
    sh = ss.insertSheet(ACCESS_SHEET);
    sh.getRange(1, 1, 2000, 1).setNumberFormat('@');   // cột thời gian giữ nguyên dạng chữ, không bị Sheet đổi theo múi giờ/ngôn ngữ
    sh.getRange(1, 1, 1, 6).setValues([['Thời gian', 'Tên', 'Vai trò', 'Hoạt động', 'Thiết bị', 'Mã thiết bị']]).setFontWeight('bold');
    sh.setFrozenRows(1); sh.setColumnWidth(1, 150);
  }
  return sh;
}
// kind: 'Đăng nhập' | 'Đăng nhập sai mã' | 'Truy cập'. throttleSec > 0: mỗi thiết bị chỉ ghi 1 lần trong khoảng đó (tránh ghi mỗi lần app tự làm mới)
function logAccess_(who, kind, body, throttleSec) {
  try {
    const dev = lit_(cleanText_(body && body.dev, 60)), did = lit_(cleanText_(body && body.did, 16));
    if (throttleSec) {
      try {
        const c = CacheService.getScriptCache(), k = 'acc:' + (who ? who.name : '?') + ':' + did + ':' + kind;
        if (c.get(k)) return;
        c.put(k, '1', throttleSec);
      } catch (e) { /* không dùng được bộ nhớ đệm thì cứ ghi */ }
    }
    const row = [Utilities.formatDate(new Date(), TZ_VN, 'dd/MM/yyyy HH:mm:ss'), who ? lit_(who.name) : '(không rõ)', who ? (who.mgr ? 'Quản lý' : (ROLE_VN[who.role] || '')) : '', kind, dev, did];
    if (!accQueue_(row)) accWrite_([row]);   // không xếp hàng được thì ghi thẳng như trước
    if (kind === 'Đăng nhập' && who) { try { CacheService.getScriptCache().put('acc:' + who.name + ':' + did + ':Truy cập', '1', 1800); } catch (e) { /* bỏ qua */ } }   // vừa đăng nhập thì chưa ghi thêm 'Truy cập'
  } catch (e) { /* ghi nhật ký lỗi thì bỏ qua, không được làm hỏng đăng nhập */ }
}

// Chống dò mật khẩu (B08):
// - mỗi máy (mã máy did) nhập sai 8 lần / 15 phút → khoá máy đó 15 phút;
// - TOÀN HỆ THỐNG sai ≥ 20 lần / 15 phút → chỉ các máy ĐÃ TỪNG đăng nhập đúng (danh sách okDids) mới được thử mật khẩu,
//   máy lạ / đổi mã máy liên tục bị chặn 15 phút → không né được giới hạn bằng cách đổi did, mà chủ trại vẫn vào được bằng máy quen;
// - từ lần sai thứ 10 trên toàn hệ thống, mỗi lần sai chờ thêm 1,5 giây (làm chậm dò hàng loạt).
const FAIL_MAX = 8, FAIL_SEC = 900, FAIL_G_SLOW = 10, FAIL_G_LOCK = 20, OK_DIDS = 'okDids';
function didOf_(body) { return cleanText_(body && body.did, 16); }
function failKey_(body) { return 'fail:' + didOf_(body); }
function failCount_(body) { try { return Number(CacheService.getScriptCache().get(failKey_(body))) || 0; } catch (e) { return 0; } }
function failGlobal_() { try { return Number(CacheService.getScriptCache().get('fail:*')) || 0; } catch (e) { return 0; } }
function okDids_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(OK_DIDS) || '[]'); } catch (e) { return []; } }
function knownDid_(body) { const d = didOf_(body); return !!d && d !== 'khong-luu' && okDids_().indexOf(d) >= 0; }
function okDidAdd_(body) {
  const d = didOf_(body); if (!d || d === 'khong-luu') return;
  try { const l = okDids_(); if (l.indexOf(d) >= 0) return; l.push(d); PropertiesService.getScriptProperties().setProperty(OK_DIDS, JSON.stringify(l.slice(-200))); } catch (e) { /* bỏ qua */ }
}
function failAdd_(body) {
  try {
    const c = CacheService.getScriptCache(), k = failKey_(body); c.put(k, String((Number(c.get(k)) || 0) + 1), FAIL_SEC);
    const g = (Number(c.get('fail:*')) || 0) + 1; c.put('fail:*', String(g), FAIL_SEC);
    if (g >= FAIL_G_SLOW) Utilities.sleep(1500);
  } catch (e) { /* không có bộ nhớ đệm thì bỏ qua */ }
}
// Chống ghi trùng (A03 + B06): app gửi mã thao tác (opId) riêng cho mỗi ý định ghi. Máy chủ lưu BỀN VỮNG (tab "NHẬT KÝ GHI",
// kèm bộ đệm 6 giờ cho nhanh): mã, người, thao tác, mã băm nội dung, kết quả. Gửi lại cùng mã + cùng người + cùng nội dung
// → trả kết quả cũ, không ghi lần nữa (kể cả khi bộ đệm đã mất, hết giờ sau khi đã ghi, tải lại trang).
// Cùng mã mà khác người / thao tác / nội dung → từ chối (conflict), không ghi.
let lastOut_ = null;
const OPLOG_SHEET = 'NHẬT KÝ GHI', OPLOG_KEEP = 6000;
function opHash_(action, body) {
  const skip = { token: 1, opId: 1, dev: 1, did: 1, fresh: 1 };
  const norm = function (v) {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') { const o = {}; Object.keys(v).sort().forEach(function (k) { o[k] = norm(v[k]); }); return o; }
    return v;
  };
  const o = {}; Object.keys(body || {}).sort().forEach(function (k) { if (!skip[k]) o[k] = norm(body[k]); });
  o.action = action;
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(o), Utilities.Charset.UTF_8));
}
function opSheet_(ss, make) {
  let sh = ss.getSheetByName(OPLOG_SHEET);
  if (!sh && make) {
    sh = ss.insertSheet(OPLOG_SHEET);
    sh.getRange(1, 1, 1, 6).setValues([['Thời gian', 'Mã thao tác', 'Mã người', 'Thao tác', 'Mã nội dung', 'Kết quả (JSON)']]);
    try { sh.getRange(1, 1, 1, 6).setFontWeight('bold'); sh.setFrozenRows(1); sh.hideSheet(); } catch (e) { /* bỏ qua */ }
  }
  return sh;
}
function opGet_(id) {
  if (!id) return null;
  try { const v = CacheService.getScriptCache().get('op2:' + id); if (v) return JSON.parse(v); } catch (e) { /* đọc tiếp trong tab */ }
  try {
    const sh = opSheet_(SpreadsheetApp.getActiveSpreadsheet(), false); if (!sh) return null;
    const last = sh.getLastRow(); if (last < 2) return null;
    const pick = function (x) { return { u: String(x[2]), a: String(x[3]), h: String(x[4]), out: JSON.parse(String(x[5]) || '{}') }; };
    const col = sh.getRange(2, 2, last - 1, 1);
    if (typeof col.createTextFinder === 'function') {   // Google Sheet: tìm nhanh, không đọc cả tab
      const c = col.createTextFinder(id).matchEntireCell(true).findNext();
      return c ? pick(sh.getRange(c.getRow(), 1, 1, 6).getValues()[0]) : null;
    }
    const v = sh.getRange(2, 1, last - 1, 6).getValues();
    for (let i = v.length - 1; i >= 0; i--) if (String(v[i][1]) === id) return pick(v[i]);
  } catch (e) { /* bỏ qua */ }
  return null;
}
function opPut_(id, rec) {
  if (!id || !rec || !rec.out || !rec.out.ok) return;   // chỉ lưu thao tác ĐÃ GHI thành công (bị từ chối thì gửi lại được kiểm tra lại từ đầu)
  const t = JSON.stringify(rec);
  try { if (t.length < 90000) CacheService.getScriptCache().put('op2:' + id, t, 21600); } catch (e) { /* bỏ qua */ }
  try {
    const sh = opSheet_(SpreadsheetApp.getActiveSpreadsheet(), true), outT = JSON.stringify(rec.out);
    sh.getRange(sh.getLastRow() + 1, 1, 1, 6).setValues([[Utilities.formatDate(new Date(), TZ_VN, 'dd/MM/yyyy HH:mm:ss'), id, rec.u, rec.a, rec.h, outT.length < 45000 ? outT : JSON.stringify({ ok: true, big: 1 })]]);
    if (sh.getLastRow() > OPLOG_KEEP + 1000) sh.deleteRows(2, 1000);
  } catch (e) { /* ghi nhật ký lỗi: vẫn còn bộ đệm 6 giờ */ }
}
// Tài khoản còn mật khẩu tạm ("admin" lần đầu, hoặc mật khẩu tạm của datLaiMatKhau): chỉ được đăng nhập và đổi mật khẩu
const DEF_ALLOWED = { login: 1, ping: 1, passChange: 1, subs: 1, logout: 1, logoutOthers: 1 };

let T0_ = 0;
function handle_(token, body) {
  T0_ = Date.now();
  if (failCount_(body) >= FAIL_MAX) return out_({ ok: false, error: 'Máy này nhập sai mật khẩu quá nhiều lần. Hãy thử lại sau 15 phút.' });
  if (failGlobal_() >= FAIL_G_LOCK && !knownDid_(body)) return out_({ ok: false, error: 'Hệ thống đang tạm chặn đăng nhập từ máy mới 15 phút vì có nhiều lần nhập sai mật khẩu. Máy đã từng đăng nhập vẫn vào được bình thường.' });
  const who = roleOf_(token), isSess = String(token || '').indexOf(SESS_PREFIX) === 0;
  if (!who && isSess) return out_({ ok: false, auth: 1, error: 'Sai mã bảo mật: phiên đăng nhập đã hết hạn hoặc đã bị đăng xuất. Hãy đăng nhập lại.' });   // không tính là nhập sai mật khẩu
  if (who && body && body.action === 'login') { try { CacheService.getScriptCache().remove(failKey_(body)); } catch (e) { /* bỏ qua */ } okDidAdd_(body); }
  if (who && (body.action === 'logout' || body.action === 'logoutOthers')) {
    const lk = LockService.getScriptLock(); try { lk.waitLock(10000); } catch (e) { return out_({ ok: false, error: 'Hệ thống đang bận, hãy thử lại.' }); }
    try {
      if (body.action === 'logout') { if (who.sess) { PropertiesService.getScriptProperties().deleteProperty(who.sess); try { CacheService.getScriptCache().remove(who.sess); } catch (e) { /* bỏ qua */ } } return out_({ ok: true }); }
      return out_({ ok: true, n: sessPurge_(who.id, who.sess || '') });
    } finally { lk.releaseLock(); }
  }
  if (!who) { failAdd_(body); if (body && body.action === 'login') logAccess_(null, 'Đăng nhập sai mã', body, 300); return out_({ ok: false, error: 'Sai mã bảo mật' }); }

  const action = body.action || 'sync';
  if (who.def && !DEF_ALLOWED[action]) return out_({ ok: false, error: 'Tài khoản đang dùng mật khẩu tạm (mặc định). Hãy đổi mật khẩu trước khi dùng app (Menu → Đăng nhập → Đổi mật khẩu).', mustChange: true });
  if (action === 'usersList' || action === 'userSave' || action === 'userDel' || action === 'passChange') {
    const lk = LockService.getScriptLock();
    if (action !== 'usersList') { try { lk.waitLock(20000); } catch (e) { return out_({ ok: false, error: 'Hệ thống đang bận, hãy thử lại.' }); } }
    try { usersMemo_ = null; return usersAct_(who, action, body); } finally { if (action !== 'usersList') lk.releaseLock(); }
  }
  const finAct = Object.prototype.hasOwnProperty.call(FIN_ACTIONS, action);
  if (finAct && who.role === 'entry') return out_({ ok: false, error: 'Tài khoản nhập liệu không được xem trang này' });
  const writes = action === 'sync' || action === 'setConfig' || action === 'approve' || action === 'rejectSub' || (finAct && FIN_ACTIONS[action] === 1);
  if ((action === 'setConfig' || action === 'approve' || action === 'rejectSub') && who.role !== 'admin') return out_({ ok: false, error: 'Bạn không có quyền thực hiện thao tác này' });
  if (action === 'sync' && who.role === 'viewer') return out_({ ok: false, error: 'Bạn chỉ có quyền xem, không được sửa hoặc xóa số liệu' });
  if (action === 'accessLog') {   // chỉ quản trị viên
    if (who.role !== 'admin' || who.mgr) return out_({ ok: false, error: 'Chỉ quản trị viên mới xem được nhật ký đăng nhập.' });
    accFlush_();
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ACCESS_SHEET), last = sh ? sh.getLastRow() : 0;
    if (last < 2) return out_({ ok: true, rows: [] });
    const take = Math.min(last - 1, 500), vals = sh.getRange(last - take + 1, 1, take, 5).getDisplayValues().reverse();
    return out_({ ok: true, rows: vals.map(function (r) { return { t: r[0], name: r[1], role: r[2], kind: r[3], dev: r[4] }; }) });
  }
  if (action === 'login') logAccess_(who, 'Đăng nhập', body, 0);
  else if (action === 'list' || action === 'finList') logAccess_(who, 'Truy cập', body, 1800);
  const lock = LockService.getScriptLock();
  if (writes) { try { lock.waitLock(25000); } catch (err) { return out_({ ok: false, error: 'Hệ thống đang bận (có người khác đang ghi). Hãy thử lại sau vài giây.' }); } }
  const opId = writes && typeof body.opId === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(body.opId) ? body.opId : '';
  const opH = opId ? opHash_(action, body) : '', opU = String(who.id || who.name || '');
  if (opId) {
    const done = opGet_(opId);
    if (done) {
      lock.releaseLock();
      if (done.u !== opU || done.a !== action || done.h !== opH) return out_({ ok: false, conflict: 1, error: 'Mã thao tác này đã dùng cho một thao tác khác nên KHÔNG ghi. Hãy tải lại app rồi làm lại.' });
      const o = done.out || { ok: true }; o.dup = 1; return out_(o);
    }
  }
  lastOut_ = null;
  try {
    if (finAct) {
      const ss0 = SpreadsheetApp.getActiveSpreadsheet();
      return action === 'finList' ? finList_(ss0, who, body.fresh === true) : action === 'labList' ? labList_(ss0, who, body.fresh === true) : action === 'labFile' ? labFile_(ss0, body) : finWrite_(ss0, who, action, body);
    }
    // ---- Đường nhanh (không mở Google Sheet nên rất nhanh) ----
    if (action === 'subs') {
      // Chỉ trả "số phiên bản" của hàng chờ duyệt để máy khách biết có thay đổi hay chưa
      // kèm "đời" dữ liệu (gen): máy khách thấy gen đổi mới tải lại Trang trại / Xuất hàng / Thu chi → không phải tải lại liên tục
      const gm = genRead_(), gF = gm.gen + '.' + gm.genF;
      return out_({ ok: true, ver: PropertiesService.getScriptProperties().getProperty('subsVer') || '0', role: who.role, gen: cacheGen_(), gl: gF, gs: gF + '.' + gm.genS, gb: gm.gen + '.' + gm.genL });
    }
    if (action === 'sync' && who.role === 'entry') {
      // Người nhập liệu: chỉ đưa vào hàng chờ duyệt. Dòng trong Sheet và số gà chết được kiểm tra lại khi quản trị viên duyệt.
      if ((body.deletes || []).length) return reject_('tài khoản nhập liệu không được xóa số liệu.');
      const list = body.rows || [];
      if (!list.length) return out_({ ok: true, updated: 0, missing: [] });
      if (list.length > 31) return reject_('gửi quá nhiều ngày cùng lúc.');
      const p = PropertiesService.getScriptProperties(), today = todayVn_(), subs = loadSubs_(p), accept = [], locked = loadLocked_(p);
      for (let i = 0; i < list.length; i++) {
        const r = list[i], d = String(r.date || '');
        if (!isDate_(d)) return reject_('ngày không hợp lệ.');
        if (d > today) return reject_('không được nhập số liệu của ngày chưa tới (' + d.split('-').reverse().join('/') + ').');
        if (locked.indexOf(d) >= 0) return reject_('ngày ' + d.split('-').reverse().join('/') + ' đã được quản trị viên duyệt và ghi vào sổ, tài khoản nhập liệu không được sửa. Cần sửa hãy nhờ quản trị viên.');
        if (subs[d] && subs[d].by !== who.name) return reject_('ngày ' + d.split('-').reverse().join('/') + ' đã có số liệu do ' + subs[d].by + ' gửi, đang chờ quản trị viên duyệt.');
        const v = [r.whiteEggs, r.redEggs, r.brokenEggs, r.deaths].map(Number);
        if (v.some(function (x) { return !isFinite(x) || x < 0 || x > 1000000; })) return reject_('số liệu không hợp lệ.');
        accept.push(r);
      }
      accept.forEach(function (r) {
        subs[r.date] = { by: who.name, at: new Date().toISOString(), deaths: Math.floor(Number(r.deaths)), whiteEggs: Math.floor(Number(r.whiteEggs)), redEggs: Math.floor(Number(r.redEggs)), brokenEggs: Math.floor(Number(r.brokenEggs)), notes: String(r.notes || '').slice(0, 240) };
      });
      if (accept.length) saveSubs_(p, subs);
      return out_({ ok: true, updated: accept.length, missing: [] });
    }

    // 'list' của quản trị / chỉ xem: dùng nguyên kết quả đã tính (theo đời dữ liệu) → không phải mở Google Sheet
    if (action === 'list' && who.role !== 'entry' && body.fresh !== true) {
      const g0 = cacheGen_('F'), hit = cacheGet_('listOut' + who.role, g0);
      if (hit) { hit.name = who.name; hit.today = todayVn_(); hit.serverTime = new Date().toISOString(); hit.srv = SERVER_VERSION; hit.gen = g0; hit.ms = Date.now() - T0_; return out_(hit); }
    }
    if (action === 'login' && !who.sess) {   // đăng nhập bằng mật khẩu → cấp mã phiên (app lưu mã phiên, không lưu mật khẩu)
      const u = usersLoad_().find(function (x) { return x.id === who.id; });
      return out_({ ok: true, sheet: SHEET_NAME, role: who.role, mgr: !!who.mgr, name: who.name, def: !!who.def, today: todayVn_(), srv: SERVER_VERSION, sess: u ? sessNew_(u, body) : '' });
    }
    if (action === 'ping' || action === 'login') return out_({ ok: true, sheet: SHEET_NAME, role: who.role, mgr: !!who.mgr, name: who.name, def: !!who.def, today: todayVn_(), srv: SERVER_VERSION });   // không mở Google Sheet → đăng nhập nhanh
    if (action === 'diag') return diag_(who);
    let listBusy = false;
    if (action === 'list' && who.role !== 'entry' && body.fresh !== true) {
      // Đang có máy khác dựng sổ Trang trại (đọc Sheet): trả ngay bản gần nhất thay vì cùng đọc Sheet → không dồn hàng làm Google chậm
      try {
        const c = CacheService.getScriptCache();
        if (c.get('listBusy')) {
          const last = cacheGet_('listLast' + who.role, '');
          if (last) { last.name = who.name; last.today = todayVn_(); last.srv = SERVER_VERSION; last.stale = 1; last.ms = Date.now() - T0_; return out_(last); }
        } else { c.put('listBusy', '1', 90); listBusy = true; }
      } catch (e) { /* không có bộ nhớ đệm: cứ đọc Sheet */ }
    }
    const listGen = action === 'list' ? cacheGen_('F') : '';
    if (action === 'list') accFlush_();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) return out_({ ok: false, error: 'Không thấy tab "' + SHEET_NAME + '" trong file' });
    const props = PropertiesService.getScriptProperties();

    if (action === 'ping' || action === 'login') return out_({ ok: true, sheet: SHEET_NAME, role: who.role, mgr: !!who.mgr, name: who.name, def: !!who.def, today: todayVn_(), srv: SERVER_VERSION });

    if (action === 'setConfig') {
      props.setProperty('initialFlock', String(num_(body.initialFlock)));
      if (body.alerts && typeof body.alerts === 'object') {
        const a = body.alerts, clean = {};
        ['deathDay', 'death7', 'rateMin', 'rateDrop', 'brokenDay', 'brokenHigh', 'broken7'].forEach(function (k) {
          const n = Number(a[k]);
          if (isFinite(n) && n >= 0 && n <= 100) clean[k] = n;
        });
        props.setProperty('alerts', JSON.stringify(clean));
      }
      return out_({ ok: true });
    }

    const dates = action === 'list' ? listRaw_(ss, sheet, body.fresh === true) : readDates_(ss, sheet);

    // Đọc toàn bộ số liệu để các máy làm mới cho nhau
    if (action === 'list') {
      const block = dates.block || [];
      const records = [];
      const today = todayVn_(), from = addDays_(today, -6);
      block.forEach(function (r, i) {
        const key = dates.keys[i];
        const white = r[COL.white - COL.deaths];
        if (!key || white === '' || white === null || !isFinite(Number(white))) return;   // chưa nhập số liệu ngày này
        if (who.role === 'entry') {
          // Người nhập liệu chỉ thấy số liệu do chính mình nhập trong 7 ngày gần đây (tính cả hôm nay)
          if (String(r[COL.by - COL.deaths] || '') !== who.name || key < from || key > today) return;
        }
        records.push({
          date: key,
          deaths: num_(r[0]),
          whiteEggs: num_(white),
          redEggs: num_(r[COL.red - COL.deaths]),
          brokenEggs: num_(r[COL.broken - COL.deaths]),
          huyEggs: num_(r[COL.huy - COL.deaths]),
          notes: String(r[COL.notes - COL.deaths] || '')
        });
      });
      const lockedNow = lockedFrom_(dates, block);
      const lockedJson = JSON.stringify(lockedNow);
      if (props.getProperty('lockedDates') !== lockedJson) props.setProperty('lockedDates', lockedJson);
      const subsAll = loadSubs_(props), subs = [];
      Object.keys(subsAll).sort().forEach(function (d) {
        const s = subsAll[d];
        if (who.role === 'viewer') return;
        if (who.role === 'entry' && s.by !== who.name) return;
        const idx = dates.keys.indexOf(d), cur = idx >= 0 ? block[idx] : null;
        const had = cur && cur[COL.white - COL.deaths] !== '' && cur[COL.white - COL.deaths] !== null;
        subs.push({ had: !!had, old: had ? { whiteEggs: num_(cur[COL.white - COL.deaths]), redEggs: num_(cur[COL.red - COL.deaths]), brokenEggs: num_(cur[COL.broken - COL.deaths]), deaths: num_(cur[0]) } : null, date: d, by: s.by, at: s.at, deaths: num_(s.deaths), whiteEggs: num_(s.whiteEggs), redEggs: num_(s.redEggs), brokenEggs: num_(s.brokenEggs), notes: String(s.notes || '') });
      });
      if (who.role === 'entry') return out_({ ok: true, role: who.role, name: who.name, today: today, records: records, locked: lockedNow, submissions: subs, subsVer: props.getProperty('subsVer') || '0', serverTime: new Date().toISOString(), srv: SERVER_VERSION });
      const flock = props.getProperty('initialFlock');
      let alerts = null;
      try { alerts = JSON.parse(props.getProperty('alerts') || 'null'); } catch (err) { alerts = null; }
      const lo = { ok: true, role: who.role, name: who.name, today: today, records: records, submissions: subs, subsVer: props.getProperty('subsVer') || '0', initialFlock: flock === null ? DEFAULT_FLOCK : Number(flock), alerts: alerts, serverTime: new Date().toISOString(), srv: SERVER_VERSION, gen: listGen };
      lo.ms = Date.now() - T0_;
      cachePut_('listOut' + who.role, listGen, lo);
      cachePut_('listLast' + who.role, '', lo, 21600);   // bản gần nhất (6 giờ) để trả ngay khi máy chủ đang bận
      if (listBusy) { try { CacheService.getScriptCache().remove('listBusy'); } catch (e) { /* tự hết sau 90 giây */ } }
      return out_(lo);
    }

    // Quản trị viên duyệt / từ chối số liệu do nhập liệu gửi
    if (action === 'approve' || action === 'rejectSub') {
      const date = String(body.date || ''), subs = loadSubs_(props), s = subs[date];
      if (!s) return out_({ ok: false, error: 'Không còn số liệu chờ duyệt của ngày này (có thể đã được xử lý).' });
      if (action === 'approve') {
        const row = dates.rowOf[date];
        if (!row) return out_({ ok: false, error: 'Sheet chưa có dòng cho ngày ' + date.split('-').reverse().join('/') + '. Hãy thêm ngày vào cột A rồi duyệt lại.' });
        const err = checkEntry_(sheet, row, s);
        if (err) return out_({ ok: false, error: 'Không duyệt được: ' + err });
        writeEntryRow_(sheet, row, s, s.by);
        const lk = loadLocked_(props); if (lk.indexOf(date) < 0) { lk.push(date); props.setProperty('lockedDates', JSON.stringify(lk)); }
      }
      delete subs[date]; saveSubs_(props, subs);
      return out_({ ok: true });
    }

    // Ghi số liệu: chỉ ghi những dòng thật sự thay đổi
    const missing = [];
    let updated = 0;
    const rows = body.rows || [];
    if (rows.length && !String(sheet.getRange(2, COL.notes).getValue() || '').trim()) {
      sheet.getRange(2, COL.notes).setValue('Ghi chú');
    }
    if (rows.length && !String(sheet.getRange(2, COL.by).getValue() || '').trim()) {
      sheet.getRange(2, COL.by).setValue('Người nhập');
    }
    const current = dates.count ? sheet.getRange(FIRST_ROW, COL.deaths, dates.count, COL.by - COL.deaths + 1).getValues() : [];

    rows.forEach(function (r) {
      const row = dates.rowOf[r.date];
      if (!row) { missing.push(r.date); return; }
      const cur = current[row - FIRST_ROW];
      const red = num_(r.redEggs), broken = num_(r.brokenEggs), huy = num_(r.huyEggs);
      const next = [num_(r.deaths), num_(r.whiteEggs), red || '', broken || '', huy || ''];
      const note = String(r.notes || '');
      const same = next.every(function (v, k) { return cur[k] === v; });   // so sánh cả kiểu: ô số lưu dạng chữ sẽ được ghi đè thành số
      if (!same) sheet.getRange(row, COL.deaths, 1, 5).setValues([next]);
      if (String(cur[COL.notes - COL.deaths] || '') !== note) sheet.getRange(row, COL.notes).setValue(lit_(note));
      // Ghi tên người nhập khi dòng chưa có (sửa lại số liệu của người khác không đổi tên người nhập)
      if (!String(cur[COL.by - COL.deaths] || '').trim() && next[1] !== '') sheet.getRange(row, COL.by).setValue(lit_(who.name));
      if (!same || String(cur[COL.notes - COL.deaths] || '') !== note) updated++;
    });

    (body.deletes || []).forEach(function (d) {
      const row = dates.rowOf[d];
      if (!row) return;
      sheet.getRange(row, COL.deaths, 1, 5).setValues([[0, '', '', '', '']]);
      sheet.getRange(row, COL.notes).setValue('');
      sheet.getRange(row, COL.by).setValue('');
      updated++;
    });

    SpreadsheetApp.flush();
    if (rows.length || (body.deletes || []).length) props.deleteProperty('lockedDates');   // quản trị viên vừa ghi/xóa: tính lại danh sách ngày đã khóa ở lần sau
    const result = { ok: true, updated: updated, missing: missing };
    if (missing.length && !updated) {
      result.debug = {
        dongDauTien: FIRST_ROW,
        soDongNgay: Object.keys(dates.rowOf).length,
        o_A_dau: dates.values.slice(0, 2).map(function (r, i) { return { kieu: Object.prototype.toString.call(r[0]), hienThi: dates.displays[i][0] }; }),
        muiGio: dates.tz
      };
    }
    return out_(result);
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  } finally {
    if (writes) {
      if (opId) opPut_(opId, { u: opU, a: action, h: opH, out: lastOut_ });
      // chỉ đổi đời nhóm dữ liệu vừa ghi (ghi sổ Trang trại cũng làm đổi Xuất hàng vì số trứng lấy từ đó – đã ghép trong cacheGen_('S'))
      bumpGen_(action === 'labAdd' || action === 'labDel' ? ['L'] : finAct ? ['S'] : ['F']);
      lock.releaseLock();
    }
  }
}


/**
 * CHẠY MỘT LẦN trong trình soạn Apps Script (chọn hàm nhapSoLieuThieu rồi bấm Chạy):
 * điền số liệu 15–22/10/2026 còn thiếu trong tab và đổi ô trứng nguyên đang bị lưu dạng chữ thành số.
 * Chỉ ghi vào ô còn trống, không đè lên số bạn đã nhập.
 */
function nhapSoLieuThieu() {
  // ngày, chết, trứng nguyên, đỏ, vỡ
  const data = [
    ['2026-10-15', 4, 36390, 416, 60], ['2026-10-16', 5, 36420, 416, 60], ['2026-10-17', 4, 36300, 416, 90],
    ['2026-10-18', 2, 36300, 416, 80], ['2026-10-19', 3, 36150, 416, 90], ['2026-10-20', 3, 36150, 416, 75],
    ['2026-10-21', 5, 36000, 405, 220], ['2026-10-22', 1, 36000, 410, 120]
  ];
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  const dates = readDates_(ss, sheet);
  let n = 0;
  data.forEach(function (d) {
    const row = dates.rowOf[d[0]];
    if (!row) return;
    const cur = sheet.getRange(row, COL.deaths, 1, 5).getValues()[0];
    const fText = typeof cur[1] === 'string' && cur[1].trim() !== '';
    const fEmpty = cur[1] === '' || cur[1] === null;
    if (fEmpty || fText) {
      sheet.getRange(row, COL.deaths, 1, 5).setValues([[d[1], d[2], d[3], d[4], cur[4]]]);
      n++;
    }
  });
  Logger.log('Đã điền ' + n + ' ngày.');
}


/* ================= TỰ NẠP BẢN MỚI TỪ GITHUB ================= */
const GH_URL = APP_URL + 'Code.gs';   // Code.gs trên GitHub Pages
const GH_GIAY = 300;                  // 5 phút kiểm tra GitHub một lần
const GH_KHOA = 'ghCode';             // khoá đệm + bản tốt gần nhất (Script Properties)
let GH_MOD_ = undefined;              // undefined: chưa xét; null: dùng chính file này; object: bản từ GitHub

function ghTai_() {   // tải Code.gs từ GitHub; chỉ nhận code có handle_ và SERVER_VERSION
  try {
    const r = UrlFetchApp.fetch(GH_URL + '?t=' + Math.floor(Date.now() / 60000), { muteHttpExceptions: true, followRedirects: true });
    if (r.getResponseCode() !== 200) return null;
    const code = r.getContentText('UTF-8');
    return /function\s+handle_\s*\(/.test(code) && /SERVER_VERSION\s*=/.test(code) ? code : null;
  } catch (e) { return null; }
}
function ghVer_(code) { const m = String(code || '').match(/SERVER_VERSION\s*=\s*'([^']*)'/); return m ? m[1] : ''; }
function ghBien_(code) {   // biên dịch thành module riêng: tên hàm bên trong không đụng file đang chạy
  return new Function(code + '\n;return { doGetTrong_: doGetTrong_, doPostTrong_: doPostTrong_, bumpGen_: bumpGen_, capQuyenDrive: capQuyenDrive, SERVER_VERSION: SERVER_VERSION };')();
}
function ghCacheGet_() {
  try { const c = CacheService.getScriptCache(), n = Number(c.get(GH_KHOA + '#n')); if (!n) return null; const keys = []; for (let i = 0; i < n; i++) keys.push(GH_KHOA + '#' + i); const m = c.getAll(keys); let s = ''; for (let i = 0; i < n; i++) { if (m[keys[i]] == null) return null; s += m[keys[i]]; } return s; } catch (e) { return null; }
}
function ghCachePut_(code) {   // code rỗng = "GitHub trùng bản này" (khỏi tải lại trong 5 phút)
  try { const put = {}, size = 30000; let n = 0; for (let i = 0; i < code.length; i += size) put[GH_KHOA + '#' + (n++)] = code.slice(i, i + size); put[GH_KHOA + '#n'] = String(n || -1); CacheService.getScriptCache().putAll(put, GH_GIAY); } catch (e) { /* bỏ qua */ }
}
function ghCat_(code) {   // bản tốt gần nhất: mỗi phần ≤ 2.500 ký tự (dưới giới hạn 9 KB/khoá)
  const p = PropertiesService.getScriptProperties(), old = Number(p.getProperty(GH_KHOA + '#n')) || 0, put = {}, size = 2500;
  let n = 0; for (let i = 0; i < code.length; i += size) put[GH_KHOA + '#' + (n++)] = code.slice(i, i + size);
  put[GH_KHOA + '#n'] = String(n); p.setProperties(put, false);
  for (let i = n; i < old; i++) p.deleteProperty(GH_KHOA + '#' + i);
}
function ghDocCat_() {
  const p = PropertiesService.getScriptProperties(), n = Number(p.getProperty(GH_KHOA + '#n')) || 0;
  let s = ''; for (let i = 0; i < n; i++) s += p.getProperty(GH_KHOA + '#' + i) || '';
  return n ? s : null;
}
// Trả về module bản GitHub nếu khác bản đang dán, hoặc null để chạy chính file này.
function ghMod_(epTai) {
  if (GH_MOD_ !== undefined && !epTai) return GH_MOD_;
  let code = null;
  if (!epTai) {
    try { if (CacheService.getScriptCache().get(GH_KHOA + '#n') === '-1') return (GH_MOD_ = null); } catch (e) { /* bỏ qua */ }
    code = ghCacheGet_();
  }
  if (!code) {
    const moi = ghTai_();
    if (moi && ghVer_(moi) === SERVER_VERSION) { ghCachePut_(''); return (GH_MOD_ = null); }   // GitHub = bản đang dán
    if (moi) { try { const m = ghBien_(moi); ghCachePut_(moi); if (moi !== ghDocCat_()) ghCat_(moi); return (GH_MOD_ = m); } catch (e) { /* bản GitHub lỗi */ } }
    code = ghDocCat_();   // GitHub lỗi: dùng bản tốt gần nhất (nếu khác bản đang dán)
    if (!code || ghVer_(code) === SERVER_VERSION) { ghCachePut_(''); return (GH_MOD_ = null); }
    ghCachePut_(code);
  }
  try { return (GH_MOD_ = ghBien_(code)); } catch (e) { return (GH_MOD_ = null); }
}
function doGet(e) { let m = null; try { m = ghMod_(); } catch (err) { m = null; } return m ? m.doGetTrong_(e) : doGetTrong_(e); }
function doPost(e) { let m = null; try { m = ghMod_(); } catch (err) { m = null; } return m ? m.doPostTrong_(e) : doPostTrong_(e); }

// Chạy MỘT LẦN (và khi bản mới cần thêm quyền): cấp quyền Sheet, Drive, tải từ GitHub.
function capQuyen() {
  if (ScriptApp.requireAllScopes) ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  SpreadsheetApp.getActiveSpreadsheet(); UrlFetchApp.getRequest(GH_URL);
  let drive = ''; try { drive = 'OK – thư mục ' + labFolder_().getName(); } catch (e) { drive = 'CHƯA ĐƯỢC – ' + e.message; }
  const m = ghMod_(true);
  Logger.log('Đã cấp quyền. Lưu phiếu xét nghiệm (Drive): ' + drive);
  Logger.log('Bản đang dán: ' + SERVER_VERSION + ' · đang chạy: ' + (m ? m.SERVER_VERSION + ' (từ GitHub)' : SERVER_VERSION));
}
// QUÊN MẬT KHẨU: chọn hàm này → Chạy. Mật khẩu của tài khoản Quản trị đầu tiên trở về "admin"
// (đăng nhập xong app sẽ bắt đổi). Tài khoản khác giữ nguyên. Nhật ký thực thi ghi tên các tài khoản.
function datLaiMatKhau() {
  const list = usersLoad_().slice(), ad = list.find(function (u) { return u.role === 'admin'; });
  // Mật khẩu tạm NGẪU NHIÊN (chỉ hiện trong nhật ký chạy này), không dùng "admin" ai cũng biết. Đăng nhập xong app bắt đổi ngay.
  const tmp = 'tam' + String(Math.floor(100000 + Math.random() * 900000));
  if (!ad) { const u = userMake_('Quản trị', 'admin', tmp); u.def = 1; list.unshift(u); usersSave_(list); Logger.log('Đã tạo tài khoản Quản trị, mật khẩu tạm: ' + tmp); return; }
  list.forEach(function (u) { if (u !== ad && u.hash === passHash_(u.salt, tmp)) { u.salt = newSalt_(); u.hash = passHash_(u.salt, newSalt_()); } });
  ad.salt = newSalt_(); ad.hash = passHash_(ad.salt, tmp); ad.def = 1; usersSave_(list);
  Logger.log('Mật khẩu của "' + ad.name + '" đã đặt lại thành mật khẩu tạm: ' + tmp + '  (đăng nhập rồi đổi ngay)');
  Logger.log('Các tài khoản: ' + list.map(function (u) { return u.name + ' (' + ({ admin: 'Quản trị', mgr: 'Quản lý', viewer: 'Chỉ xem', entry: 'Nhập liệu' }[u.role] || u.role) + ')'; }).join(', '));
}
// Tải ngay bản mới nhất từ GitHub (không chờ 5 phút).
function napLaiNgay() {
  try { CacheService.getScriptCache().remove(GH_KHOA + '#n'); } catch (e) { /* bỏ qua */ }
  const m = ghMod_(true);
  Logger.log('Đang chạy máy chủ bản ' + (m ? m.SERVER_VERSION + ' (từ GitHub)' : SERVER_VERSION + ' (bản đang dán, trùng GitHub)'));
}

