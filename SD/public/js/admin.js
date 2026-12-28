(function () {
  'use strict';

  const { state, request, formatINR, escapeHtml, showToast, renderStatusBadge, renderExpiryBadge, formatDateTime, logout } = window.OM_API;

  let allProducts = [];
  let allCategories = [];
  let allCustomers = [];

  function switchAdminTab(tabName) {
    document.querySelectorAll('.admin-panel').forEach((p) => {
      p.classList.toggle('hidden', p.dataset.panel !== tabName);
    });
    document.querySelectorAll('.admin-tab').forEach((b) => {
      const active = b.dataset.adminTab === tabName;
      b.className = `admin-tab whitespace-nowrap px-3.5 py-2.5 rounded-xl text-left text-sm font-semibold ${
        active
          ? 'is-active bg-emerald-600 text-white'
          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
      }`;
    });
    if (tabName === 'overview') loadOverview();
    if (tabName === 'products') loadProducts();
    if (tabName === 'categories') loadCategories();
    if (tabName === 'offers') loadOffers();
    if (tabName === 'expiry') loadProducts().then(renderExpiryTable);
    if (tabName === 'orders') loadOrders();
    if (tabName === 'place-order') initPlaceOrderTab();
  }
  window.switchAdminTab = switchAdminTab;

  async function loadOverview() {
    try {
      const data = await request('/api/admin/overview');
      const s = data.stats;
      const cards = [
        { label: 'Total Revenue', value: formatINR(s.revenue), tone: 'text-emerald-700 dark:text-emerald-400' },
        { label: 'Active Orders', value: s.activeOrders, sub: `${s.totalOrders} total`, tone: 'text-sky-600' },
        { label: 'Products Live', value: s.totalProducts, sub: `${s.totalCategories} categories`, tone: 'text-slate-900 dark:text-white' },
        { label: 'Expiring ≤ 7d', value: s.expiringSoon, sub: `${s.expired} expired`, tone: s.expiringSoon > 0 || s.expired > 0 ? 'text-amber-600' : 'text-emerald-600' },
        { label: 'Active Offers', value: s.activeOffers, tone: 'text-purple-600' },
        { label: 'Low Stock (≤15)', value: s.lowStock, tone: s.lowStock > 0 ? 'text-rose-600' : 'text-emerald-600' },
        { label: 'Customers', value: s.customers, tone: 'text-slate-900 dark:text-white' },
        { label: 'Store Status', value: 'ONLINE', sub: 'SQLite WAL Ready', tone: 'text-emerald-600' },
      ];
      document.getElementById('kpiGrid').innerHTML = cards.map((c) => `
        <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
          <p class="text-xs font-bold uppercase tracking-wide text-slate-400">${escapeHtml(c.label)}</p>
          <p class="text-2xl font-extrabold font-display mt-1.5 ${c.tone}">${escapeHtml(c.value)}</p>
          ${c.sub ? `<p class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(c.sub)}</p>` : ''}
        </div>
      `).join('');

      const tbl = document.getElementById('recentOrdersTable');
      tbl.innerHTML = `<table class="w-full text-sm text-left">
        <thead><tr class="text-xs uppercase text-slate-400 border-b border-slate-100 dark:border-slate-800"><th class="py-2.5 pr-4">Order</th><th class="py-2.5 pr-4">Customer</th><th class="py-2.5 pr-4">Total</th><th class="py-2.5 pr-4">Status</th><th class="py-2.5">Date</th></tr></thead>
        <tbody>${(data.recentOrders || []).map((o) => `
          <tr class="border-b border-slate-100 dark:border-slate-800/70">
            <td class="py-3 pr-4 font-mono font-bold">${escapeHtml(o.order_number)}</td>
            <td class="py-3 pr-4">${escapeHtml(o.customer_name)}</td>
            <td class="py-3 pr-4 font-bold">${formatINR(o.total_amount)}</td>
            <td class="py-3 pr-4">${renderStatusBadge(o.status)}</td>
            <td class="py-3 text-xs text-slate-500">${formatDateTime(o.created_at)}</td>
          </tr>`).join('')}
        </tbody></table>`;
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadCategories() {
    const res = await request('/api/admin/categories');
    allCategories = res.categories || [];
    const sel = document.getElementById('prodCategory');
    if (sel) {
      sel.innerHTML = allCategories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    }
    const wrap = document.getElementById('categoriesListWrap');
    if (wrap) {
      wrap.innerHTML = `<table class="w-full text-sm text-left">
        <thead><tr class="text-xs uppercase text-slate-400 border-b border-slate-100 dark:border-slate-800"><th class="p-4">Category</th><th class="p-4">Products</th><th class="p-4">Sort</th><th class="p-4 text-right">Actions</th></tr></thead>
        <tbody>${allCategories.map((c) => `
          <tr class="border-b border-slate-100 dark:border-slate-800/70">
            <td class="p-4 flex items-center gap-3"><img src="${escapeHtml(c.image_url)}" class="w-10 h-10 rounded-lg object-cover bg-slate-100"><div><p class="font-bold">${escapeHtml(c.name)}</p><p class="text-xs text-slate-500">${escapeHtml(c.description)}</p></div></td>
            <td class="p-4 font-semibold">${c.product_count}</td>
            <td class="p-4">${c.sort_order}</td>
            <td class="p-4 text-right"><button type="button" onclick="deleteCategory(${c.id})" class="text-xs font-bold text-rose-500 hover:underline">Delete</button></td>
          </tr>`).join('')}</tbody></table>`;
    }
  }

  window.deleteCategory = async function (id) {
    if (!confirm('Delete this category?')) return;
    await request(`/api/admin/categories/${id}`, { method: 'DELETE' });
    showToast('Category deleted.');
    loadCategories();
  };

  async function loadProducts() {
    const res = await request('/api/admin/products');
    allProducts = res.products || [];
    renderProductsTable(document.getElementById('adminProdSearch')?.value || '');
    return allProducts;
  }

  function renderProductsTable(filterText = '') {
    const q = filterText.trim().toLowerCase();
    const list = q ? allProducts.filter((p) => p.name.toLowerCase().includes(q) || (p.category_name || '').toLowerCase().includes(q)) : allProducts;
    document.getElementById('productsTableWrap').innerHTML = `
      <table class="w-full text-sm text-left">
        <thead>
          <tr class="text-xs uppercase text-slate-400 border-b border-slate-100 dark:border-slate-800">
            <th class="p-4">Product</th>
            <th class="p-4">Price (₹)</th>
            <th class="p-4">Discount %</th>
            <th class="p-4">Final</th>
            <th class="p-4">Stock</th>
            <th class="p-4">Expiry</th>
            <th class="p-4 text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${list.map((p) => `
            <tr class="border-b border-slate-100 dark:border-slate-800/70">
              <td class="p-4">
                <div class="flex items-center gap-3">
                  <img src="${escapeHtml(p.image_url)}" class="w-11 h-11 rounded-xl object-cover bg-slate-100 shrink-0">
                  <div class="min-w-0">
                    <p class="font-bold truncate max-w-[190px]">${escapeHtml(p.name)}</p>
                    <p class="text-[11px] text-slate-500">${escapeHtml(p.category_name || 'Uncategorized')} · ${escapeHtml(p.unit)}</p>
                  </div>
                </div>
              </td>
              <td class="p-4"><input type="number" step="0.01" id="qp_${p.id}" value="${p.price}" class="w-20 h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"></td>
              <td class="p-4"><input type="number" step="1" min="0" max="90" id="qd_${p.id}" value="${p.discount_percent}" class="w-16 h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"></td>
              <td class="p-4 font-extrabold text-emerald-700 dark:text-emerald-400">${formatINR(p.final_price)}</td>
              <td class="p-4 font-semibold ${p.stock <= 10 ? 'text-rose-600' : ''}">${p.stock}</td>
              <td class="p-4 whitespace-nowrap">${renderExpiryBadge(p.expiry_status, p.expiry_label)}</td>
              <td class="p-4 text-right whitespace-nowrap space-x-1.5">
                <button type="button" onclick="quickSavePrice(${p.id})" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">Save</button>
                <button type="button" onclick="openProductModal(${p.id})" class="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold">Edit</button>
                <button type="button" onclick="deleteProduct(${p.id})" class="px-2 py-1.5 text-rose-500 text-xs font-bold hover:underline">Del</button>
              </td>
            </tr>`).join('')}
        </tbody>
      </table>`;
  }

  window.quickSavePrice = async function (id) {
    const price = Number(document.getElementById(`qp_${id}`).value);
    const discount_percent = Number(document.getElementById(`qd_${id}`).value);
    try {
      const res = await request(`/api/admin/products/${id}`, { method: 'PUT', body: { price, discount_percent } });
      showToast(res.message);
      loadProducts();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  window.deleteProduct = async function (id) {
    if (!confirm('Delete this product permanently?')) return;
    await request(`/api/admin/products/${id}`, { method: 'DELETE' });
    showToast('Product deleted.');
    loadProducts();
  };

  function renderExpiryTable() {
    const sorted = [...allProducts].sort((a, b) => (a.expiry_date || '9999-12-31').localeCompare(b.expiry_date || '9999-12-31'));
    document.getElementById('expiryTableWrap').innerHTML = `
      <table class="w-full text-sm text-left">
        <thead><tr class="text-xs uppercase text-slate-400 border-b border-slate-100 dark:border-slate-800"><th class="p-4">Product</th><th class="p-4">Status</th><th class="p-4">Stock</th><th class="p-4">Current Disc.</th><th class="p-4">Update Exp Date</th><th class="p-4 text-right">Action</th></tr></thead>
        <tbody>${sorted.map((p) => `
          <tr class="border-b border-slate-100 dark:border-slate-800/70">
            <td class="p-4 font-bold">${escapeHtml(p.name)} <span class="block text-xs font-normal text-slate-500">${escapeHtml(p.unit)} · ${formatINR(p.final_price)}</span></td>
            <td class="p-4">${renderExpiryBadge(p.expiry_status, p.expiry_label)}</td>
            <td class="p-4">${p.stock}</td>
            <td class="p-4 font-bold">${p.discount_percent}%</td>
            <td class="p-4"><input type="date" id="exp_${p.id}" value="${escapeHtml(p.expiry_date || '')}" class="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"></td>
            <td class="p-4 text-right whitespace-nowrap space-x-1.5">
              <button type="button" onclick="saveExpiry(${p.id})" class="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Update Date</button>
              <button type="button" onclick="applyFlashDiscount(${p.id})" class="px-3 py-1.5 rounded-lg bg-amber-500 text-white text-xs font-bold">25% Off</button>
            </td>
          </tr>`).join('')}</tbody>
      </table>`;
  }

  window.saveExpiry = async function (id) {
    const expiry_date = document.getElementById(`exp_${id}`).value;
    await request(`/api/admin/products/${id}`, { method: 'PUT', body: { expiry_date } });
    showToast('Expiry date updated.');
    await loadProducts();
    renderExpiryTable();
  };

  window.applyFlashDiscount = async function (id) {
    await request(`/api/admin/products/${id}`, { method: 'PUT', body: { discount_percent: 25 } });
    showToast('25% zero-waste discount applied!');
    await loadProducts();
    renderExpiryTable();
  };

  window.openProductModal = function (id = null) {
    const modal = document.getElementById('productModal');
    const form = document.getElementById('productForm');
    form.reset();
    document.getElementById('prodId').value = '';
    if (id) {
      const p = allProducts.find((x) => x.id === id);
      if (!p) return;
      document.getElementById('prodModalTitle').textContent = `Edit Item: ${p.name}`;
      document.getElementById('prodId').value = p.id;
      document.getElementById('prodName').value = p.name;
      document.getElementById('prodCategory').value = p.category_id || '';
      document.getElementById('prodPrice').value = p.price;
      document.getElementById('prodDiscount').value = p.discount_percent;
      document.getElementById('prodStock').value = p.stock;
      document.getElementById('prodUnit').value = p.unit;
      document.getElementById('prodExpiry').value = p.expiry_date || '';
      document.getElementById('prodOrigin').value = p.origin || '';
      document.getElementById('prodImage').value = p.image_url || '';
      document.getElementById('prodDesc').value = p.description || '';
      document.getElementById('prodOrganic').checked = Boolean(p.is_organic);
      document.getElementById('prodFeatured').checked = Boolean(p.is_featured);
      document.getElementById('prodActive').checked = Boolean(p.is_active);
    } else {
      document.getElementById('prodModalTitle').textContent = 'Add New Grocery Item';
      document.getElementById('prodActive').checked = true;
      document.getElementById('prodOrganic').checked = true;
    }
    modal.classList.remove('hidden');
  };

  window.closeProductModal = function () {
    document.getElementById('productModal').classList.add('hidden');
  };

  async function loadOffers() {
    const { offers } = await request('/api/admin/offers');
    document.getElementById('offersListWrap').innerHTML = (offers || []).map((o) => `
      <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col gap-3">
        <div class="flex items-start justify-between gap-2">
          <div>
            <span class="px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 text-xs font-extrabold">${escapeHtml(o.badge)}</span>
            <h3 class="text-base font-bold mt-2">${escapeHtml(o.title)}</h3>
            <p class="text-xs text-slate-500 mt-0.5">${escapeHtml(o.description)}</p>
          </div>
          <span class="text-[11px] font-bold px-2 py-0.5 rounded-full ${o.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-500'}">${o.is_active ? 'ACTIVE' : 'PAUSED'}</span>
        </div>
        <div class="text-xs text-slate-500 flex flex-wrap gap-3">
          ${o.code ? `<span>Code: <strong class="font-mono text-slate-900 dark:text-white">${escapeHtml(o.code)}</strong></span>` : ''}
          <span>Min: ${formatINR(o.min_order)}</span>
          ${o.valid_until ? `<span>Until: ${escapeHtml(o.valid_until)}</span>` : ''}
        </div>
        <div class="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button type="button" onclick="toggleOffer(${o.id}, ${o.is_active ? 0 : 1})" class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold">${o.is_active ? 'Pause' : 'Activate'}</button>
          <button type="button" onclick="deleteOffer(${o.id})" class="px-3 py-1.5 text-rose-500 text-xs font-bold hover:underline">Delete</button>
        </div>
      </div>
    `).join('');
  }

  window.toggleOffer = async function (id, nextState) {
    await request(`/api/admin/offers/${id}`, { method: 'PUT', body: { is_active: Boolean(nextState) } });
    showToast('Offer status updated.');
    loadOffers();
  };

  window.deleteOffer = async function (id) {
    if (!confirm('Delete this offer?')) return;
    await request(`/api/admin/offers/${id}`, { method: 'DELETE' });
    showToast('Offer deleted.');
    loadOffers();
  };

  async function loadOrders() {
    const status = document.getElementById('adminOrderFilter').value;
    const { orders } = await request(`/api/admin/orders?status=${encodeURIComponent(status)}`);
    const wrap = document.getElementById('adminOrdersList');
    if (!orders.length) {
      wrap.innerHTML = `<div class="p-10 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 text-sm text-slate-500">No orders in this status.</div>`;
      return;
    }
    wrap.innerHTML = orders.map((o) => `
      <div class="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-sm">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div class="flex items-center gap-2.5 flex-wrap">
              <span class="font-mono font-extrabold text-lg">${escapeHtml(o.order_number)}</span>
              ${renderStatusBadge(o.status)}
              ${o.placed_by === 'admin' ? '<span class="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 text-[10px] font-bold">ADMIN PLACED</span>' : ''}
            </div>
            <p class="text-xs text-slate-500 mt-1"><strong>${escapeHtml(o.customer_name)}</strong> · ${escapeHtml(o.customer_phone)} · ${escapeHtml(o.customer_email)}</p>
            <p class="text-xs text-slate-500">${escapeHtml(o.shipping_address)} · ${formatDateTime(o.created_at)}</p>
          </div>
          <div class="text-right">
            <p class="text-xl font-extrabold text-emerald-700 dark:text-emerald-400">${formatINR(o.total_amount)}</p>
            <p class="text-xs text-slate-500">${escapeHtml(o.payment_method)} · ${o.items.length} item(s)</p>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">${o.items.map((i) => `<span class="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-xs">${escapeHtml(i.product_name)} × ${i.quantity}</span>`).join('')}</div>
        <div class="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <select id="st_${o.id}" class="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold">
            ${['Placed', 'Confirmed', 'Packed', 'Out for Delivery', 'Delivered', 'Cancelled'].map((s) => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
          <input id="note_${o.id}" type="text" placeholder="Tracking note (optional)" class="flex-1 min-w-[180px] h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs">
          <input id="eta_${o.id}" type="text" value="${escapeHtml(o.eta_text || '')}" placeholder="ETA text" class="w-36 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs">
          <button type="button" onclick="updateOrderStatus(${o.id})" class="px-4 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Update Status</button>
          <a href="/track.html?order=${encodeURIComponent(o.order_number)}" target="_blank" class="px-3 h-9 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold flex items-center">Track ↗</a>
        </div>
      </div>
    `).join('');
  }

  window.updateOrderStatus = async function (id) {
    try {
      const res = await request(`/api/admin/orders/${id}/status`, {
        method: 'PUT',
        body: {
          status: document.getElementById(`st_${id}`).value,
          note: document.getElementById(`note_${id}`).value.trim(),
          eta_text: document.getElementById(`eta_${id}`).value.trim(),
        },
      });
      showToast(res.message);
      loadOrders();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  async function initPlaceOrderTab() {
    if (!allProducts.length) await loadProducts();
    const res = await request('/api/admin/customers');
    allCustomers = res.customers || [];
    const pick = document.getElementById('poCustomerPick');
    pick.innerHTML = `<option value="">— Walk-in / New Customer —</option>` +
      allCustomers.map((c) => `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.email)})</option>`).join('');
    if (!document.getElementById('poLines').children.length) addPoLine();
    recalcPoTotal();
  }

  function addPoLine() {
    const wrap = document.getElementById('poLines');
    const row = document.createElement('div');
    row.className = 'flex gap-2 items-center';
    row.innerHTML = `
      <select class="po-prod flex-1 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs">
        ${allProducts.filter((p) => p.is_active && p.stock > 0).map((p) => `<option value="${p.id}" data-price="${p.final_price}">${escapeHtml(p.name)} (${formatINR(p.final_price)} · ${p.stock} left)</option>`).join('')}
      </select>
      <input type="number" min="1" max="50" value="1" class="po-qty w-16 h-10 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-center">
      <button type="button" class="w-9 h-10 rounded-xl text-rose-500 font-bold hover:bg-rose-50">×</button>
    `;
    row.querySelector('select').addEventListener('change', recalcPoTotal);
    row.querySelector('input').addEventListener('input', recalcPoTotal);
    row.querySelector('button').addEventListener('click', () => { row.remove(); recalcPoTotal(); });
    wrap.appendChild(row);
    recalcPoTotal();
  }

  function recalcPoTotal() {
    let sum = 0;
    document.querySelectorAll('#poLines > div').forEach((row) => {
      const sel = row.querySelector('.po-prod');
      const opt = sel.options[sel.selectedIndex];
      const price = Number(opt?.dataset.price || 0);
      const qty = Math.max(0, Number(row.querySelector('.po-qty').value || 0));
      sum += price * qty;
    });
    const delivery = sum === 0 ? 0 : sum >= 499 ? 0 : 39;
    document.getElementById('poEstimateTotal').textContent = formatINR(sum + delivery);
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.admin-tab').forEach((b) => b.addEventListener('click', () => switchAdminTab(b.dataset.adminTab)));
    document.getElementById('adminLogoutBtn')?.addEventListener('click', logout);
    document.getElementById('adminProdSearch')?.addEventListener('input', (e) => renderProductsTable(e.target.value));
    document.getElementById('adminOrderFilter')?.addEventListener('change', loadOrders);
    document.getElementById('poAddLineBtn')?.addEventListener('click', addPoLine);
    document.getElementById('poPhone')?.addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 10); });

    document.getElementById('poCustomerPick')?.addEventListener('change', (e) => {
      const c = allCustomers.find((x) => String(x.id) === e.target.value);
      if (c) {
        document.getElementById('poName').value = c.name;
        document.getElementById('poEmail').value = c.email;
        document.getElementById('poPhone').value = c.phone;
        document.getElementById('poAddress').value = c.address;
      }
    });

    document.getElementById('productForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('prodId').value;
      const payload = {
        name: document.getElementById('prodName').value.trim(),
        category_id: document.getElementById('prodCategory').value,
        price: Number(document.getElementById('prodPrice').value),
        discount_percent: Number(document.getElementById('prodDiscount').value || 0),
        stock: Number(document.getElementById('prodStock').value || 0),
        unit: document.getElementById('prodUnit').value.trim(),
        expiry_date: document.getElementById('prodExpiry').value || null,
        origin: document.getElementById('prodOrigin').value.trim(),
        image_url: document.getElementById('prodImage').value.trim(),
        description: document.getElementById('prodDesc').value.trim(),
        is_organic: document.getElementById('prodOrganic').checked,
        is_featured: document.getElementById('prodFeatured').checked,
        is_active: document.getElementById('prodActive').checked,
      };
      try {
        const res = id
          ? await request(`/api/admin/products/${id}`, { method: 'PUT', body: payload })
          : await request('/api/admin/products', { method: 'POST', body: payload });
        showToast(res.message);
        closeProductModal();
        loadProducts();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('categoryForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await request('/api/admin/categories', {
          method: 'POST',
          body: {
            name: document.getElementById('catName').value.trim(),
            description: document.getElementById('catDesc').value.trim(),
            image_url: document.getElementById('catImage').value,
            sort_order: Number(document.getElementById('catSort').value || 10),
          },
        });
        e.target.reset();
        showToast(res.message);
        loadCategories();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('offerForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await request('/api/admin/offers', {
          method: 'POST',
          body: {
            title: document.getElementById('offTitle').value.trim(),
            description: document.getElementById('offDesc').value.trim(),
            code: document.getElementById('offCode').value.trim(),
            badge: document.getElementById('offBadge').value.trim(),
            discount_type: document.getElementById('offType').value,
            discount_value: Number(document.getElementById('offValue').value),
            min_order: Number(document.getElementById('offMin').value || 0),
            valid_until: document.getElementById('offValid').value || null,
          },
        });
        e.target.reset();
        showToast(res.message);
        loadOffers();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('adminPlaceOrderForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const items = [...document.querySelectorAll('#poLines > div')].map((row) => ({
        product_id: Number(row.querySelector('.po-prod').value),
        quantity: Number(row.querySelector('.po-qty').value),
      })).filter((i) => i.product_id && i.quantity > 0);

      try {
        const res = await request('/api/admin/orders', {
          method: 'POST',
          body: {
            customer_name: document.getElementById('poName').value.trim(),
            customer_email: document.getElementById('poEmail').value.trim(),
            customer_phone: document.getElementById('poPhone').value.trim(),
            shipping_address: document.getElementById('poAddress').value.trim(),
            payment_method: document.getElementById('poPayment').value,
            coupon_code: document.getElementById('poCoupon').value.trim(),
            notes: document.getElementById('poNotes').value.trim(),
            items,
          },
        });
        showToast(res.message);
        e.target.reset();
        document.getElementById('poLines').innerHTML = '';
        await loadProducts();
        switchAdminTab('orders');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    window.addEventListener('om:auth-ready', async () => {
      if (!state.authenticated || state.user.role !== 'admin') {
        document.getElementById('adminGuard').classList.remove('hidden');
        return;
      }
      document.getElementById('adminApp').classList.remove('hidden');
      await loadCategories();
      await loadProducts();
      switchAdminTab('overview');
    });
  });
})();
