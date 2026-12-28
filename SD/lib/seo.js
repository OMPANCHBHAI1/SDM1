'use strict';

const { escapeHtml } = require('./security');
const { getBaseUrl, roundMoney } = require('./utils');

function generateRobotsTxt(req) {
  const base = getBaseUrl(req);
  return `User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin.html
Disallow: /profile.html

Sitemap: ${base}/sitemap.xml
`;
}

function generateSitemapXml(req, db) {
  const base = getBaseUrl(req);
  const today = new Date().toISOString().slice(0, 10);

  const staticPages = [
    { path: '/', priority: '1.0', changefreq: 'daily' },
    { path: '/blogs', priority: '0.9', changefreq: 'weekly' },
    { path: '/track.html', priority: '0.6', changefreq: 'monthly' },
    { path: '/cart.html', priority: '0.5', changefreq: 'weekly' },
    { path: '/wishlist.html', priority: '0.4', changefreq: 'weekly' },
  ];

  const blogs = db.prepare('SELECT slug, published_at FROM blogs WHERE is_published = 1 ORDER BY published_at DESC').all();
  const products = db.prepare('SELECT slug, updated_at FROM products WHERE is_active = 1 ORDER BY id DESC').all();

  const urls = [];

  for (const page of staticPages) {
    urls.push(`  <url>
    <loc>${escapeHtml(base + page.path)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${page.changefreq}</changefreq>
    <priority>${page.priority}</priority>
  </url>`);
  }

  for (const blog of blogs) {
    urls.push(`  <url>
    <loc>${escapeHtml(`${base}/blogs/${blog.slug}`)}</loc>
    <lastmod>${escapeHtml((blog.published_at || today).slice(0, 10))}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>`);
  }

  for (const product of products) {
    urls.push(`  <url>
    <loc>${escapeHtml(`${base}/products/${product.slug}`)}</loc>
    <lastmod>${escapeHtml((product.updated_at || today).slice(0, 10))}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.7</priority>
  </url>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`;
}

function omLogoSvg() {
  return `<svg width="36" height="36" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect width="40" height="40" rx="12" fill="url(#omGrad)"/>
    <circle cx="15" cy="21" r="6.5" stroke="white" stroke-width="2.6"/>
    <path d="M24 27V15.5L28 21.5L32 15.5V27" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M18.5 10.5C21.5 7.5 26 8 27 11.5C24 12.5 20.5 12.5 18.5 10.5Z" fill="#D9F99D"/>
    <defs>
      <linearGradient id="omGrad" x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
        <stop stop-color="#059669"/>
        <stop offset="1" stop-color="#047857"/>
      </linearGradient>
    </defs>
  </svg>`;
}

function renderSharedHead({ title, description, keywords, canonicalUrl, imageUrl, ogType = 'website', jsonLd = [] }) {
  const ldScripts = jsonLd
    .map((obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`)
    .join('\n  ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta name="keywords" content="${escapeHtml(keywords)}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <meta name="author" content="OM Fresh Groceries">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <meta property="og:type" content="${escapeHtml(ogType)}">
  <meta property="og:site_name" content="OM Fresh Groceries">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:image" content="${escapeHtml(imageUrl)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${escapeHtml(imageUrl)}">
  ${ldScripts}
  <script>
    (function(){try{var t=localStorage.getItem('om_theme')||'light';if(t==='dark')document.documentElement.classList.add('dark');}catch(e){}})();
  </script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400..600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" rel="stylesheet">
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="/js/tailwind-config.js"></script>
  <link rel="stylesheet" href="/css/styles.css">
</head>`;
}

function renderSharedHeader(active = 'blogs') {
  const linkCls = (name) =>
    active === name
      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
      : 'text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 font-medium';

  return `
  <header class="sticky top-0 z-40 border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
      <a href="/" class="flex items-center gap-2.5 shrink-0" aria-label="OM Fresh Groceries Home">
        ${omLogoSvg()}
        <div class="leading-tight">
          <span class="block text-xl font-extrabold tracking-tight text-slate-900 dark:text-white font-display">OM</span>
          <span class="block text-[10px] uppercase tracking-[0.18em] text-emerald-700 dark:text-emerald-400 font-semibold">Fresh Groceries</span>
        </div>
      </a>
      <nav class="hidden md:flex items-center gap-6 text-sm">
        <a href="/" class="${linkCls('shop')}">Shop</a>
        <a href="/blogs" class="${linkCls('blogs')}">Tech Blogs</a>
        <a href="/track.html" class="${linkCls('track')}">Track Order</a>
        <a href="/wishlist.html" class="${linkCls('wishlist')}">Wishlist</a>
        <a href="/orders.html" class="${linkCls('orders')}">Orders</a>
      </nav>
      <div class="flex items-center gap-2">
        <button id="themeToggleBtn" type="button" aria-label="Toggle light and dark theme"
          class="w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
          <span class="dark:hidden text-sm">☾</span>
          <span class="hidden dark:inline text-sm">☀</span>
        </button>
        <a href="/cart.html" class="px-3.5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition">Cart</a>
        <a href="/auth.html" id="navAuthLink" class="px-3.5 py-2 rounded-full border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">Sign In</a>
      </div>
    </div>
  </header>`;
}

function renderSharedFooter() {
  return `
  <footer class="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 mt-16">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 py-10 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-slate-500 dark:text-slate-400">
      <div class="flex items-center gap-2">
        ${omLogoSvg()}
        <span><strong class="text-slate-900 dark:text-white">OM Fresh Groceries</strong> — Farm-to-door organic freshness.</span>
      </div>
      <div class="flex flex-wrap items-center gap-5">
        <a href="/" class="hover:text-emerald-600">Shop</a>
        <a href="/blogs" class="hover:text-emerald-600">Tech Blogs</a>
        <a href="/track.html" class="hover:text-emerald-600">Track Order</a>
        <a href="/sitemap.xml" class="hover:text-emerald-600">Sitemap</a>
      </div>
    </div>
  </footer>
  <script src="/js/api.js"></script>`;
}

function renderBlogListPage(req, db) {
  const base = getBaseUrl(req);
  const blogs = db.prepare('SELECT * FROM blogs WHERE is_published = 1 ORDER BY published_at DESC, id DESC').all();
  const title = 'Tech & Food-Science Blogs | OM Fresh Groceries';
  const description = 'Read OM Fresh Groceries engineering and food-tech blogs on Cold-Chain IoT Sensors, SQLite WAL e-commerce architecture, and AI demand forecasting.';
  const keywords = 'fresh grocery tech blog, cold chain IoT, SQLite ecommerce architecture, AI demand forecasting grocery, OM Fresh Groceries blog';
  const canonicalUrl = `${base}/blogs`;
  const imageUrl = `${base}/images/blog-cold-chain-iot.jpg`;

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Blog',
      name: title,
      description,
      url: canonicalUrl,
      publisher: { '@type': 'Organization', name: 'OM Fresh Groceries', logo: { '@type': 'ImageObject', url: `${base}/favicon.svg` } },
      blogPost: blogs.map((b) => ({
        '@type': 'BlogPosting',
        headline: b.title,
        url: `${base}/blogs/${b.slug}`,
        datePublished: b.published_at,
        image: `${base}${b.cover_image}`,
        author: { '@type': 'Person', name: b.author },
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${base}/` },
        { '@type': 'ListItem', position: 2, name: 'Tech Blogs', item: canonicalUrl },
      ],
    },
  ];

  const cardsHtml = blogs.map((b) => `
    <article class="group bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition flex flex-col">
      <a href="/blogs/${escapeHtml(b.slug)}" class="block aspect-[16/9] overflow-hidden bg-slate-100 dark:bg-slate-800">
        <img src="${escapeHtml(b.cover_image)}" alt="${escapeHtml(b.title)}" loading="lazy"
          class="w-full h-full object-cover group-hover:scale-105 transition duration-500">
      </a>
      <div class="p-6 flex flex-col flex-1">
        <div class="flex items-center gap-3 text-xs mb-3">
          <span class="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 font-semibold">${escapeHtml(b.category)}</span>
          <span class="text-slate-500 dark:text-slate-400">${escapeHtml(b.read_time)}</span>
          <span class="text-slate-400 dark:text-slate-500">• ${escapeHtml(b.published_at)}</span>
        </div>
        <h2 class="text-xl font-bold text-slate-900 dark:text-white leading-snug mb-3 font-display group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition">
          <a href="/blogs/${escapeHtml(b.slug)}">${escapeHtml(b.title)}</a>
        </h2>
        <p class="text-sm text-slate-600 dark:text-slate-300 leading-relaxed flex-1 mb-5">${escapeHtml(b.excerpt)}</p>
        <div class="flex items-center justify-between pt-4 border-t border-slate-100 dark:border-slate-800">
          <span class="text-xs font-medium text-slate-500 dark:text-slate-400">${escapeHtml(b.author)}</span>
          <a href="/blogs/${escapeHtml(b.slug)}" class="text-sm font-semibold text-emerald-600 dark:text-emerald-400 hover:underline">Read Article →</a>
        </div>
      </div>
    </article>
  `).join('\n');

  return `${renderSharedHead({ title, description, keywords, canonicalUrl, imageUrl, jsonLd })}
<body class="bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans antialiased">
  ${renderSharedHeader('blogs')}
  <main class="max-w-7xl mx-auto px-4 sm:px-6 py-12">
    <nav aria-label="Breadcrumb" class="text-xs text-slate-500 dark:text-slate-400 mb-6 flex items-center gap-2">
      <a href="/" class="hover:text-emerald-600">Home</a>
      <span>/</span>
      <span class="text-slate-800 dark:text-slate-200 font-medium">Tech Blogs</span>
    </nav>
    <section class="max-w-3xl mb-12">
      <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 text-xs font-semibold mb-4">
        OM Engineering & Food Tech Journal
      </span>
      <h1 class="text-4xl sm:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white font-display leading-tight mb-4">
        Technical deep dives behind farm-fresh delivery.
      </h1>
      <p class="text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
        Practical articles on IoT cold-chain telemetry, SQLite e-commerce engineering, and AI-powered perishable waste reduction—built and written by the OM team.
      </p>
    </section>
    <section class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
      ${cardsHtml}
    </section>
  </main>
  ${renderSharedFooter()}
</body>
</html>`;
}

function renderBlogPostPage(req, db, slug) {
  const blog = db.prepare('SELECT * FROM blogs WHERE slug = ? AND is_published = 1').get(slug);
  if (!blog) return null;

  const base = getBaseUrl(req);
  const canonicalUrl = `${base}/blogs/${blog.slug}`;
  const imageUrl = `${base}${blog.cover_image}`;
  const related = db.prepare('SELECT title, slug, cover_image, category, read_time FROM blogs WHERE slug != ? AND is_published = 1 ORDER BY published_at DESC LIMIT 2').all(slug);
  const tags = (blog.tags || '').split(',').map((t) => t.trim()).filter(Boolean);

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: blog.title,
      description: blog.meta_description,
      image: [imageUrl],
      datePublished: blog.published_at,
      dateModified: blog.published_at,
      author: { '@type': 'Person', name: blog.author },
      publisher: { '@type': 'Organization', name: 'OM Fresh Groceries', logo: { '@type': 'ImageObject', url: `${base}/favicon.svg` } },
      mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl },
      keywords: blog.meta_keywords,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${base}/` },
        { '@type': 'ListItem', position: 2, name: 'Tech Blogs', item: `${base}/blogs` },
        { '@type': 'ListItem', position: 3, name: blog.title, item: canonicalUrl },
      ],
    },
  ];

  const relatedHtml = related.map((r) => `
    <a href="/blogs/${escapeHtml(r.slug)}" class="group flex gap-4 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-400 transition">
      <img src="${escapeHtml(r.cover_image)}" alt="${escapeHtml(r.title)}" class="w-24 h-20 rounded-xl object-cover shrink-0">
      <div class="min-w-0">
        <span class="text-xs font-semibold text-emerald-600 dark:text-emerald-400">${escapeHtml(r.category)} · ${escapeHtml(r.read_time)}</span>
        <h3 class="text-sm font-bold text-slate-900 dark:text-white mt-1 line-clamp-2 group-hover:text-emerald-600 transition">${escapeHtml(r.title)}</h3>
      </div>
    </a>
  `).join('\n');

  return `${renderSharedHead({
    title: blog.meta_title,
    description: blog.meta_description,
    keywords: blog.meta_keywords,
    canonicalUrl,
    imageUrl,
    ogType: 'article',
    jsonLd,
  })}
<body class="bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans antialiased">
  ${renderSharedHeader('blogs')}
  <main class="max-w-4xl mx-auto px-4 sm:px-6 py-10">
    <nav aria-label="Breadcrumb" class="text-xs text-slate-500 dark:text-slate-400 mb-6 flex items-center gap-2 flex-wrap">
      <a href="/" class="hover:text-emerald-600">Home</a>
      <span>/</span>
      <a href="/blogs" class="hover:text-emerald-600">Tech Blogs</a>
      <span>/</span>
      <span class="text-slate-800 dark:text-slate-200 font-medium truncate">${escapeHtml(blog.category)}</span>
    </nav>
    <article class="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
      <div class="p-6 sm:p-10 pb-0">
        <div class="flex flex-wrap items-center gap-3 text-xs mb-4">
          <span class="px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 font-semibold">${escapeHtml(blog.category)}</span>
          <span class="text-slate-500 dark:text-slate-400">${escapeHtml(blog.read_time)}</span>
          <span class="text-slate-400">• Published ${escapeHtml(blog.published_at)}</span>
        </div>
        <h1 class="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white font-display leading-tight mb-4">${escapeHtml(blog.title)}</h1>
        <p class="text-lg text-slate-600 dark:text-slate-300 leading-relaxed mb-5">${escapeHtml(blog.excerpt)}</p>
        <p class="text-sm font-medium text-slate-500 dark:text-slate-400 mb-6">By <strong class="text-slate-800 dark:text-slate-200">${escapeHtml(blog.author)}</strong></p>
      </div>
      <div class="aspect-[16/9] bg-slate-100 dark:bg-slate-800 overflow-hidden">
        <img src="${escapeHtml(blog.cover_image)}" alt="${escapeHtml(blog.title)}" class="w-full h-full object-cover">
      </div>
      <div class="p-6 sm:p-10 prose-om">
        ${blog.content_html}
        <div class="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
          ${tags.map((t) => `<span class="px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300">#${escapeHtml(t)}</span>`).join('')}
        </div>
      </div>
    </article>

    <section class="mt-10">
      <div class="flex items-center justify-between mb-4">
        <h2 class="text-lg font-bold text-slate-900 dark:text-white font-display">More Technical Articles</h2>
        <a href="/blogs" class="text-sm font-semibold text-emerald-600 dark:text-emerald-400 hover:underline">All Blogs →</a>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        ${relatedHtml}
      </div>
    </section>

    <section class="mt-10 p-6 sm:p-8 rounded-3xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
      <div>
        <h2 class="text-xl font-bold font-display">Experience peak freshness at home.</h2>
        <p class="text-emerald-100 text-sm mt-1">Use code <strong>FRESH15</strong> for 15% off your first OM Fresh Groceries order.</p>
      </div>
      <a href="/" class="px-5 py-2.5 rounded-full bg-white text-emerald-700 font-bold text-sm hover:bg-emerald-50 transition shrink-0">Shop Fresh Now →</a>
    </section>
  </main>
  ${renderSharedFooter()}
</body>
</html>`;
}

function renderProductSeoPage(req, db, slug) {
  const product = db.prepare(`
    SELECT p.*, c.name AS category_name
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    WHERE p.slug = ? AND p.is_active = 1
  `).get(slug);
  if (!product) return null;

  const base = getBaseUrl(req);
  const finalPrice = roundMoney(product.price * (1 - (product.discount_percent || 0) / 100));
  const canonicalUrl = `${base}/products/${product.slug}`;
  const imageUrl = `${base}${product.image_url}`;
  const title = `Buy ${product.name} (${product.unit}) Online | OM Fresh Groceries`;
  const description = `${product.description} Order fresh ${product.name} from ${product.origin} at ₹${finalPrice} on OM Fresh Groceries.`;
  const keywords = `buy ${product.name}, ${product.category_name || 'fresh groceries'}, organic ${product.name}, OM Fresh Groceries`;

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: product.name,
      image: [imageUrl],
      description: product.description,
      brand: { '@type': 'Brand', name: 'OM Fresh Groceries' },
      category: product.category_name || 'Groceries',
      offers: {
        '@type': 'Offer',
        url: canonicalUrl,
        priceCurrency: 'INR',
        price: String(finalPrice),
        availability: product.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      },
    },
  ];

  return `${renderSharedHead({ title, description, keywords, canonicalUrl, imageUrl, ogType: 'product', jsonLd })}
<body class="bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans antialiased">
  ${renderSharedHeader('shop')}
  <main class="max-w-5xl mx-auto px-4 sm:px-6 py-12">
    <nav aria-label="Breadcrumb" class="text-xs text-slate-500 dark:text-slate-400 mb-6 flex items-center gap-2">
      <a href="/" class="hover:text-emerald-600">Home</a>
      <span>/</span>
      <span>${escapeHtml(product.category_name || 'Groceries')}</span>
      <span>/</span>
      <span class="text-slate-800 dark:text-slate-200 font-medium">${escapeHtml(product.name)}</span>
    </nav>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-8 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm">
      <div class="aspect-square rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-800">
        <img src="${escapeHtml(product.image_url)}" alt="${escapeHtml(product.name)}" class="w-full h-full object-cover">
      </div>
      <div class="flex flex-col justify-center">
        <div class="flex flex-wrap gap-2 mb-3">
          ${product.is_organic ? '<span class="px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">100% Organic</span>' : ''}
          ${product.discount_percent > 0 ? `<span class="px-2.5 py-1 rounded-full bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 text-xs font-semibold">${product.discount_percent}% OFF</span>` : ''}
          <span class="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold">${escapeHtml(product.category_name || 'Fresh')}</span>
        </div>
        <h1 class="text-3xl font-extrabold font-display text-slate-900 dark:text-white mb-2">${escapeHtml(product.name)}</h1>
        <p class="text-sm text-slate-500 dark:text-slate-400 mb-4">Pack size: ${escapeHtml(product.unit)} · Source: ${escapeHtml(product.origin)}</p>
        <p class="text-slate-600 dark:text-slate-300 leading-relaxed mb-6">${escapeHtml(product.description)}</p>
        <div class="flex items-baseline gap-3 mb-4">
          <span class="text-3xl font-extrabold text-emerald-700 dark:text-emerald-400">₹${finalPrice.toFixed(2)}</span>
          ${product.discount_percent > 0 ? `<span class="text-lg text-slate-400 line-through">₹${Number(product.price).toFixed(2)}</span>` : ''}
        </div>
        <p class="text-xs text-slate-500 dark:text-slate-400 mb-6">
          ${product.stock > 0 ? `<span class="text-emerald-600 dark:text-emerald-400 font-semibold">In Stock (${product.stock} available)</span>` : '<span class="text-rose-600 font-semibold">Out of Stock</span>'}
          ${product.expiry_date ? ` · Best before: <strong>${escapeHtml(product.expiry_date)}</strong>` : ''}
        </p>
        <div class="flex flex-wrap gap-3">
          <button type="button" onclick="window.OM_API.addToCart(${product.id}, 1)" ${product.stock <= 0 ? 'disabled' : ''}
            class="px-6 py-3 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-sm transition">
            Add to Cart
          </button>
          <button type="button" onclick="window.OM_API.toggleWishlist(${product.id})"
            class="px-5 py-3 rounded-full border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm hover:bg-slate-100 dark:hover:bg-slate-800 transition">
            Save to Wishlist
          </button>
          <a href="/" class="px-5 py-3 rounded-full text-emerald-700 dark:text-emerald-400 font-semibold text-sm hover:underline">← Back to Store</a>
        </div>
      </div>
    </div>
  </main>
  ${renderSharedFooter()}
</body>
</html>`;
}

module.exports = {
  generateRobotsTxt,
  generateSitemapXml,
  renderBlogListPage,
  renderBlogPostPage,
  renderProductSeoPage,
};
