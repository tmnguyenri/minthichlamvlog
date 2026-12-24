/* Trang chủ: khi đã có bài viết thật (đăng trong khu quản lý), thay các bài mẫu bằng bài thật
   và cập nhật danh sách quốc gia. Chưa có bài nào thì giữ nguyên bài mẫu. */
(function () {
  'use strict';
  var M = window.MTLV, h = M.h;
  // Danh sách quốc gia/cờ đầy đủ (gần 250 nước) nằm ở js/countries.js, nạp trước tệp này.
  var FLAGS = M.FLAGS || {};
  var MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function link(p) { return '/bai/' + encodeURIComponent(p.slug); }
  function en(el, value) { if (value) el.setAttribute('data-en', value); return el; }

  function flagOf(country) { return FLAGS[(country || '').toLowerCase()] || null; }
  // Cờ hiện bằng ký tự emoji cờ Unicode (hai ký tự "chữ cái chỉ vùng") suy thẳng từ mã ISO hai chữ của
  // nước đó — không cần tải ảnh, nên nước nào trong js/countries.js cũng có cờ sẵn, không riêng vài nước.
  function flagChars(code) {
    return String(code).toUpperCase().replace(/./g, function (c) { return String.fromCodePoint(127397 + c.charCodeAt(0)); });
  }
  function flagEmoji(code) { return h('span', { class: 'flag', 'aria-hidden': 'true', text: flagChars(code) }); }

  // "Thành phố, Quốc gia" (chỉ có một trong hai thì hiện một). Bản tiếng Anh dùng tên nước tiếng Anh nếu biết.
  function countryEl(country, city) {
    var f = flagOf(country);
    var vi = [city, country].filter(Boolean).join(', ');
    return en(h('span', { text: vi }), [city, f ? f[1] : country].filter(Boolean).join(', '));
  }

  function meta(p, withCountry) {
    var parts = [];
    if (withCountry && (p.country || p.city)) {
      var f = flagOf(p.country);
      parts.push(h('span', { class: 'meta__where' }, f ? flagEmoji(f[0]) : null, countryEl(p.country, p.city)));
    }
    var m = /^(\d{4})-(\d{2})$/.exec(p.trip_date || '');
    if (m) parts.push(en(h('time', { datetime: p.trip_date, text: 'Tháng ' + Number(m[2]) + '/' + m[1] }), MONTHS_EN[Number(m[2]) - 1] + ' ' + m[1]));
    if (p.days) parts.push(en(h('span', { text: p.days + ' ngày' }), p.days + (p.days === 1 ? ' day' : ' days')));
    var el = h('p', { class: 'meta' });
    parts.forEach(function (x, i) { if (i) el.appendChild(h('span', { class: 'meta__sep', 'aria-hidden': 'true' })); el.appendChild(x); });
    return el;
  }

  function titleLink(p) { return en(h('a', { class: 'stretch', href: link(p), text: p.title }), p.title_en); }

  function card(p) {
    return h('article', { class: 'card' },
      h('div', { class: 'card__media' },
        h('img', { src: M.postImage(p) || '/images/cover-default.svg', alt: '', width: 1600, height: 800, loading: 'lazy' })),
      h('div', { class: 'card__body' }, meta(p, true),
        h('h3', { class: 'card-title' }, titleLink(p)),
        p.excerpt ? en(h('p', { class: 'card__text', text: p.excerpt }), p.excerpt_en) : null));
  }

  // Dòng thời gian: xếp theo tháng đến địa danh (trip_date), mới nhất trên cùng, nhóm theo năm.
  function yearOf(p) {
    var m = /^(\d{4})-/.exec(p.trip_date || '');
    if (m) return m[1];
    return p.published_at ? String(new Date(p.published_at * 1000).getFullYear()) : '';
  }

  function arrivalLabel(p) {
    var m = /^(\d{4})-(\d{2})$/.exec(p.trip_date || '');
    if (!m) return null;
    var mm = Number(m[2]);
    return en(h('time', { class: 'tl-item__date', datetime: p.trip_date, text: 'Tháng ' + mm + '/' + m[1] }), MONTHS_EN[mm - 1] + ' ' + m[1]);
  }

  // Thẻ trong nhật ký: trước hết là địa điểm, tiêu đề và tóm tắt, sau đó là ảnh thu nhỏ vuông (tối đa 10 ảnh của bài).
  function photoIds(p) {
    var ids = [];
    try { ids = JSON.parse(p.image_ids || '[]'); } catch (e) { ids = []; }
    return ids.slice(0, 10).map(function (id) { return '/api/images/' + id; });
  }

  function flagPill(p) {
    var f = flagOf(p.country);
    if (!f && !p.country) return null;
    return h('span', { class: 'tl-card__flag' }, f ? flagEmoji(f[0]) : null, countryEl(p.country, p.city));
  }

  function timelineCard(p) {
    var srcs = photoIds(p);
    if (!srcs.length) srcs = [M.postImage(p) || '/images/cover-default.svg'];
    return h('article', { class: 'tl-card' },
      h('div', { class: 'tl-card__body' }, flagPill(p), meta(p, false),
        h('h3', { class: 'card-title' }, titleLink(p)),
        p.excerpt ? en(h('p', { class: 'card__text', text: p.excerpt }), p.excerpt_en) : null,
        en(h('a', { class: 'card-foot', href: link(p), text: 'Đọc tiếp' }), 'Continue reading')),
      h('a', { class: 'tl-card__photos', href: link(p), tabindex: '-1', 'aria-hidden': 'true' },
        srcs.map(function (src) { return h('img', { src: src, alt: '', width: 240, height: 240, loading: 'lazy' }); })));
  }

  function timeline(posts) {
    var out = [], lastYear = null, list = null;
    posts.forEach(function (p) {
      var y = yearOf(p);
      if (y !== lastYear) {
        out.push(h('h3', { class: 'timeline__year', text: y || '—' }));
        list = h('ol', { class: 'timeline__list' });
        out.push(list);
        lastYear = y;
      }
      list.appendChild(h('li', { class: 'tl-item' }, arrivalLabel(p), timelineCard(p)));
    });
    return out;
  }

  // Mỗi quốc gia một thẻ: cờ, tên và số bài (bấm phần này để lọc theo nước), bên dưới là từng thành phố
  // bấm được — bấm thành phố nào thì Nhật ký chỉ còn bài ở thành phố đó. Hiện đủ mọi thành phố của nước,
  // không cắt bớt, để thẻ Bản đồ nói hết nơi đã đi qua.
  function cityChips(countryKey, cities) {
    return h('span', { class: 'country__cities' }, cities.map(function (name) {
      // title: hai cột nên tên dài bị cắt đuôi, rê chuột vẫn đọc được tên đầy đủ.
      var chip = h('button', { class: 'city-chip', type: 'button', 'data-city': keyOf(name), text: name, title: name });
      chip.addEventListener('click', function (e) { e.preventDefault(); selectCity(countryKey, name); });
      return chip;
    }));
  }

  // rows: các dòng { country, city, n } — n là số bài. Trang chủ lấy từ meta của /api/posts
  // (tính trên toàn bộ bài đã đăng), nên thẻ Bản đồ không bị thiếu thành phố của các bài cũ.
  function atlas(rows) {
    var groups = {};
    rows.forEach(function (r) {
      if (!r.country) return;
      var key = keyOf(r.country);
      var g = groups[key] = groups[key] || { name: r.country, n: 0, cities: [] };
      g.n += r.n || 0;
      var c = (r.city || '').trim();
      if (c && !g.cities.some(function (x) { return keyOf(x) === keyOf(c); })) g.cities.push(c);
    });
    return Object.keys(groups).map(function (k) {
      var g = groups[k], f = flagOf(g.name), n = g.n;
      var card = h('div', { class: 'country country--city', 'data-country': k },
        h('a', { class: 'country__link', href: '#nhat-ky' },
          f ? h('span', { class: 'atlas-flag' }, flagEmoji(f[0])) : null,
          h('span', {}, en(h('span', { class: 'country__name', text: g.name }), f && f[1]),
            en(h('span', { class: 'country__count', text: n + ' bài viết' }), n + (n === 1 ? ' post' : ' posts')))),
        g.cities.length ? cityChips(k, g.cities) : null);
      // Bấm vào cờ/tên nước: chỉ hiện bài của nước đó. Bấm vào một thành phố thì hẹp hơn nữa.
      card.addEventListener('click', function (e) {
        if (e.target.closest && e.target.closest('.city-chip')) return;
        e.preventDefault();
        selectCountry(k);
      });
      return card;
    });
  }

  // Bài mới nhất được tách riêng thành banner "nổi bật" ở đầu mục Nhật ký (khung #featured-post
  // trong index.html); các bài còn lại xếp vào dòng thời gian như trước.
  function featured(p) {
    return h('a', { class: 'featured', href: link(p) },
      h('img', { src: M.postImage(p) || '/images/cover-default.svg', alt: '' }),
      h('div', { class: 'featured__inner' }, meta(p, true),
        en(h('h3', { class: 'featured__title', text: p.title }), p.title_en),
        p.excerpt ? en(h('p', { class: 'featured__text', text: p.excerpt }), p.excerpt_en) : null));
  }

  // Cho js/slider.js dùng lại các hàm dựng cờ, tên nước và liên kết bài.
  M.kit = { link: link, flagOf: flagOf, flagEmoji: flagEmoji, countryEl: countryEl };

  // Thay toàn bộ nội dung của một khung. Bỏ qua null/false trong danh sách: các chỗ gọi hay truyền
  // "phần tử này có thì hiện, không thì thôi" và appendChild(null) sẽ ném lỗi giữa chừng.
  function replaceChildren(el, nodes) {
    while (el.firstChild) el.removeChild(el.firstChild);
    nodes.forEach(function (n) { if (n) el.appendChild(n); });
  }

  // "5 Bài viết · 4 Điểm đến" ở đầu trang: số bài và số thành phố/địa danh khác nhau đã đi qua
  // (khớp với nhãn tiếng Anh "Cities" — không phải số quốc gia, mục đó là nhóm theo quốc gia ở Bản đồ bên dưới).
  function updateStats(postCount, placeCount) {
    var nums = document.querySelectorAll('.hero__stats .hero__stat strong');
    if (nums[0]) nums[0].textContent = String(postCount);
    if (nums[1]) nums[1].textContent = String(placeCount);
  }

  // Dải chữ chạy trang trí: tên các quốc gia rồi thành phố đã có bài, lặp hai lần để chạy liền mạch
  // (xem @keyframes mtlv-marquee trong style.css: translateX(-50%) cần đúng hai bản giống hệt nhau).
  // Chưa có địa danh nào (bài chưa điền quốc gia/thành phố) thì ẩn cả dải thay vì để trống trơ.
  function updateTicker(labels) {
    var track = document.querySelector('.ticker__track');
    var section = track ? track.closest('.ticker') : null;
    if (!track || !section) return;
    section.hidden = !labels.length;
    if (!labels.length) return;
    replaceChildren(track, labels.concat(labels).map(function (t) { return h('span', { text: t }); }));
  }

  // --- Lọc Nhật ký theo quốc gia và phân trang ------------------------------------
  // Bấm một thẻ trong mục Bản đồ thì Nhật ký chỉ còn bài của nước (hoặc thành phố) đó; thanh
  // "Đang xem …" ở đầu mục Nhật ký hiện tổng số bài khớp và có nút Xem tất cả để bỏ lọc.
  // Máy chủ tự lọc và trả từng trang (limit/offset) kèm tổng số bài, nên "Xem thêm" cuộn tới
  // được mọi bài kể cả khi site có hơn 200 bài.
  var ALL = [];           // bài đã tải cho bộ lọc hiện tại, đúng thứ tự máy chủ trả về
  var TOTAL = 0;          // tổng số bài khớp bộ lọc hiện tại (máy chủ đếm)
  var META = null;        // số liệu toàn site: tổng bài, các nước, các thành phố, bản đồ
  var filterKey = null;   // nước đang xem (null = tất cả)
  var cityKey = null;     // thành phố đang xem, luôn nằm trong nước đó
  var loading = false;    // đang tải một trang
  var seq = 0;            // tăng mỗi lần đổi bộ lọc; kết quả cũ về muộn sẽ bị bỏ
  var PAGE = 12;          // mỗi lần "Xem thêm" tải thêm 12 bài (trang đầu có thêm bài nổi bật)

  function keyOf(value) { return String(value || '').trim().toLowerCase(); }

  function countryName(key) {
    var list = (META && META.countries) || [];
    for (var i = 0; i < list.length; i += 1) if (keyOf(list[i]) === key) return list[i];
    for (var j = 0; j < ALL.length; j += 1) if (keyOf(ALL[j].country) === key) return ALL[j].country;
    return key;
  }

  function cityName(key) {
    var list = (META && META.cities) || [];
    for (var i = 0; i < list.length; i += 1) if (keyOf(list[i]) === key) return list[i];
    for (var j = 0; j < ALL.length; j += 1) if (keyOf(ALL[j].city) === key) return (ALL[j].city || '').trim();
    return key;
  }

  // Thanh báo đang lọc, chèn ngay trên khung bài nổi bật (tạo một lần, sau đó chỉ cập nhật chữ).
  function filterBar() {
    var el = document.getElementById('country-filter');
    if (!el) {
      el = h('div', { class: 'country-filter', id: 'country-filter', hidden: true });
      var anchor = document.getElementById('featured-post');
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor);
    }
    return el;
  }

  function paintBar() {
    var el = filterBar();
    if (!filterKey) { el.hidden = true; replaceChildren(el, []); return; }
    var name = countryName(filterKey), f = flagOf(name), n = TOTAL;
    var reset = en(h('button', { class: 'country-filter__reset', type: 'button', text: 'Xem tất cả' }), 'Show all');
    reset.addEventListener('click', function () { selectCountry(null); });
    el.hidden = false;
    replaceChildren(el, [
      en(h('span', { class: 'country-filter__label', text: 'Đang xem' }), 'Showing'),
      h('span', { class: 'country-filter__name' }, f ? flagEmoji(f[0]) : null, en(h('span', { text: name }), f && f[1])),
      cityKey ? h('span', { class: 'country-filter__city', text: '· ' + cityName(cityKey) }) : null,
      en(h('span', { class: 'country-filter__count', text: n + ' bài viết' }), n + (n === 1 ? ' post' : ' posts')),
      reset,
    ]);
  }

  function singleNote() {
    return cityKey
      ? en(h('p', { class: 'cards__empty', text: 'Thành phố này mới có một bài — bài đó đang ở khung nổi bật phía trên.' }),
        'Only one post from this city so far — it is the featured story above.')
      : en(h('p', { class: 'cards__empty', text: 'Nước này mới có một bài — bài đó đang ở khung nổi bật phía trên.' }),
        'Only one post from this country so far — it is the featured story above.');
  }

  function moreButton() {
    var el = en(h('button', { class: 'cards__more', type: 'button', text: 'Xem thêm' }), 'Show more');
    el.addEventListener('click', function () { load(false); });
    return el;
  }

  function render() {
    var posts = ALL;

    var slot = document.getElementById('featured-post');
    if (slot) replaceChildren(slot, posts.length ? [featured(posts[0])] : []);

    var cards = document.querySelector('#nhat-ky .cards');
    if (cards) {
      cards.classList.add('is-timeline');
      // Bài đầu đã nằm ở khung nổi bật, nên dòng thời gian bắt đầu từ bài thứ hai.
      var rest = posts.slice(1);
      if (rest.length) {
        var nodes = timeline(rest);
        if (posts.length < TOTAL) nodes.push(moreButton());
        replaceChildren(cards, nodes);
      } else {
        replaceChildren(cards, filterKey ? [singleNote()] : []);
      }
    }

    paintBar();

    var places = document.querySelector('#ban-do .atlas');
    if (places) Array.prototype.forEach.call(places.children, function (node) {
      var on = !!filterKey && node.getAttribute('data-country') === filterKey;
      node.classList.toggle('is-active', on && !cityKey);
      if (on && !cityKey) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
      Array.prototype.forEach.call(node.querySelectorAll('.city-chip[data-city]'), function (chip) {
        var current = !!cityKey && chip.getAttribute('data-city') === cityKey;
        chip.classList.toggle('is-active', current);
        chip.setAttribute('aria-pressed', String(current));
      });
    });

    M.refresh();
  }

  function scrollToJournal() {
    var section = document.getElementById('nhat-ky');
    if (!section) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    section.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  // Bấm một nước: xem mọi bài của nước đó, bỏ lọc thành phố đang có.
  function selectCountry(key) {
    filterKey = key;
    cityKey = null;
    ALL = [];
    TOTAL = 0;
    loading = false;
    render();
    load(true);
    if (key) scrollToJournal();
  }

  // Bấm một thành phố: chỉ xem bài ở thành phố đó, trong phạm vi nước của nó.
  function selectCity(country, city) {
    filterKey = country;
    cityKey = keyOf(city);
    ALL = [];
    TOTAL = 0;
    loading = false;
    render();
    load(true);
    scrollToJournal();
  }

  function apiUrl(offset, limit) {
    var q = '/api/posts?limit=' + limit + '&offset=' + offset;
    if (filterKey) q += '&country=' + encodeURIComponent(countryName(filterKey));
    if (cityKey) q += '&city=' + encodeURIComponent(cityName(cityKey));
    return q;
  }

  // Vẽ lại thẻ Bản đồ, dòng số liệu và dải chữ từ số liệu toàn site do máy chủ trả kèm.
  function paintMeta() {
    if (!META) return;
    var places = document.querySelector('#ban-do .atlas');
    var items = atlas(META.atlas || []);
    if (places && items.length) replaceChildren(places, items);
    updateStats(META.total, META.places);
    updateTicker((META.countries || []).concat(META.cities || []));
  }

  // Tải một trang bài. reset = true: bắt đầu lại từ đầu cho bộ lọc hiện tại
  // (trang đầu lấy bài nổi bật + 12 thẻ). cache: 'no-store' để không thấy bản cũ sau khi đăng bài.
  function load(reset) {
    if (loading) return;
    loading = true;
    var token = reset ? (seq += 1) : seq;
    var before = ALL.length;
    var offset = reset ? 0 : before;
    var limit = reset ? PAGE + 1 : PAGE;
    fetch(apiUrl(offset, limit), { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (token !== seq) return;   // đã đổi bộ lọc trong lúc chờ: bỏ kết quả cũ
        var posts = (d && d.posts) || [];
        TOTAL = typeof d.total === 'number' ? d.total : (reset ? posts.length : ALL.length + posts.length);
        if (d && d.meta) META = d.meta;
        ALL = reset ? posts : ALL.concat(posts);
        loading = false;
        if (reset) {
          if (!TOTAL && !filterKey) return;   // chưa có bài nào: giữ nguyên bài mẫu tĩnh
          paintMeta();
          render();
          if (TOTAL) {
            // Báo cho dải ảnh ở đầu trang biết đã có bài thật để lấy ảnh bìa.
            document.dispatchEvent(new CustomEvent('mtlv:posts', { detail: { posts: ALL } }));
          }
          return;
        }
        render();
        // Đưa tiêu điểm bàn phím xuống thẻ đầu tiên vừa hiện, không cuộn trang.
        var links = document.querySelectorAll('#nhat-ky .cards .tl-item .stretch');
        var first = before - 1;   // trừ bài nổi bật
        if (links[first] && links[first].focus) links[first].focus({ preventScroll: true });
      })
      .catch(function () { if (token === seq) loading = false; /* giữ nguyên bài mẫu */ });
  }

  load(true);
})();
