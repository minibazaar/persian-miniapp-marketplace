/* MiniBazaar hamburger menu for static pages (AI Tools).
   Twin of src/components/HamburgerMenu.tsx — keep labels/links in sync.
   Button pinned top-LEFT in every locale (incl. RTL). */
(function () {
  var lang = (document.documentElement.lang || 'en').slice(0, 2);
  if (['fa', 'ar', 'en'].indexOf(lang) === -1) lang = 'en';
  var prefix = lang === 'fa' ? '' : '/' + lang;
  var ai = lang === 'fa' ? '/ai-tools/fa/' : lang === 'ar' ? '/ar/ai-tools/' : '/ai-tools/';
  var L = {
    fa: { menu: 'منو', close: 'بستن منو', miniApps: 'مینی‌اپ‌ها', home: 'خانه', discover: 'کشف اپ‌ها', categories: 'دسته‌بندی‌ها', charts: 'جدول برترین‌ها', trending: 'پرطرفدارها', rankings: 'رتبه‌بندی‌ها', guides: 'راهنماها', finder: 'پیدا کن', trustPage: 'چارچوب اعتماد', aiTools: 'ابزارهای هوش مصنوعی', aiHub: 'همه ابزارهای AI', aiWriting: 'نوشتن', aiImage: 'تصویر', aiVideo: 'ویدیو', aiAudio: 'صدا', aiCoding: 'کدنویسی', aiProductivity: 'بهره‌وری', aiGuides: 'راهنماهای AI', trust: 'اعتماد و امنیت', scamCheck: 'بررسی کلاهبرداری', about: 'درباره مینی‌بازار', privacy: 'حریم خصوصی', contact: 'تماس با ما', rules: 'قوانین', developers: 'توسعه‌دهندگان', submit: 'ثبت اپ', myApps: 'اپ‌های من', promote: 'ارتقای اپ', audit: 'بررسی امنیتی اپ', account: 'حساب کاربری', wishlist: 'علاقه‌مندی‌ها', profile: 'پروفایل / ورود' },
    ar: { menu: 'القائمة', close: 'إغلاق القائمة', miniApps: 'التطبيقات المصغرة', home: 'الرئيسية', discover: 'اكتشاف التطبيقات', categories: 'التصنيفات', charts: 'جدول الأفضل', trending: 'الرائج', rankings: 'الترتيبات', guides: 'الأدلة', finder: 'الباحث', trustPage: 'إطار الثقة', aiTools: 'أدوات الذكاء الاصطناعي', aiHub: 'كل أدوات الذكاء الاصطناعي', aiWriting: 'الكتابة', aiImage: 'الصور', aiVideo: 'الفيديو', aiAudio: 'الصوت', aiCoding: 'البرمجة', aiProductivity: 'الإنتاجية', aiGuides: 'أدلة الذكاء الاصطناعي', trust: 'الثقة والأمان', scamCheck: 'فحص الاحتيال', about: 'حول ميني بازار', privacy: 'الخصوصية', contact: 'اتصل بنا', rules: 'القواعد', developers: 'المطورون', submit: 'إضافة تطبيق', myApps: 'تطبيقاتي', promote: 'ترقية التطبيق', audit: 'تدقيق أمن التطبيق', account: 'الحساب', wishlist: 'المفضلة', profile: 'الملف الشخصي / تسجيل الدخول' },
    en: { menu: 'Menu', close: 'Close menu', miniApps: 'Mini Apps', home: 'Home', discover: 'Discover apps', categories: 'Categories', charts: 'Top charts', trending: 'Trending', rankings: 'Rankings', guides: 'Guides', finder: 'Finder', trustPage: 'Trust Framework', aiTools: 'AI Tools', aiHub: 'All AI tools', aiWriting: 'Writing', aiImage: 'Image', aiVideo: 'Video', aiAudio: 'Audio', aiCoding: 'Coding', aiProductivity: 'Productivity', aiGuides: 'AI guides', trust: 'Trust & Safety', scamCheck: 'Scam Check', about: 'About MiniBazaar', privacy: 'Privacy', contact: 'Contact us', rules: 'Rules', developers: 'Developers', submit: 'Submit app', myApps: 'My apps', promote: 'Promote app', audit: 'App security audit', account: 'Account', wishlist: 'Wishlist', profile: 'Profile / Sign in' }
  }[lang];
  function lp(p) { return prefix + p; }
  var groups = [
    [L.miniApps, [[lp('/'), L.home], [lp('/search'), L.discover], [lp('/browse'), L.categories], [lp('/charts'), L.charts], [lp('/trending'), L.trending], [lp('/rankings'), L.rankings], [lp('/guides'), L.guides], [lp('/finder'), L.finder]]],
    [L.aiTools, [[ai, L.aiHub], [ai + '#writing', L.aiWriting], [ai + '#image', L.aiImage], [ai + '#video', L.aiVideo], [ai + '#audio', L.aiAudio], [ai + '#coding', L.aiCoding], [ai + '#productivity', L.aiProductivity], [ai + 'guides/free-ai-tools-no-credit-card/', L.aiGuides]]],
    [L.trust, [[lp('/trust'), L.trustPage], [lp('/scam-check'), L.scamCheck], [lp('/about'), L.about], [lp('/privacy'), L.privacy], [lp('/contact'), L.contact], [lp('/rules'), L.rules]]],
    [L.developers, [[lp('/submit'), L.submit], [lp('/my-apps'), L.myApps], [lp('/promote'), L.promote], [lp('/audit'), L.audit]]],
    [L.account, [[lp('/wishlist'), L.wishlist], [lp('/account'), L.profile]]]
  ];

  var style = document.createElement('style');
  style.textContent =
    'header.site{padding-left:54px}' +
    '.mb-hamburger-btn{position:fixed;top:13px;left:13px;z-index:115;width:42px;height:42px;border-radius:13px;display:grid;place-content:center;gap:5px;background:#fff;border:1px solid #e5e0d5;box-shadow:0 8px 24px rgba(23,32,51,.07);cursor:pointer}' +
    '.mb-hamburger-btn[aria-expanded="true"]{opacity:0;pointer-events:none}' +
    '.mb-hamburger-btn span{display:block;width:20px;height:2.5px;border-radius:2px;background:#172033}' +
    '.mb-hamburger-btn:focus-visible,.mb-hamburger-close:focus-visible,.mb-hamburger-group-btn:focus-visible,.mb-hamburger-submenu a:focus-visible{outline:3px solid rgba(15,118,110,.45);outline-offset:2px}' +
    '.mb-hamburger-overlay{position:fixed;inset:0;z-index:105;background:rgba(15,23,42,.5)}' +
    '.mb-hamburger-drawer{position:fixed;top:0;left:0;z-index:110;width:min(320px,86vw);height:100dvh;overflow-y:auto;background:#fff;color:#172033;border-right:1px solid #e5e0d5;box-shadow:0 18px 48px rgba(23,32,51,.12);padding:14px 14px 28px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    '.mb-hamburger-head{display:flex;align-items:center;justify-content:space-between;padding:4px 4px 12px;border-bottom:1px solid #e5e0d5;margin-bottom:8px;font-size:1.05rem}' +
    '.mb-hamburger-close{width:36px;height:36px;border-radius:11px;font-size:1.3rem;line-height:1;background:#f2f7f5;border:1px solid #e5e0d5;color:#172033;cursor:pointer}' +
    '.mb-hamburger-group{border-bottom:1px solid #e5e0d5}' +
    '.mb-hamburger-group-btn{width:100%;display:flex;align-items:center;justify-content:space-between;padding:13px 6px;background:none;border:0;color:#172033;font:inherit;font-weight:800;cursor:pointer;text-align:start}' +
    '.mb-hamburger-chevron{color:#687386;transition:transform .18s ease}.mb-hamburger-chevron.open{transform:rotate(180deg)}' +
    '.mb-hamburger-submenu[hidden]{display:none}' +
    '.mb-hamburger-submenu{list-style:none;margin:0;padding:0 0 10px;display:grid;gap:2px}' +
    '.mb-hamburger-submenu a{display:block;padding:9px 12px;border-radius:11px;color:#3f4a5d;font-weight:600;text-decoration:none}' +
    '.mb-hamburger-submenu a:hover{background:#e6f4f1;color:#115e59}' +
    '@media(max-width:560px){header.site{padding-left:48px}.mb-hamburger-btn{top:11px;left:10px;width:40px;height:40px}}';
  document.head.appendChild(style);

  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mb-hamburger-btn';
  btn.setAttribute('aria-label', L.menu);
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-controls', 'mb-hamburger-drawer');
  btn.innerHTML = '<span aria-hidden="true"></span><span aria-hidden="true"></span><span aria-hidden="true"></span>';
  document.body.appendChild(btn);

  var overlay = null;
  var drawer = null;
  function close() {
    if (overlay) overlay.remove();
    if (drawer) drawer.remove();
    overlay = drawer = null;
    btn.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
    btn.focus();
  }
  function open() {
    overlay = document.createElement('div');
    overlay.className = 'mb-hamburger-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.addEventListener('click', close);
    drawer = document.createElement('aside');
    drawer.id = 'mb-hamburger-drawer';
    drawer.className = 'mb-hamburger-drawer';
    drawer.setAttribute('aria-label', L.menu);
    var html = '<div class="mb-hamburger-head"><strong>' + L.menu + '</strong>' +
      '<button type="button" class="mb-hamburger-close" aria-label="' + L.close + '">×</button></div><nav>';
    groups.forEach(function (group, i) {
      var expanded = i === 0;
      html += '<div class="mb-hamburger-group"><button type="button" class="mb-hamburger-group-btn" aria-expanded="' + expanded + '">' +
        '<span>' + group[0] + '</span><span class="mb-hamburger-chevron' + (expanded ? ' open' : '') + '" aria-hidden="true">▾</span></button>' +
        '<ul class="mb-hamburger-submenu"' + (expanded ? '' : ' hidden') + '>';
      group[1].forEach(function (link) {
        html += '<li><a href="' + link[0] + '">' + link[1] + '</a></li>';
      });
      html += '</ul></div>';
    });
    drawer.innerHTML = html + '</nav>';
    document.body.appendChild(overlay);
    document.body.appendChild(drawer);
    btn.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
    drawer.querySelector('.mb-hamburger-close').addEventListener('click', close);
    drawer.querySelector('.mb-hamburger-close').focus();
    drawer.querySelectorAll('.mb-hamburger-group-btn').forEach(function (groupBtn) {
      groupBtn.addEventListener('click', function () {
        var submenu = groupBtn.nextElementSibling;
        var willOpen = submenu.hidden;
        drawer.querySelectorAll('.mb-hamburger-submenu').forEach(function (s) { s.hidden = true; });
        drawer.querySelectorAll('.mb-hamburger-group-btn').forEach(function (b) {
          b.setAttribute('aria-expanded', 'false');
          b.querySelector('.mb-hamburger-chevron').classList.remove('open');
        });
        if (willOpen) {
          submenu.hidden = false;
          groupBtn.setAttribute('aria-expanded', 'true');
          groupBtn.querySelector('.mb-hamburger-chevron').classList.add('open');
        }
      });
    });
  }
  btn.addEventListener('click', function () { drawer ? close() : open(); });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && drawer) close();
  });
  if (new URLSearchParams(window.location.search).get('menu') === 'open') open();
})();
