(function () {
  'use strict';

  const { request, formatINR, escapeHtml, showToast, addToCart, toggleWishlist, renderExpiryBadge } = window.OM_API;

  const filters = {
    category: 'all',
    search: new URLSearchParams(window.location.search).get('search') || '',
    sort: 'featured',
    organic: false,
    discounted: false,
  };

  let wishlistSet = new Set();

  function copyCoupon(code) {
    if (!code) return;
    navigator.clipboard?.writeText(code).catch(() => {});
    localStorage.setItem('om_pending_coupon', code);
    showToast(`Promo code ${code} copied! Apply it in your cart.`);
  }
  window.copyCoupon = copyCoupon;

  function attach3DTilt(el) {
    el.addEventListener('pointermove', (e) => {
      const rect = el.getBoundingClientRect();
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      const ry = (px - 0.5) * 18; // rotateY degrees
      const rx = (0.5 - py) * 14; // rotateX degrees
      el.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
      el.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
      el.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
      el.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
    });
    el.addEventListener('pointerleave', () => {
      el.style.setProperty('--rx', '0deg');
      el.style.setProperty('--ry', '0deg');
      el.style.setProperty('--mx', '50%');
      el.style.setProperty('--my', '50%');
    });
  }

  function renderCategories(categories) {
    const grid = document.getElementById('categoriesGrid');
    if (!grid) return;

    const totalItems = categories.reduce((sum, c) => sum + Number(c.product_count || 0), 0);
    const buildFolderCard = ({ slug, name, sub, image, count, active, index }) => `
      <button type="button" data-cat-slug="${escapeHtml(slug)}" style="--delay: ${index * 55}ms"
        class="folder-3d-btn ${active ? 'is-active bg-emerald-50 dark:bg-emerald-950/60' : 'bg-white dark:bg-slate-900'} text-left rounded-2xl rounded-tl-md border border-slate-200 dark:border-slate-800 p-3 flex flex-col gap-2.5">
        <span class="folder-3d-spotlight" aria-hidden="true"></span>
        <span class="folder-3d-badge px-2 py-0.5 rounded-full text-[10px] font-extrabold shadow-sm ${active ? 'bg-emerald-600 text-white' : 'bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950'}">${count}</span>
        <div class="folder-3d-media aspect-[4/3] rounded-xl bg-slate-100 dark:bg-slate-800">
          <img src="${escapeHtml(image)}" alt="${escapeHtml(name)}" loading="lazy" class="w-full h-full object-cover">
        </div>
        <div class="folder-3d-label px-0.5">
          <p class="text-sm font-extrabold text-slate-900 dark:text-white leading-snug truncate">${escapeHtml(name)}</p>
          <p class="text-[11px] font-medium ${active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}">${escapeHtml(sub)}</p>
        </div>
      </button>`;

    const cards = [
      buildFolderCard({
        slug: 'all',
        name: 'All Fresh',
        sub: 'Browse full store',
        image: '/images/hero-groceries.jpg',
        count: totalItems,
        active: filters.category === 'all',
        index: 0,
      }),
      ...categories.slice(0, 5).map((cat, idx) =>
        buildFolderCard({
          slug: cat.slug,
          name: cat.name,
          sub: `${cat.product_count} item${cat.product_count === 1 ? '' : 's'}`,
          image: cat.image_url || '/images/cat-produce.jpg',
          count: cat.product_count,
          active: filters.category === cat.slug,
          index: idx + 1,
        })
      ),
    ];

    grid.innerHTML = cards.join('');
    grid.querySelectorAll('[data-cat-slug]').forEach((btn) => {
      attach3DTilt(btn);
      btn.addEventListener('click', () => {
        filters.category = btn.dataset.catSlug;
        document.getElementById('resetCategoryBtn')?.classList.toggle('hidden', filters.category === 'all');
        loadCatalog();
        document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function renderOffers(offers) {
    const grid = document.getElementById('offersGrid');
    if (!grid) return;
    if (!offers.length) {
      grid.innerHTML = `<div class="col-span-full p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-500">Check back soon for fresh harvest deals!</div>`;
      return;
    }
    const styles = [
      'from-emerald-600 to-teal-700 text-white',
      'from-slate-900 to-emerald-950 text-white',
      'from-lime-500 to-emerald-600 text-emerald-950',
    ];
    grid.innerHTML = offers.slice(0, 3).map((offer, i) => `
      <div class="rounded-2xl p-5 bg-gradient-to-br ${styles[i % styles.length]} shadow-sm flex flex-col justify-between gap-4 relative overflow-hidden">
        <div>
          <span class="inline-block px-2.5 py-0.5 rounded-full bg-white/20 backdrop-blur text-[11px] font-extrabold tracking-wide mb-2">${escapeHtml(offer.badge || 'OFFER')}</span>
          <h3 class="text-lg font-extrabold font-display leading-snug">${escapeHtml(offer.title)}</h3>
          <p class="text-xs opacity-90 mt-1 leading-relaxed">${escapeHtml(offer.description)}</p>
        </div>
        <div class="flex items-center justify-between gap-2 pt-2">
          ${offer.code ? `<button type="button" onclick="copyCoupon('${escapeHtml(offer.code)}')" class="px-3 py-1.5 rounded-xl bg-white/95 text-slate-900 text-xs font-extrabold tracking-wider hover:scale-105 transition">CODE: ${escapeHtml(offer.code)} ⧉</button>` : '<span></span>'}
          <span class="text-[11px] opacity-85 font-medium">${offer.min_order > 0 ? `Min ${formatINR(offer.min_order)}` : 'No min order'}</span>
        </div>
      </div>
    `).join('');
  }

  function renderProducts(products) {
    const grid = document.getElementById('productsGrid');
    const empty = document.getElementById('emptyProducts');
    const sub = document.getElementById('catalogSub');
    if (!grid) return;

    sub.textContent = `${products.length} fresh item${products.length === 1 ? '' : 's'} available · Live pricing & expiry dates`;
    if (products.length === 0) {
      grid.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    grid.innerHTML = products.map((p) => {
      const saved = wishlistSet.has(p.id);
      const outOfStock = p.stock <= 0;
      return `
      <article class="group bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-sm hover:shadow-md transition flex flex-col">
        <div class="relative aspect-[4/3] bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <a href="/products/${escapeHtml(p.slug)}" class="block w-full h-full">
            <img src="${escapeHtml(p.image_url || '/images/cat-produce.jpg')}" alt="${escapeHtml(p.name)}" loading="lazy"
              class="w-full h-full object-cover group-hover:scale-105 transition duration-500">
          </a>
          <div class="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5">
            ${p.discount_percent > 0 ? `<span class="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold shadow-sm">${p.discount_percent}% OFF</span>` : ''}
            ${p.is_organic ? `<span class="px-2 py-0.5 rounded-full bg-emerald-600/95 text-white text-[10px] font-bold shadow-sm">ORGANIC</span>` : ''}
          </div>
          <button type="button" data-wish-id="${p.id}" aria-label="Save ${escapeHtml(p.name)} to wishlist"
            class="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-white/92 dark:bg-slate-900/90 backdrop-blur flex items-center justify-center shadow-sm hover:scale-110 transition ${saved ? 'text-rose-500' : 'text-slate-500 dark:text-slate-300'}">
            <svg class="w-4 h-4" fill="${saved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
          </button>
          ${outOfStock ? `<div class="absolute inset-0 bg-slate-950/45 flex items-center justify-center"><span class="px-3 py-1 rounded-full bg-white text-slate-900 text-xs font-extrabold">Out of Stock</span></div>` : ''}
        </div>
        <div class="p-4 flex flex-col flex-1">
          <div class="flex items-center justify-between gap-2 mb-1">
            <span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wide truncate">${escapeHtml(p.category_name || 'Fresh')}</span>
            ${renderExpiryBadge(p.expiry_status, p.expiry_label)}
          </div>
          <h3 class="text-[15px] font-bold text-slate-900 dark:text-white leading-snug line-clamp-1 mb-0.5">
            <a href="/products/${escapeHtml(p.slug)}" class="hover:text-emerald-600 dark:hover:text-emerald-400 transition">${escapeHtml(p.name)}</a>
          </h3>
          <p class="text-xs text-slate-500 dark:text-slate-400 mb-3">${escapeHtml(p.unit)} · ${escapeHtml(p.origin || 'Partner Farm')}</p>
          <div class="mt-auto flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div>
              <span class="text-lg font-extrabold text-slate-900 dark:text-white">${formatINR(p.final_price)}</span>
              ${p.discount_percent > 0 ? `<span class="text-xs text-slate-400 line-through ml-1">${formatINR(p.price)}</span>` : ''}
            </div>
            <button type="button" data-add-cart="${p.id}" ${outOfStock ? 'disabled' : ''}
              class="btn-3d px-3.5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white text-xs font-bold">
              ${outOfStock ? 'Sold Out' : '+ Add'}
            </button>
          </div>
        </div>
      </article>`;
    }).join('');

    grid.querySelectorAll('[data-add-cart]').forEach((btn) => {
      btn.addEventListener('click', () => addToCart(btn.dataset.addCart, 1));
    });
    grid.querySelectorAll('[data-wish-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await toggleWishlist(btn.dataset.wishId);
        if (res) {
          const pid = Number(btn.dataset.wishId);
          if (res.saved) wishlistSet.add(pid);
          else wishlistSet.delete(pid);
          btn.classList.toggle('text-rose-500', res.saved);
          btn.classList.toggle('text-slate-500', !res.saved);
          const svg = btn.querySelector('svg');
          if (svg) svg.setAttribute('fill', res.saved ? 'currentColor' : 'none');
        }
      });
    });
  }

  async function loadCatalog() {
    const params = new URLSearchParams();
    if (filters.category && filters.category !== 'all') params.set('category', filters.category);
    if (filters.search) params.set('search', filters.search);
    if (filters.sort) params.set('sort', filters.sort);
    if (filters.organic) params.set('organic', '1');
    if (filters.discounted) params.set('discounted', '1');

    try {
      const data = await request(`/api/catalog?${params.toString()}`);
      wishlistSet = new Set(data.wishlistIds || []);
      renderCategories(data.categories || []);
      renderOffers(data.offers || []);
      renderProducts(data.products || []);
    } catch (err) {
      showToast('Could not load catalog: ' + err.message, 'error');
    }
  }

  async function loadBlogs() {
    const grid = document.getElementById('homeBlogsGrid');
    if (!grid) return;
    try {
      const { blogs } = await request('/api/blogs');
      grid.innerHTML = (blogs || []).slice(0, 3).map((b) => `
        <article class="group bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm hover:shadow-md transition flex flex-col">
          <a href="/blogs/${escapeHtml(b.slug)}" class="block aspect-[16/9] bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <img src="${escapeHtml(b.cover_image)}" alt="${escapeHtml(b.title)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition duration-500">
          </a>
          <div class="p-5 flex flex-col flex-1">
            <div class="flex items-center gap-2 text-xs mb-2">
              <span class="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 font-semibold">${escapeHtml(b.category)}</span>
              <span class="text-slate-400">${escapeHtml(b.read_time)}</span>
            </div>
            <h3 class="text-base font-bold text-slate-900 dark:text-white leading-snug mb-2 group-hover:text-emerald-600 transition font-display">
              <a href="/blogs/${escapeHtml(b.slug)}">${escapeHtml(b.title)}</a>
            </h3>
            <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2 flex-1 mb-4">${escapeHtml(b.excerpt)}</p>
            <a href="/blogs/${escapeHtml(b.slug)}" class="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline">Read Article →</a>
          </div>
        </article>
      `).join('');
    } catch {}
  }

  function wireControls() {
    const searchInput = document.getElementById('searchInput');
    const mobileSearch = document.getElementById('mobileSearchInput');
    if (searchInput && filters.search) searchInput.value = filters.search;

    let timer;
    const onSearch = (val) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        filters.search = val.trim();
        loadCatalog();
      }, 220);
    };

    searchInput?.addEventListener('input', (e) => onSearch(e.target.value));
    mobileSearch?.addEventListener('input', (e) => onSearch(e.target.value));
    document.getElementById('headerSearchForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      filters.search = (searchInput?.value || '').trim();
      loadCatalog();
      document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
    });

    document.getElementById('sortSelect')?.addEventListener('change', (e) => {
      filters.sort = e.target.value;
      loadCatalog();
    });

    const orgBtn = document.getElementById('filterOrganicBtn');
    orgBtn?.addEventListener('click', () => {
      filters.organic = !filters.organic;
      orgBtn.classList.toggle('bg-emerald-600', filters.organic);
      orgBtn.classList.toggle('text-white', filters.organic);
      orgBtn.classList.toggle('border-emerald-600', filters.organic);
      loadCatalog();
    });

    const discBtn = document.getElementById('filterDiscountBtn');
    discBtn?.addEventListener('click', () => {
      filters.discounted = !filters.discounted;
      discBtn.classList.toggle('bg-rose-600', filters.discounted);
      discBtn.classList.toggle('text-white', filters.discounted);
      discBtn.classList.toggle('border-rose-600', filters.discounted);
      loadCatalog();
    });

    const resetAll = () => {
      filters.category = 'all';
      filters.search = '';
      filters.organic = false;
      filters.discounted = false;
      filters.sort = 'featured';
      if (searchInput) searchInput.value = '';
      if (mobileSearch) mobileSearch.value = '';
      document.getElementById('sortSelect').value = 'featured';
      orgBtn?.classList.remove('bg-emerald-600', 'text-white', 'border-emerald-600');
      discBtn?.classList.remove('bg-rose-600', 'text-white', 'border-rose-600');
      document.getElementById('resetCategoryBtn')?.classList.add('hidden');
      loadCatalog();
    };
    document.getElementById('clearFiltersBtn')?.addEventListener('click', resetAll);
    document.getElementById('resetCategoryBtn')?.addEventListener('click', resetAll);
  }

  document.addEventListener('DOMContentLoaded', () => {
    wireControls();
    loadCatalog();
    loadBlogs();
  });
})();
