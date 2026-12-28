(function () {
  'use strict';

  const { state, request, formatINR, escapeHtml, showToast, getGuestCart, saveGuestCart, refreshSession } = window.OM_API;
  let activeCoupon = localStorage.getItem('om_pending_coupon') || '';

  function setLoading(show) {
    document.getElementById('cartLoading').classList.toggle('hidden', !show);
  }

  function renderCart(cartData, isGuest = false) {
    setLoading(false);
    const empty = document.getElementById('cartEmpty');
    const layout = document.getElementById('cartLayout');
    const list = document.getElementById('cartItemsList');
    const items = cartData.items || [];

    if (items.length === 0) {
      empty.classList.remove('hidden');
      layout.classList.add('hidden');
      document.getElementById('cartSub').textContent = '0 items in your basket.';
      return;
    }

    empty.classList.add('hidden');
    layout.classList.remove('hidden');
    document.getElementById('cartSub').textContent = `${cartData.item_count} item${cartData.item_count === 1 ? '' : 's'} ready for chilled delivery.`;

    list.innerHTML = items.map((item) => `
      <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex items-center gap-4 shadow-sm">
        <img src="${escapeHtml(item.image_url || '/images/cat-produce.jpg')}" alt="${escapeHtml(item.name)}" class="w-20 h-20 rounded-xl object-cover shrink-0 bg-slate-100 dark:bg-slate-800">
        <div class="flex-1 min-w-0">
          <p class="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 uppercase">${escapeHtml(item.category_name || 'Fresh')}</p>
          <h3 class="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">${escapeHtml(item.name)}</h3>
          <p class="text-xs text-slate-500 dark:text-slate-400">${escapeHtml(item.unit)} · ${formatINR(item.final_price)} each ${item.discount_percent > 0 ? `<span class="line-through ml-1">${formatINR(item.price)}</span>` : ''}</p>
        </div>
        <div class="flex flex-col items-end gap-2 shrink-0">
          <span class="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">${formatINR(item.line_total)}</span>
          <div class="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 rounded-full p-1">
            <button type="button" data-qty-dec="${item.product_id}" data-curr="${item.quantity}" class="w-7 h-7 rounded-full bg-white dark:bg-slate-900 font-bold text-sm hover:bg-emerald-50">−</button>
            <span class="w-6 text-center text-xs font-bold">${item.quantity}</span>
            <button type="button" data-qty-inc="${item.product_id}" data-curr="${item.quantity}" class="w-7 h-7 rounded-full bg-white dark:bg-slate-900 font-bold text-sm hover:bg-emerald-50">+</button>
          </div>
          <button type="button" data-remove="${item.product_id}" class="text-[11px] text-rose-500 hover:underline font-medium">Remove</button>
        </div>
      </div>
    `).join('');

    list.querySelectorAll('[data-qty-dec]').forEach((b) => {
      b.addEventListener('click', () => updateQty(Number(b.dataset.qtyDec), Number(b.dataset.curr) - 1, isGuest));
    });
    list.querySelectorAll('[data-qty-inc]').forEach((b) => {
      b.addEventListener('click', () => updateQty(Number(b.dataset.qtyInc), Number(b.dataset.curr) + 1, isGuest));
    });
    list.querySelectorAll('[data-remove]').forEach((b) => {
      b.addEventListener('click', () => updateQty(Number(b.dataset.remove), 0, isGuest));
    });

    document.getElementById('sumSubtotal').textContent = formatINR(cartData.subtotal);
    document.getElementById('sumProdDiscount').textContent = `-${formatINR(cartData.product_discount_total)}`;
    document.getElementById('sumDelivery').textContent = cartData.delivery_fee === 0 ? 'FREE' : formatINR(cartData.delivery_fee);
    document.getElementById('sumTotal').textContent = formatINR(cartData.total_amount);

    const couponRow = document.getElementById('couponRow');
    const feedback = document.getElementById('couponFeedback');
    if (cartData.coupon_code && cartData.coupon_discount > 0) {
      couponRow.classList.remove('hidden');
      document.getElementById('sumCoupon').textContent = `-${formatINR(cartData.coupon_discount)}`;
      feedback.textContent = `Coupon ${cartData.coupon_code} applied! You saved ${formatINR(cartData.coupon_discount)}.`;
      feedback.className = 'text-xs mt-1.5 text-emerald-600 dark:text-emerald-400 font-semibold';
    } else if (cartData.coupon_error) {
      couponRow.classList.add('hidden');
      feedback.textContent = cartData.coupon_error;
      feedback.className = 'text-xs mt-1.5 text-rose-500 font-medium';
    } else {
      couponRow.classList.add('hidden');
      feedback.classList.add('hidden');
    }

    const freeHint = document.getElementById('freeDeliveryHint');
    const netAfterCoupon = cartData.net_subtotal - (cartData.coupon_discount || 0);
    if (netAfterCoupon >= 499) {
      freeHint.textContent = '🎉 You unlocked FREE chilled delivery!';
    } else {
      freeHint.textContent = `Add ${formatINR(499 - netAfterCoupon)} more for FREE chilled delivery.`;
    }

    document.getElementById('guestCheckoutNotice').classList.toggle('hidden', !isGuest);
    document.getElementById('checkoutForm').classList.toggle('hidden', isGuest);
  }

  async function updateQty(productId, qty, isGuest) {
    if (isGuest) {
      const cart = getGuestCart();
      const idx = cart.findIndex((i) => Number(i.product_id) === productId);
      if (qty <= 0 && idx >= 0) cart.splice(idx, 1);
      else if (idx >= 0) cart[idx].quantity = qty;
      saveGuestCart(cart);
      return loadCart();
    }
    try {
      const data = await request(`/api/cart/${productId}`, {
        method: 'PUT',
        body: { quantity: qty, coupon: activeCoupon },
      });
      await refreshSession();
      renderCart(data, false);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadGuestCartDetails() {
    const guest = getGuestCart();
    if (guest.length === 0) return renderCart({ items: [] }, true);
    const catalog = await request('/api/catalog');
    const prodMap = new Map(catalog.products.map((p) => [p.id, p]));
    let subtotal = 0;
    let netSubtotal = 0;
    const items = [];
    for (const g of guest) {
      const p = prodMap.get(Number(g.product_id));
      if (!p) continue;
      const q = Number(g.quantity || 1);
      subtotal += p.price * q;
      netSubtotal += p.final_price * q;
      items.push({
        product_id: p.id,
        name: p.name,
        category_name: p.category_name,
        unit: p.unit,
        image_url: p.image_url,
        price: p.price,
        discount_percent: p.discount_percent,
        final_price: p.final_price,
        quantity: q,
        line_total: p.final_price * q,
      });
    }
    const deliveryFee = items.length === 0 ? 0 : netSubtotal >= 499 ? 0 : 39;
    renderCart({
      items,
      item_count: items.reduce((s, i) => s + i.quantity, 0),
      subtotal,
      net_subtotal: netSubtotal,
      product_discount_total: Math.max(0, subtotal - netSubtotal),
      coupon_code: null,
      coupon_discount: 0,
      delivery_fee: deliveryFee,
      total_amount: netSubtotal + deliveryFee,
    }, true);
  }

  async function loadCart() {
    setLoading(true);
    if (!state.authenticated) return loadGuestCartDetails();

    if (activeCoupon) document.getElementById('couponInput').value = activeCoupon;
    try {
      const data = await request(`/api/cart${activeCoupon ? `?coupon=${encodeURIComponent(activeCoupon)}` : ''}`);
      renderCart(data, false);
      if (state.user) {
        document.getElementById('chkName').value = state.user.name || '';
        document.getElementById('chkPhone').value = state.user.phone || '';
        document.getElementById('chkAddress').value = state.user.address || '';
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const phoneInput = document.getElementById('chkPhone');
    phoneInput?.addEventListener('input', () => {
      phoneInput.value = phoneInput.value.replace(/\D/g, '').slice(0, 10);
    });

    document.getElementById('applyCouponBtn')?.addEventListener('click', () => {
      activeCoupon = document.getElementById('couponInput').value.trim().toUpperCase();
      if (activeCoupon) localStorage.setItem('om_pending_coupon', activeCoupon);
      else localStorage.removeItem('om_pending_coupon');
      loadCart();
    });

    document.getElementById('checkoutForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('placeOrderBtn');
      btn.disabled = true;
      btn.textContent = 'Placing Order…';
      try {
        const res = await request('/api/orders', {
          method: 'POST',
          body: {
            name: document.getElementById('chkName').value.trim(),
            phone: document.getElementById('chkPhone').value.trim(),
            address: document.getElementById('chkAddress').value.trim(),
            deliverySlot: document.getElementById('chkSlot').value,
            paymentMethod: document.getElementById('chkPayment').value,
            notes: document.getElementById('chkNotes').value.trim(),
            couponCode: activeCoupon,
          },
        });
        localStorage.removeItem('om_pending_coupon');
        await refreshSession();
        document.getElementById('successOrderNumber').textContent = res.order.order_number;
        document.getElementById('successTrackLink').href = `/track.html?order=${encodeURIComponent(res.order.order_number)}`;
        document.getElementById('orderSuccessModal').classList.remove('hidden');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Place Fresh Order →';
      }
    });

    window.addEventListener('om:auth-ready', () => loadCart());
  });
})();
