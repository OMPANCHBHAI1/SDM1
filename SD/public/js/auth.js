(function () {
  'use strict';

  const { request, showToast, getGuestCart, clearGuestCart, refreshSession } = window.OM_API;
  const nextUrl = new URLSearchParams(window.location.search).get('next') || '/';

  let pendingEmail = '';

  const forms = {
    login: document.getElementById('loginForm'),
    register: document.getElementById('registerForm'),
    otp: document.getElementById('otpForm'),
    forgot: document.getElementById('forgotForm'),
    reset: document.getElementById('resetForm'),
  };

  function showAlert(msg, type = 'error') {
    const el = document.getElementById('authAlert');
    if (!el) return;
    el.textContent = msg;
    el.className = 'mb-5 p-3.5 rounded-2xl text-sm font-medium border ' + (
      type === 'success'
        ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
        : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
    );
  }

  function hideAlert() {
    document.getElementById('authAlert')?.classList.add('hidden');
  }

  function showDemoOtp(code) {
    const box = document.getElementById('demoOtpBox');
    const val = document.getElementById('demoOtpValue');
    if (code && box && val) {
      val.textContent = code;
      box.classList.remove('hidden');
    } else if (box) {
      box.classList.add('hidden');
    }
  }

  function switchView(name) {
    hideAlert();
    Object.entries(forms).forEach(([k, el]) => {
      if (el) el.classList.toggle('hidden', k !== name);
    });
    const tabsWrap = document.getElementById('authTabs');
    tabsWrap.classList.toggle('hidden', name !== 'login' && name !== 'register');
    tabsWrap.querySelectorAll('[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === name;
      btn.className = `flex-1 py-2.5 rounded-xl text-sm font-bold transition ${
        active
          ? 'bg-white dark:bg-slate-900 shadow-sm text-emerald-700 dark:text-emerald-400'
          : 'text-slate-500 dark:text-slate-400'
      }`;
    });
    if (name === 'login' || name === 'register') showDemoOtp(null);
  }

  window.fillDemo = function (email, pass) {
    document.getElementById('loginEmail').value = email;
    document.getElementById('loginPassword').value = pass;
  };

  function setupOtpBoxes() {
    const boxes = [...document.querySelectorAll('[data-otp-box]')];
    boxes.forEach((box, idx) => {
      box.addEventListener('input', () => {
        box.value = box.value.replace(/\D/g, '').slice(0, 1);
        if (box.value && idx < boxes.length - 1) boxes[idx + 1].focus();
      });
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !box.value && idx > 0) boxes[idx - 1].focus();
      });
      box.addEventListener('paste', (e) => {
        e.preventDefault();
        const digits = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 4);
        digits.split('').forEach((d, i) => {
          if (boxes[i]) boxes[i].value = d;
        });
        boxes[Math.min(digits.length, 3)]?.focus();
      });
    });
  }

  function getOtpValue() {
    return [...document.querySelectorAll('[data-otp-box]')].map((b) => b.value.trim()).join('');
  }

  document.addEventListener('DOMContentLoaded', () => {
    setupOtpBoxes();

    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.tab));
    });
    document.querySelectorAll('[data-tab-jump]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.tabJump));
    });
    document.getElementById('goForgotBtn')?.addEventListener('click', () => switchView('forgot'));
    document.getElementById('backToRegisterBtn')?.addEventListener('click', () => switchView('register'));

    // Enforce numeric-only max 10 digits on contact number
    const regPhone = document.getElementById('regPhone');
    const phoneCount = document.getElementById('phoneCount');
    regPhone?.addEventListener('input', () => {
      regPhone.value = regPhone.value.replace(/\D/g, '').slice(0, 10);
      if (phoneCount) phoneCount.textContent = `${regPhone.value.length}/10`;
    });

    const resetOtp = document.getElementById('resetOtp');
    resetOtp?.addEventListener('input', () => {
      resetOtp.value = resetOtp.value.replace(/\D/g, '').slice(0, 4);
    });

    // LOGIN
    forms.login?.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAlert();
      const email = document.getElementById('loginEmail').value.trim();
      const password = document.getElementById('loginPassword').value;
      try {
        const res = await request('/api/auth/login', {
          method: 'POST',
          body: { email, password, guestCart: getGuestCart() },
        });
        clearGuestCart();
        await refreshSession();
        showToast(res.message);
        if (res.user.role === 'admin') {
          window.location.href = '/admin.html';
        } else {
          window.location.href = nextUrl;
        }
      } catch (err) {
        if (err.data && err.data.requiresOtp) {
          pendingEmail = err.data.email;
          document.getElementById('otpEmailLabel').textContent = pendingEmail;
          switchView('otp');
          showDemoOtp(err.data.demoOtp);
          showAlert(err.message, 'error');
        } else {
          showAlert(err.message, 'error');
        }
      }
    });

    // REGISTER
    forms.register?.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAlert();
      const payload = {
        name: document.getElementById('regName').value.trim(),
        phone: document.getElementById('regPhone').value.trim(),
        email: document.getElementById('regEmail').value.trim(),
        address: document.getElementById('regAddress').value.trim(),
        password: document.getElementById('regPassword').value,
      };
      if (!/^\d{10}$/.test(payload.phone)) {
        return showAlert('Contact number must be exactly 10 digits.');
      }
      try {
        const res = await request('/api/auth/register', { method: 'POST', body: payload });
        pendingEmail = res.email;
        document.getElementById('otpEmailLabel').textContent = pendingEmail;
        switchView('otp');
        showDemoOtp(res.demoOtp);
        showAlert('4-digit OTP sent! Enter it below to verify your account.', 'success');
        document.querySelector('[data-otp-box="0"]')?.focus();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });

    // VERIFY OTP
    forms.otp?.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAlert();
      const otp = getOtpValue();
      if (!/^\d{4}$/.test(otp)) return showAlert('Please enter all 4 digits of the OTP.');
      try {
        const res = await request('/api/auth/verify-otp', {
          method: 'POST',
          body: { email: pendingEmail, otp, guestCart: getGuestCart() },
        });
        clearGuestCart();
        await refreshSession();
        showToast(res.message);
        window.location.href = nextUrl;
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });

    // RESEND OTP (REGISTER)
    document.getElementById('resendOtpBtn')?.addEventListener('click', async () => {
      if (!pendingEmail) return;
      try {
        const res = await request('/api/auth/resend-otp', {
          method: 'POST',
          body: { email: pendingEmail, purpose: 'register' },
        });
        showDemoOtp(res.demoOtp);
        showAlert('New 4-digit OTP generated!', 'success');
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });

    // FORGOT PASSWORD
    forms.forgot?.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAlert();
      const email = document.getElementById('forgotEmail').value.trim();
      try {
        const res = await request('/api/auth/forgot-password', { method: 'POST', body: { email } });
        pendingEmail = res.email;
        document.getElementById('resetEmailLabel').textContent = pendingEmail;
        switchView('reset');
        showDemoOtp(res.demoOtp);
        showAlert('4-digit reset OTP generated! Enter it below.', 'success');
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });

    // RESET PASSWORD
    forms.reset?.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAlert();
      const otp = document.getElementById('resetOtp').value.trim();
      const newPassword = document.getElementById('resetNewPass').value;
      const confirm = document.getElementById('resetConfirmPass').value;
      if (newPassword !== confirm) return showAlert('Passwords do not match.');
      try {
        const res = await request('/api/auth/reset-password', {
          method: 'POST',
          body: { email: pendingEmail, otp, newPassword },
        });
        switchView('login');
        showAlert(res.message, 'success');
        document.getElementById('loginEmail').value = pendingEmail;
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });

    // RESEND RESET OTP
    document.getElementById('resendResetOtpBtn')?.addEventListener('click', async () => {
      if (!pendingEmail) return;
      try {
        const res = await request('/api/auth/resend-otp', {
          method: 'POST',
          body: { email: pendingEmail, purpose: 'reset_password' },
        });
        showDemoOtp(res.demoOtp);
        showAlert('Fresh 4-digit reset OTP generated.', 'success');
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });

    // Check URL hash/tab param
    const mode = new URLSearchParams(window.location.search).get('mode');
    if (mode === 'register') switchView('register');
    else if (mode === 'forgot') switchView('forgot');
  });
})();
