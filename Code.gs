/**
 * Trang trại V2 — máy chủ dùng chung: NHIỀU TRẠI (QN1, QN2…), mỗi trại nuôi TỪNG LỨA MỘT.
 * © Toàn bộ bản quyền thuộc Mai Xuân Lâm.
 *
 * CÀI ĐẶT (một lần, tài khoản Google của trại):
 *   1) Tạo Google Sheet MỚI (trống) → Tiện ích mở rộng → Apps Script → dán TOÀN BỘ file này → Lưu.
 *   2) Chọn hàm capQuyen → Chạy → Cho phép.  3) Chọn hàm khoiTaoV2 → Chạy (tạo tab TRẠI, LỨA và CHÉP số liệu V1 sang làm QN1 – Lứa 1).
 *   4) Triển khai → Tùy chọn triển khai mới → Ứng dụng web (Thực thi: Tôi · Ai có quyền: Bất kỳ ai) → gửi địa chỉ /exec cho Claude.
 * TỰ CẬP NHẬT: từ đó chỉ cần tải Code.gs mới lên GitHub (cùng chỗ index.html). Máy chủ tự kiểm tra GitHub
 *   5 phút một lần; thấy SERVER_VERSION khác bản đang dán thì chạy bản trên GitHub. Muốn áp dụng ngay: chạy hàm napLaiNgay.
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
const APP_URL = 'https://maixuanlam123-star.github.io/Trang-trai-QuangNinh-1/';   // máy chủ V1 (Sheet "Gà Đẻ Trứng QB") – mã nguồn như V2
const SERVER_VERSION = '24/12/2026-c';   // tăng mỗi lần sửa Code.gs – app hiện ở cuối menu để biết máy chủ đã nhận bản mới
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
const whoOf_ = function (u) { return { role: u.role === 'mgr' ? 'admin' : u.role, mgr: u.role === 'mgr', name: u.name, id: u.id, def: !!u.def, farms: farmsOf_(u.farms) }; };
// V2: trại được xem của một tài khoản ('' = mọi trại; 'QN2' hoặc 'QN1,QN2' = chỉ các trại đó)
function farmsOf_(v) { const a = String(v || '').toUpperCase().split(/[^A-Z0-9_-]+/).filter(Boolean); return a.length ? a : null; }
function farmOk_(who, code) { return !who || !who.farms || who.farms.indexOf(code) >= 0; }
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
  const view = function () { return list.map(function (u) { return { id: u.id, name: u.name, role: u.role, farms: u.farms || '', def: !!u.def, me: u.id === who.id }; }); };
  if (action === 'passChange') {
    const me = list.find(function (u) { return u.id === who.id; }), pw = String(body.pass || '').trim();
    if (!me) return reject_('không thấy tài khoản.');
    const e = passOk(pw); if (e) return reject_(e);
    if (pw === DEFAULT_PASS) return reject_('hãy chọn mật khẩu khác "' + DEFAULT_PASS + '".');
    if (used(pw, me.id)) { failAdd_(body); return reject_('mật khẩu này không dùng được, hãy chọn mật khẩu khác.'); }
    me.salt = newSalt_(); me.hash = passHash_(me.salt, pw); me.def = 0; usersSave_(list);
    return out_({ ok: true, sess: sessNew_(me, body) });   // mọi phiên cũ của người này hết hiệu lực (dấu mật khẩu đổi); máy đang dùng nhận phiên mới
  }
  if (who.role !== 'admin' || who.mgr || who.farms) return out_({ ok: false, error: 'Chỉ quản trị viên (xem được mọi trại) mới quản lý được tài khoản.' });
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
    const farms = (farmsOf_(u.farms) || []).join(',');
    if (cur && cur.id === who.id && farms) return reject_('không tự giới hạn trại của chính mình.');
    if (cur) { cur.name = name; cur.role = role; cur.farms = farms; if (pw) { cur.salt = newSalt_(); cur.hash = passHash_(cur.salt, pw); cur.def = pw === DEFAULT_PASS ? 1 : 0; } }
    else { const nu = userMake_(name, role, pw); nu.farms = farms; list.push(nu); }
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
    return out_({ ok: true, users: list.filter(function (x) { return x !== cur; }).map(function (u) { return { id: u.id, name: u.name, role: u.role, farms: u.farms || '', def: !!u.def, me: u.id === who.id }; }) });
  }
  return reject_('thao tác không hợp lệ.');
}

// 2) Tên tab và vị trí cột.
let SHEET_NAME = 'TRANG TRẠI Q.NINH-QB';   // V2: đổi theo trại đang chọn (farmSet_)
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
    const c = CacheService.getScriptCache(), sfx = '@' + FARM_, ks = ['gen', 'genF', 'genS', 'genL'], got = c.getAll(ks.map(function (k) { return k + sfx; })) || {}, m = {}, put = {}, mk = function () { return String(Date.now()) + Math.floor(Math.random() * 1000); };
    const old = c.getAll(ks) || {};   // V1: onEdit của bản Code.gs cũ đang dán đổi khoá không có @MÃ
    ks.forEach(function (k) { m[k] = got[k + sfx]; if (!m[k]) { m[k] = mk(); put[k + sfx] = m[k]; } if (old[k]) m[k] += '~' + old[k]; });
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
    if (!kinds || !kinds.length) put['gen@' + FARM_] = v; else kinds.forEach(function (k) { if (GEN_KEYS[k]) put[GEN_KEYS[k] + '@' + FARM_] = v; });
    CacheService.getScriptCache().putAll(put, 21600);
  } catch (e) { /* bỏ qua */ }
}
// Ai đó sửa thẳng trong Google Sheet -> đổi đời nhóm tương ứng ngay để app thấy số mới (Google tự gọi hàm này mỗi lần sửa ô bằng tay)
function onEdit(e) {
  let n = ''; try { n = e && e.range ? e.range.getSheet().getName() : ''; } catch (err) { n = ''; }
  if (n === SHEET_FARMS || n === SHEET_LUA) { try { PropertiesService.getScriptProperties().deleteProperty('catalog'); } catch (err) { /* bỏ qua */ } return; }
  const f = catRead_().farms.filter(function (x) { return [x.tabs.d, x.tabs.s, x.tabs.f, x.tabs.l].indexOf(n) >= 0; })[0];
  farmSet_(f ? f.code : '');   // tab không thuộc trại nào: trại mặc định, đổi mọi nhóm (như V1)
  bumpGen_(n === SHEET_NAME ? ['F'] : (n === SHEET_SALES || n === SHEET_FIN) ? ['S'] : n === SHEET_LAB ? ['L'] : null);
}
function cacheGet_(name, gen) {
  try {
    const c = CacheService.getScriptCache(), k = FARM_ + '|' + name + gen, n = Number(c.get(k + '#n'));
    if (!n) return null;
    const keys = []; for (let i = 0; i < n; i++) keys.push(k + '#' + i);
    const m = c.getAll(keys); let text = '';
    for (let i = 0; i < n; i++) { const part = m[k + '#' + i]; if (part === undefined || part === null) return null; text += part; }
    return JSON.parse(text);
  } catch (e) { return null; }
}
function cachePut_(name, gen, obj, ttl) {
  try {
    const text = JSON.stringify(obj), k = FARM_ + '|' + name + gen, put = {}, size = 30000; let n = 0;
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

// Dựng nội dung 'list' từ khối số liệu đã đọc: dùng chung cho lúc app hỏi và lúc dựng sẵn (warmAll_)
function listRows_(props, who, dates, today) {
  const block = dates.block || [];
  const records = [];
  const from = addDays_(today, -6);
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
  saveLocked_(props, lockedNow);
  const subsAll = loadSubs_(props), subs = [];
  Object.keys(subsAll).sort().forEach(function (d) {
    const s = subsAll[d];
    if (who.role === 'viewer') return;
    if (who.role === 'entry' && s.by !== who.name) return;
    const idx = dates.keys.indexOf(d), cur = idx >= 0 ? block[idx] : null;
    const had = cur && cur[COL.white - COL.deaths] !== '' && cur[COL.white - COL.deaths] !== null;
    subs.push({ had: !!had, old: had ? { whiteEggs: num_(cur[COL.white - COL.deaths]), redEggs: num_(cur[COL.red - COL.deaths]), brokenEggs: num_(cur[COL.broken - COL.deaths]), deaths: num_(cur[0]) } : null, date: d, by: s.by, at: s.at, deaths: num_(s.deaths), whiteEggs: num_(s.whiteEggs), redEggs: num_(s.redEggs), brokenEggs: num_(s.brokenEggs), notes: String(s.notes || '') });
  });
  return { records: records, subs: subs, locked: lockedNow };
}
function listSave_(props, who, records, subs, today, listGen) {
  const flock = props.getProperty(fk_('initialFlock'));
  let alerts = null;
  try { alerts = JSON.parse(props.getProperty(fk_('alerts')) || 'null'); } catch (err) { alerts = null; }
  const lo = { ok: true, farm: FARM_, role: who.role, name: who.name, uid: who.id || '', today: today, records: records, submissions: subs, subsVer: props.getProperty(fk_('subsVer')) || '0', initialFlock: flock === null ? DEFAULT_FLOCK : Number(flock), alerts: alerts, serverTime: new Date().toISOString(), srv: SERVER_VERSION, gen: listGen };
  lo.ms = Date.now() - T0_;
  cachePut_('listOut' + who.role, listGen, lo);
  cachePut_('listLast' + who.role, '', lo, 21600);   // bản gần nhất (6 giờ) để trả ngay khi máy chủ đang bận
  return lo;
}
// 23/12/2026-a: V2 vừa chép số sang → dựng sẵn kết quả ngay trong lần báo này (V2 gọi ở nền, không ai phải chờ), để người mở app V1 đầu tiên
// nhận số mới từ bộ nhớ đệm, không phải chờ đọc Google Sheet. Đời (gen) lấy TRƯỚC khi đọc Sheet nên có ai ghi xen giữa thì bản dựng sẵn tự bị bỏ.
// v2Bump không cần mật khẩu nên không trả số liệu và chỉ dựng sẵn tối đa 20 lần / 10 phút; quá mức thì app tự đọc như trước.
function warmAll_(kinds) {
  const done = [];
  try {
    const c = CacheService.getScriptCache(), k = 'warm:' + Math.floor(Date.now() / 600000), n = Number(c.get(k)) || 0;
    if (n >= 20) return done;
    c.put(k, String(n + 1), 900);
    farmSet_('QN1'); if (FARM_ !== 'QN1') return done;   // đặt cả tên các tab của trại
    const all = !kinds.length, ss = SpreadsheetApp.getActiveSpreadsheet(), step = function (name, f) { try { f(); done.push(name); } catch (e) { /* app tự đọc như trước */ } };
    if (all || kinds.indexOf('F') >= 0) step('F', function () {
      const gen = cacheGen_('F'), props = PropertiesService.getScriptProperties(), today = todayVn_(), dates = listRaw_(ss, ss.getSheetByName(SHEET_NAME), false);
      ['admin', 'viewer'].forEach(function (role) {
        const who = { role: role, name: '', id: '' }, r = listRows_(props, who, dates, today);
        listSave_(props, who, r.records, r.subs, today, gen);
      });
    });
    if (all || kinds.indexOf('F') >= 0 || kinds.indexOf('S') >= 0) step('S', function () { finList_(ss, { role: 'admin' }, false); });   // số trứng ở Xuất hàng lấy từ sổ Trang trại
    if (all || kinds.indexOf('L') >= 0) step('L', function () { labList_(ss, { role: 'admin' }, false); });
    step('N', accFlush_);   // ghi nhật ký đăng nhập đang chờ ở đây, thay vì bắt người mở app chờ
    step('G', ghGiu_);
  } catch (e) { /* bỏ qua: số liệu đã làm mới, chỉ là chưa dựng sẵn */ }
  return done;
}

function todayVn_() { return Utilities.formatDate(new Date(), TZ_VN, 'yyyy-MM-dd'); }
function addDays_(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}
function loadSubs_(props) {
  try { const s = JSON.parse(props.getProperty(fk_('submissions')) || '{}'); return s && typeof s === 'object' ? s : {}; } catch (err) { return {}; }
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
// Lưu gọn theo tháng: { '2026-12': <31 bit, bit 0 = ngày 1> } – mỗi khoá Script Properties chỉ chứa được 9 KB; danh sách ngày đầy đủ chạm trần sau ~690 ngày.
function lockedPack_(list) {
  const m = {};
  list.forEach(function (d) { const k = d.slice(0, 7); m[k] = ((m[k] || 0) | (1 << (Number(d.slice(8, 10)) - 1))) >>> 0; });
  return JSON.stringify(m);
}
function lockedUnpack_(raw) {
  const v = JSON.parse(raw), out = [];
  if (Array.isArray(v)) return v;   // dạng cũ (danh sách ngày)
  Object.keys(v || {}).sort().forEach(function (k) { for (let i = 0; i < 31; i++) if (v[k] & (1 << i)) out.push(k + '-' + ('0' + (i + 1)).slice(-2)); });
  return out;
}
// Chỉ là bản nhớ để khỏi mở Sheet: không lưu được thì xoá đi (lần sau đọc lại từ Sheet), KHÔNG làm hỏng thao tác đang chạy
function saveLocked_(props, list) {
  const k = fk_('lockedDates'), t = lockedPack_(list);
  try { if (props.getProperty(k) !== t) props.setProperty(k, t); } catch (e) { try { props.deleteProperty(k); } catch (e2) { /* bỏ qua */ } }
}
function loadLocked_(props) {
  const raw = props.getProperty(fk_('lockedDates'));
  if (raw === null) {
    const ss = SpreadsheetApp.getActiveSpreadsheet(), sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) return [];
    const dates = readDates_(ss, sheet);
    const block = dates.count ? sheet.getRange(FIRST_ROW, COL.deaths, dates.count, COL.by - COL.deaths + 1).getValues() : [];
    const list = lockedFrom_(dates, block);
    saveLocked_(props, list);
    return list;
  }
  try { return lockedUnpack_(raw); } catch (err) { return []; }
}
function saveSubs_(props, subs) { props.setProperty(fk_('submissions'), JSON.stringify(subs)); props.setProperty(fk_('subsVer'), String((Number(props.getProperty(fk_('subsVer'))) || 0) + 1)); }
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
// Hai máy cùng sửa một ngày: app gửi kèm `base` = (các) bản số người dùng đã thấy lúc bắt đầu sửa (null = lúc đó ngày còn trống).
// Sổ đang có số khác hẳn → KHÔNG ghi, trả số đang có để app hỏi người dùng. App cũ không gửi `base` → ghi như trước.
function dayLech_(base, cur, next) {
  if (!Array.isArray(base)) return false;
  const k = function (x) { return x ? [x.whiteEggs, x.redEggs, x.brokenEggs, x.huyEggs, x.deaths].map(num_).join('|') + '|' + String(x.notes || '').slice(0, 240).trim() : ''; };
  const c = k(cur);
  return c !== k(next) && !base.some(function (b) { return k(b) === c; });
}
function dayCur_(r) {   // r = các ô từ cột Chết trở đi; chưa nhập trứng trắng = ngày còn trống (giống 'list')
  const o = function (c) { return r[c - COL.deaths]; };
  if (o(COL.white) === '' || o(COL.white) === null || !isFinite(Number(o(COL.white)))) return null;
  return { whiteEggs: num_(o(COL.white)), redEggs: num_(o(COL.red)), brokenEggs: num_(o(COL.broken)), huyEggs: num_(o(COL.huy)), deaths: num_(o(COL.deaths)), notes: String(o(COL.notes) || '') };
}

function reject_(message) { return out_({ ok: false, error: 'Không được lưu: ' + message }); }

function out_(obj) {
  if (obj && typeof obj === 'object' && obj.farm === undefined && FARM_) obj.farm = FARM_;   // trả mã trại thực tế đã dùng – app đối chiếu với trại đã gửi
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
  if (body.action !== undefined && (typeof body.action !== 'string' || !/^[A-Za-z][A-Za-z0-9]{1,19}$/.test(body.action))) return out_({ ok: false, error: 'Thao tác không hợp lệ' });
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
let SHEET_SALES = 'XUẤT HÀNG';
let SHEET_FIN = 'THU CHI';
// XUẤT HÀNG: A ngày | B trứng trắng | C đơn giá | D tiền trắng | E trứng vỡ | F trứng đỏ | G đơn giá đỏ | H tiền đỏ | I tổng tiền | K..N bảng theo đợt, O tên đợt
// THU CHI:  chi = A ngày, B nội dung, C thành tiền, D mục chi phí;  thu = F ngày, G nội dung, H thành tiền;  góp vốn = I..L (công thức, chỉ đọc)
const FIN_ACTIONS = { finList: 0, labList: 0, labFile: 0, labAdd: 1, labDel: 1, salesSet: 1, periodSet: 1, periodClear: 1, finAdd: 1, finAddMany: 1, finEdit: 1, finClear: 1, tcCfgSet: 1, dupOkAdd: 1, tgSettle: 1 };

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
  let pre = true; try { pre = PropertiesService.getScriptProperties().getProperty(fk_('qtyPre')) !== '0'; } catch (e) { /* mặc định bật */ }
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
      cell(a).clearContent(); try { PropertiesService.getScriptProperties().setProperty(fk_('qtyPre'), '0'); } catch (e) { /* bỏ qua */ }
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
        out.chi.push({ row: row, date: dateKeyAny_(x[0], tz) || '', dateText: String(d[i][0] || ''), text: String(x[1] || ''), amount: money_(x[2]), cat: String(x[3] || '').trim(), lua: String(x[4] || '').trim().toUpperCase() });   // V2: cột E = lứa (trống = theo ngày)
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
let SHEET_LAB = 'XÉT NGHIỆM';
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
function dupOkRead_() { try { const v = JSON.parse(PropertiesService.getScriptProperties().getProperty(fk_('dupOk')) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
function tcCfgRead_() {
  try { const v = PropertiesService.getScriptProperties().getProperty(fk_('tcCfg')); return v ? JSON.parse(v) : null; } catch (e) { return null; }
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
    PropertiesService.getScriptProperties().setProperty(fk_('dupOk'), JSON.stringify(keep));
    return out_({ ok: true, dupOk: keep });
  }

  if (action === 'tcCfgSet') {
    const cfg = tcCfgClean_(body.cfg);
    PropertiesService.getScriptProperties().setProperty(fk_('tcCfg'), JSON.stringify(cfg));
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

  // z20: ghi NHIỀU khoản chi trong MỘT yêu cầu (vd một đợt tạm chia lợi nhuận: mỗi người một phiếu) – kiểm tra hết rồi ghi một lần,
  // các dòng liền nhau; cùng mã thao tác (opId) nên gửi lại không ghi trùng. Đủ hoặc không ghi dòng nào.
  if (action === 'finAddMany') {
    if (kind !== 'chi') return reject_('chỉ ghi nhiều khoản chi.');
    const list = Array.isArray(body.rows) ? body.rows : [], tlist = Array.isArray(body.thu) ? body.thu : [];
    // z22 (tiền gửi ngân hàng): kèm tối đa 10 khoản THU trong cùng yêu cầu (vd đáo hạn: lãi + rút gốc + gửi lại) – đủ hoặc không ghi khoản nào
    if (list.length + tlist.length < 1 || list.length > 50 || tlist.length > 10) return reject_('cần 1–50 khoản.');
    const tvals = [];
    for (let i = 0; i < tlist.length; i++) {
      const x = tlist[i] || {}, date = String(x.date || ''), text = cleanText_(x.text, 200), amount = Number(x.amount);
      if (!isDate_(date)) return reject_('khoản thu ' + (i + 1) + ': ngày không hợp lệ.');
      if (!text) return reject_('khoản thu ' + (i + 1) + ': chưa có nội dung.');
      if (TG_TAG_RE_.test(text)) return reject_('khoản rút / lãi tiền gửi phải ghi bằng chức năng tất toán sổ (mở sổ ở ô Tiền gửi ngân hàng).');   // z27 (tái kiểm toán z26 P0-01)
      if (!isFinite(amount) || amount <= 0 || amount > 1e12) return reject_('khoản thu ' + (i + 1) + ': số tiền không hợp lệ.');
      tvals.push([dateCell_(date, ss), lit_(text), Math.round(amount)]);
    }
    const vals = [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i] || {}, date = String(x.date || ''), text = cleanText_(x.text, 200), cat = cleanText_(x.cat, 60), amount = Number(x.amount), lua = cleanText_(x.lua, 20).toUpperCase();
      if (!isDate_(date)) return reject_('khoản ' + (i + 1) + ': ngày không hợp lệ.');
      if (!text) return reject_('khoản ' + (i + 1) + ': chưa có nội dung.');
      if (!isFinite(amount) || amount <= 0 || amount > 1e12) return reject_('khoản ' + (i + 1) + ': số tiền không hợp lệ.');
      if (lua && lua !== 'CHUNG' && !catRead_().luas.some(function (l) { return l.code === lua && l.farm === FARM_; })) return reject_('lứa "' + lua + '" không có trong danh mục của trại ' + FARM_ + '.');
      vals.push([dateCell_(date, ss), lit_(text), Math.round(amount), lit_(cat), lua]);
    }
    // z27 (tái kiểm toán z26 P1): MÃ SỔ TIỀN GỬI do máy chủ cấp dưới khoá – app gửi "[TG-NEW]", máy chủ thay bằng TG-yymmdd-n với n = số lớn nhất đã có + 1
    // (không đếm số sổ trên máy → hai máy cùng lúc / xoá sổ giữa không sinh trùng mã). App cũ gửi sẵn mã: mã đã có trong sổ thì từ chối.
    let tgId = '';
    for (let i = 0; i < vals.length; i++) {
      const t = String(vals[i][1]), m = TG_TAG_RE_.exec(t); if (!m) continue;
      if (tgId) return reject_('mỗi lần chỉ ghi một sổ tiền gửi.');
      const used = tgUsedIds_(sheet);
      if (m[1] === 'TG-NEW') {
        const d = String(list[i].date).replace(/-/g, '').slice(2), pre = 'TG-' + d + '-';
        let mx = 0; Object.keys(used).forEach(function (k) { if (k.indexOf(pre) === 0) { const n = Number(k.slice(pre.length)); if (n > mx) mx = n; } });
        tgId = pre + (mx + 1); vals[i][1] = t.replace('[TG-NEW]', '[' + tgId + ']');
      } else { if (used[m[1]]) return reject_('mã sổ ' + m[1] + ' đã có trong sổ thu chi – hãy tải lại app rồi ghi lại.'); tgId = m[1]; }
    }
    let trows = [];
    if (tvals.length) {
      let tr = cullFreeRow_(sheet, lastRowOf_(sheet, [6, 7, 8]) + 1);
      for (let i = 0; i < tvals.length; i++) {   // từng dòng: bỏ qua dòng còn sót ghi chú mã bán gà loại
        if (i) tr = cullFreeRow_(sheet, tr + 1);
        const g = sheet.getRange(tr, 6, 1, 3); g.setValues([tvals[i]]); fmtSafe_(g, [['dd/MM/yyyy', 'General', '#,##0']]); trows.push(tr);
      }
    }
    if (!vals.length) return out_({ ok: true, row: 0, rows: [], thuRows: trows });
    const row = lastRowOf_(sheet, [1, 2, 3]) + 1, n = vals.length;
    if (row > FIRST_ROW) { try { sheet.getRange(row - 1, 1, 1, 4).copyTo(sheet.getRange(row, 1, n, 4), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false); } catch (e) { /* định dạng mặc định */ } }
    if (!String(sheet.getRange(2, 5).getValue() || '').trim()) sheet.getRange(2, 5).setValue('Lứa');
    const rng = sheet.getRange(row, 1, n, 5);
    rng.setValues(vals);
    fmtSafe_(rng, vals.map(function () { return ['dd/MM/yyyy', 'General', '#,##0', 'General', '@']; }));
    return out_({ ok: true, row: row, rows: vals.map(function (_, i) { return row + i; }), thuRows: trows, tgId: tgId });
  }

  // z27 (tái kiểm toán z26 P0-01, P0-02): TẤT TOÁN SỔ TIỀN GỬI – thao tác riêng, đọc lại sổ DƯỚI KHOÁ:
  // • sổ đã rút gốc đủ → không ghi thêm (gửi lại / máy khác cùng bấm), chỉ bổ sung dòng lãi nếu lần trước ghi dở;
  // • ghi gốc + lãi bằng MỘT lệnh vào các dòng liền nhau còn trống → không có trạng thái "ghi gốc rồi lỗi trước khi ghi lãi";
  // • lỗi định dạng sau khi đã ghi tiền không làm báo lỗi (tiền đã vào sổ);
  // • mã sổ trùng mà khác ngân hàng / số thẻ, hoặc tổng rút vượt gốc → từ chối, yêu cầu đối chiếu.
  if (action === 'tgSettle') {
    const id = String(body.id || ''), date = String(body.date || ''), bank = cleanText_(body.bank, 60).replace(/[\[\]·]/g, ' ').trim(), start = String(body.start || '');
    const principal = Math.round(Number(body.principal)), interest = Math.round(Number(body.interest || 0));
    if (!/^TG-[0-9]{6}-[0-9]{1,4}$/.test(id)) return reject_('mã sổ không hợp lệ.');
    if (!isDate_(date) || (start && !isDate_(start))) return reject_('ngày không hợp lệ.');
    if (!bank) return reject_('chưa có tên ngân hàng.');
    if (!isFinite(principal) || principal <= 0 || principal > 1e12 || !isFinite(interest) || interest < 0 || interest > 1e11) return reject_('số tiền không hợp lệ.');
    const tag = '[' + id + ']', last = sheet.getLastRow(), n = Math.max(0, last - FIRST_ROW + 1);
    const all = n ? sheet.getRange(FIRST_ROW, 1, n, 8).getValues() : [];
    const deps = [], outs = [], lais = [];
    all.forEach(function (r, i) {
      if (String(r[1]).indexOf(tag) >= 0 && Number(r[2]) > 0) deps.push({ row: FIRST_ROW + i, text: String(r[1]), amount: Number(r[2]) });
      const t = String(r[6]); if (t.indexOf(tag) < 0 || !(Number(r[7]) > 0)) return;
      (/^\s*l[ãa]i/i.test(t) ? lais : outs).push({ row: FIRST_ROW + i, text: t, amount: Number(r[7]) });
    });
    if (!deps.length) return reject_('không thấy khoản gửi của sổ ' + id + ' trong sổ thu chi – hãy tải lại app.');
    const who0 = function (t) { return t.replace(/·.*$/, '').replace(tag, '').replace(/\s+/g, ' ').trim().toLowerCase(); };
    if (deps.some(function (d) { return who0(d.text) !== who0(deps[0].text); })) return out_({ ok: false, conflict: 1, error: 'Mã sổ ' + id + ' đang dùng cho nhiều sổ khác nhau (khác ngân hàng / số thẻ) – cần đối chiếu với chứng từ ngân hàng trước khi tất toán.' });
    const dep = deps.reduce(function (a, d) { return a + d.amount; }, 0), got = outs.reduce(function (a, d) { return a + d.amount; }, 0);
    if (got > dep) return out_({ ok: false, conflict: 1, error: 'Sổ ' + id + ' đã ghi rút ' + got + ' đ, vượt tiền gốc ' + dep + ' đ – cần đối chiếu.' });
    const need = [];
    if (got >= dep) {   // đã tất toán trước đó
      if (interest > 0 && !lais.length) need.push('lai');   // lần trước ghi dở (có gốc, thiếu lãi) → chỉ bổ sung lãi
      else return out_({ ok: true, already: 1, rows: outs.concat(lais).map(function (x) { return x.row; }), principal: got, interest: lais.reduce(function (a, d) { return a + d.amount; }, 0) });
    } else {
      if (principal !== dep - got) return out_({ ok: false, conflict: 1, error: 'Số dư sổ trên máy chủ là ' + (dep - got) + ' đ, khác số app gửi (' + principal + ' đ) – hãy tải lại app.' });
      need.push('goc'); if (interest > 0 && !lais.length) need.push('lai');
    }
    const ds = start ? start.split('-').reverse().join('/') : '';
    const rowsV = need.map(function (k) { return k === 'goc' ? [dateCell_(date, ss), lit_('Rút tiền gửi ' + bank + ' về – tiền gốc ' + tag), dep - got]
      : [dateCell_(date, ss), lit_('Lãi tiền gửi tiết kiệm ' + bank + ' (tổng lãi khi rút về' + (ds ? ', gửi từ ' + ds : '') + ') ' + tag), interest]; });
    let r0 = lastRowOf_(sheet, [6, 7, 8]) + 1;
    for (let k = 0; k < 500; k++) {   // vùng trống liền nhau, không có ghi chú mã bán gà loại
      const notes = sheet.getRange(r0, 7, rowsV.length, 1).getNotes(); let bad = -1;
      for (let j = 0; j < notes.length; j++) if (String(notes[j][0] || '').trim().indexOf(CULL_NOTE) === 0) bad = j;
      if (bad < 0) break; r0 += bad + 1;
    }
    sheet.getRange(r0, 6, rowsV.length, 3).setValues(rowsV);
    try { sheet.getRange(r0, 6, rowsV.length, 3).setNumberFormats(rowsV.map(function () { return ['dd/MM/yyyy', 'General', '#,##0']; })); } catch (e) { /* định dạng lỗi không ảnh hưởng tiền đã ghi */ }
    return out_({ ok: true, rows: rowsV.map(function (_, i) { return r0 + i; }), wrote: need, principal: need.indexOf('goc') >= 0 ? dep - got : got, interest: need.indexOf('lai') >= 0 ? interest : 0 });
  }

  if (action === 'finAdd' || action === 'finEdit') {
    const date = String(body.date || '');
    const text = cleanText_(body.text, 200), cat = cleanText_(body.cat, 60), amount = Number(body.amount);
    if (!isDate_(date)) return reject_('ngày không hợp lệ.');
    if (!text) return reject_('chưa có nội dung.');
    if (!isFinite(amount) || amount <= 0 || amount > 1e12) return reject_('số tiền không hợp lệ.');
    // z27 (tái kiểm toán z26): mã sổ tiền gửi [TG-…] chỉ do chức năng gửi / tất toán sổ ghi – không thêm hay đổi mã qua sửa tay từng dòng
    const tgM = TG_TAG_RE_.exec(text);
    if (tgM && action === 'finAdd') return reject_('khoản gửi / rút tiền gửi phải ghi bằng ô Tiền gửi ngân hàng (gửi mới hoặc tất toán sổ).');
    if (action === 'finEdit') {
      const r0 = Math.floor(Number(body.row)), oldM = r0 >= FIRST_ROW && r0 <= sheet.getLastRow() ? TG_TAG_RE_.exec(String(sheet.getRange(r0, cols.text).getValue())) : null;
      if ((tgM ? tgM[1] : '') !== (oldM ? oldM[1] : '')) return reject_('không được thêm, bỏ hay đổi mã sổ tiền gửi [TG-…] khi sửa dòng – mã sổ phải giữ nguyên.');
    }
    // Kiểm tra HẾT trước khi ghi (không ghi một phần rồi mới báo lỗi). Cột E (lứa): '' = tự theo ngày, CHUNG, hoặc mã lứa CỦA TRẠI NÀY.
    const setLua = kind === 'chi' && (body.lua !== undefined || action === 'finAdd');
    const lua = setLua ? cleanText_(body.lua, 20).toUpperCase() : '';
    if (setLua && lua && lua !== 'CHUNG' && !catRead_().luas.some(function (x) { return x.code === lua && x.farm === FARM_; })) return reject_('lứa "' + lua + '" không có trong danh mục của trại ' + FARM_ + '.');
    let row;
    if (action === 'finAdd') {
      row = lastRowOf_(sheet, kind === 'chi' ? [1, 2, 3] : [6, 7, 8]) + 1;
    } else {
      row = Math.floor(Number(body.row));
      if (!(row >= FIRST_ROW) || row > sheet.getLastRow()) return reject_('dòng không hợp lệ.');
      if (sheet.getRange(row, cols.amount).getFormula()) return reject_('ô tiền của dòng này là công thức, hãy sửa trực tiếp trong Sheet.');
      const moved = finRowMoved_(sheet, row, cols, body.old, ss); if (moved) return reject_(moved);
      const lk = cullLocked_(sheet, row, kind); if (lk) return reject_(lk);
    }
    // z21 (tái kiểm toán P0-01): KHÔNG dùng lại dòng còn sót ghi chú mã bán gà loại (dòng trống nhưng ô G còn "TT2-GD:…") – bỏ qua sang dòng kế
    if (action === 'finAdd' && kind === 'thu') row = cullFreeRow_(sheet, row);
    if (action === 'finAdd' && row > FIRST_ROW) {   // dòng mới giống dòng ngay trên: phông, căn lề, định dạng số/ngày
      try {
        const w = kind === 'chi' ? 4 : 3;
        sheet.getRange(row - 1, cols.date, 1, w).copyTo(sheet.getRange(row, cols.date, 1, w), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      } catch (e) { /* không chép được định dạng thì dùng định dạng mặc định bên dưới */ }
    }
    // ghi cả dòng bằng 2 lệnh (giá trị + định dạng) thay vì 5–6 lệnh riêng lẻ: nhanh hơn rõ rệt
    // ghi cả dòng (A–E với khoản chi có lứa) bằng MỘT lệnh setValues + định dạng
    const w = kind === 'chi' ? (setLua ? 5 : 4) : 3, rng = sheet.getRange(row, cols.date, 1, w);
    const vals = kind === 'chi' ? [dateCell_(date, ss), lit_(text), Math.round(amount), lit_(cat)] : [dateCell_(date, ss), lit_(text), Math.round(amount)];
    if (w === 5) vals.push(lua);
    if (setLua && !String(sheet.getRange(2, 5).getValue() || '').trim()) sheet.getRange(2, 5).setValue('Lứa');
    rng.setValues([vals]);
    fmtSafe_(rng, [kind === 'chi' ? ['dd/MM/yyyy', 'General', '#,##0', 'General'].concat(w === 5 ? ['@'] : []) : ['dd/MM/yyyy', 'General', '#,##0']]);
    return out_({ ok: true, row: row });
  }

  if (action === 'finClear') {   // chỉ xóa nội dung ô, KHÔNG xóa hàng (các công thức góp vốn tham chiếu theo số dòng)
    const row = Math.floor(Number(body.row));
    if (!(row >= FIRST_ROW) || row > sheet.getLastRow()) return reject_('dòng không hợp lệ.');
    if (sheet.getRange(row, cols.amount).getFormula()) return reject_('ô tiền của dòng này là công thức, hãy sửa trực tiếp trong Sheet.');
    const moved = finRowMoved_(sheet, row, cols, body.old, ss); if (moved) return reject_(moved);
    const lk = cullLocked_(sheet, row, kind); if (lk) return reject_(lk);
    const w = kind === 'chi' ? 5 : 3;   // chi: xoá cả cột E (lứa)
    sheet.getRange(row, cols.date, 1, w).clearContent();
    return out_({ ok: true, row: row });
  }
  return reject_('thao tác không hợp lệ.');
}

// Tiền đã vào sổ rồi: lỗi định dạng ô không được làm báo "chưa ghi" (người dùng sẽ ghi lại thành trùng)
function fmtSafe_(rng, f) { try { rng.setNumberFormats(f); } catch (e) { /* giữ định dạng cũ */ } }
const TG_TAG_RE_ = /\[(TG-[\w-]+)\]/;
function tgUsedIds_(sheet) {   // mọi mã sổ [TG-…] đã có ở cột nội dung chi (B) và thu (G)
  const n = Math.max(0, sheet.getLastRow() - FIRST_ROW + 1), out = {};
  if (!n) return out;
  sheet.getRange(FIRST_ROW, 1, n, 7).getValues().forEach(function (r) { [r[1], r[6]].forEach(function (t) { const m = /\[(TG-[\w-]+)\]/g; let x; while ((x = m.exec(String(t)))) out[x[1]] = 1; }); });
  return out;
}
// z21 (tái kiểm toán z20 P0-01): khoản thu bán gà loại ĐANG liên kết với lứa (ô G có ghi chú "TT2-GD:<mã>") chỉ được sửa / xoá
// từ danh mục lứa (Menu → Trại & Lứa) – để mã cột Q tab LỨA và ghi chú G luôn đi cùng nhau. Sửa / xoá thẳng trong Sổ thu chi bị chặn.
function cullLocked_(sheet, row, kind) {
  if (kind !== 'thu') return '';
  const note = String(sheet.getRange(row, 7).getNotes()[0][0] || '').trim();
  if (note.indexOf(CULL_NOTE) !== 0) return '';
  const m = /^BGL-(.+)-[0-9a-f]{10}$/i.exec(note.slice(CULL_NOTE.length).trim()), code = m ? m[1] : '';
  return 'đây là khoản bán gà loại' + (code ? ' của lứa ' + code : '') + ' (liên kết với danh mục lứa) – hãy sửa / xoá ở Menu → Trại & Lứa, mở lứa đó rồi sửa tiền bán gà loại (để trống = bỏ khoản thu).';
}
// Dòng ghi mới cho khoản thu: bỏ qua dòng trống còn sót ghi chú mã bán gà loại (không tự xoá ghi chú cũ – để đối chiếu)
function cullFreeRow_(sheet, row) {
  for (let k = 0; k < 500; k++) {
    if (String(sheet.getRange(row, 7).getNotes()[0][0] || '').trim().indexOf(CULL_NOTE) !== 0) return row;
    row++;
  }
  return row;
}
// App gửi kèm khoản cũ (ngày, nội dung, số tiền) khi sửa/xoá theo số dòng. Dòng trong Sheet đã khác (bị chèn, sắp xếp,
// người khác vừa sửa) thì từ chối để không ghi nhầm sang khoản khác. App cũ không gửi thì bỏ qua kiểm tra.
// B07: sửa / xoá một dòng BẮT BUỘC kèm nội dung cũ đầy đủ (ngày, nội dung, số tiền, và mục với khoản chi); kiểm tra dưới khoá ghi.
// Hai dòng giống hệt nhau (cùng ngày, nội dung, tiền, mục) thì sửa dòng nào cũng cho cùng một kết quả trong sổ.
function finRowMoved_(sheet, row, cols, old, ss) {
  const reload = 'App đang dùng bản cũ hoặc thiếu thông tin dòng cần sửa. Hãy tải lại app rồi mở lại khoản cần sửa.';
  if (!old || typeof old !== 'object' || old.text === undefined || old.amount === undefined || old.date === undefined || (cols.cat && old.cat === undefined)) return reload;
  const w = cols.cat ? 5 : 3, v = sheet.getRange(row, cols.date, 1, w).getValues()[0], tz = ss.getSpreadsheetTimeZone();
  const norm = function (t) { return String(t == null ? '' : t).replace(/\s+/g, ' ').trim().toLowerCase(); };
  const sameDate = (dateKeyAny_(v[0], tz) || '') === String(old.date || '') || (!old.date && !dateKeyAny_(v[0], tz));
  const sameText = norm(v[1]) === norm(old.text);
  const sameAmt = Math.round(Number(v[2]) || 0) === Math.round(Number(old.amount) || 0);
  const sameCat = !cols.cat || norm(v[3]) === norm(old.cat);
  const sameLua = !cols.cat || old.lua === undefined || norm(v[4]) === norm(old.lua);   // V2: so cả cột E (lứa) – người khác vừa đổi lứa thì không ghi đè
  return sameDate && sameText && sameAmt && sameCat && sameLua ? '' : 'dòng này trong Sheet đã thay đổi (có thể do chèn/sắp xếp dòng hoặc người khác vừa sửa). App đã tải lại số liệu, hãy mở lại khoản cần sửa.';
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
  mark('Bộ nhớ đệm', function () { const c = CacheService.getScriptCache(), g = genRead_(); return 'đời: chung ' + g.gen + ' · Trang trại ' + g.genF + ' · Thu chi ' + g.genS + ' · Xét nghiệm ' + g.genL + (c.get('listBusy@' + FARM_) ? ' · đang dựng sổ Trang trại' : '') + (cacheGet_('listLastadmin', '') ? ' · có bản Trang trại gần nhất' : ' · CHƯA có bản Trang trại nào'); });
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

/* ===== V1 NÂNG CẤP LÊN MÃ V2 (19/12/2026): chạy MỘT LẦN, tự động ở yêu cầu đầu tiên =====
 * 1) Cài đặt cũ trong Script Properties (khoá không có @MÃ) → chép sang khoá của trại QN1 (key@QN1) nếu chưa có.
 * 2) Sheet chưa có tab TRẠI / LỨA → tạo trại QN1 (dùng đúng 4 tab sẵn có) + lứa QN1-L1. Không đụng số liệu cũ.
 */
const V1_MIG_KEYS = ['alerts', 'dupOk', 'initialFlock', 'lockedDates', 'qtyPre', 'submissions', 'subsVer', 'tcCfg'];
function v1Mig_() {
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('v1mig') === '1') return;
  const lock = LockService.getScriptLock(); if (!lock.tryLock(20000)) return;
  try {
    if (p.getProperty('v1mig') === '1') return;
    const all = p.getProperties(), put = {};
    V1_MIG_KEYS.forEach(function (k) { if (all[k] !== undefined && all[k + '@QN1'] === undefined) put[k + '@QN1'] = all[k]; });
    Object.keys(put).forEach(function (k) { p.setProperty(k, put[k]); });
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss.getSheetByName(SHEET_FARMS) || !ss.getSheetByName(SHEET_LUA)) {
      const fs = catSheet_(ss, SHEET_FARMS, FARM_HEAD), ls = catSheet_(ss, SHEET_LUA, LUA_HEAD);
      if (fs.getLastRow() < 2) { const t = farmTabsDef_('QN1'); fs.appendRow(['QN1', 'Trang trại Quảng Ninh 1', '', '', t.d, t.s, t.f, t.l, '']); }
      if (ls.getLastRow() < 2) { const n = Number(all.initialFlock) > 0 ? Number(all.initialFlock) : DEFAULT_FLOCK; ls.appendRow(['QN1-L1', 'QN1', 'Lứa 1', 'CP-T1', dateCell_('2026-06-05', ss), dateCell_('2026-06-17', ss), 16, n, '', dateCell_('2026-06-20', ss), '', '', '', '', 'Bắt đầu từ lúc nhập gà đầu tiên (Mua gà 1)']); }
      SpreadsheetApp.flush();
    }
    p.deleteProperty('catalog'); CAT_ = null;
    try { CacheService.getScriptCache().removeAll(['gen@QN1', 'genF@QN1', 'genS@QN1', 'genL@QN1']); } catch (e) { /* bỏ qua */ }
    p.setProperty('v1mig', '1');
  } catch (e) { /* lần sau thử lại */ } finally { lock.releaseLock(); }
}
function handle_(token, body) {
  T0_ = Date.now();
  try { v1Mig_(); } catch (e) { /* bỏ qua */ }
  // 22/12/2026-d: một lần duy nhất làm mới bộ nhớ đệm QN1 để app V1 thấy ngay số V2 đã chép trước bản sửa v2Bump
  try { const pp = PropertiesService.getScriptProperties(); if (pp.getProperty('v2bFix') !== '1') { CacheService.getScriptCache().removeAll(['gen@QN1', 'genF@QN1', 'genS@QN1', 'genL@QN1']); pp.setProperty('v2bFix', '1'); } } catch (e) { /* bỏ qua */ }
  // App V2 vừa chép số liệu QN1 sang Sheet này (ghi bằng script nên onEdit không chạy) → đổi "đời" bộ nhớ đệm để app V1 thấy số mới ngay.
  // Chỉ làm mới bộ nhớ đệm, không đọc/ghi dữ liệu nên không cần mật khẩu.
  if (body && body.action === 'v2Bump') {
    // không chặn lần báo liền nhau: lưu số liệu ngày rồi thu chi trong vài giây thì lần báo thứ hai cũng phải làm mới (22/12/2026-d)
    const ks = (Array.isArray(body.kinds) ? body.kinds : []).filter(function (k) { return GEN_KEYS[k]; });
    FARM_ = 'QN1';   // V2 chỉ chép trại QN1; lúc này chưa chọn trại nên FARM_ còn rỗng → trước đây đổi nhầm khoá 'genF@' (22/12/2026-d)
    bumpGen_(ks.length ? ks : null);
    const warm = warmAll_(ks);
    return out_({ ok: true, warm: warm, ms: Date.now() - T0_ });
  }
  if (failCount_(body) >= FAIL_MAX) return out_({ ok: false, busy: 1, error: 'Máy này nhập sai mật khẩu quá nhiều lần. Hãy thử lại sau 15 phút.' });
  if (failGlobal_() >= FAIL_G_LOCK && !knownDid_(body)) return out_({ ok: false, busy: 1, error: 'Hệ thống đang tạm chặn đăng nhập từ máy mới 15 phút vì có nhiều lần nhập sai mật khẩu. Máy đã từng đăng nhập vẫn vào được bình thường.' });
  const who = roleOf_(token), isSess = String(token || '').indexOf(SESS_PREFIX) === 0;
  if (!who && isSess) return out_({ ok: false, auth: 1, error: 'Sai mã bảo mật: phiên đăng nhập đã hết hạn hoặc đã bị đăng xuất. Hãy đăng nhập lại.' });   // không tính là nhập sai mật khẩu
  if (who && body && body.action === 'login') { try { CacheService.getScriptCache().remove(failKey_(body)); } catch (e) { /* bỏ qua */ } okDidAdd_(body); }
  if (who && (body.action === 'logout' || body.action === 'logoutOthers')) {
    const lk = LockService.getScriptLock(); try { lk.waitLock(10000); } catch (e) { return out_({ ok: false, busy: 1, error: 'Hệ thống đang bận, hãy thử lại.' }); }
    try {
      if (body.action === 'logout') { if (who.sess) { PropertiesService.getScriptProperties().deleteProperty(who.sess); try { CacheService.getScriptCache().remove(who.sess); } catch (e) { /* bỏ qua */ } } return out_({ ok: true }); }
      return out_({ ok: true, n: sessPurge_(who.id, who.sess || '') });
    } finally { lk.releaseLock(); }
  }
  if (!who) { failAdd_(body); if (body && body.action === 'login') logAccess_(null, 'Đăng nhập sai mã', body, 300); return out_({ ok: false, error: 'Sai mã bảo mật' }); }

  const action = body.action || 'sync';
  WHO_ = who;
  // Thao tác GHI vào sổ của một trại: mã trại phải có thật trong danh mục và được phép – KHÔNG tự đổi sang trại khác (tránh ghi nhầm trại).
  // Chỉ thao tác đọc (đăng nhập, tải số liệu) mới được tự chọn trại thay thế.
  const farmWrite = action === 'sync' || action === 'approve' || action === 'rejectSub' || action === 'setConfig' || (Object.prototype.hasOwnProperty.call(FIN_ACTIONS, action) && FIN_ACTIONS[action] === 1);
  if (farmWrite) {
    const want = String(body.farm || '').toUpperCase(), cat0 = catRead_();
    if (cat0.farms.length) {
      if (!want) return out_({ ok: false, error: 'Thiếu mã trại – không ghi. Hãy tải lại app rồi thử lại.', farmBad: 1 });
      if (!cat0.farms.some(function (x) { return x.code === want; })) return out_({ ok: false, error: 'Trại ' + want + ' không có trong danh mục – không ghi.', farmBad: 1 });
      if (!farmOk_(who, want)) return out_({ ok: false, error: 'Tài khoản không được ghi vào trại ' + want + ' – không ghi.', farmBad: 1 });
    } else if (want && want !== 'QN1') return out_({ ok: false, error: 'Chưa khởi tạo danh mục trại – không ghi vào ' + want + '.', farmBad: 1 });
    farmSet_(want || 'QN1');
  } else farmSet_(farmPick_(who, body.farm));
  if (!farmOk_(who, FARM_)) return out_({ ok: false, error: 'Tài khoản này chưa được giao trại nào có trong danh mục. Hỏi quản trị viên.' });
  if (who.def && !DEF_ALLOWED[action]) return out_({ ok: false, error: 'Tài khoản đang dùng mật khẩu tạm (mặc định). Hãy đổi mật khẩu trước khi dùng app (Menu → Đăng nhập → Đổi mật khẩu).', mustChange: true });
  if (action === 'usersList' || action === 'userSave' || action === 'userDel' || action === 'passChange') {
    const lk = LockService.getScriptLock();
    if (action !== 'usersList') { try { lk.waitLock(20000); } catch (e) { return out_({ ok: false, busy: 1, error: 'Hệ thống đang bận, hãy thử lại.' }); } }
    try { usersMemo_ = null; return usersAct_(who, action, body); } finally { if (action !== 'usersList') lk.releaseLock(); }
  }
  const finAct = Object.prototype.hasOwnProperty.call(FIN_ACTIONS, action);
  if (finAct && who.role === 'entry') return out_({ ok: false, error: 'Tài khoản nhập liệu không được xem trang này' });
  const writes = action === 'sync' || action === 'setConfig' || action === 'approve' || action === 'rejectSub' || (finAct && FIN_ACTIONS[action] === 1);
  if ((action === 'setConfig' || action === 'approve' || action === 'rejectSub') && who.role !== 'admin') return out_({ ok: false, error: 'Bạn không có quyền thực hiện thao tác này' });
  if (action === 'sync' && who.role === 'viewer') return out_({ ok: false, error: 'Bạn chỉ có quyền xem, không được sửa hoặc xóa số liệu' });
  if (action === 'accessLog') {   // chỉ quản trị viên
    if (who.role !== 'admin' || who.mgr || who.farms) return out_({ ok: false, error: 'Chỉ quản trị viên mới xem được nhật ký đăng nhập.' });
    accFlush_();
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ACCESS_SHEET), last = sh ? sh.getLastRow() : 0;
    if (last < 2) return out_({ ok: true, rows: [] });
    const take = Math.min(last - 1, 500), vals = sh.getRange(last - take + 1, 1, take, 5).getDisplayValues().reverse();
    return out_({ ok: true, rows: vals.map(function (r) { return { t: r[0], name: r[1], role: r[2], kind: r[3], dev: r[4] }; }) });
  }
  if (action === 'catList') return out_({ ok: true, farm: FARM_, cat: catPublic_() });
  if (action === 'catSave') {
    if (who.role !== 'admin') return out_({ ok: false, error: 'Chỉ quản trị / quản lý mới sửa được danh mục Trại / Lứa.' });
    const lk = LockService.getScriptLock(); try { lk.waitLock(20000); } catch (e) { return out_({ ok: false, busy: 1, error: 'Hệ thống đang bận, hãy thử lại.' }); }
    try { return catSave_(body); } catch (e) { return out_({ ok: false, error: String(e && e.message || e) }); } finally { lk.releaseLock(); }
  }
  if (action === 'luaRowsFix') {   // Kiểm toán 09: tạo bù dòng ngày của một lứa (an toàn chạy nhiều lần: chỉ thêm ngày còn thiếu ở cuối)
    if (who.role !== 'admin') return out_({ ok: false, error: 'Chỉ quản trị / quản lý mới làm được.' });
    const code = String(body.code || '').toUpperCase(), l = catRead_().luas.filter(function (x) { return x.code === code; })[0];
    if (!l || !farmOk_(who, l.farm)) return out_({ ok: false, error: 'Không thấy lứa ' + code + '.' });
    const lk = LockService.getScriptLock(); try { lk.waitLock(20000); } catch (e) { return out_({ ok: false, busy: 1, error: 'Hệ thống đang bận, hãy thử lại.' }); }
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet(); let rows = null, cull = null;
      try { rows = luaRows_(ss, code, false); } catch (e) { rows = { error: String(e && e.message || e) }; }
      if (body.cull) { try { cull = cullThu_(ss, code, body); } catch (e) { cull = { error: String(e && e.message || e) }; } }
      // z19 (kiểm toán P1 – thiếu tab): chỉ báo xong khi từng bước thật sự xong
      return out_({ ok: true, cat: catPublic_(), rows: rows, cull: cull, incomplete: !!(rows && rows.error) || !!(cull && (cull.error || cull.conflict)) });
    }
    catch (e) { return out_({ ok: false, error: String(e && e.message || e) }); } finally { lk.releaseLock(); }
  }
  if (action === 'luaStats' && who.role === 'entry') return out_({ ok: false, error: 'Tài khoản nhập liệu không được xem trang này' });
  if (action === 'luaStats') return out_({ ok: true, luas: luaStats_(who) });
  if (action === 'priceRefList') { if (who.role === 'entry') return out_({ ok: false, error: 'Tài khoản nhập liệu không được xem trang này' }); return out_({ ok: true, rows: priceRefRead_() }); }
  if (action === 'priceRefSet') {
    if (who.role !== 'admin') return out_({ ok: false, error: 'Chỉ quản trị / quản lý mới nhập được giá tham khảo.' });
    const lk = LockService.getScriptLock(); try { lk.waitLock(20000); } catch (e) { return out_({ ok: false, busy: 1, error: 'Hệ thống đang bận, hãy thử lại.' }); }
    try { return priceRefSet_(who, body); } finally { lk.releaseLock(); }
  }
  if (action === 'login') { logAccess_(who, 'Đăng nhập', body, 0); rowsAuto_(); }
  else if (action === 'list' || action === 'finList') logAccess_(who, 'Truy cập', body, 1800);
  const lock = LockService.getScriptLock();
  if (writes) { try { lock.waitLock(25000); } catch (err) { return out_({ ok: false, busy: 1, error: 'Hệ thống đang bận (có người khác đang ghi). Hãy thử lại sau vài giây.' }); } }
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
      try { ghGiu_(); } catch (e) { /* bỏ qua */ }
      const gm = genRead_(), gF = gm.gen + '.' + gm.genF;
      return out_({ ok: true, ver: PropertiesService.getScriptProperties().getProperty(fk_('subsVer')) || '0', role: who.role, gen: cacheGen_(), gl: gF, gs: gF + '.' + gm.genS, gb: gm.gen + '.' + gm.genL });
    }
    if (action === 'sync' && who.role === 'entry') {
      // Người nhập liệu: chỉ đưa vào hàng chờ duyệt. Dòng trong Sheet và số gà chết được kiểm tra lại khi quản trị viên duyệt.
      if ((body.deletes || []).length) return reject_('tài khoản nhập liệu không được xóa số liệu.');
      const list = body.rows || [];
      if (!list.length) return out_({ ok: true, updated: 0, missing: [] });
      if (list.length > 31) return reject_('gửi quá nhiều ngày cùng lúc.');
      const p = PropertiesService.getScriptProperties(), today = todayVn_(), subs = loadSubs_(p), accept = [], conflicts = [], locked = loadLocked_(p);
      for (let i = 0; i < list.length; i++) {
        const r = list[i], d = String(r.date || '');
        if (!isDate_(d)) return reject_('ngày không hợp lệ.');
        if (d > today) return reject_('không được nhập số liệu của ngày chưa tới (' + d.split('-').reverse().join('/') + ').');
        if (locked.indexOf(d) >= 0) return reject_('ngày ' + d.split('-').reverse().join('/') + ' đã được quản trị viên duyệt và ghi vào sổ, tài khoản nhập liệu không được sửa. Cần sửa hãy nhờ quản trị viên.');
        if (subs[d] && subs[d].by !== who.name) return reject_('ngày ' + d.split('-').reverse().join('/') + ' đã có số liệu do ' + subs[d].by + ' gửi, đang chờ quản trị viên duyệt.');
        const v = [r.whiteEggs, r.redEggs, r.brokenEggs, r.deaths].map(Number);
        if (v.some(function (x) { return !isFinite(x) || x < 0 || x > 1000000; })) return reject_('số liệu không hợp lệ.');
        if (subs[d] && dayLech_(r.base, subs[d], r)) { const c = subs[d]; conflicts.push({ date: d, cur: { whiteEggs: num_(c.whiteEggs), redEggs: num_(c.redEggs), brokenEggs: num_(c.brokenEggs), huyEggs: 0, deaths: num_(c.deaths), notes: String(c.notes || '') } }); continue; }
        accept.push(r);
      }
      accept.forEach(function (r) {
        subs[r.date] = { by: who.name, at: new Date().toISOString(), deaths: Math.floor(Number(r.deaths)), whiteEggs: Math.floor(Number(r.whiteEggs)), redEggs: Math.floor(Number(r.redEggs)), brokenEggs: Math.floor(Number(r.brokenEggs)), notes: String(r.notes || '').slice(0, 240) };
      });
      if (encodeURIComponent(JSON.stringify(subs)).replace(/%[0-9A-F]{2}/g, 'x').length > 8800) return reject_('đang có quá nhiều ngày chờ duyệt. Hãy nhờ quản trị viên duyệt bớt rồi gửi lại.');   // hàng chờ nằm trong một khoá ≤ 9 KB
      if (accept.length) saveSubs_(p, subs);
      return out_({ ok: true, updated: accept.length, missing: [], conflicts: conflicts });
    }

    // 'list' của quản trị / chỉ xem: dùng nguyên kết quả đã tính (theo đời dữ liệu) → không phải mở Google Sheet
    if (action === 'list' && who.role !== 'entry' && body.fresh !== true) {
      const g0 = cacheGen_('F'), hit = cacheGet_('listOut' + who.role, g0);
      if (hit) { hit.name = who.name; hit.uid = who.id || ''; hit.today = todayVn_(); hit.serverTime = new Date().toISOString(); hit.srv = SERVER_VERSION; hit.gen = g0; hit.cat = catPublic_(); hit.ms = Date.now() - T0_; return out_(hit); }
    }
    if (action === 'login' && !who.sess) {   // đăng nhập bằng mật khẩu → cấp mã phiên (app lưu mã phiên, không lưu mật khẩu)
      const u = usersLoad_().find(function (x) { return x.id === who.id; });
      return out_({ ok: true, sheet: SHEET_NAME, role: who.role, mgr: !!who.mgr, name: who.name, uid: who.id || '', def: !!who.def, today: todayVn_(), srv: SERVER_VERSION, sess: u ? sessNew_(u, body) : '', farm: FARM_, cat: catPublic_() });
    }
    if (action === 'ping' || action === 'login') return out_({ ok: true, sheet: SHEET_NAME, role: who.role, mgr: !!who.mgr, name: who.name, uid: who.id || '', def: !!who.def, today: todayVn_(), srv: SERVER_VERSION, farm: FARM_, cat: catPublic_() });   // không mở Google Sheet → đăng nhập nhanh
    if (action === 'diag') return diag_(who);
    let listBusy = false;
    if (action === 'list' && who.role !== 'entry' && body.fresh !== true) {
      // Đang có máy khác dựng sổ Trang trại (đọc Sheet): trả ngay bản gần nhất thay vì cùng đọc Sheet → không dồn hàng làm Google chậm
      try {
        const c = CacheService.getScriptCache();
        if (c.get('listBusy@' + FARM_)) {
          const last = cacheGet_('listLast' + who.role, '');
          if (last) { last.name = who.name; last.uid = who.id || ''; last.today = todayVn_(); last.srv = SERVER_VERSION; last.stale = 1; last.ms = Date.now() - T0_; return out_(last); }
        } else { c.put('listBusy@' + FARM_, '1', 90); listBusy = true; }
      } catch (e) { /* không có bộ nhớ đệm: cứ đọc Sheet */ }
    }
    if (action === 'list') rowsAuto_();   // phiên đăng nhập kéo dài 90 ngày nên 'login' hiếm khi chạy; mỗi ngày một lần, trước khi lấy đời dữ liệu
    const listGen = action === 'list' ? cacheGen_('F') : '';
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) return out_({ ok: false, error: 'Không thấy tab "' + SHEET_NAME + '" trong file' });
    const props = PropertiesService.getScriptProperties();

    if (action === 'ping' || action === 'login') return out_({ ok: true, sheet: SHEET_NAME, role: who.role, mgr: !!who.mgr, name: who.name, uid: who.id || '', def: !!who.def, today: todayVn_(), srv: SERVER_VERSION, farm: FARM_, cat: catPublic_() });

    if (action === 'setConfig') {
      props.setProperty(fk_('initialFlock'), String(num_(body.initialFlock)));
      if (body.alerts && typeof body.alerts === 'object') {
        const a = body.alerts, clean = {};
        ['deathDay', 'death7', 'rateMin', 'rateDrop', 'brokenDay', 'brokenHigh', 'broken7'].forEach(function (k) {
          const n = Number(a[k]);
          if (isFinite(n) && n >= 0 && n <= 100) clean[k] = n;
        });
        props.setProperty(fk_('alerts'), JSON.stringify(clean));
      }
      return out_({ ok: true });
    }

    const dates = action === 'list' ? listRaw_(ss, sheet, body.fresh === true) : readDates_(ss, sheet);

    // Đọc toàn bộ số liệu để các máy làm mới cho nhau
    if (action === 'list') {
      const today = todayVn_(), rows = listRows_(props, who, dates, today), records = rows.records, subs = rows.subs, lockedNow = rows.locked;
      if (who.role === 'entry') return out_({ ok: true, role: who.role, name: who.name, uid: who.id || '', today: today, records: records, locked: lockedNow, submissions: subs, subsVer: props.getProperty(fk_('subsVer')) || '0', serverTime: new Date().toISOString(), srv: SERVER_VERSION });
      const lo = listSave_(props, who, records, subs, today, listGen);
      if (listBusy) { try { CacheService.getScriptCache().remove('listBusy@' + FARM_); } catch (e) { /* tự hết sau 90 giây */ } }
      return out_(Object.assign({}, lo, { cat: catPublic_() }));
    }

    // Quản trị viên duyệt / từ chối số liệu do nhập liệu gửi
    if (action === 'approve' || action === 'rejectSub') {
      const date = String(body.date || ''), subs = loadSubs_(props), s = subs[date];
      if (!s) return out_({ ok: false, error: 'Không còn số liệu chờ duyệt của ngày này (có thể đã được xử lý).' });
      if (body.at && String(s.at) !== String(body.at)) return out_({ ok: false, error: 'Người nhập vừa sửa lại số liệu ngày này. Hãy xem số mới rồi bấm lại.' });
      if (action === 'approve') {
        const row = dates.rowOf[date];
        if (!row) return out_({ ok: false, error: 'Sheet chưa có dòng cho ngày ' + date.split('-').reverse().join('/') + '. Hãy thêm ngày vào cột A rồi duyệt lại.' });
        const err = checkEntry_(sheet, row, s);
        if (err) return out_({ ok: false, error: 'Không duyệt được: ' + err });
        writeEntryRow_(sheet, row, s, s.by);
        const lk = loadLocked_(props); if (lk.indexOf(date) < 0) { lk.push(date); saveLocked_(props, lk); }
      }
      delete subs[date]; saveSubs_(props, subs);
      return out_({ ok: true });
    }

    // Ghi số liệu: chỉ ghi những dòng thật sự thay đổi
    const missing = [], conflicts = [];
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
      const cur = current[row - FIRST_ROW], has = dayCur_(cur);
      if (dayLech_(r.base, has, r)) { conflicts.push({ date: r.date, cur: has }); return; }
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
      const has = dayCur_(current[row - FIRST_ROW]);
      if (dayLech_((body.delBase || {})[d], has, null)) { conflicts.push({ date: d, cur: has }); return; }
      sheet.getRange(row, COL.deaths, 1, 5).setValues([[0, '', '', '', '']]);
      sheet.getRange(row, COL.notes).setValue('');
      sheet.getRange(row, COL.by).setValue('');
      updated++;
    });

    SpreadsheetApp.flush();
    if (rows.length || (body.deletes || []).length) props.deleteProperty(fk_('lockedDates'));   // quản trị viên vừa ghi/xóa: tính lại danh sách ngày đã khóa ở lần sau
    const result = { ok: true, updated: updated, missing: missing, conflicts: conflicts };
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
    return out_({ ok: false, exc: 1, error: String(err && err.message || err) });
  } finally {
    if (writes) {
      if (opId) opPut_(opId, { u: opU, a: action, h: opH, out: lastOut_ });
      if (!(lastOut_ && lastOut_.ok === false && !lastOut_.exc)) {   // bị từ chối rõ ràng = chưa ghi gì → không bắt mọi máy tải lại
        // chỉ đổi đời nhóm dữ liệu vừa ghi (ghi sổ Trang trại cũng làm đổi Xuất hàng vì số trứng lấy từ đó – đã ghép trong cacheGen_('S'))
        bumpGen_(action === 'labAdd' || action === 'labDel' ? ['L'] : finAct ? ['S'] : ['F']);
      }
      lock.releaseLock();
    }
  }
}


/* ================= V2: NHIỀU TRẠI – NHIỀU LỨA =================
 * Danh mục nằm ở 2 tab TRẠI và LỨA (sửa trong app: Menu → Trại & Lứa, hoặc sửa tay trong Sheet).
 * Mỗi trại có bộ tab riêng (số liệu ngày, xuất hàng, thu chi, xét nghiệm) cùng cấu trúc V1. Mỗi yêu cầu từ app gửi kèm `farm`
 * (mã trại) → farmSet_ đổi tên các tab đang dùng; cài đặt (Script Properties) và bộ nhớ đệm cũng tách theo trại.
 * Mỗi trại nuôi TỪNG LỨA MỘT: lứa = khoảng ngày [Ngày nhập gà → Ngày kết thúc] (trống = đang nuôi).
 */
const SHEET_FARMS = 'TRẠI', SHEET_LUA = 'LỨA';
const FARM_HEAD = ['Mã trại', 'Tên trại', 'Địa chỉ', 'Người phụ trách', 'Tab số liệu ngày', 'Tab xuất hàng', 'Tab thu chi', 'Tab xét nghiệm', 'Ghi chú'];
const LUA_HEAD = ['Mã lứa', 'Mã trại', 'Tên lứa', 'Giống', 'Ngày nhập gà', 'Nhập xong', 'Tuổi khi nhập (tuần)', 'Số gà nhập', 'Giá mua/con', 'Ngày đẻ đầu', 'Ngày kết thúc', 'Gà loại bán (con)', 'Gà loại (kg)', 'Tiền bán gà loại', 'Ghi chú', 'Tỷ lệ vốn lứa', 'Mã GD bán gà loại'];   // Q (z19): mã giao dịch liên kết khoản thu bán gà loại – máy chủ tự ghi, KHÔNG sửa tay   // P: 'Tên: %; Tên: %' – trống = theo % góp vốn
const V1_SHEET_ID = '1Rt6H3p1-d0b1VjBZr0_NjOpj-cnffpfMxUU0b9QL4vc';   // Sheet "Gà Đẻ Trứng QB" của app V1 (chỉ ĐỌC khi khởi tạo)
const V1_TABS = { d: 'TRANG TRẠI Q.NINH-QB', s: 'XUẤT HÀNG', f: 'THU CHI', l: 'XÉT NGHIỆM' };
let FARM_ = '';
function farmTabsDef_(code) { return code === 'QN1' ? { d: V1_TABS.d, s: V1_TABS.s, f: V1_TABS.f, l: V1_TABS.l } : { d: 'SỐ LIỆU ' + code, s: 'XUẤT HÀNG ' + code, f: 'THU CHI ' + code, l: 'XÉT NGHIỆM ' + code }; }
function fk_(key) { return key + '@' + (FARM_ || 'QN1'); }
function isoOf_(v, tz) { if (v === '' || v === null || v === undefined) return ''; const k = v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : keyOf_(v, '', tz); return k || ''; }
function catBuild_(ss) {
  const tz = ss.getSpreadsheetTimeZone(), farms = [], luas = [];
  const fs = ss.getSheetByName(SHEET_FARMS), ls = ss.getSheetByName(SHEET_LUA);
  if (fs && fs.getLastRow() >= 2) fs.getRange(2, 1, fs.getLastRow() - 1, FARM_HEAD.length).getValues().forEach(function (r) {
    const code = cleanText_(r[0], 12).toUpperCase(); if (!/^[A-Z0-9_-]{1,12}$/.test(code)) return;
    const def = farmTabsDef_(code);
    farms.push({ code: code, name: cleanText_(r[1], 80) || code, addr: cleanText_(r[2], 160), mgr: cleanText_(r[3], 80), tabs: { d: cleanText_(r[4], 90) || def.d, s: cleanText_(r[5], 90) || def.s, f: cleanText_(r[6], 90) || def.f, l: cleanText_(r[7], 90) || def.l }, note: cleanText_(r[8], 240) });
  });
  if (ls && ls.getLastRow() >= 2) ls.getRange(2, 1, ls.getLastRow() - 1, LUA_HEAD.length).getValues().forEach(function (r) {
    const code = cleanText_(r[0], 20).toUpperCase(); if (!code) return;
    const n = function (v) { const x = Number(v); return isFinite(x) && v !== '' ? x : null; };
    luas.push({ code: code, farm: cleanText_(r[1], 12).toUpperCase(), name: cleanText_(r[2], 60) || code, breed: cleanText_(r[3], 40), start: isoOf_(r[4], tz), startEnd: isoOf_(r[5], tz), age: n(r[6]), birds: n(r[7]), price: n(r[8]), lay: isoOf_(r[9], tz), end: isoOf_(r[10], tz), cullN: n(r[11]), cullKg: n(r[12]), cullMoney: n(r[13]), note: cleanText_(r[14], 240), shares: cleanText_(r[15], 1000), cullTx: cleanText_(r[16], 40) });
  });
  luas.sort(function (a, b) { return (a.farm + a.start).localeCompare(b.farm + b.start); });
  return { farms: farms, luas: luas };
}
let CAT_ = null;
// Danh mục quá dài (> 9 KB) thì bỏ bản nhớ, mỗi lần đọc thẳng từ tab TRẠI / LỨA – không được để bản cũ nằm lại
function catStore_(c) {
  const p = PropertiesService.getScriptProperties(); CAT_ = c;
  try { p.setProperty('catalog', JSON.stringify(c)); } catch (e) { try { p.deleteProperty('catalog'); } catch (e2) { /* bỏ qua */ } }
}
function catRead_() {
  if (CAT_) return CAT_;
  const p = PropertiesService.getScriptProperties();
  try { const v = JSON.parse(p.getProperty('catalog') || 'null'); if (v && Array.isArray(v.farms)) return (CAT_ = v); } catch (e) { /* đọc lại tab */ }
  let c = { farms: [], luas: [] };
  try { c = catBuild_(SpreadsheetApp.getActiveSpreadsheet()); if (c.farms.length) catStore_(c); } catch (e) { /* chưa khởi tạo */ }
  return (CAT_ = c);
}
let WHO_ = null;   // người gửi yêu cầu đang xử lý (lọc danh mục theo trại được xem)
// Tài khoản nhập liệu không được xem tiền: bỏ giá mua gà, tiền bán gà loại, tỷ lệ vốn, ghi chú khỏi danh mục lứa trả về
function luaView_(l) {
  if (!WHO_ || WHO_.role !== 'entry') return l;
  return { code: l.code, farm: l.farm, name: l.name, breed: l.breed, start: l.start, startEnd: l.startEnd, age: l.age, birds: l.birds, lay: l.lay, end: l.end };
}
function catPublic_() { const c = catRead_(), ok = function (x) { return farmOk_(WHO_, x); }; return { farms: c.farms.filter(function (f) { return ok(f.code); }).map(function (f) { return { code: f.code, name: f.name, addr: f.addr, mgr: f.mgr, note: f.note, tabs: f.tabs }; }), luas: c.luas.filter(function (l) { return ok(l.farm); }).map(luaView_), all: !(WHO_ && WHO_.farms) }; }
// Trại cho yêu cầu: tài khoản bị giới hạn mà xin trại khác → trại được phép đầu tiên có trong danh mục
function farmPick_(who, code) {
  const want = String(code || '').toUpperCase();
  if (!who || !who.farms || who.farms.indexOf(want) >= 0) return want;
  const c = catRead_(), f = c.farms.filter(function (x) { return who.farms.indexOf(x.code) >= 0; })[0];
  return f ? f.code : who.farms[0];
}
// Chọn trại cho yêu cầu này: mã không có trong danh mục → trại đầu tiên (chưa khởi tạo → QN1 với tên tab V1)
function farmSet_(code) {
  const c = catRead_(), want = String(code || '').toUpperCase();
  const f = c.farms.filter(function (x) { return x.code === want; })[0] || c.farms[0] || { code: 'QN1', tabs: farmTabsDef_('QN1') };
  FARM_ = f.code; SHEET_NAME = f.tabs.d; SHEET_SALES = f.tabs.s; SHEET_FIN = f.tabs.f; SHEET_LAB = f.tabs.l;
  return f;
}
function catSheet_(ss, name, head) {
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#fde9c9'); sh.setFrozenRows(1); }
  return sh;
}
function catDate_(iso, ss) { return isDate_(iso) ? dateCell_(iso, ss) : ''; }
function catNum_(v) { if (v === '' || v === null || v === undefined) return ''; const n = Number(v); return isFinite(n) ? n : ''; }
// Ghi một trại / một lứa (thêm mới hoặc sửa theo mã). body.farmRow | body.luaRow | body.luaDel
function catSave_(body) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let newLua = '', luaCode = '';
  const findRow = function (sh, code) { const n = sh.getLastRow() - 1; if (n < 1) return 0; const v = sh.getRange(2, 1, n, 1).getValues(); for (let i = 0; i < n; i++) if (String(v[i][0]).trim().toUpperCase() === code) return i + 2; return 0; };
  if ((body.farmRow) && WHO_ && WHO_.farms) return out_({ ok: false, error: 'Tài khoản chỉ xem một số trại nên không thêm / sửa được trại.' });
  if (body.luaDel && WHO_ && WHO_.farms) { const x = catRead_().luas.filter(function (q) { return q.code === String(body.luaDel).toUpperCase(); })[0]; if (x && !farmOk_(WHO_, x.farm)) return out_({ ok: false, error: 'Bạn không quản lý trại này.' }); }
  if (body.farmRow) {
    const f = body.farmRow, code = cleanText_(f.code, 12).toUpperCase();
    if (!/^[A-Z0-9_-]{1,12}$/.test(code)) return out_({ ok: false, error: 'Mã trại chỉ gồm chữ không dấu / số, tối đa 12 ký tự (vd QN2).' });
    const sh = catSheet_(ss, SHEET_FARMS, FARM_HEAD), row = findRow(sh, code), def = farmTabsDef_(code);
    const old = row ? sh.getRange(row, 1, 1, FARM_HEAD.length).getValues()[0] : null;
    const vals = [code, lit_(cleanText_(f.name, 80) || code), lit_(cleanText_(f.addr, 160)), lit_(cleanText_(f.mgr, 80)), old ? old[4] || def.d : def.d, old ? old[5] || def.s : def.s, old ? old[6] || def.f : def.f, old ? old[7] || def.l : def.l, lit_(cleanText_(f.note, 240))];
    if (row) sh.getRange(row, 1, 1, vals.length).setValues([vals]); else sh.appendRow(vals);
    if (!row) farmTabsMake_(ss, code);
  } else if (body.luaRow || body.luaDel) {
    const l = body.luaRow || {}, code = cleanText_(body.luaDel || l.code, 20).toUpperCase();
    if (!/^[A-Z0-9_-]{1,20}$/.test(code)) return out_({ ok: false, error: 'Mã lứa chỉ gồm chữ không dấu / số / gạch ngang (vd QN1-L2).' });
    const sh = catSheet_(ss, SHEET_LUA, LUA_HEAD), row = findRow(sh, code);
    if (body.luaDel) {
      // Kiểm toán 05: lứa đã có khoản chi gán tay hoặc số liệu ngày thì KHÔNG xoá (tránh khoản chi mồ côi) – sửa ngày kết thúc thay vì xoá
      const x = catRead_().luas.filter(function (q) { return q.code === code; })[0];
      if (x) {
        const used = luaUse_(ss, x);
        if (used.chi || used.days || used.thu || used.sales) return out_({ ok: false, error: 'Không xoá được ' + (x.name || code) + ': đã có ' + [used.chi ? used.chi + ' khoản chi gán lứa này' : '', used.thu ? used.thu + ' khoản thu bán gà loại' : '', used.days ? used.days + ' ngày có số liệu' : '', used.sales ? used.sales + ' ngày xuất hàng' : ''].filter(String).join(', ') + '. Lứa đã có phát sinh được giữ lại để đối chiếu – hãy sửa ngày kết thúc lứa thay vì xoá.' });
      }
      if (row) sh.deleteRow(row);
    }
    else {
      const farm = cleanText_(l.farm, 12).toUpperCase();
      if (!farmOk_(WHO_, farm)) return out_({ ok: false, error: 'Bạn không quản lý trại ' + farm + '.' });
      if (!catRead_().farms.some(function (x) { return x.code === farm; })) return out_({ ok: false, error: 'Chưa có trại ' + farm + '.' });
      if (!isDate_(String(l.start || ''))) return out_({ ok: false, error: 'Cần ngày nhập gà của lứa.' });
      if (l.end && (!isDate_(String(l.end)) || l.end < l.start)) return out_({ ok: false, error: 'Ngày kết thúc không hợp lệ.' });
      // Kiểm toán 08: số không âm (số con là số nguyên), thứ tự ngày hợp lý. Ô trống = chưa khai báo (khác số 0).
      const bad = luaCheck_(l); if (bad) return out_({ ok: false, error: bad });
      // Kiểm toán 04: sửa ngày nhập / tuổi / số gà của lứa đã có → tính lại cột dẫn xuất (tuổi, còn lại) trong khoảng lứa
      const old0 = catRead_().luas.filter(function (x) { return x.code === code; })[0];
      if (old0 && old0.farm !== farm) return out_({ ok: false, error: 'Mã lứa ' + code + ' đã dùng cho trại ' + old0.farm + '. Hãy đặt mã khác (vd ' + farm + '-L1).' });
      var wasLinked = !!(old0 && old0.cullTx);
      if (old0 && Number(old0.birds) > 0 && (l.birds === '' || l.birds === null || l.birds === undefined)) return out_({ ok: false, error: 'Không bỏ trống số gà nhập của lứa đã khai báo (' + Number(old0.birds).toLocaleString('vi-VN') + ' con). Hãy sửa thành số đúng.' });
      // z19 (kiểm toán P1 – sửa ở hai thiết bị): app gửi kèm giá trị cũ của các ô bán gà loại; người khác vừa sửa thì từ chối, không ghi đè
      if (old0 && l.old && typeof l.old === 'object') {
        const sameV = function (a, b) { return String(a == null ? '' : a) === String(b == null ? '' : b); };
        if (!['end', 'cullN', 'cullKg', 'cullMoney'].every(function (k) { return sameV(old0[k], l.old[k]); })) return out_({ ok: false, error: 'Lứa ' + (old0.name || code) + ' vừa được sửa ở máy khác. Đã tải lại danh mục, hãy mở lại lứa rồi sửa.', cat: catPublic_() });
      }
      var resetOld = null;
      if (old0 && (old0.start !== l.start || Number(old0.age || 0) !== Number(l.age || 0) || Number(old0.birds || 0) !== Number(l.birds || 0))) {
        resetOld = old0;
        if (old0.start < l.start) {   // dời ngày nhập về sau: các ngày cũ phải chưa có số liệu
          const used = luaUse_(ss, { farm: farm, start: old0.start, end: shiftKey_(l.start, -1) }, true);
          if (used.days) return out_({ ok: false, error: 'Không dời ngày nhập về ' + l.start.split('-').reverse().join('/') + ': đã có số liệu ngày ' + used.first.split('-').reverse().join('/') + ' trước ngày đó.' });
        }
      }
      const others = catRead_().luas.filter(function (x) { return x.farm === farm && x.code !== code; });
      const clash = others.filter(function (x) { return l.start <= (x.end || '9999-12-31') && (l.end || '9999-12-31') >= x.start; })[0];
      if (clash) return out_({ ok: false, error: 'Trùng thời gian với ' + clash.name + ' (' + clash.code + '): mỗi trại nuôi từng lứa một.' });
      const vals = [code, farm, lit_(cleanText_(l.name, 60) || code), lit_(cleanText_(l.breed, 40)), catDate_(l.start, ss), catDate_(l.startEnd, ss), catNum_(l.age), catNum_(l.birds), catNum_(l.price), catDate_(l.lay, ss), catDate_(l.end, ss), catNum_(l.cullN), catNum_(l.cullKg), catNum_(l.cullMoney), lit_(cleanText_(l.note, 240)), lit_(cleanText_(l.shares, 1000))];
      if (row) sh.getRange(row, 1, 1, vals.length).setValues([vals]); else sh.appendRow(vals);
      newLua = row ? '' : code; luaCode = code;
    }
    // z19 (kiểm toán P0 + P1): lứa ĐÃ liên kết khoản thu bán gà loại (mã giao dịch) → mọi lần lưu đều đồng bộ khoản thu đó (sửa tiền, ngày, về 0);
    // lứa chưa từng chọn ghi thu thì giữ nguyên lựa chọn (chỉ ghi khi người dùng chọn cullRec)
    var cullWant = !!body.luaRow && !body.luaDel && (body.cullRec === true || wasLinked === true);
  } else return out_({ ok: false, error: 'Thiếu dữ liệu.' });
  SpreadsheetApp.flush();
  const c = catBuild_(ss); catStore_(c);
  let rows = null, cull = null;
  if (luaCode) {
    try { if (resetOld && resetOld.start < String(body.luaRow.start)) luaClear_(ss, resetOld.farm, resetOld.start, shiftKey_(String(body.luaRow.start), -1)); rows = luaRows_(ss, luaCode, !!newLua || !!resetOld); }
    catch (e) { rows = { error: String(e && e.message || e) }; }
  }
  // Kiểm toán 10: kết thúc lứa + ghi tiền bán gà loại trong CÙNG một yêu cầu; dòng thu mang mã lứa nên lưu lại không ghi trùng
  if (luaCode && cullWant) { try { cull = cullThu_(ss, luaCode, body); } catch (e) { cull = { error: String(e && e.message || e) }; } }
  // Kiểm toán 09: tạo dòng ngày lỗi → báo rõ (incomplete) để app hiện nút "Tạo bù"; z19: dòng nghi trùng (conflict) cũng chưa hoàn tất
  return out_({ ok: true, cat: catPublic_(), rows: rows, cull: cull, incomplete: !!(rows && rows.error) || !!(cull && (cull.error || cull.conflict)) });
}
// Kiểm tra số liệu một lứa (Kiểm toán 08)
function luaCheck_(l) {
  const num = function (k, name, int) { const v = l[k]; if (v === '' || v === null || v === undefined) return ''; const n = Number(v); if (!isFinite(n) || n < 0) return name + ' phải là số không âm.'; if (int && Math.floor(n) !== n) return name + ' phải là số nguyên.'; return ''; };
  const e = num('birds', 'Số gà nhập', true) || num('age', 'Tuổi khi nhập') || num('price', 'Giá mua/con') || num('cullN', 'Số gà loại bán', true) || num('cullKg', 'Số kg gà loại') || num('cullMoney', 'Tiền bán gà loại');
  if (e) return e;
  // z19 (kiểm toán P1 – đàn bằng 0): lứa phải có gà; ô trống = chưa khai báo, số 0 bị chặn (tránh bảng ngày giữ số cũ)
  if (l.birds !== '' && l.birds !== null && l.birds !== undefined && Number(l.birds) === 0) return 'Số gà nhập phải lớn hơn 0 (để trống nếu chưa biết).';
  for (const k of ['startEnd', 'lay', 'end']) if (l[k] && !isDate_(String(l[k]))) return 'Ngày không hợp lệ (' + k + ').';
  if (l.startEnd && l.startEnd < l.start) return 'Ngày nhập xong phải từ ngày nhập gà trở đi.';
  if (l.lay && l.lay < l.start) return 'Ngày đẻ đầu phải từ ngày nhập gà trở đi.';
  if (l.end && l.lay && l.end < l.lay) return 'Ngày kết thúc phải sau ngày đẻ đầu.';
  if (l.end && l.startEnd && l.end < l.startEnd) return 'Ngày kết thúc phải sau ngày nhập xong.';
  return '';
}
// Lứa đã được dùng chưa: số khoản chi gán tay (cột E) và số ngày có số liệu (cột E..K khác 0) trong khoảng ngày của lứa
function luaUse_(ss, l, daysOnly) {
  const f = catRead_().farms.filter(function (x) { return x.code === l.farm; })[0], out = { chi: 0, days: 0, first: '' }; if (!f) return out;
  if (!daysOnly && l.code) { const fs = ss.getSheetByName(f.tabs.f); if (fs && fs.getLastRow() >= FIRST_ROW) fs.getRange(FIRST_ROW, 5, fs.getLastRow() - FIRST_ROW + 1, 1).getValues().forEach(function (r) { if (String(r[0]).trim().toUpperCase() === l.code) out.chi++; }); }
  // z19 (kiểm toán P1 – xoá lứa): khoản thu bán gà loại đã liên kết (mã giao dịch) hoặc mang mã lứa, và ngày xuất hàng có số liệu
  if (!daysOnly && l.code) {
    out.thu = 0; out.sales = 0;
    if (l.cullTx) out.thu++;
    const fs2 = ss.getSheetByName(f.tabs.f);
    if (!l.cullTx && fs2 && fs2.getLastRow() >= FIRST_ROW) fs2.getRange(FIRST_ROW, 7, fs2.getLastRow() - FIRST_ROW + 1, 1).getValues().forEach(function (r) { if (String(r[0]).indexOf('[' + l.code + ']') >= 0) out.thu++; });
    const s = ss.getSheetByName(f.tabs.s);
    if (s) { const st = readDates_(ss, s); if (st.count) { const sv = s.getRange(FIRST_ROW, 2, st.count, 6).getValues(), to0 = l.end || '9999-12-31'; st.keys.forEach(function (k, i) { if (k && k >= l.start && k <= to0 && [0, 1, 4, 5].some(function (j) { const x = sv[i][j]; return x !== '' && x !== null && Number(x) !== 0; })) out.sales++; }); } }
  }
  const d = ss.getSheetByName(f.tabs.d); if (!d) return out;
  const dt = readDates_(ss, d); if (!dt.count) return out;
  const v = d.getRange(FIRST_ROW, 5, dt.count, 7).getValues(), to = l.end || '9999-12-31';
  dt.keys.forEach(function (k, i) { if (k && k >= l.start && k <= to && v[i].some(function (x) { return x !== '' && x !== null && Number(x) !== 0; })) { out.days++; if (!out.first) out.first = k; } });
  return out;
}
// Ngày trống chuồng sau khi dời ngày nhập: bỏ tuổi / còn lại / tỷ lệ (chỉ khi chưa có số liệu – đã kiểm tra trước)
function luaClear_(ss, farm, from, to) {
  const f = catRead_().farms.filter(function (x) { return x.code === farm; })[0]; if (!f) return;
  const d = ss.getSheetByName(f.tabs.d); if (!d) return;
  const dt = readDates_(ss, d), a = dt.rowOf[from], b = dt.rowOf[to]; if (!a || !b || b < a) return;
  d.getRange(a, 2, b - a + 1, 4).setValues(Array.from({ length: b - a + 1 }, function () { return ['', '', '', '']; }));
  d.getRange(a, 12, b - a + 1, 1).setValues(Array.from({ length: b - a + 1 }, function () { return ['']; }));
}
// Ghi / sửa / bỏ khoản thu bán gà loại của một lứa (z19 – kiểm toán P0/P1).
// KHOÁ liên kết = mã giao dịch riêng: lưu ở cột Q tab LỨA và ở GHI CHÚ (note) ô nội dung của dòng thu (đi theo dòng khi chèn / sắp xếp).
// KHÔNG dùng nội dung tự do làm khoá: dòng thu khác có chữ [mã lứa] (vd "Hoàn tiền cám [QN1-L2]") không bao giờ bị ghi đè.
// - Đã liên kết: tìm đúng MỘT dòng mang mã → sửa ngày / nội dung / tiền; tiền về 0 hoặc bỏ ngày kết thúc → xoá nội dung dòng đó (không xoá hàng).
// - Chưa liên kết: có dòng cũ nghi là tiền bán gà của lứa (chứa [mã lứa]) → KHÔNG ghi, trả danh sách để người dùng đối chiếu rồi chọn
//   opt.cullLink = số dòng cần nối, hoặc opt.cullNew = true để ghi dòng mới. Không có dòng nghi → ghi dòng mới + gắn mã.
// - Gửi lại cùng yêu cầu: tìm thấy dòng theo mã → sửa đúng dòng đó, không ghi trùng. Ghi xong đọc lại để đối chiếu hai nguồn.
const CULL_NOTE = 'TT2-GD:';
function cullThu_(ss, code, opt) {
  opt = opt || {};
  const l = catRead_().luas.filter(function (x) { return x.code === code; })[0];
  if (!l) return null;
  const f = catRead_().farms.filter(function (x) { return x.code === l.farm; })[0]; if (!f) return { error: 'không thấy trại ' + l.farm };
  const sh = ss.getSheetByName(f.tabs.f); if (!sh) return { error: 'không thấy tab "' + f.tabs.f + '" – hãy khôi phục tab rồi bấm Làm bù' };
  const tz = ss.getSpreadsheetTimeZone(), tag = '[' + code + ']', want = !!(l.end && Number(l.cullMoney) > 0);
  const text = 'Bán gà loại ' + (l.name || code) + (l.cullN ? ' (' + Number(l.cullN).toLocaleString('vi-VN') + ' con' + (l.cullKg ? ', ' + Number(l.cullKg).toLocaleString('vi-VN') + ' kg' : '') + ')' : '') + ' ' + tag;
  const last = sh.getLastRow(), n = last >= FIRST_ROW ? last - FIRST_ROW + 1 : 0;
  const vals = n ? sh.getRange(FIRST_ROW, 6, n, 3).getValues() : [], notes = n ? sh.getRange(FIRST_ROW, 7, n, 1).getNotes() : [];
  const noteOf = function (i) { return String(notes[i] && notes[i][0] || '').trim(); };
  const info = function (i) { return { row: FIRST_ROW + i, date: dateKeyAny_(vals[i][0], tz) || '', text: String(vals[i][1] || ''), amount: Math.round(Number(vals[i][2]) || 0) }; };
  let id = l.cullTx || '', row = 0;
  if (id) {
    const hit = []; for (let i = 0; i < n; i++) if (noteOf(i) === CULL_NOTE + id) hit.push(i);
    if (hit.length > 1) return { error: 'có ' + hit.length + ' dòng thu cùng mã giao dịch ' + id + ' (dòng ' + hit.map(function (i) { return FIRST_ROW + i; }).join(', ') + ') – hãy đối chiếu trong Sheet, giữ một dòng' };
    if (hit.length) {
      row = FIRST_ROW + hit[0];
      // z21 (P0-01): dòng mang mã nhưng nội dung không còn là tiền bán gà của lứa (bị ghi khoản khác vào) → DỪNG, không ghi đè
      const t0 = String(vals[hit[0]][1] || '').trim();
      if (t0 && t0.indexOf(tag) < 0) return { error: 'dòng ' + row + ' mang mã giao dịch ' + id + ' nhưng nội dung đã khác ("' + t0.slice(0, 60) + '") – không ghi đè. Hãy đối chiếu dòng này trong Sheet' };
    }
    else if (want && !opt.cullNew) return { conflict: [], lost: true, id: id, error: 'dòng thu bán gà loại đã liên kết (mã ' + id + ') không còn trong sổ' };
  } else if (want) {
    if (opt.cullLink) {
      const r = Math.floor(Number(opt.cullLink)), i = r - FIRST_ROW;
      if (!(i >= 0 && i < n) || !String(vals[i][1] || '').trim()) return { error: 'dòng ' + r + ' không phải khoản thu hợp lệ' };
      if (noteOf(i).indexOf(CULL_NOTE) === 0) return { error: 'dòng ' + r + ' đã liên kết với giao dịch khác' };
      // z21 (tái kiểm toán P0-02): đọc lại dưới khoá, so với BẢN CHỤP dòng người dùng đã thấy (ngày, nội dung, số tiền) + phải còn [mã lứa].
      // Lệch (máy khác sửa / sắp xếp lại sổ) → KHÔNG ghi, trả danh sách mới để chọn lại. Không đoán theo số dòng.
      const snap = opt.cullSnap, cur = info(i), norm = function (t) { return String(t == null ? '' : t).replace(/\s+/g, ' ').trim(); };
      const same = snap && typeof snap === 'object' && String(snap.date || '') === cur.date && norm(snap.text) === norm(cur.text) && Math.round(Number(snap.amount) || 0) === cur.amount;
      if (!same || cur.text.indexOf(tag) < 0) {
        const sus = []; for (let j = 0; j < n; j++) if (String(vals[j][1] || '').indexOf(tag) >= 0 && noteOf(j).indexOf(CULL_NOTE) !== 0) sus.push(info(j));
        return { conflict: sus, stale: true, error: snap ? 'dòng ' + r + ' đã thay đổi so với lúc chọn – chưa ghi, hãy chọn lại' : 'thiếu thông tin dòng đã chọn – hãy tải lại app rồi chọn lại' };
      }
      row = r;
    } else if (!opt.cullNew) {
      const sus = []; for (let i = 0; i < n; i++) if (String(vals[i][1] || '').indexOf(tag) >= 0 && noteOf(i).indexOf(CULL_NOTE) !== 0) sus.push(info(i));
      if (sus.length) return { conflict: sus };   // chưa ghi gì: chờ người dùng đối chiếu
    }
  }
  if (!want) {   // tiền về 0 / bỏ ngày kết thúc: bỏ khoản thu đã liên kết (xoá nội dung, giữ hàng như finClear)
    if (!row) return null;
    sh.getRange(row, 6, 1, 3).clearContent(); sh.getRange(row, 7).setNote('');
    cullTxSet_(ss, code, '');
    const keep = FARM_; farmSet_(l.farm); bumpGen_(['S']); farmSet_(keep);
    return { row: row, cleared: true, amount: 0 };
  }
  const isNew = !row;
  if (!row) row = cullFreeRow_(sh, lastRowOf_(sh, [6, 7, 8]) + 1);
  if (!id) id = 'BGL-' + code + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  const rng = sh.getRange(row, 6, 1, 3), amt = Math.round(Number(l.cullMoney));
  rng.setValues([[dateCell_(l.end, ss), lit_(text), amt]]); rng.setNumberFormats([['dd/MM/yyyy', 'General', '#,##0']]);
  sh.getRange(row, 7).setNote(CULL_NOTE + id);
  if (id !== l.cullTx) cullTxSet_(ss, code, id);
  SpreadsheetApp.flush();
  // đối chiếu hai nguồn: đọc lại dòng vừa ghi
  const back = sh.getRange(row, 6, 1, 3).getValues()[0], okBack = (dateKeyAny_(back[0], tz) || '') === l.end && Math.round(Number(back[2]) || 0) === amt && String(sh.getRange(row, 7).getNotes()[0][0] || '') === CULL_NOTE + id;
  const keep = FARM_; farmSet_(l.farm); bumpGen_(['S']); farmSet_(keep);
  if (!okBack) return { row: row, error: 'đọc lại dòng ' + row + ' không khớp danh mục lứa' };
  return { row: row, updated: !isNew, id: id, amount: amt, date: l.end };
}
// Ghi mã giao dịch vào cột Q tab LỨA và dựng lại danh mục
function cullTxSet_(ss, code, id) {
  const sh = catSheet_(ss, SHEET_LUA, LUA_HEAD), n = sh.getLastRow() - 1, v = n > 0 ? sh.getRange(2, 1, n, 1).getValues() : [];
  let row = 0; for (let i = 0; i < v.length; i++) if (String(v[i][0]).trim().toUpperCase() === code) { row = i + 2; break; }
  if (!row) return;
  if (String(sh.getRange(1, 17).getValue() || '').trim() === '') sh.getRange(1, 17).setValue(LUA_HEAD[16]);
  sh.getRange(row, 17).setValue(id);
  SpreadsheetApp.flush();
  const c = catBuild_(ss); catStore_(c);
}
/* Dòng ngày cho một lứa: tab số liệu ngày và tab xuất hàng của trại phải có sẵn một dòng cho mỗi ngày thì app mới ghi được.
 * - Thêm các ngày còn thiếu ở CUỐI tab, đến ngày kết thúc lứa (đang nuôi: ngày nhập + LUA_DAYS ngày). Ngày trống giữa hai lứa cũng được thêm (chỉ có ngày).
 * - Lứa MỚI: ở dòng ngày nhập gà ghi Còn lại = số gà nhập, cột Ngày tuổi đếm lại từ tuổi khi nhập. Không đụng số liệu đã nhập.
 * - Tab xuất hàng: thêm ngày từ ngày đẻ đầu (hoặc ngày nhập) kèm công thức thành tiền; dòng TỔNG (dòng 2) được nới tới dòng cuối. */
const LUA_DAYS = 640;   // ~21 tháng
function luaRows_(ss, code, isNew) {
  const c = catRead_(), l = c.luas.filter(function (x) { return x.code === code; })[0];
  if (!l || !isDate_(l.start)) return null;
  const f = c.farms.filter(function (x) { return x.code === l.farm; })[0]; if (!f) return null;
  const far = shiftKey_(l.start, LUA_DAYS - 1), soon = shiftKey_(todayVn_(), 60);   // lứa nuôi quá 640 ngày chưa kết thúc: luôn còn sẵn dòng cho 60 ngày tới
  const to = l.end || (far > soon ? far : soon), age0 = (Number(l.age) || 0) * 7, res = { d: 0, s: 0 };
  const lastKey = function (dt) { for (let i = dt.keys.length - 1; i >= 0; i--) if (dt.keys[i]) return { key: dt.keys[i], row: FIRST_ROW + i }; return { key: '', row: FIRST_ROW - 1 }; };
  const between = function (a, b) { const out = []; for (let k = a; k <= b; k = shiftKey_(k, 1)) out.push(k); return out; };
  // 1) tab số liệu ngày
  const d = ss.getSheetByName(f.tabs.d), s = ss.getSheetByName(f.tabs.s);
  // z19 (kiểm toán P1 – thiếu tab): thiếu tab bắt buộc thì báo lỗi rõ (không trả ok với 0 dòng)
  const miss = [d ? '' : f.tabs.d, s ? '' : f.tabs.s].filter(String);
  if (miss.length) throw new Error('không thấy tab ' + miss.map(function (x) { return '"' + x + '"'; }).join(', ') + ' – hãy khôi phục tab rồi bấm Làm bù');
  if (d) {
    const dt = readDates_(ss, d), last = lastKey(dt);
    const add = between(last.key ? shiftKey_(last.key, 1) : l.start, to);
    if (add.length) {
      const r0 = last.row + 1, n = add.length, ageOf = function (k) { return k >= l.start ? age0 + Math.round((Date.parse(k) - Date.parse(l.start)) / 86400000) : ''; };
      d.getRange(r0, 1, n, 2).setValues(add.map(function (k) { return [dateCell_(k, ss), ageOf(k)]; }));
      d.getRange(r0, 5, n, 1).setValues(add.map(function (k) { return [k >= l.start ? 0 : '']; }));
      d.getRange(r0, 3, n, 2).setFormulas(add.map(function (k, i) { const r = r0 + i; return k >= l.start ? ['=B' + r + '/7', k === l.start ? '' : '=D' + (r - 1) + '-E' + r] : ['', '']; }));
      d.getRange(r0, 12, n, 1).setFormulas(add.map(function (k, i) { const r = r0 + i; return [k >= l.start ? '=(F' + r + '+H' + r + '+I' + r + ')/(D' + r + '/100)' : '']; }));
      const si = add.indexOf(l.start); if (si >= 0 && l.birds) d.getRange(r0 + si, 4).setValue(l.birds);
      res.d = n;
    }
    if (isNew) {   // lứa mới HOẶC sửa ngày nhập / tuổi / số gà – ngày nhập gà đã có dòng (trại nuôi tiếp lứa sau trên cùng tab): đặt lại tuổi và số gà từ dòng đó
      const dt2 = readDates_(ss, d), r = dt2.rowOf[l.start];
      if (r && (!add.length || r < last.row + 1)) {
        const endRow = Math.min(last.row, dt2.rowOf[to] || last.row), n = endRow - r + 1;
        if (n > 0) {
          d.getRange(r, 2, n, 1).setValues(Array.from({ length: n }, function (_, i) { return [age0 + i]; }));
          d.getRange(r, 3, n, 1).setFormulas(Array.from({ length: n }, function (_, i) { return ['=B' + (r + i) + '/7']; }));
          if (n > 1) d.getRange(r + 1, 4, n - 1, 1).setFormulas(Array.from({ length: n - 1 }, function (_, i) { return ['=D' + (r + i) + '-E' + (r + i + 1)]; }));
          if (l.birds) d.getRange(r, 4).setValue(l.birds);
        }
      }
    }
  }
  // 2) tab xuất hàng
  if (s) {
    const st = readDates_(ss, s), last = lastKey(st), from = l.lay && l.lay >= l.start ? l.lay : l.start;
    const add = between(last.key ? shiftKey_(last.key, 1) : from, to);
    if (add.length) {
      const r0 = last.row + 1, n = add.length;
      s.getRange(r0, 1, n, 1).setValues(add.map(function (k) { return [dateCell_(k, ss)]; }));
      s.getRange(r0, 4, n, 1).setFormulas(add.map(function (k, i) { return ['=B' + (r0 + i) + '*C' + (r0 + i)]; }));
      s.getRange(r0, 8, n, 2).setFormulas(add.map(function (k, i) { const r = r0 + i; return ['=F' + r + '*G' + r, '=D' + r + '+H' + r]; }));
      const endRow = r0 + n - 1, hf = s.getRange(2, 1, 1, 9).getFormulas()[0];
      hf.forEach(function (fx, j) { const m = String(fx).match(/^=SUM\(([A-Z])3:([A-Z])(\d+)\)$/i); if (m && m[1].toUpperCase() === m[2].toUpperCase() && +m[3] < endRow) s.getRange(2, j + 1).setFormula('=SUM(' + m[1] + '3:' + m[1] + endRow + ')'); });
      res.s = n;
    }
  }
  if (res.d || res.s || isNew) { const keep = FARM_; farmSet_(l.farm); bumpGen_(); farmSet_(keep); }
  return res;
}
// Mỗi ngày một lần (lúc có người đăng nhập): bổ sung dòng ngày cho lứa mới nhất của trại → không bao giờ hết dòng để nhập
function rowsAuto_() {
  try {
    const p = PropertiesService.getScriptProperties(), k = fk_('rowsChk'), today = todayVn_();
    if (p.getProperty(k) === today) return;
    const lk = LockService.getScriptLock(); if (!lk.tryLock(3000)) return;
    try {
      const ls = catRead_().luas.filter(function (x) { return x.farm === FARM_; }), l = ls[ls.length - 1];
      if (l) luaRows_(SpreadsheetApp.getActiveSpreadsheet(), l.code, false);
      p.setProperty(k, today);   // Kiểm toán 09: chỉ đánh dấu đã làm SAU khi tạo dòng xong (lỗi thì lần đăng nhập sau thử lại)
    } finally { lk.releaseLock(); }
  } catch (e) { /* bỏ qua: lần đăng nhập sau thử lại */ }
}
/* So sánh lứa (Bước 5): đọc tab số liệu ngày của các trại được xem, gom theo lứa:
 * số gà còn lại = số gà nhập − chết/loại cộng dồn từ ngày nhập; tỷ lệ đẻ = (trắng + vỡ + huỷ) / gà còn lại (như app);
 * theo tuần tuổi: tỷ lệ đẻ trung bình của tuần. */
function luaStats_(who) {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), c = catRead_(), keep = FARM_, out = [];
  c.farms.filter(function (f) { return farmOk_(who, f.code); }).forEach(function (f) {
    const luas = c.luas.filter(function (l) { return l.farm === f.code && isDate_(l.start); }); if (!luas.length) return;
    const sh = ss.getSheetByName(f.tabs.d); if (!sh) return;
    const dt = readDates_(ss, sh); if (!dt.count) return;
    const v = sh.getRange(FIRST_ROW, 1, dt.count, 11).getValues(), n = function (x) { const y = Number(x); return isFinite(y) && x !== '' ? y : 0; };
    luas.forEach(function (l) {
      const to = l.end || todayVn_(), age0 = (Number(l.age) || 0) * 7, wk = {};
      let left = Math.max(0, Math.floor(Number(l.birds) || 0)), deaths = 0, eggs = 0, lay = 0, feed = 0, days = 0, rateSum = 0, rateN = 0, firstEgg = '';
      dt.keys.forEach(function (k, i) {
        if (!k || k < l.start || k > to) return;
        const r = v[i], de = Math.min(n(r[4]), left); left -= de; deaths += de; days++;
        const e = n(r[5]) + n(r[7]), le = e + n(r[8]); eggs += e + n(r[6]); feed += n(r[9]);
        if (le > 0 && !firstEgg) firstEgg = k;
        if (le > 0 && left > 0) {
          const rate = le / left * 100, w = Math.floor((age0 + Math.round((Date.parse(k) - Date.parse(l.start)) / 864e5)) / 7);
          rateSum += rate; rateN++; lay += le;
          const o = wk[w] || (wk[w] = { s: 0, n: 0 }); o.s += rate; o.n++;
        }
      });
      const weeks = Object.keys(wk).map(Number).sort(function (a, b) { return a - b; }).map(function (w) { return [w, Math.round(wk[w].s / wk[w].n * 10) / 10]; });
      const peak = weeks.reduce(function (m, x) { return x[1] > m[1] ? x : m; }, [0, 0]);
      out.push({ code: l.code, farm: f.code, farmName: f.name, name: l.name, breed: l.breed, start: l.start, end: l.end, birds: Number(l.birds) || 0, left: left, days: days, deaths: deaths, eggs: eggs, feed: Math.round(feed), firstEgg: firstEgg, avgRate: rateN ? Math.round(rateSum / rateN * 10) / 10 : null, rateDays: rateN,   // tỷ lệ đẻ TB: chỉ ngày có trứng (Liam chốt 15/12) – rateDays = số ngày dùng để tính
        peakRate: peak[1] || null, peakWeek: peak[1] ? peak[0] : null, weeks: weeks, cullN: l.cullN, cullMoney: l.cullMoney });
    });
  });
  farmSet_(keep);
  return out;
}
/* GIÁ THAM KHẢO (giá trứng các trại khác, vd Liên Trường): tab chung cho mọi trại, lưu lâu dài để đối chiếu và dự đoán giá năm sau.
 * Cột: Ngày | Nguồn | Giá trắng | Giá đỏ | Ghi chú | Người nhập. Mỗi (ngày, nguồn) một dòng; ghi lại cùng ngày + nguồn thì sửa dòng cũ. */
const SHEET_PREF = 'GIÁ THAM KHẢO', PREF_HEAD = ['Ngày', 'Nguồn', 'Giá trắng', 'Giá đỏ', 'Ghi chú', 'Người nhập'];
function priceRefRead_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(SHEET_PREF); if (!sh || sh.getLastRow() < 2) return [];
  const tz = ss.getSpreadsheetTimeZone(), n = function (v) { const x = Number(v); return isFinite(x) && v !== '' && x > 0 ? Math.round(x) : 0; };
  return sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().map(function (r) { return { date: isoOf_(r[0], tz), src: cleanText_(r[1], 40), w: n(r[2]), r: n(r[3]), note: cleanText_(r[4], 120) }; })
    .filter(function (x) { return x.date && x.src && (x.w || x.r); }).sort(function (a, b) { return a.date.localeCompare(b.date); });
}
function priceRefSet_(who, body) {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), sh = catSheet_(ss, SHEET_PREF, PREF_HEAD), tz = ss.getSpreadsheetTimeZone();
  const list = (Array.isArray(body.rows) ? body.rows : []).slice(0, 2000), n = function (v) { const x = Number(v); return isFinite(x) && x > 0 && x < 100000 ? Math.round(x) : ''; };
  const last = sh.getLastRow(), cur = last >= 2 ? sh.getRange(2, 1, last - 1, 2).getValues() : [], at = {};
  cur.forEach(function (r, i) { const k = isoOf_(r[0], tz) + '|' + cleanText_(r[1], 40).toLowerCase(); if (k.length > 2) at[k] = i + 2; });
  let saved = 0, del = [];
  list.forEach(function (x) {
    const d = String(x.date || ''), src = cleanText_(x.src, 40); if (!isDate_(d) || !src) return;
    const k = d + '|' + src.toLowerCase(), row = at[k];
    if (x.del) { if (row) del.push(row); return; }
    const w = n(x.w), r = n(x.r); if (w === '' && r === '') return;
    const vals = [dateCell_(d, ss), lit_(src), w, r, lit_(cleanText_(x.note, 120)), lit_(who.name)];
    if (row) sh.getRange(row, 1, 1, 6).setValues([vals]); else { sh.appendRow(vals); at[k] = sh.getLastRow(); }
    saved++;
  });
  del.sort(function (a, b) { return b - a; }).forEach(function (r) { sh.deleteRow(r); });
  SpreadsheetApp.flush();
  return out_({ ok: true, saved: saved, deleted: del.length, rows: priceRefRead_() });
}
/** Chạy tay trong Apps Script nếu cần: bổ sung dòng ngày cho mọi lứa (không xoá / không ghi đè số liệu). */
function themDongNgay() {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), out = [];
  catRead_().luas.forEach(function (l) { try { out.push(l.code + ': ' + JSON.stringify(luaRows_(ss, l.code, false))); } catch (e) { out.push(l.code + ': LỖI ' + (e && e.message || e)); } });
  Logger.log(out.join('\n'));
}
// Trại mới: tạo bộ tab theo mẫu của trại đầu tiên (giữ dòng tiêu đề + công thức dòng 1–2, bỏ dữ liệu)
function farmTabsMake_(ss, code) {
  const t = farmTabsDef_(code), src = catRead_().farms[0], st = src ? src.tabs : V1_TABS;
  [['d', st.d], ['s', st.s], ['f', st.f]].forEach(function (x) {
    if (ss.getSheetByName(t[x[0]])) return;
    const from = ss.getSheetByName(x[1]);
    if (!from) { ss.insertSheet(t[x[0]]); return; }
    const sh = from.copyTo(ss).setName(t[x[0]]);
    if (sh.getLastRow() >= FIRST_ROW) {
      const rg = sh.getRange(FIRST_ROW, 1, sh.getLastRow() - FIRST_ROW + 1, sh.getMaxColumns()); rg.clearContent();
      try { rg.clearNote(); } catch (e) { /* ghi chú ô không ảnh hưởng số liệu */ }   // không mang mã giao dịch bán gà loại của trại cũ sang trại mới
    }
  });
}

/**
 * KHỞI TẠO V2 – CHẠY MỘT LẦN trong Apps Script của Sheet MỚI (chọn hàm khoiTaoV2 → Chạy):
 *  1) tạo tab TRẠI (QN1) và LỨA (QN1-L1: nhập 05–17/06/2026, đẻ đầu 20/06/2026);
 *  2) CHÉP 4 tab của app V1 (số liệu ngày, xuất hàng, thu chi, xét nghiệm) từ Sheet "Gà Đẻ Trứng QB" sang (chỉ đọc Sheet cũ,
 *     tab nào đã có trong Sheet mới thì bỏ qua → chạy lại không chép đè).
 * App V1 vẫn chạy trên Sheet cũ như thường.
 */
function khoiTaoV2() {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), log = [];
  const fs = catSheet_(ss, SHEET_FARMS, FARM_HEAD), ls = catSheet_(ss, SHEET_LUA, LUA_HEAD);
  if (fs.getLastRow() < 2) { const t = farmTabsDef_('QN1'); fs.appendRow(['QN1', 'Trang trại Quảng Ninh 1', '', '', t.d, t.s, t.f, t.l, '']); log.push('Đã tạo trại QN1'); }
  if (ls.getLastRow() < 2) { ls.appendRow(['QN1-L1', 'QN1', 'Lứa 1', 'CP-T1', dateCell_('2026-06-05', ss), dateCell_('2026-06-17', ss), 16, DEFAULT_FLOCK, '', dateCell_('2026-06-20', ss), '', '', '', '', 'Bắt đầu từ lúc nhập gà đầu tiên (Mua gà 1)']); log.push('Đã tạo lứa QN1-L1'); }
  let v1 = null; try { v1 = SpreadsheetApp.openById(V1_SHEET_ID); } catch (e) { log.push('KHÔNG mở được Sheet V1: ' + e.message); }
  if (v1) [V1_TABS.d, V1_TABS.s, V1_TABS.f, V1_TABS.l].forEach(function (name) {
    if (ss.getSheetByName(name)) { log.push('Đã có tab ' + name + ' – bỏ qua'); return; }
    const src = v1.getSheetByName(name);
    if (!src) { log.push('Sheet V1 không có tab ' + name); return; }
    src.copyTo(ss).setName(name); log.push('Đã chép tab ' + name + ' (' + src.getLastRow() + ' dòng)');
  });
  ss.getSheets().forEach(function (sh) { if (/^(Sheet1|Trang tính1|Trang tính 1)$/.test(sh.getName()) && sh.getLastRow() === 0 && ss.getSheets().length > 1) { ss.deleteSheet(sh); log.push('Đã xoá tab trống ' + sh.getName()); } });
  SpreadsheetApp.flush();
  ss.setActiveSheet(fs); ss.moveActiveSheet(1); ss.setActiveSheet(ls); ss.moveActiveSheet(2);
  const c = catBuild_(ss); catStore_(c);
  try { CacheService.getScriptCache().removeAll(['gen@QN1', 'genF@QN1', 'genS@QN1', 'genL@QN1']); } catch (e) { /* bỏ qua */ }
  log.push('Danh mục: ' + c.farms.length + ' trại, ' + c.luas.length + ' lứa');
  Logger.log(log.join('\n'));
}


/* ================= TỰ NẠP BẢN MỚI TỪ GITHUB ================= */
const GH_URL = APP_URL + 'Code.gs';   // Code.gs trên GitHub Pages
const GH_GIAY = 300;                  // 5 phút kiểm tra GitHub một lần
const GH_KHOA = 'ghCode';             // khoá đệm + bản tốt gần nhất (Script Properties)
let GH_MOD_ = undefined;              // undefined: chưa xét; null: dùng chính file này; object: bản từ GitHub

function ghTai_(etag) {   // tải Code.gs từ GitHub; chỉ nhận code có handle_ và SERVER_VERSION. Có etag: GitHub trả 304 (không đổi) → 'SAME', khỏi tải lại cả tệp
  try {
    const r = UrlFetchApp.fetch(GH_URL + '?t=' + Math.floor(Date.now() / 60000), { muteHttpExceptions: true, followRedirects: true, headers: etag ? { 'If-None-Match': etag } : {} });
    if (r.getResponseCode() === 304) return 'SAME';
    if (r.getResponseCode() !== 200) return null;
    const code = r.getContentText('UTF-8'), h = r.getHeaders ? r.getHeaders() : {};
    GH_ETAG_ = String(h.ETag || h.Etag || h.etag || '');
    return /function\s+handle_\s*\(/.test(code) && /SERVER_VERSION\s*=/.test(code) ? code : null;
  } catch (e) { return null; }
}
let GH_ETAG_ = '';
function ghVer_(code) { const m = String(code || '').match(/SERVER_VERSION\s*=\s*'([^']*)'/); return m ? m[1] : ''; }
function ghBien_(code) {   // biên dịch thành module riêng: tên hàm bên trong không đụng file đang chạy
  return new Function(code + '\n;return { doGetTrong_: doGetTrong_, doPostTrong_: doPostTrong_, bumpGen_: bumpGen_, capQuyenDrive: capQuyenDrive, SERVER_VERSION: SERVER_VERSION };')();
}
function ghCacheGet_() {
  try { const c = CacheService.getScriptCache(), n = Number(c.get(GH_KHOA + '#n')); if (!n) return null; const keys = []; for (let i = 0; i < n; i++) keys.push(GH_KHOA + '#' + i); const m = c.getAll(keys); let s = ''; for (let i = 0; i < n; i++) { if (m[keys[i]] == null) return null; s += m[keys[i]]; } return s; } catch (e) { return null; }
}
function ghDaXem_() { try { CacheService.getScriptCache().put(GH_KHOA + '#xem', '1', GH_GIAY); } catch (e) { /* bỏ qua */ } }
function ghCachePut_(code) {   // code rỗng = "GitHub trùng bản này". Giữ 6 giờ; cứ 5 phút hỏi GitHub một lần (dấu '#xem')
  try { const put = {}, size = 30000; let n = 0; for (let i = 0; i < code.length; i += size) put[GH_KHOA + '#' + (n++)] = code.slice(i, i + size); put[GH_KHOA + '#n'] = String(n || -1); put[GH_KHOA + '#nen'] = SERVER_VERSION; if (GH_ETAG_) put[GH_KHOA + '#etag'] = GH_ETAG_; CacheService.getScriptCache().putAll(put, 21600); ghDaXem_(); } catch (e) { /* bỏ qua */ }
}
function ghCat_(code) {   // bản tốt gần nhất: mỗi phần ≤ 2.500 ký tự (dưới giới hạn 9 KB/khoá)
  const p = PropertiesService.getScriptProperties(), old = Number(p.getProperty(GH_KHOA + '#n')) || 0, put = {}, size = 2500;
  let n = 0; for (let i = 0; i < code.length; i += size) put[GH_KHOA + '#' + (n++)] = code.slice(i, i + size);
  put[GH_KHOA + '#n'] = String(n); p.setProperties(put, false);
  for (let i = n; i < old; i++) p.deleteProperty(GH_KHOA + '#' + i);
}
function ghDocCat_() {
  const p = PropertiesService.getScriptProperties().getProperties(), n = Number(p[GH_KHOA + '#n']) || 0;   // một lần đọc (trước đây hơn 60 lần, mỗi 5 phút làm một yêu cầu chậm vài giây)
  let s = ''; for (let i = 0; i < n; i++) s += p[GH_KHOA + '#' + i] || '';
  return n ? s : null;
}
// Trả về module bản GitHub nếu khác bản đang dán, hoặc null để chạy chính file này.
function ghMod_(epTai) {
  if (GH_MOD_ !== undefined && !epTai) return GH_MOD_;
  let code = null;
  if (!epTai) {
    let c = null, st = {}; try { c = CacheService.getScriptCache(); st = c.getAll([GH_KHOA + '#n', GH_KHOA + '#xem', GH_KHOA + '#etag', GH_KHOA + '#nen']) || {}; } catch (e) { st = {}; }
    const same = st[GH_KHOA + '#n'] === '-1' && st[GH_KHOA + '#nen'] === SERVER_VERSION;   // GitHub trùng đúng bản đang dán này
    code = same ? null : ghCacheGet_();
    if (code && ghVer_(code) === SERVER_VERSION) code = null;   // vừa dán đúng bản này vào Apps Script
    if (same || code) {
      if (st[GH_KHOA + '#xem']) { if (same) return (GH_MOD_ = null); }
      else {   // quá 5 phút: hỏi GitHub có bản mới không; không đổi (hoặc GitHub lỗi) thì dùng tiếp bản đang có
        const moi = ghTai_(st[GH_KHOA + '#etag'] || '');
        if (moi && moi !== 'SAME' && moi !== code && ghVer_(moi) !== SERVER_VERSION) {
          try { const m = ghBien_(moi); ghCachePut_(moi); if (moi !== ghDocCat_()) ghCat_(moi); return (GH_MOD_ = m); } catch (e) { /* bản GitHub lỗi: dùng tiếp */ }
        }
        if (moi && moi !== 'SAME' && ghVer_(moi) === SERVER_VERSION) { ghCachePut_(''); return (GH_MOD_ = null); }
        ghDaXem_();
        if (same) return (GH_MOD_ = null);
      }
    }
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
// Bộ nạp đang dán trong Apps Script có thể là bản cũ: chỉ nhớ mã 5 phút, nên ai mở app sau 5 phút cũng phải chờ tải lại cả tệp từ GitHub.
// Hàm này chạy trong lượt hỏi nhẹ 'subs' / lúc V2 báo có số mới: gia hạn mã đang nhớ thành 6 giờ và hỏi GitHub xem có bản mới không (5 phút một lần).
function ghGiu_() {
  const c = CacheService.getScriptCache(), st = c.getAll([GH_KHOA + '#n', GH_KHOA + '#xem', GH_KHOA + '#etag']) || {};
  if (!(Number(st[GH_KHOA + '#n']) > 0) || st[GH_KHOA + '#xem']) return;   // đang chạy chính file dán, hoặc vừa hỏi xong
  ghDaXem_();
  const cur = ghCacheGet_(), moi = ghTai_(cur ? st[GH_KHOA + '#etag'] || '' : '');
  if (!moi) return;                                     // GitHub lỗi: để bộ nạp tự xử như trước
  if (moi === 'SAME') { GH_ETAG_ = st[GH_KHOA + '#etag']; if (cur) ghCachePut_(cur); return; }
  if (moi !== cur) { try { ghBien_(moi); } catch (e) { return; } }   // bản lỗi cú pháp: không nhận
  ghCachePut_(moi); if (moi !== ghDocCat_()) ghCat_(moi);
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

