// Kiểm thử thư viện ảnh: chạy bằng  node --no-warnings dev/test-images.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createD1 } from './d1.mjs';
import { listen } from './server.mjs';
import { sha256Hex } from '../functions/_lib/auth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = createD1();
db.exec(fs.readFileSync(path.join(root, 'db/schema.sql'), 'utf8'));
const { server, url } = await listen({ db });

let pass = 0; const failures = [];
function ok(cond, name, extra = '') { if (cond) pass++; else { failures.push(name); console.log('  FAIL', name, extra); } }

async function session(email, role) {
  const t = now();
  const info = db.raw.prepare('INSERT INTO users (email, display_name, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(email, 'Tên thử', 'x', role, 'approved', t);
  const token = `token-${email}-${Math.random().toString(36).slice(2)}`;
  db.raw.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(await sha256Hex(token), Number(info.lastInsertRowid), t, t + 3600);
  return `sid=${token}`;
}
function now() { return Math.floor(Date.now() / 1000); }

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3, 4, 5]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0, 0]);

async function call(method, p, { cookie, body, type, origin = url, extra = {} } = {}) {
  const h = { ...extra };
  if (origin) h.origin = origin;
  if (cookie) h.cookie = cookie;
  if (type) h['content-type'] = type;
  const res = await fetch(url + p, { method, headers: h, body, redirect: 'manual' });
  const buf = new Uint8Array(await res.arrayBuffer());
  let json = null; try { json = JSON.parse(new TextDecoder().decode(buf)); } catch { /* không phải JSON */ }
  return { status: res.status, json, buf, text: new TextDecoder().decode(buf), type: res.headers.get('content-type'), nosniff: res.headers.get('x-content-type-options'), cacheControl: res.headers.get('cache-control') };
}

const adminCookie = await session('chu@example.com', 'admin');
const memberCookie = await session('thanh-vien@example.com', 'member');

console.log('1. Quyền truy cập');
let r = await call('GET', '/api/images');
ok(r.status === 401, 'danh sách ảnh cần đăng nhập', r.status);
r = await call('POST', '/api/images', { body: JPEG, type: 'image/jpeg' });
ok(r.status === 401, 'tải ảnh khi chưa đăng nhập bị từ chối', r.status);
r = await call('POST', '/api/images', { cookie: memberCookie, body: JPEG, type: 'image/jpeg' });
ok(r.status === 403, 'thành viên thường không tải được ảnh', r.status);
r = await call('POST', '/api/images', { cookie: adminCookie, body: JPEG, type: 'image/jpeg', origin: 'https://evil.example' });
ok(r.status === 403, 'CSRF: sai Origin bị chặn', r.status);

console.log('2. Tải lên');
r = await call('POST', '/api/images?caption=' + encodeURIComponent('  Bình minh <script>x</script> ở Hạ Long  ') + '&caption_en=' + encodeURIComponent('  Sunrise <b>over</b> Ha Long  '), { cookie: adminCookie, body: JPEG, type: 'image/jpeg' });
ok(r.status === 201 && r.json && r.json.id, 'tải JPEG thành công', r.status);
const jpegId = r.json && r.json.id;
r = await call('POST', '/api/images', { cookie: adminCookie, body: PNG, type: 'image/jpeg' });
ok(r.status === 201, 'PNG vẫn nhận dù khai Content-Type là JPEG (nhận diện theo chữ ký tệp)', r.status);
const pngId = r.json && r.json.id;
r = await call('POST', '/api/images', { cookie: adminCookie, body: WEBP, type: 'image/webp' });
ok(r.status === 201, 'WebP được nhận', r.status);
r = await call('POST', '/api/images', { cookie: adminCookie, body: new TextEncoder().encode('<html>không phải ảnh</html>'), type: 'image/jpeg' });
ok(r.status === 415 && r.json.error === 'bad_type', 'tệp không phải ảnh bị từ chối', r.status);
r = await call('POST', '/api/images', { cookie: adminCookie, body: new Uint8Array(0), type: 'image/jpeg' });
ok(r.status === 400, 'tải lên rỗng bị từ chối', r.status);
const big = new Uint8Array(400 * 1024 + 10); big.set(JPEG, 0);
r = await call('POST', '/api/images', { cookie: adminCookie, body: big, type: 'image/jpeg' });
ok(r.status === 413 && r.json.error === 'too_large', 'ảnh trên 400 KB bị từ chối', r.status);

console.log('3. Xem và danh sách');
// jpegId chưa gắn vào bài nào (thư viện, post_id NULL): khách KHÔNG xem được, để không lộ ảnh trước khi dùng.
r = await call('GET', `/api/images/${jpegId}`);
ok(r.status === 404, 'ảnh chưa gắn vào bài nào thì khách không xem được', r.status);
r = await call('GET', `/api/images/${jpegId}`, { cookie: adminCookie });
ok(r.status === 200 && r.type === 'image/jpeg', 'nhưng chủ trang vẫn xem được (để còn chèn vào bài)', `${r.status} ${r.type}`);
ok(r.buf.length === JPEG.length && r.buf.every((b, i) => b === JPEG[i]), 'nội dung ảnh giống hệt bản đã tải lên');
ok(r.nosniff === 'nosniff', 'có tiêu đề nosniff');
r = await call('GET', '/api/images/999999');
ok(r.status === 404, 'ảnh không tồn tại trả về 404', r.status);
// Gắn ảnh vào một bài đã đăng thì mới công khai.
const pubPost = db.raw.prepare(`INSERT INTO posts (slug, title, title_en, excerpt, excerpt_en, body, body_en, country, trip_date, days, cover, video, status, author_id, created_at, updated_at, published_at)
  VALUES ('bai-da-dang', 'Bài đã đăng', '', '', '', '', '', '', '', NULL, '', '', 'published', ?, ?, ?, ?)`).run(1, now(), now(), now()).lastInsertRowid;
db.raw.prepare('UPDATE images SET post_id = ? WHERE id = ?').run(pubPost, jpegId);
r = await call('GET', `/api/images/${jpegId}`);
ok(r.status === 200 && r.type === 'image/jpeg', 'gắn vào bài đã đăng rồi thì khách xem được', r.status);
ok(r.cacheControl && r.cacheControl.startsWith('public'), 'ảnh công khai được cache công khai', r.cacheControl);
db.raw.prepare('UPDATE images SET post_id = NULL WHERE id = ?').run(jpegId);
// Gắn vào một bài còn là nháp: vẫn không công khai.
const draftPost = db.raw.prepare(`INSERT INTO posts (slug, title, title_en, excerpt, excerpt_en, body, body_en, country, trip_date, days, cover, video, status, author_id, created_at, updated_at, published_at)
  VALUES ('bai-nhap-thu', 'Bài nháp', '', '', '', '', '', '', '', NULL, '', '', 'draft', ?, ?, ?, NULL)`).run(1, now(), now()).lastInsertRowid;
db.raw.prepare('UPDATE images SET post_id = ? WHERE id = ?').run(draftPost, jpegId);
r = await call('GET', `/api/images/${jpegId}`);
ok(r.status === 404, 'gắn vào bài còn là nháp thì khách vẫn không xem được', r.status);
r = await call('GET', `/api/images/${jpegId}`, { cookie: adminCookie });
ok(r.status === 200, 'chủ trang vẫn xem được ảnh của bài nháp', r.status);
ok((r.cacheControl || '').includes('no-store'), 'ảnh chưa công khai không bị cache công khai', r.cacheControl);
db.raw.prepare('UPDATE images SET post_id = NULL WHERE id = ?').run(jpegId);
// Ảnh dùng làm ảnh đầu trang chủ (tab "Trang chủ" trong khu quản lý): không gắn bài nào (post_id
// NULL) nhưng đang được một thiết lập trang chủ tham chiếu tới thì vẫn công khai.
db.raw.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('hero_photo_1', ?, ?)").run(`/api/images/${jpegId}`, now());
r = await call('GET', `/api/images/${jpegId}`);
ok(r.status === 200 && r.type === 'image/jpeg', 'ảnh đầu trang chủ (chưa gắn bài nào) vẫn công khai nếu đang dùng trong thiết lập', r.status);
ok(r.cacheControl && r.cacheControl.startsWith('public'), 'ảnh đầu trang chủ được cache công khai', r.cacheControl);
db.raw.prepare("DELETE FROM settings WHERE key = 'hero_photo_1'").run();
r = await call('GET', `/api/images/${jpegId}`);
ok(r.status === 404, 'bỏ khỏi thiết lập trang chủ thì ảnh lại không công khai nữa', r.status);
// Cùng quy tắc với ảnh chân dung ở trang giới thiệu (thiết lập about_photo).
db.raw.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('about_photo', ?, ?)").run(`/api/images/${jpegId}`, now());
r = await call('GET', `/api/images/${jpegId}`);
ok(r.status === 200 && r.type === 'image/jpeg', 'ảnh chân dung trang giới thiệu (chưa gắn bài nào) cũng công khai nếu đang dùng trong thiết lập', r.status);
db.raw.prepare("DELETE FROM settings WHERE key = 'about_photo'").run();
r = await call('GET', `/api/images/${jpegId}`);
ok(r.status === 404, 'bỏ khỏi thiết lập trang giới thiệu thì ảnh lại không công khai nữa', r.status);
r = await call('GET', '/api/images', { cookie: adminCookie });
ok(r.status === 200 && r.json.images.length === 3, 'chủ trang thấy danh sách 3 ảnh', JSON.stringify(r.json));
ok(r.json && r.json.images.every((i) => !('data' in i)), 'danh sách không kèm dữ liệu ảnh');
const row = db.raw.prepare('SELECT caption, caption_en FROM images WHERE id = ?').get(jpegId);
ok(row && !row.caption.includes('<') && row.caption.startsWith('Bình minh'), 'chú thích đã được làm sạch', row && row.caption);
ok(row && row.caption_en === 'Sunrise bover/b Ha Long', 'chú thích tiếng Anh khi tải lên cũng được làm sạch và lưu', row && row.caption_en);

console.log('3b. Sửa chú thích');
const jsonBody = (caption) => JSON.stringify({ caption });
r = await call('PATCH', `/api/images/${jpegId}`, { body: jsonBody('Chú thích mới'), type: 'application/json' });
ok(r.status === 401, 'sửa chú thích khi chưa đăng nhập bị từ chối', r.status);
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: memberCookie, body: jsonBody('Chú thích mới'), type: 'application/json' });
ok(r.status === 403, 'thành viên thường không sửa được chú thích', r.status);
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: adminCookie, body: jsonBody('Chú thích mới'), type: 'application/json', origin: 'https://evil.example' });
ok(r.status === 403, 'CSRF: sửa chú thích với sai Origin bị chặn', r.status);
const orderBefore = db.raw.prepare('SELECT id FROM images ORDER BY id DESC').all().map((x) => x.id);
const before = db.raw.prepare('SELECT post_id, mime, size, data FROM images WHERE id = ?').get(jpegId);
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: adminCookie, body: jsonBody('  Ngắm vịnh <b>chiều</b>  '), type: 'application/json' });
ok(r.status === 200 && r.json && r.json.ok && r.json.id === jpegId, 'chủ trang sửa được chú thích', r.status);
ok(r.json && r.json.caption === 'Ngắm vịnh bchiều/b', 'chú thích mới được làm sạch như lúc tải lên', r.json && r.json.caption);
const after = db.raw.prepare('SELECT id, post_id, mime, size, data, caption FROM images WHERE id = ?').get(jpegId);
ok(after && after.caption === 'Ngắm vịnh bchiều/b', 'chú thích mới được lưu vào cơ sở dữ liệu', after && after.caption);
const sameBytes = (a, b) => { const x = new Uint8Array(a), y = new Uint8Array(b); return x.length === y.length && x.every((v, i) => v === y[i]); };
ok(after && after.post_id === before.post_id && after.mime === before.mime && after.size === before.size && sameBytes(after.data, before.data),
  'sửa chú thích không đổi dữ liệu ảnh hay bài gắn với ảnh');
r = await call('GET', '/api/images', { cookie: adminCookie });
ok(r.status === 200 && r.json.images.map((i) => i.id).join() === orderBefore.join(), 'sửa chú thích không làm đổi thứ tự ảnh trong thư viện', r.json && r.json.images.map((i) => i.id));
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: adminCookie, body: jsonBody('x'.repeat(260)), type: 'application/json' });
ok(r.status === 200 && r.json && r.json.caption.length === 200, 'chú thích dài bị cắt còn 200 ký tự', r.json && r.json.caption && r.json.caption.length);
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: adminCookie, body: jsonBody(''), type: 'application/json' });
ok(r.status === 200 && r.json && r.json.caption === '', 'được để trống chú thích', r.status);
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: adminCookie, body: JSON.stringify({ caption: 123 }), type: 'application/json' });
ok(r.status === 400, 'chú thích không phải chuỗi bị từ chối', r.status);
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: adminCookie, body: 'caption=abc', type: 'application/x-www-form-urlencoded' });
ok(r.status === 400, 'dữ liệu không phải JSON bị từ chối', r.status);
r = await call('PATCH', '/api/images/999999', { cookie: adminCookie, body: jsonBody('abc'), type: 'application/json' });
ok(r.status === 404, 'sửa chú thích ảnh không tồn tại trả về 404', r.status);
r = await call('PATCH', '/api/images/abc', { cookie: adminCookie, body: jsonBody('abc'), type: 'application/json' });
ok(r.status === 404, 'mã ảnh sai định dạng trả về 404', r.status);
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: adminCookie, body: JSON.stringify({ caption: 'Chú thích Việt', caption_en: '  English <b>caption</b>  ' }), type: 'application/json' });
ok(r.status === 200 && r.json && r.json.caption === 'Chú thích Việt' && r.json.caption_en === 'English bcaption/b', 'sửa được cả chú thích tiếng Anh', r.status + ' ' + (r.json && r.json.caption_en));
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: adminCookie, body: JSON.stringify({ caption_en: 'Only English' }), type: 'application/json' });
ok(r.status === 200 && r.json && r.json.caption === 'Chú thích Việt' && r.json.caption_en === 'Only English', 'sửa riêng chú thích tiếng Anh không đụng chú thích tiếng Việt', r.status + ' ' + JSON.stringify(r.json));
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: adminCookie, body: JSON.stringify({ caption: 'Chỉ tiếng Việt' }), type: 'application/json' });
ok(r.status === 200 && r.json && r.json.caption === 'Chỉ tiếng Việt' && r.json.caption_en === 'Only English', 'sửa riêng chú thích tiếng Việt không đụng chú thích tiếng Anh', r.status);
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: adminCookie, body: JSON.stringify({ caption_en: 5 }), type: 'application/json' });
ok(r.status === 400, 'chú thích tiếng Anh không phải chuỗi bị từ chối', r.status);
r = await call('PATCH', `/api/images/${jpegId}`, { cookie: memberCookie, body: JSON.stringify({ caption_en: 'x' }), type: 'application/json' });
ok(r.status === 403, 'thành viên thường không sửa được chú thích tiếng Anh', r.status);
r = await call('PATCH', '/api/images/999999', { cookie: adminCookie, body: JSON.stringify({ caption_en: 'x' }), type: 'application/json' });
ok(r.status === 404, 'sửa chú thích tiếng Anh của ảnh không tồn tại trả về 404', r.status);
r = await call('GET', '/api/images', { cookie: adminCookie });
ok(r.status === 200 && r.json.images.find((i) => i.id === jpegId).caption_en === 'Only English', 'danh sách ảnh trả kèm chú thích tiếng Anh', r.status);

console.log('3c. Chuyển đổi dạng dữ liệu BLOB');
const { toBytes } = await import('../functions/api/images/[id].js');
ok(toBytes(new Uint8Array([1, 2]).buffer) instanceof Uint8Array, 'ArrayBuffer đổi được về Uint8Array');
ok(toBytes(new Uint8Array([1, 2])).length === 2, 'Uint8Array giữ nguyên');
ok(toBytes([255, 216]).length === 2, 'mảng số đổi được');
ok(toBytes('/9g=')[0] === 255, 'chuỗi base64 đổi được');
ok(toBytes(null) === null, 'giá trị lạ trả về null');

console.log('4. Xóa');
r = await call('DELETE', `/api/images/${pngId}`, { cookie: memberCookie });
ok(r.status === 403, 'thành viên không xóa được ảnh', r.status);
r = await call('DELETE', `/api/images/${pngId}`, { cookie: adminCookie });
ok(r.status === 204, 'chủ trang xóa được ảnh', r.status);
r = await call('GET', `/api/images/${pngId}`);
ok(r.status === 404, 'ảnh đã xóa không còn xem được', r.status);
r = await call('DELETE', `/api/images/${pngId}`, { cookie: adminCookie });
ok(r.status === 404, 'xóa lần hai trả về 404', r.status);

console.log('5. Ảnh theo từng bài');
const adminId = db.raw.prepare("SELECT id FROM users WHERE email = 'chu@example.com'").get().id;
const t0 = now();
const withPhotos = db.raw.prepare(`INSERT INTO posts (slug, title, title_en, excerpt, excerpt_en, body, body_en, country, trip_date, days, cover, video, status, author_id, created_at, updated_at, published_at)
  VALUES ('bai-co-anh', 'Bài có ảnh', '', '', '', '', '', '', '', NULL, '', '', 'published', ?, ?, ?, ?)`).run(adminId, t0, t0, t0).lastInsertRowid;
const noPhotos = db.raw.prepare(`INSERT INTO posts (slug, title, title_en, excerpt, excerpt_en, body, body_en, country, trip_date, days, cover, video, status, author_id, created_at, updated_at, published_at)
  VALUES ('bai-khong-anh', 'Bài không ảnh', '', '', '', '', '', '', '', NULL, '', '', 'published', ?, ?, ?, ?)`).run(adminId, t0, t0, t0).lastInsertRowid;
r = await call('POST', `/api/images?post_id=${withPhotos}&caption=anh-1`, { cookie: adminCookie, body: JPEG, type: 'image/jpeg' });
ok(r.status === 201, 'tải ảnh gắn vào bài', r.status);
const photoA = r.json.id;
r = await call('POST', `/api/images?post_id=${withPhotos}&caption=anh-2`, { cookie: adminCookie, body: PNG, type: 'image/png' });
ok(r.status === 201, 'bài có thể có nhiều ảnh', r.status);
const photoB = r.json.id;
r = await call('POST', '/api/images?post_id=99999', { cookie: adminCookie, body: JPEG, type: 'image/jpeg' });
ok(r.status === 404, 'gắn vào bài không tồn tại bị từ chối', r.status);
r = await call('POST', '/api/images?post_id=abc', { cookie: adminCookie, body: JPEG, type: 'image/jpeg' });
ok(r.status === 400, 'post_id sai định dạng bị từ chối', r.status);
r = await call('GET', `/api/posts/${withPhotos}`, { cookie: adminCookie });
ok(r.status === 200 && r.json.images.length === 2 && r.json.images.every((i) => !('data' in i)), 'trang sửa bài trả về danh sách ảnh của bài', JSON.stringify(r.json && r.json.images));
ok(r.status === 200 && r.json.images.every((i) => 'caption_en' in i && i.caption_en === ''), 'trang sửa bài trả kèm chú thích tiếng Anh của ảnh', JSON.stringify(r.json && r.json.images && r.json.images.map((i) => i.caption_en)));
r = await call('GET', '/api/posts');
const listed = r.json && r.json.posts.find((p) => p.slug === 'bai-co-anh');
ok(listed && [photoA, photoB].includes(listed.image_id), 'danh sách bài trả về một ảnh ngẫu nhiên của bài', JSON.stringify(listed));
const listedEmpty = r.json && r.json.posts.find((p) => p.slug === 'bai-khong-anh');
ok(listedEmpty && listedEmpty.image_id === null, 'bài chưa có ảnh có image_id = null');
const seen = new Set();
for (let k = 0; k < 20; k++) {
  const rr = await call('GET', '/api/posts');
  seen.add(rr.json.posts.find((p) => p.slug === 'bai-co-anh').image_id);
}
ok(seen.size === 2, 'ảnh được chọn ngẫu nhiên giữa các lần tải', `chỉ thấy ${seen.size} ảnh`);
r = await call('GET', '/bai/bai-co-anh');
const heroMatch = /post-hero__img" src="\/api\/images\/(\d+)"/.exec(r.text);
ok(r.status === 200 && heroMatch && [photoA, photoB].includes(Number(heroMatch[1])), 'trang bài hiện một ảnh của chính bài đó', heroMatch && heroMatch[0]);
r = await call('GET', '/bai/bai-khong-anh');
ok(r.status === 200 && r.text.includes('/images/cover-default.svg'), 'bài không ảnh dùng ảnh mặc định');

console.log('5b. Ảnh đã tải lên nhưng chưa chèn tay vào nội dung tự hiện ở cuối bài');
r = await call('GET', '/bai/bai-co-anh');
ok(r.status === 200 && r.text.includes('post-gallery') && r.text.includes(`/api/images/${photoA}`) && r.text.includes(`/api/images/${photoB}`),
  'bài chưa chèn ảnh nào vào nội dung thì cả hai ảnh hiện ở dải ảnh cuối bài');
ok(r.status === 200 && r.text.includes('alt="anh-1" width="400"') && !/alt="anh-1"[^>]*data-en-alt/.test(r.text), 'ảnh chưa có chú thích tiếng Anh thì dải ảnh không có data-en-alt (bản EN giữ alt tiếng Việt)');
r = await call('GET', '/bai/bai-khong-anh');
ok(r.status === 200 && !r.text.includes('post-gallery'), 'bài không có ảnh nào thì không có dải ảnh cuối bài');
const withOneInserted = db.raw.prepare(`INSERT INTO posts (slug, title, title_en, excerpt, excerpt_en, body, body_en, country, trip_date, days, cover, video, status, author_id, created_at, updated_at, published_at)
  VALUES ('bai-mot-anh-da-chen', 'Bài một ảnh đã chèn', '', '', '', '', '', '', '', NULL, '', '', 'published', ?, ?, ?, ?)`).run(adminId, t0, t0, t0).lastInsertRowid;
r = await call('POST', `/api/images?post_id=${withOneInserted}&caption=da-chen`, { cookie: adminCookie, body: JPEG, type: 'image/jpeg' });
const photoInserted = r.json.id;
r = await call('POST', `/api/images?post_id=${withOneInserted}&caption=chua-chen&caption_en=` + encodeURIComponent('  Not inserted <i>yet</i>  '), { cookie: adminCookie, body: PNG, type: 'image/png' });
const photoNotInserted = r.json.id;
db.raw.prepare('UPDATE posts SET body = ? WHERE id = ?').run(`Đoạn mở bài.\n\n![da-chen](/api/images/${photoInserted})\n\nĐoạn kết.`, withOneInserted);
r = await call('GET', '/bai/bai-mot-anh-da-chen');
const galleryItem = (id) => `post-gallery__item" href="/api/images/${id}"`;
ok(r.status === 200 && r.text.includes(galleryItem(photoNotInserted)), 'ảnh chưa chèn vẫn hiện ở dải ảnh cuối bài');
ok(r.status === 200 && r.text.includes('alt="chua-chen" data-en-alt="Not inserted iyet/i" width="400"'), 'dải ảnh cuối bài có data-en-alt bằng chú thích tiếng Anh', /alt="chua-chen"[^>]*/.exec(r.text));
ok(!r.text.includes(galleryItem(photoInserted)), 'ảnh đã chèn tay vào nội dung thì không lặp lại ở dải ảnh cuối bài');

r = await call('GET', '/api/images', { cookie: adminCookie });
const mine = r.json && r.json.images.find((i) => i.id === photoA);
ok(mine && mine.post_title === 'Bài có ảnh' && mine.post_id === withPhotos, 'danh sách ảnh cho biết ảnh thuộc bài nào', JSON.stringify(mine));
const many = db.raw.prepare(`INSERT INTO posts (slug, title, title_en, excerpt, excerpt_en, body, body_en, country, trip_date, days, cover, video, status, author_id, created_at, updated_at, published_at)
  VALUES ('bai-nhieu-anh', 'Bài nhiều ảnh', '', '', '', '', '', '', '2026-03', NULL, '', '', 'published', ?, ?, ?, ?)`).run(adminId, t0, t0, t0).lastInsertRowid;
for (let k = 0; k < 12; k++) await call('POST', `/api/images?post_id=${many}`, { cookie: adminCookie, body: JPEG, type: 'image/jpeg' });
r = await call('GET', '/api/posts');
const bigPost = r.json.posts.find((p) => p.slug === 'bai-nhieu-anh');
const ids = bigPost && JSON.parse(bigPost.image_ids);
ok(Array.isArray(ids) && ids.length === 10, 'danh sách bài trả về tối đa 10 ảnh', JSON.stringify(ids));
ok(bigPost && ids.every((i) => Number.isInteger(i)), 'danh sách ảnh là các mã số');
const withoutPhotos = r.json.posts.find((p) => p.slug === 'bai-khong-anh');
ok(withoutPhotos && JSON.parse(withoutPhotos.image_ids).length === 0, 'bài không có ảnh trả về danh sách rỗng');
db.raw.prepare('DELETE FROM posts WHERE id = ?').run(withPhotos);
const orphan = db.raw.prepare('SELECT post_id FROM images WHERE id = ?').get(photoA);
ok(orphan && orphan.post_id === null, 'xóa bài thì ảnh vẫn còn trong thư viện (post_id thành NULL)');

server.close();
console.log(`\n${pass} kiểm tra đạt, ${failures.length} lỗi.`);
process.exit(failures.length ? 1 : 0);
