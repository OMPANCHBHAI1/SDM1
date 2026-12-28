(function () {
  'use strict';

  const GUEST_CART_KEY = 'om_guest_cart';
  const THEME_KEY = 'om_theme';

  const state = {
    user: null,
    authenticated: false,
    counts: { cartCount: 0, wishlistCount: 0 },
    ready: false,
    readyPromise: null,
  };

  function getLogoSvg(size = 38) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect width="40" height="40" rx="12" fill="url(#omNavGrad)"/>
      <circle cx="14.5" cy="22" r="6.2" stroke="white" stroke-width="2.7"/>
      <path d="M23.5 27.8V16.2L27.7 22.2L31.9 16.2V27.8" stroke="white" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M18.2 10.6C21.6 7.4 26.2 7.8 27.2 11.4C24.2 12.6 20.6 12.4 18.2 10.6Z" fill="#D9F99D"/>
      <defs>
        <linearGradient id="omNavGrad" x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop stop-color="#059669"/>
          <stop offset="1" stop-color="#047857"/>
        </linearGradient>
      </defs>
    </svg>`;
  }

  function escapeHtml(input) {
    return String(input ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatINR(value) {
    const n = Number(value || 0);
    return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
  }

  function getGuestCart() {
    try {
      const raw = JSON.parse(localStorage.getItem(GUEST_CART_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  function saveGuestCart(items) {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(items));
    updateBadges();
  }

  function clearGuestCart() {
    localStorage.removeItem(GUEST_CART_KEY);
    updateBadges();
  }

  function getGuestCartCount() {
    return getGuestCart().reduce((s, i) => s + Number(i.quantity || 0), 0);
  }

  function showToast(message, type = 'success') {
    let container = document.getElementById('omToastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'omToastContainer';
      document.body.appendChild(container);
    }
    const colors = {
      success: 'bg-slate-900 dark:bg-emerald-600 text-white border-emerald-500/40',
      error: 'bg-rose-600 text-white border-rose-400/50',
      info: 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border-slate-200 dark:border-slate-700',
    };
    const icons = {
      success: '✓',
      error: '!',
      info: 'i',
    };
    const el = document.createElement('div');
    el.className = `om-toast flex items-center gap-3 px-4 py-3 rounded-2xl border shadow-xl text-sm font-medium ${colors[type] || colors.info}`;
    el.innerHTML = `<span class="w-5 h-5 rounded-full bg-white/20 flex items-center justify-center text-xs font-bold shrink-0">${icons[type] || 'i'}</span><span>${escapeHtml(message)}</span>`;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 250ms ease';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  async function request(url, options = {}) {
    const opts = {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    };
    if (opts.body && typeof opts.body !== 'string') {
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function applyTheme(theme) {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem(THEME_KEY, theme);
  }

  function toggleTheme() {
    const isDark = document.documentElement.classList.contains('dark');
    applyTheme(isDark ? 'light' : 'dark');
  }

  function wireThemeToggle() {
    document.querySelectorAll('#themeToggleBtn, [data-theme-toggle]').forEach((btn) => {
      if (btn.dataset.omThemeWired) return;
      btn.dataset.omThemeWired = '1';
      btn.addEventListener('click', toggleTheme);
    });
  }

  function updateBadges() {
    const cartCount = state.authenticated ? Number(state.counts.cartCount || 0) : getGuestCartCount();
    const wishCount = state.authenticated ? Number(state.counts.wishlistCount || 0) : 0;

    document.querySelectorAll('[data-cart-count]').forEach((el) => {
      el.textContent = String(cartCount);
      el.classList.toggle('hidden', cartCount <= 0);
    });
    document.querySelectorAll('[data-wishlist-count]').forEach((el) => {
      el.textContent = String(wishCount);
      el.classList.toggle('hidden', wishCount <= 0);
    });
  }

  function updateAuthNav() {
    const navAuth = document.getElementById('navAuthLink');
    const userMenu = document.getElementById('navUserMenu');
    const adminLink = document.getElementById('navAdminLink');
    if (state.authenticated && state.user) {
      if (navAuth) {
        navAuth.textContent = state.user.role === 'admin' ? 'Admin' : state.user.name.split(' ')[0];
        navAuth.href = state.user.role === 'admin' ? '/admin.html' : '/profile.html';
      }
      if (userMenu) {
        userMenu.classList.remove('hidden');
        const nameEl = userMenu.querySelector('[data-user-name]');
        if (nameEl) nameEl.textContent = state.user.name.split(' ')[0];
      }
      if (adminLink) {
        adminLink.classList.toggle('hidden', state.user.role !== 'admin');
      }
    } else {
      if (navAuth) {
        navAuth.textContent = 'Sign In';
        navAuth.href = '/auth.html';
      }
      if (userMenu) userMenu.classList.add('hidden');
      if (adminLink) adminLink.classList.add('hidden');
    }
    updateBadges();
  }

  async function refreshSession() {
    try {
      const data = await request('/api/auth/me');
      state.authenticated = Boolean(data.authenticated);
      state.user = data.user || null;
      state.counts = data.counts || { cartCount: 0, wishlistCount: 0 };
    } catch {
      state.authenticated = false;
      state.user = null;
    }
    state.ready = true;
    updateAuthNav();
    window.dispatchEvent(new CustomEvent('om:auth-ready', { detail: state }));
    return state;
  }

  async function addToCart(productId, quantity = 1) {
    if (!state.ready) await state.readyPromise;
    const pid = Number(productId);
    const qty = Math.max(1, Number(quantity || 1));

    if (!state.authenticated) {
      const cart = getGuestCart();
      const idx = cart.findIndex((i) => Number(i.product_id) === pid);
      if (idx >= 0) cart[idx].quantity += qty;
      else cart.push({ product_id: pid, quantity: qty });
      saveGuestCart(cart);
      showToast('Added to cart! Sign in at checkout to place your order.');
      window.dispatchEvent(new CustomEvent('om:cart-updated'));
      return { guest: true };
    }

    try {
      const data = await request('/api/cart', {
        method: 'POST',
        body: { product_id: pid, quantity: qty },
      });
      state.counts.cartCount = data.item_count;
      updateBadges();
      showToast(data.message || 'Added to cart!');
      window.dispatchEvent(new CustomEvent('om:cart-updated', { detail: data }));
      return data;
    } catch (err) {
      showToast(err.message, 'error');
      throw err;
    }
  }

  async function toggleWishlist(productId) {
    if (!state.ready) await state.readyPromise;
    if (!state.authenticated) {
      showToast('Please sign in to save items to your wishlist.', 'info');
      setTimeout(() => {
        window.location.href = `/auth.html?next=${encodeURIComponent(window.location.pathname)}`;
      }, 900);
      return null;
    }
    try {
      const data = await request('/api/wishlist/toggle', {
        method: 'POST',
        body: { product_id: Number(productId) },
      });
      state.counts = data.counts || state.counts;
      updateBadges();
      showToast(data.message, 'success');
      window.dispatchEvent(new CustomEvent('om:wishlist-updated', { detail: { productId: Number(productId), saved: data.saved } }));
      return data;
    } catch (err) {
      showToast(err.message, 'error');
      return null;
    }
  }

  async function logout() {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } catch {}
    state.authenticated = false;
    state.user = null;
    state.counts = { cartCount: 0, wishlistCount: 0 };
    updateAuthNav();
    showToast('Signed out successfully.', 'info');
    setTimeout(() => {
      window.location.href = '/';
    }, 500);
  }

  function renderStatusBadge(status) {
    const map = {
      Placed: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
      Confirmed: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300',
      Packed: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
      'Out for Delivery': 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300',
      Delivered: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
      Cancelled: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300',
    };
    const cls = map[status] || 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${cls}">${escapeHtml(status)}</span>`;
  }

  function renderExpiryBadge(status, label) {
    if (!label || label === 'N/A') return '';
    const map = {
      expired: 'bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300',
      critical: 'bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300',
      expiring_soon: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300',
      fresh: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
    };
    return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${map[status] || map.fresh}">${escapeHtml(label)}</span>`;
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function init() {
    wireThemeToggle();
    state.readyPromise = refreshSession();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.OM_API = {
    state,
    request,
    refreshSession,
    showToast,
    formatINR,
    escapeHtml,
    getLogoSvg,
    toggleTheme,
    applyTheme,
    getGuestCart,
    saveGuestCart,
    clearGuestCart,
    addToCart,
    toggleWishlist,
    logout,
    renderStatusBadge,
    renderExpiryBadge,
    formatDateTime,
    updateBadges,
  };
})();
