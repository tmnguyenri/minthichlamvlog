import { requireAdmin, now } from '../../_lib/auth.js';
import { badRequest, clearMemo, fail, json, memoize, readJson } from '../../_lib/http.js';
import { cleanPost } from '../../_lib/validate.js';
import { notifyIndexNow } from '../../_lib/indexnow.js';
import { fillEnglish } from '../../_lib/translate.js';

// Danh sách công khai: mỗi dòng kèm 2 truy vấn con (ảnh ngẫu nhiên + mảng ảnh) nên 50 dòng là ~100
// truy vấn — giữ kết quả 30 giây để bot quét hay khách tải lại liên tục không đốt D1 reads.
// Bản dành cho quản trị (all=1, có bài nháp) thì luôn đọc mới, không đệm.
const PUBLIC_CACHE_SECONDS = 30;
const MAX_LIMIT = 200;

// Gộp các dòng (country, city, số bài) thành số liệu cho trang chủ: tổng bài, các nước, các thành phố
// và danh sách cho thẻ Bản đồ. Tính trên toàn bộ bài đã đăng nên không phụ thuộc `limit`.
function summarize(rows) {
  const seenCountry = new Set(), seenCity = new Set();
  const countries = [], cities = [], atlas = [];
  let total = 0;
  for (const r of rows) {
    const n = Number(r.n) || 0;
    total += n;
    const country = String(r.country || '').trim();
    const city = String(r.city || '').trim();
    if (country || city) atlas.push({ country, city, n });
    if (country && !seenCountry.has(country.toLowerCase())) { seenCountry.add(country.toLowerCase()); countries.push(country); }
    if (city && !seenCity.has(city.toLowerCase())) { seenCity.add(city.toLowerCase()); cities.push(city); }
  }
  return { total, places: cities.length, countries, cities, atlas };
}

const cleanFilter = (v) => String(v || '').trim().slice(0, 80);

export async function onRequestGet({ request, env, data }) {
  const url = new URL(request.url);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '20', 10) || 20, 1), MAX_LIMIT);
  const offset = Math.min(Math.max(parseInt(url.searchParams.get('offset') || '0', 10) || 0, 0), 1000000);
  const all = url.searchParams.get('all') === '1';
  if (all) {
    const denied = requireAdmin(data);
    if (denied) return denied;
  }
  // image_id: một ảnh ngẫu nhiên trong các ảnh đã tải lên cho bài (NULL nếu chưa có).
  const cols = `id, slug, title, title_en, excerpt, excerpt_en, country, city, trip_date, days, cover, video, status, published_at, updated_at,
    (SELECT i.id FROM images i WHERE i.post_id = posts.id ORDER BY RANDOM() LIMIT 1) AS image_id,
    (SELECT json_group_array(x.id) FROM (SELECT id FROM images WHERE post_id = posts.id ORDER BY id LIMIT 10) x) AS image_ids`;
  if (all) {
    const { results } = await env.DB.prepare(`SELECT ${cols} FROM posts ORDER BY updated_at DESC LIMIT ?`).bind(limit).all();
    return json({ posts: results });
  }
  // Lọc theo nước/thành phố ngay ở máy chủ để phân trang đúng: mỗi trang chỉ tải bài khớp bộ lọc.
  const country = cleanFilter(url.searchParams.get('country'));
  const city = cleanFilter(url.searchParams.get('city'));
  const where = ["status = 'published'"];
  const bind = [];
  if (country) { where.push("lower(trim(COALESCE(country, ''))) = ?"); bind.push(country.toLowerCase()); }
  if (city) { where.push("lower(trim(COALESCE(city, ''))) = ?"); bind.push(city.toLowerCase()); }
  const whereSql = where.join(' AND ');
  // Thứ tự có thêm id DESC để hai trang liền nhau không trùng bài khi trùng ngày.
  const key = `posts:${limit}:${offset}:${country.toLowerCase()}:${city.toLowerCase()}`;
  const body = await memoize(key, PUBLIC_CACHE_SECONDS, async () => {
    const { results } = await env.DB.prepare(
      `SELECT ${cols} FROM posts WHERE ${whereSql}
        ORDER BY COALESCE(trip_date, '') DESC, published_at DESC, id DESC LIMIT ? OFFSET ?`,
    ).bind(...bind, limit, offset).all();
    const countRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM posts WHERE ${whereSql}`).bind(...bind).first();
    // Số liệu toàn site (không theo bộ lọc) cho dòng "Bài viết · Điểm đến", thẻ Bản đồ và dải chữ.
    const { results: rows } = await env.DB.prepare(
      `SELECT country, city, COUNT(*) AS n, MAX(COALESCE(trip_date, '')) AS latest
         FROM posts WHERE status = 'published'
        GROUP BY lower(trim(COALESCE(country, ''))), lower(trim(COALESCE(city, '')))
        ORDER BY latest DESC`,
    ).all();
    return { posts: results, total: Number(countRow && countRow.n) || 0, offset, limit, meta: summarize(rows) };
  });
  return json(body, 200, { 'cache-control': `public, max-age=${PUBLIC_CACHE_SECONDS}` });
}

export async function onRequestPost({ request, env, data, waitUntil }) {
  const denied = requireAdmin(data);
  if (denied) return denied;
  const body = await readJson(request);
  if (!body) return badRequest();
  const { value: p, error } = cleanPost(body);
  if (error) return fail(400, error.code, error.vi, error.en);
  await fillEnglish(env, p);
  const t = now();
  try {
    const res = await env.DB.prepare(
      `INSERT INTO posts (slug, title, title_en, excerpt, excerpt_en, body, body_en, country, city, trip_date, days, cover, video, status, author_id, created_at, updated_at, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(p.slug, p.title, p.title_en, p.excerpt, p.excerpt_en, p.body, p.body_en, p.country, p.city, p.trip_date, p.days, p.cover, p.video,
      p.status, data.user.id, t, t, p.status === 'published' ? t : null).run();
    clearMemo('posts:');
    if (p.status === 'published') notifyIndexNow({ env, waitUntil }, [`/bai/${encodeURIComponent(p.slug)}`, '/']);
    return json({ ok: true, id: res.meta.last_row_id, slug: p.slug }, 201);
  } catch {
    return fail(409, 'slug_taken', 'Đường dẫn này đã có bài khác dùng.', 'Another post already uses this slug.');
  }
}
