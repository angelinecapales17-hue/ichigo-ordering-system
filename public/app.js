const $ = s => document.querySelector(s);
let token = localStorage.getItem('ichigo_token');
let currentUser = null;
let cart = [];
let cartOwnerId = null;
let customerProfile = null;
let customerProfileOwnerId = null;
let authSessionVersion = 0;
let lastOrder = null;
let pendingAfterLogin = null; // 'checkout' | 'review' | null
let storeAvailabilityState = null;
let cashierPOSState = null;
let cashierPOSRender = null;
let cashierPOSKeyHandler = null;
let adminSettingsDirty = false;
let adminPaymentsViewState = { filter: 'all', search: '', page: 1 };
let cashierQueueRefreshTimer = null;
const CASHIER_POS_HOLD_KEY = 'ichigo_cashier_pos_hold';

window.addEventListener('beforeunload', event => {
  if (!adminSettingsDirty) return;
  event.preventDefault();
  event.returnValue = '';
});

const ADMIN_PORTAL_URL = '/?portal=admin';
const isAdminPortalContext = () => {
  const params = new URLSearchParams(window.location.search || '');
  const p = (window.location.pathname || '').toLowerCase();
  const h = (window.location.hash || '').toLowerCase();
  return params.get('portal') === 'admin' || p.startsWith('/admin') || h.includes('admin');
};

const money = n => '₱' + Number(n || 0).toFixed(2);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

async function api(url, opts = {}) {
  const r = await fetch('/api' + url, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(opts.headers || {})
    }
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.message || 'Something went wrong');
  return d;
}

const post = (url, data, method = 'POST') => api(url, { method, body: JSON.stringify(data) });

async function loadCustomerProfile() {
  if (!currentUser || currentUser.role !== 'customer' || !token) {
    throw new Error('Sign in with a customer account to load your profile.');
  }
  const ownerId = String(currentUser.id);
  const requestToken = token;
  const result = await api('/customer/profile');
  if (String(currentUser?.id) !== ownerId || token !== requestToken) {
    throw new Error('Your account changed while the profile was loading. Please try again.');
  }
  if (!result.profile || String(result.profile.user_id) !== ownerId) {
    throw new Error('The customer profile response did not match your signed-in account.');
  }
  customerProfile = result.profile;
  customerProfileOwnerId = ownerId;
  return customerProfile;
}

async function saveCustomerProfile(fields) {
  if (!currentUser || currentUser.role !== 'customer' || !token) {
    throw new Error('Sign in with a customer account to save your profile.');
  }
  const ownerId = String(currentUser.id);
  const requestToken = token;
  const result = await api('/customer/profile', {
    method: 'PUT',
    body: JSON.stringify(fields)
  });
  if (String(currentUser?.id) !== ownerId || token !== requestToken) {
    throw new Error('Your account changed while the profile was saving. Please sign in again.');
  }
  if (!result.profile || String(result.profile.user_id) !== ownerId) {
    throw new Error('The saved profile response did not match your signed-in account.');
  }
  customerProfile = result.profile;
  customerProfileOwnerId = ownerId;
  return customerProfile;
}

function clearCustomerSessionData() {
  cart = [];
  cartOwnerId = null;
  lastOrder = null;
  customerProfile = null;
  customerProfileOwnerId = null;
  localStorage.removeItem('ichigo_profile');
  localStorage.removeItem('ichigo_prefs');
}

const NAV_ICONS = {
  'Overview': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>`,
  'Products': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/></svg>`,
  'Inventory': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>`,
  'Orders': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
  'Dispatch': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`,
  'Staff': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  'Customers': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,
  'Reports': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`,
  'Payments': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>`,
  'POS': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`,
  'Active Queue': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
  'Order History': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>`,
  'Delivery Board': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>`,
  'My Deliveries': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`,
  'Earnings': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>`,
  'Menu': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>`,
  'Cart': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>`,
  'My Orders': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="13" y2="16"/></svg>`,
  'Reviews': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  'Profile': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,
  'Settings': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  'Sign In': `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>`
};

function navLabelWithIcon(label) {
  const ico = NAV_ICONS[label] || '';
  const totalQty = cart.reduce((s, x) => s + Number(x.quantity || 1), 0);
  const badge = label === 'Cart'
    ? ` <span class="role-chip" style="margin-left:auto;padding:2px 7px;">${totalQty}</span>`
    : '';
  return `${ico}<span>${esc(label)}</span>${badge}`;
}

function refreshNavLabels() {
  document.querySelectorAll('#portalNav .nav-btn').forEach(btn => {
    const pageName = btn.dataset.page;
    const isAct = btn.classList.contains('active');
    btn.innerHTML = navLabelWithIcon(pageName);
    btn.classList.toggle('active', isAct);
  });
}

function highlightNav(pageName) {
  document.querySelectorAll('#portalNav .nav-btn').forEach(b => {
    const isMatch = b.dataset.page === pageName;
    b.classList.toggle('active', isMatch);
    if (isMatch && typeof b.scrollIntoView === 'function') {
      b.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  });
  refreshNavLabels();
}

function hidePublicAdminRoleButtons() {
  document.querySelectorAll('.role-pick[data-role="admin"], .reg-role-pick[data-role="admin"]').forEach(el => {
    el.style.display = 'none';
  });
  if (isAdminPortalContext()) {
    const roleGroup = $('#publicLoginRoleGroup');
    if (roleGroup) roleGroup.style.display = 'none';
    const roleInput = $('#loginRoleInput');
    if (roleInput) roleInput.value = 'admin';
  }
}

function showLoginScreen(reasonMsg = '') {
  document.body.classList.remove('storefront-mode');
  document.body.classList.remove('cashier-pos-mode', 'cashier-pos-print-mode');
  if (cashierPOSKeyHandler) document.removeEventListener('keydown', cashierPOSKeyHandler);
  cashierPOSKeyHandler = null;
  cashierPOSRender = null;
  $('#appView').hidden = true;
  $('#authView').hidden = false;
  $('#logoutBtn').hidden = true;
  $('#roleChip').hidden = true;
  $('#welcome').textContent = '';
  hidePublicAdminRoleButtons();
  setAuthTab('login', Boolean(reasonMsg));
  if (reasonMsg) $('#authMessage').textContent = reasonMsg;

  const authBox = $('#authView');
  if (authBox && !document.getElementById('ichigoLoginHero')) {
    const hero = document.createElement('div');
    hero.id = 'ichigoLoginHero';
    hero.className = 'login-brand';
    hero.innerHTML = `
      <img src="/ichigo-logo.png" alt="ICHIGO Ordering System Logo">
      <div><strong>ICHIGO</strong><span>Milk Tea · Good Vibes · Great Taste</span></div>
    `;
    authBox.prepend(hero);
  }

  if (authBox && !document.getElementById('backToMenuFromAuthBtn')) {
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.id = 'backToMenuFromAuthBtn';
    backBtn.className = 'small-btn';
    backBtn.style.cssText = 'margin-top:10px;width:100%;';
    backBtn.textContent = '← Browse Menu First (Guest)';
    backBtn.onclick = () => {
      pendingAfterLogin = null;
      showGuestStorefront('Menu');
    };
    authBox.appendChild(backBtn);
  }
}

function setAuthTab(tabName, keepMessage = false) {
  const isLogin = tabName !== 'register';
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x.dataset.tab === (isLogin ? 'login' : 'register')));
  $('#loginForm').hidden = !isLogin;
  $('#registerForm').hidden = isLogin;
  $('#loginForm').style.display = isLogin ? '' : 'none';
  $('#registerForm').style.display = isLogin ? 'none' : '';
  if (!keepMessage) $('#authMessage').textContent = '';
}

document.querySelectorAll('.tab').forEach(b => {
  b.onclick = () => setAuthTab(b.dataset.tab || 'login');
});

function updateLoginRoleButton() {
  const input = $('#loginRoleInput');
  const submitBtn = $('#loginForm button[type="submit"]');
  if (!input || !submitBtn) return;
  const role = (input.value || '').trim();
  submitBtn.textContent = role
    ? 'Sign in to ' + role.charAt(0).toUpperCase() + role.slice(1)
    : 'Sign in to ICHIGO';
}

function setLoginRole(nextRole) {
  const cleanRole = nextRole === 'admin' && !isAdminPortalContext() ? '' : nextRole;
  const input = $('#loginRoleInput');
  if (input) input.value = cleanRole;
  document.querySelectorAll('.role-pick').forEach(x => {
    x.classList.toggle('active', x.dataset.role === cleanRole);
  });
  updateLoginRoleButton();
}

function setRegisterRole(role) {
  const cleanRole = ['customer', 'cashier', 'rider'].includes((role || '').toLowerCase())
    ? role.toLowerCase()
    : 'customer';
  const input = $('#registerRoleInput');
  const submitBtn = $('#registerForm button[type="submit"]');
  const notice = $('#staffRoleNotice');
  if (input) input.value = cleanRole;
  document.querySelectorAll('.reg-role-pick').forEach(x => {
    x.classList.toggle('active', x.dataset.role === cleanRole);
  });
  if (submitBtn) {
    submitBtn.textContent =
      'Register ' + cleanRole.charAt(0).toUpperCase() + cleanRole.slice(1) + ' account';
  }
  if (notice) {
    notice.innerHTML = '';
    notice.style.display = 'none';
  }
}

document.addEventListener('click', e => {
  const loginBtn = e.target.closest('.role-pick');
  if (loginBtn) {
    if (loginBtn.dataset.role === 'admin') return;
    const input = $('#loginRoleInput');
    const currentVal = input ? (input.value || '') : '';
    const nextRole = currentVal === loginBtn.dataset.role ? '' : (loginBtn.dataset.role || '');
    setLoginRole(nextRole);
    return;
  }

  const regBtn = e.target.closest('.reg-role-pick');
  if (regBtn) {
    if (regBtn.dataset.role === 'admin') return;
    setRegisterRole(regBtn.dataset.role || 'customer');
  }
});

hidePublicAdminRoleButtons();
updateLoginRoleButton();
setRegisterRole('customer');

$('#registerForm').onsubmit = async e => {
  e.preventDefault();
  const dataObj = Object.fromEntries(new FormData(e.target));
  const selectedRole = (dataObj.role || 'customer').toLowerCase();
  if (selectedRole === 'admin') {
    $('#authMessage').textContent = 'Admin accounts are managed separately and cannot be registered publicly.';
    return;
  }
  if (selectedRole !== 'customer') {
    $('#authMessage').textContent = 'Cashier and rider accounts must be created by an administrator.';
    return;
  }
  dataObj.role = 'customer';
  try {
    const d = await post('/register', dataObj);
    e.target.reset();
    setRegisterRole('customer');
    setAuthTab('login', true);
    const loginEmail = $('#loginForm input[name="email"]');
    const loginPass = $('#loginForm input[name="password"]');
    if (loginEmail && dataObj.email) loginEmail.value = dataObj.email;
    if (loginPass) loginPass.value = '';
    setLoginRole('customer');
    $('#authMessage').textContent = (d.message || 'Account created!') + ' Please log in now.';
    if (loginPass) loginPass.focus();
  } catch (err) {
    $('#authMessage').textContent = err.message;
  }
};

$('#loginForm').onsubmit = async e => {
  e.preventDefault();
  const payload = Object.fromEntries(new FormData(e.target));
  if (!payload.role || (payload.role === 'admin' && !isAdminPortalContext())) delete payload.role;
  try {
    const d = await post('/login', payload);
    const nextUserId = String(d.user.id);
    if (cartOwnerId && cartOwnerId !== nextUserId) {
      clearCustomerSessionData();
    } else {
      customerProfile = null;
      customerProfileOwnerId = null;
      if (cart.length) cartOwnerId = nextUserId;
      lastOrder = null;
      localStorage.removeItem('ichigo_profile');
      localStorage.removeItem('ichigo_prefs');
    }
    authSessionVersion += 1;
    token = d.token;
    currentUser = d.user;
    localStorage.setItem('ichigo_token', token);
    localStorage.setItem('ichigo_user', JSON.stringify(currentUser));
    showApp();
  } catch (err) {
    $('#authMessage').textContent = err.message;
  }
};

function logoutNow() {
  if (adminSettingsDirty && currentUser?.role === 'admin'
    && !confirm('You have unsaved settings. Log out and discard your changes?')) return;
  localStorage.removeItem('ichigo_token');
  localStorage.removeItem('ichigo_user');
  authSessionVersion += 1;
  token = null;
  currentUser = null;
  clearCustomerSessionData();
  pendingAfterLogin = null;
  if (isAdminPortalContext()) {
    showLoginScreen('Logged out of Admin Portal.');
  } else {
    showGuestStorefront('Menu');
  }
}

$('#logoutBtn').onclick = logoutNow;

async function restoreSession() {
  const sessionToken = token;
  if (!sessionToken) {
    currentUser = null;
    if (isAdminPortalContext()) showLoginScreen('Sign in with an administrator account to access the Admin Portal.');
    else showGuestStorefront('Menu');
    return;
  }
  try {
    const result = await api('/me');
    if (token !== sessionToken) return;
    if (!result.user || result.user.id === undefined || result.user.id === null) {
      throw new Error('Your session did not identify an account. Please log in again.');
    }
    currentUser = result.user;
    localStorage.setItem('ichigo_user', JSON.stringify(currentUser));
    showApp();
  } catch (error) {
    if (token !== sessionToken) return;
    localStorage.removeItem('ichigo_token');
    localStorage.removeItem('ichigo_user');
    token = null;
    currentUser = null;
    clearCustomerSessionData();
    showLoginScreen(error.message || 'Your session expired. Please log in again.');
  }
}

window.addEventListener('storage', event => {
  if (event.key !== 'ichigo_token' && event.key !== 'ichigo_user') return;
  const nextToken = localStorage.getItem('ichigo_token');
  if (nextToken === token) return;
  authSessionVersion += 1;
  token = nextToken;
  currentUser = null;
  clearCustomerSessionData();
  pendingAfterLogin = null;
  showLoginScreen(nextToken ? 'Your account changed in another tab. Verifying your session…' : '');
  restoreSession();
});

const pageSets = {
  admin: ['Overview', 'Products', 'Inventory', 'Orders', 'Dispatch', 'Staff', 'Customers', 'Reports', 'Settings', 'Payments'],
  cashier: ['POS', 'Active Queue', 'Order History', 'Products'],
  customer: ['Menu', 'Cart', 'My Orders', 'Reviews', 'Profile', 'Settings'],
  rider: ['Delivery Board', 'My Deliveries', 'Earnings'],
  guest: ['Menu', 'Cart', 'Sign In']
};

function setCustomerNav(pageName) {
  if (!currentUser || !token) {
    if (pageName === 'Sign In') return showLoginScreen();
    return showGuestStorefront(pageName === 'Cart' ? 'Cart' : 'Menu');
  }
  highlightNav(pageName);
  renderPage(pageName);
}

function showGuestStorefront(initialPage = 'Menu') {
  document.body.classList.add('storefront-mode');
  $('#authView').hidden = true;
  $('#appView').hidden = false;
  $('#logoutBtn').hidden = true;
  $('#roleChip').hidden = false;
  $('#welcome').textContent = 'Guest Mode · Browse first, sign in to checkout';
  $('#roleChip').textContent = 'GUEST';
  $('#portalTitle').textContent = 'ICHIGO';
  $('#portalSubtitle').textContent = 'Fresh Milk Tea in Catarman! Tap any drink card to customize before signing in.';
  $('#portalLabel').textContent = 'ICHIGO STOREFRONT';

  const navItems = pageSets.guest;
  $('#portalNav').innerHTML = navItems.map((t, i) => `<button class="nav-btn${t === initialPage || (!initialPage && i === 0) ? ' active' : ''}" data-page="${esc(t)}">${navLabelWithIcon(t)}</button>`).join('');
  document.querySelectorAll('#portalNav .nav-btn').forEach(b => {
    b.onclick = () => {
      if (b.dataset.page === 'Sign In') return showLoginScreen();
      document.querySelectorAll('#portalNav .nav-btn').forEach(x => x.classList.toggle('active', x === b));
      renderPage(b.dataset.page);
    };
  });
  renderPage(initialPage === 'Cart' ? 'Cart' : 'Menu');
}

function showApp() {
  if (!currentUser || !token) {
    if (isAdminPortalContext()) {
      showLoginScreen('Sign in with an administrator account to access the Admin Portal.');
    } else {
      showGuestStorefront('Menu');
    }
    return;
  }

  if (currentUser.role === 'admin' && !isAdminPortalContext()) {
    document.body.classList.remove('storefront-mode');
    $('#authView').hidden = true;
    $('#appView').hidden = false;
    $('#logoutBtn').hidden = false;
    $('#roleChip').hidden = false;
    $('#welcome').textContent = 'Hello, ' + currentUser.name;
    $('#roleChip').textContent = 'ADMIN PORTAL';
    $('#portalTitle').textContent = 'Separate Admin Portal';
    $('#portalSubtitle').textContent = 'Admin management is separated from the customer storefront.';
    $('#portalLabel').textContent = 'ICHIGO ADMIN';
    $('#portalNav').innerHTML = `<button class="nav-btn active" data-page="AdminPortalLink">${navLabelWithIcon('Overview')}</button>`;
    $('#dashboard').innerHTML = panel('Admin Portal Separation', `
      <p class="muted">For security and portal separation, Admin access uses the dedicated Admin Portal endpoint (<code>${esc(ADMIN_PORTAL_URL)}</code>) while connected to the same ICHIGO database.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px;">
        <a class="primary" href="${esc(ADMIN_PORTAL_URL)}" style="text-decoration:none;display:inline-block;padding:10px 16px;">Open Dedicated Admin Portal</a>
        <button type="button" class="small-btn" onclick="logoutNow()">Log Out</button>
      </div>
    `);
    return;
  }

  const role = pageSets[currentUser.role] ? currentUser.role : 'customer';
  document.body.classList.toggle('storefront-mode', role === 'customer');
  const navItems = pageSets[role];
  $('#authView').hidden = true;
  $('#appView').hidden = false;
  $('#logoutBtn').hidden = false;
  $('#roleChip').hidden = false;
  $('#welcome').textContent = 'Hello, ' + currentUser.name;
  $('#roleChip').textContent = role.toUpperCase();
  const titles = {
    admin: ['Admin Portal', 'Manage your milk tea business.'],
    cashier: ['Cashier / POS', 'Counter sales, checkout and fulfillment.'],
    customer: ['ICHIGO', 'Fresh Milk Tea in Catarman! Tap any drink card to customize & order.'],
    rider: ['Rider Portal', 'Manage your delivery assignments.']
  };
  $('#portalTitle').textContent = titles[role][0];
  $('#portalSubtitle').textContent = titles[role][1];
  $('#portalLabel').textContent = 'ICHIGO ' + role.toUpperCase();
  $('#portalNav').innerHTML = navItems.map((t, i) => `<button class="nav-btn${i === 0 ? ' active' : ''}" data-page="${esc(t)}">${navLabelWithIcon(t)}</button>`).join('');
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.onclick = () => {
      if (adminSettingsDirty && currentUser.role === 'admin'
        && !confirm('You have unsaved settings. Leave this page and discard your changes?')) return;
      document.querySelectorAll('.nav-btn').forEach(x => x.classList.toggle('active', x === b));
      renderPage(b.dataset.page);
    };
  });

  if (pendingAfterLogin === 'checkout' && role === 'customer') {
    pendingAfterLogin = null;
    renderPage('Cart');
    return;
  }
  if (pendingAfterLogin === 'review' && role === 'customer') {
    pendingAfterLogin = null;
    renderPage('Reviews');
    return;
  }
  pendingAfterLogin = null;
  renderPage(navItems[0]);
}

function panel(title, body) {
  return `<section class="panel"><div class="section-head"><h2>${title}</h2></div>${body}</section>`;
}

function renderBarChartSvg(series, options = {}) {
  const height = options.height || 220;
  const startColor = options.color || '#d97706';
  const endColor = options.accent || '#fde047';
  const gradId = 'ichigoBarGrad_' + Math.random().toString(36).slice(2, 8);

  const list = Array.isArray(series) && series.length
    ? series
    : [{ label: 'No Data', value: 0 }];

  const maxVal = Math.max(...list.map(d => Number(d.value || 0)), 1);
  const colWidth = list.length >= 7 ? 40 : list.length >= 5 ? 52 : 60;
  const leftPad = 24;
  const width = Math.max(440, leftPad * 2 + list.length * colWidth + Math.max(0, list.length - 1) * 14);
  const gap = list.length > 1 ? (width - leftPad * 2 - list.length * colWidth) / (list.length - 1) : 0;
  const startX = list.length === 1 ? (width - colWidth) / 2 : leftPad;
  const labelLimit = Math.max(4, Number(options.labelLimit) || 12);
  const chartTop = 28;
  const chartBottom = height - 38;
  const usableH = Math.max(60, chartBottom - chartTop);

  const gridLines = [0.25, 0.5, 0.75, 1].map(ratio => {
    const gy = Math.round(chartBottom - usableH * ratio);
    return `<line x1="16" y1="${gy}" x2="${width - 16}" y2="${gy}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="4,4" stroke-width="1" />`;
  }).join('');

  const bars = list.map((item, idx) => {
    const val = Number(item.value || 0);
    const ratio = val > 0 ? Math.max(0.08, val / maxVal) : 0;
    const barH = val > 0 ? Math.max(10, Math.round(ratio * usableH)) : 0;
    const x = startX + idx * (colWidth + gap);
    const y = chartBottom - barH;
    const shortVal = String(options.formatVal ? options.formatVal(val) : val);
    const tooltipVal = String(options.formatTooltip ? options.formatTooltip(val) : shortVal);
    const isLast = idx === list.length - 1;
    const fullLabel = String(item.label || 'No label');
    const displayLabel = fullLabel.length > labelLimit ? `${fullLabel.slice(0, labelLimit - 1)}…` : fullLabel;

    return `
      <g class="bar-chart-column" tabindex="0" role="img" aria-label="${esc(`${fullLabel}: ${shortVal}`)}">
        <title>${esc(`${fullLabel}: ${tooltipVal}`)}</title>
        <text x="${x + colWidth / 2}" y="${Math.max(14, y - 8)}" text-anchor="middle" fill="${isLast ? '#fef08a' : '#f5d08a'}" font-size="11.5" font-weight="700">${esc(shortVal)}</text>
        <rect x="${x}" y="${y}" width="${colWidth}" height="${barH}" rx="8" fill="url(#${gradId})" stroke="${isLast ? '#fde047' : 'rgba(251,191,36,0.45)'}" stroke-width="1" />
        <text x="${x + colWidth / 2}" y="${height - 14}" text-anchor="middle" fill="#e5d5bc" font-size="11.5" font-weight="600">${esc(displayLabel)}</text>
      </g>
    `;
  }).join('');

  return `
    <div class="overview-chart-frame">
      <svg role="img" aria-label="${esc(options.ariaLabel || 'Dashboard bar chart')}" viewBox="0 0 ${width} ${height}" style="width:100%;max-width:100%;min-width:0;height:${height}px;display:block;">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${endColor}" stop-opacity="0.95" />
            <stop offset="100%" stop-color="${startColor}" stop-opacity="0.72" />
          </linearGradient>
        </defs>
        ${gridLines}
        <line x1="16" y1="${chartBottom}" x2="${width - 16}" y2="${chartBottom}" stroke="rgba(251,191,36,0.35)" stroke-width="1.5" />
        ${bars}
      </svg>
    </div>
  `;
}

const SIZES = [{ label: 'Small', extra: 0 }, { label: 'Medium', extra: 10 }, { label: 'Large', extra: 20 }];
const TOPPINGS = [
  { name: 'Boba Pearls', price: 15 },
  { name: 'Jelly Grass', price: 15 },
  { name: 'Nata de Coco', price: 15 },
  { name: 'Cheese Foam', price: 20 },
  { name: 'Red Beans', price: 15 },
  { name: 'Sprinkles', price: 10 },
  { name: 'Pudding', price: 15 },
  { name: 'Matcha Powder', price: 20 }
];
const SUGARS = ['10%', '30%', '60%', '85%', '100%'];
const ICES = ['No Ice', 'Less Ice', 'Regular'];

function normalizeCheckoutMethod(rawVal) {
  const v = String(rawVal || '').trim().toLowerCase();
  if (v === 'maya' || v.includes('maya')) return 'maya';
  if (v === 'qrph' || v.includes('qrph') || v.includes('qr')) return 'qrph';
  if (v === 'cod' || v.includes('cash') || v.includes('delivery')) return 'cod';
  if (v === 'gcash' || v.includes('gcash')) return 'gcash';
  return 'gcash';
}

function buildQrDataUrl(labelText, accentColor = '#0f172a') {
  const safeLabel = String(labelText || 'ICHIGO PAY')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(accentColor) ? accentColor : '#0f172a';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="132" height="132" viewBox="0 0 132 132">
    <rect width="132" height="132" rx="14" fill="#ffffff"/>
    <rect x="6" y="6" width="120" height="120" rx="11" fill="none" stroke="#cbd5e1" stroke-width="1.5"/>

    <rect x="16" y="16" width="30" height="30" rx="5" fill="#0f172a"/>
    <rect x="21" y="21" width="20" height="20" rx="3" fill="#ffffff"/>
    <rect x="26" y="26" width="10" height="10" rx="1.5" fill="${safeColor}"/>

    <rect x="86" y="16" width="30" height="30" rx="5" fill="#0f172a"/>
    <rect x="91" y="21" width="20" height="20" rx="3" fill="#ffffff"/>
    <rect x="96" y="26" width="10" height="10" rx="1.5" fill="${safeColor}"/>

    <rect x="16" y="74" width="30" height="30" rx="5" fill="#0f172a"/>
    <rect x="21" y="79" width="20" height="20" rx="3" fill="#ffffff"/>
    <rect x="26" y="84" width="10" height="10" rx="1.5" fill="${safeColor}"/>

    <rect x="54" y="20" width="8" height="8" rx="2" fill="#0f172a"/>
    <rect x="68" y="20" width="8" height="8" rx="2" fill="#0f172a"/>
    <rect x="54" y="34" width="14" height="8" rx="2" fill="#0f172a"/>

    <rect x="20" y="54" width="12" height="8" rx="2" fill="#0f172a"/>
    <rect x="38" y="54" width="14" height="8" rx="2" fill="#0f172a"/>
    <rect x="58" y="54" width="16" height="8" rx="2" fill="#0f172a"/>
    <rect x="80" y="54" width="14" height="8" rx="2" fill="#0f172a"/>
    <rect x="100" y="54" width="12" height="8" rx="2" fill="#0f172a"/>

    <rect x="56" y="74" width="12" height="10" rx="2" fill="#0f172a"/>
    <rect x="74" y="74" width="18" height="8" rx="2" fill="#0f172a"/>
    <rect x="98" y="74" width="14" height="10" rx="2" fill="#0f172a"/>

    <rect x="56" y="90" width="16" height="10" rx="2" fill="#0f172a"/>
    <rect x="78" y="90" width="14" height="10" rx="2" fill="#0f172a"/>
    <rect x="98" y="90" width="14" height="10" rx="2" fill="#0f172a"/>

    <rect x="16" y="109" width="100" height="13" rx="6" fill="#f1f5f9"/>
    <text x="66" y="118.5" text-anchor="middle" font-size="8" font-family="Arial, sans-serif" font-weight="700" fill="#0f172a">${safeLabel}</text>
  </svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

function buildPaymentCardByMethod(totalAmount, methodKey) {
  const formattedAmt = money(totalAmount);
  const receiverNum = '09358448324';
  const receiverName = 'ICHIGO';

  if (methodKey === 'cod') {
    return `
      <div id="paymentMethodCard" style="margin:12px 0;padding:14px 16px;border-radius:12px;background:rgba(255,255,255,0.03);border:1px solid rgba(251,191,36,0.35);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
          <b style="color:#fbbf24;">Cash on Delivery (COD)</b>
          <span class="role-chip">COD ONLY</span>
        </div>
        <div style="font-size:0.92rem;margin-bottom:4px;"><b>COD Amount to Collect:</b> <span class="price">${formattedAmt}</span></div>
        <p class="muted" style="margin:0;font-size:0.82rem;">Magbabayad ng cash sa rider pagdating ng order. Siguraduhing tama ang delivery address at active mobile number.</p>
      </div>
    `;
  }

  const walletConfig = {
    gcash: {
      heading: 'ICHIGO · GCash Payment',
      badge: 'GCASH ONLY',
      label: 'ICHIGO GCash Number',
      color: '#38bdf8',
      deepLink: 'gcash://',
      fallbackUrl: 'https://www.gcash.com/',
      cta: '↗ Open GCash App'
    },
    maya: {
      heading: 'ICHIGO · Maya Payment',
      badge: 'MAYA ONLY',
      label: 'ICHIGO Maya Number',
      color: '#4ade80',
      deepLink: 'maya://',
      fallbackUrl: 'https://www.maya.ph/',
      cta: '↗ Open Maya App'
    },
    qrph: {
      heading: 'ICHIGO · QRPh Payment',
      badge: 'QRPH ONLY',
      label: 'ICHIGO Mobile',
      color: '#fbbf24',
      deepLink: 'gcash://',
      fallbackUrl: 'https://www.gcash.com/',
      cta: '↗ Open Banking / E-Wallet App'
    }
  }[methodKey] || {
    heading: 'ICHIGO · GCash Payment',
    badge: 'GCASH ONLY',
    label: 'ICHIGO GCash Number',
    color: '#38bdf8',
    deepLink: 'gcash://',
    fallbackUrl: 'https://www.gcash.com/',
    cta: '↗ Open GCash App'
  };

  const qrUrl = buildQrDataUrl(`${methodKey.toUpperCase()} · ${receiverNum}`, walletConfig.color);

  return `
    <div id="paymentMethodCard" style="margin:12px 0;padding:16px;border-radius:12px;background:rgba(255,255,255,0.03);border:1px solid ${walletConfig.color};">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
        <b style="color:${walletConfig.color};font-size:1rem;">${walletConfig.heading}</b>
        <span class="role-chip" style="border-color:${walletConfig.color};color:${walletConfig.color};">${walletConfig.badge}</span>
      </div>

      <div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;">
        <div style="background:#ffffff;padding:6px;border-radius:12px;line-height:0;flex-shrink:0;box-shadow:0 6px 18px rgba(0,0,0,0.28);">
          <img src="${qrUrl}" alt="ICHIGO ${esc(methodKey.toUpperCase())} QR Code" style="width:124px;height:124px;display:block;border-radius:10px;">
        </div>

        <div style="flex:1;min-width:220px;display:flex;flex-direction:column;gap:8px;font-size:0.9rem;">
          <div><span class="muted">Account Name:</span> <b>${esc(receiverName)}</b></div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="muted">${walletConfig.label}:</span>
            <b style="color:#fde68a;">${receiverNum}</b>
            <button type="button" class="small-btn" id="copyPayNumBtn" data-num="${receiverNum}">Copy Number</button>
          </div>
          <div><span class="muted">Amount to Pay:</span> <strong class="price">${formattedAmt}</strong></div>
          <div style="padding-top:4px;">
            <a href="${walletConfig.deepLink}" id="openPayAppLink" data-fallback="${walletConfig.fallbackUrl}" class="primary" style="text-decoration:none;padding:8px 14px;font-size:0.84rem;display:inline-flex;align-items:center;gap:6px;">
              ${walletConfig.cta}
            </a>
          </div>
        </div>
      </div>

      <p class="muted" style="margin:12px 0 0;font-size:0.8rem;line-height:1.45;">
        I-scan ang QR code o magpadala sa <b>${esc(receiverName)} (${receiverNum})</b> via <b>${methodKey.toUpperCase()}</b> ng eksaktong <b>${formattedAmt}</b>, pagkatapos ilagay ang <b>${methodKey.toUpperCase()} Reference #</b> sa ibaba para sa payment verification.
      </p>
    </div>
  `;
}

function syncCheckoutPaymentUI(totalAmount = null) {
  const allSelects = Array.from(document.querySelectorAll('#checkoutPayMethod'));
  const methodSelect = allSelects.find(el => el.offsetParent !== null) || allSelects[allSelects.length - 1];
  const form = methodSelect ? methodSelect.closest('form') : document.querySelector('#checkout');
  if (!form || !methodSelect) return;

  const refInput = form.querySelector('input[name="payment_reference"]');
  const refLabel = refInput ? refInput.closest('label') : null;
  const addrInput = form.querySelector('#checkoutAddress');
  const phoneInput = form.querySelector('input[name="customer_phone"]');

 const rawMethod = String(
    methodSelect.value ||
    methodSelect.selectedOptions?.[0]?.value ||
    methodSelect.selectedOptions?.[0]?.textContent ||
    'gcash'
  ).trim().toLowerCase();

  let methodKey = normalizeCheckoutMethod(rawMethod);
  if (rawMethod === 'gcash' || rawMethod.includes('gcash')) methodKey = 'gcash';
  else if (rawMethod === 'maya' || rawMethod.includes('maya')) methodKey = 'maya';
  else if (rawMethod === 'qrph' || rawMethod.includes('qr')) methodKey = 'qrph';
  else if (rawMethod === 'cod' || rawMethod.includes('cash') || rawMethod.includes('delivery')) methodKey = 'cod';

  const isOnline = methodKey !== 'cod';

  let computedTotal = totalAmount;
  if (typeof computedTotal !== 'number' || Number.isNaN(computedTotal) || computedTotal <= 0) {
    const summaryPrice = form.closest('#checkoutPanel')?.querySelector('b')?.parentElement?.querySelector('.price')?.textContent;
    const parsed = Number(String(summaryPrice || '').replace(/[^0-9.]/g, ''));
    computedTotal = parsed > 0
      ? parsed
      : cart.reduce((a, p) => a + Number(p.unitPrice ?? p.price ?? 0) * Number(p.quantity || 1), 0);
  }

  form.querySelectorAll('#gcashReceiverCard, #paymentMethodCard').forEach(el => el.remove());

  const cardHtml = buildPaymentCardByMethod(computedTotal, methodKey);
  const temp = document.createElement('div');
  temp.innerHTML = cardHtml.trim();
  const cardEl = temp.firstElementChild;

  if (refLabel && refLabel.parentNode) {
    refLabel.parentNode.insertBefore(cardEl, refLabel);
  } else if (refInput && refInput.parentNode) {
    refInput.parentNode.insertBefore(cardEl, refInput);
  } else {
    form.appendChild(cardEl);
  }

  if (refLabel && refInput) {
    if (isOnline) {
      refLabel.hidden = false;
      refLabel.style.display = '';
      refInput.required = true;
      refInput.placeholder = `Required ${methodKey.toUpperCase()} Reference # (e.g. 1234567890123)`;
    } else {
      refInput.value = '';
      refInput.required = false;
      refLabel.hidden = true;
      refLabel.style.display = 'none';
    }
  }

  const copyBtn = form.querySelector('#copyPayNumBtn');
  if (copyBtn) {
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(copyBtn.dataset.num);
        copyBtn.textContent = 'Copied ✓';
        setTimeout(() => { copyBtn.textContent = 'Copy Number'; }, 1600);
      } catch {
        alert('Number: ' + copyBtn.dataset.num);
      }
    };
  }

  const appLink = form.querySelector('#openPayAppLink');
  if (appLink) {
    appLink.onclick = () => {
      const fallback = appLink.dataset.fallback;
      setTimeout(() => {
        if (document.hasFocus() && fallback) {
          window.open(fallback, '_blank', 'noopener');
        }
      }, 900);
    };
  }

  if (phoneInput) phoneInput.required = true;
  if (addrInput) addrInput.required = methodKey === 'cod';
}
function showStorefrontToast(message) {
  let toast = $('#storefrontToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'storefrontToast';
    toast.className = 'storefront-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('is-visible');
  window.clearTimeout(toast.hideTimer);
  toast.hideTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2600);
}

function addDrinkToCart(p, source, options = {}) {
  if (source === 'online' && currentUser?.role === 'customer') {
    cartOwnerId = String(currentUser.id);
  }
  const defaultSize = SIZES[0];
  const state = {
    size: defaultSize.label,
    sizeExtra: defaultSize.extra,
    toppings: [],
    sugar: SUGARS[SUGARS.length - 1],
    ice: ICES[ICES.length - 1],
    qty: 1,
    ...options
  };
  const basePrice = Number(p.price || 0);
  const toppingExtra = state.toppings.reduce((sum, topping) => sum + Number(topping.price || 0), 0);
  const unitPrice = basePrice + Number(state.sizeExtra || 0) + toppingExtra;

  cart.push({
    id: p.id,
    name: p.name,
    image_url: p.image_url || '',
    basePrice,
    unitPrice,
    size: state.size,
    size_extra: Number(state.sizeExtra || 0),
    toppings: state.toppings.map(topping => topping.name),
    topping_extra: toppingExtra,
    sugar: state.sugar,
    ice: state.ice,
    quantity: state.qty,
    source
  });
  refreshNavLabels();
}

function customize(p, source) {
  if (!p) return;
  const state = {
    size: SIZES[0].label,
    sizeExtra: SIZES[0].extra,
    toppings: [],
    sugar: SUGARS[SUGARS.length - 1],
    ice: ICES[ICES.length - 1],
    qty: 1
  };
  const basePrice = Number(p.price || 0);
  const unitPrice = () =>
    basePrice +
    Number(state.sizeExtra || 0) +
    state.toppings.reduce((sum, topping) => sum + Number(topping.price || 0), 0);

  const scrollY = window.scrollY;
  const body = document.body;
  const previousBodyStyles = {
    position: body.style.position,
    top: body.style.top,
    width: body.style.width,
    overflow: body.style.overflow
  };
  body.style.position = 'fixed';
  body.style.top = `-${scrollY}px`;
  body.style.width = '100%';
  body.style.overflow = 'hidden';

  const modal = document.createElement('div');
  modal.className = 'product-customize-modal';
  modal.innerHTML = `
    <div class="product-customize-backdrop" data-close-customize></div>
    <section class="product-customize-dialog" role="dialog" aria-modal="true" aria-labelledby="customizeTitle" tabindex="-1">
      <header class="product-customize-header">
        <div><span class="customize-eyebrow">MAKE IT YOURS</span><h2 id="customizeTitle">Customize your drink</h2></div>
        <button type="button" class="customize-close" id="closeCustomize" aria-label="Close customization">×</button>
      </header>
      <div class="product-customize-content">
        <div class="customize-product">
          ${p.image_url ? `<img class="customize-product-image" src="${esc(p.image_url)}" alt="${esc(p.name)}" onerror="this.hidden=true">` : ''}
          <div class="customize-product-copy">
            <h3>${esc(p.name)}</h3>
            <p>${esc(p.description || p.category || 'Milk Tea')}</p>
            <span>Base price <strong>${money(basePrice)}</strong></span>
          </div>
        </div>
        <div class="customize-options">
          <div class="customize-option-group">
            <span class="custom-group-title">SIZE</span>
            <div class="pill-row">
              ${SIZES.map(size => `<button type="button" class="small-btn opt-size ${state.size === size.label ? 'active' : ''}" data-size="${esc(size.label)}" data-extra="${size.extra}" aria-pressed="${state.size === size.label}">${esc(size.label)}${size.extra ? ` <small>+${money(size.extra)}</small>` : '<small>Included</small>'}</button>`).join('')}
            </div>
          </div>
          <div class="customize-option-group">
            <span class="custom-group-title">TOPPINGS <small>Optional</small></span>
            <div class="pill-row">
              ${TOPPINGS.map(topping => `<button type="button" class="small-btn opt-topping" data-topping="${esc(topping.name)}" data-price="${topping.price}" aria-pressed="false">${esc(topping.name)} <small>+${money(topping.price)}</small></button>`).join('')}
            </div>
          </div>
          <div class="customize-option-group">
            <span class="custom-group-title">SUGAR LEVEL</span>
            <div class="pill-row">
              ${SUGARS.map(sugar => `<button type="button" class="small-btn opt-sugar ${state.sugar === sugar ? 'active' : ''}" data-sugar="${esc(sugar)}" aria-pressed="${state.sugar === sugar}">${esc(sugar)}</button>`).join('')}
            </div>
          </div>
          <div class="customize-option-group">
            <span class="custom-group-title">ICE LEVEL</span>
            <div class="pill-row">
              ${ICES.map(ice => `<button type="button" class="small-btn opt-ice ${state.ice === ice ? 'active' : ''}" data-ice="${esc(ice)}" aria-pressed="${state.ice === ice}">${esc(ice)}</button>`).join('')}
            </div>
          </div>
        </div>
      </div>
      <footer class="product-customize-footer">
        <div class="customize-quantity">
          <span>Quantity</span>
          <div class="quantity-control">
            <button type="button" class="small-btn" id="customQtyDecrease" aria-label="Decrease quantity">−</button>
            <input id="customQty" type="number" min="1" max="50" value="${state.qty}" aria-label="Quantity">
            <button type="button" class="small-btn" id="customQtyIncrease" aria-label="Increase quantity">+</button>
          </div>
        </div>
        <div class="customize-total">
          <span>Total <strong class="price" id="customTotal">${money(unitPrice() * state.qty)}</strong></span>
          <button type="button" class="primary" id="addCustomized">Add to Cart <span aria-hidden="true">→</span></button>
        </div>
      </footer>
    </section>
  `;
  document.body.appendChild(modal);

  const dialog = modal.querySelector('.product-customize-dialog');
  const closeModal = () => {
    modal.remove();
    document.removeEventListener('keydown', onKeyDown);
    body.style.position = previousBodyStyles.position;
    body.style.top = previousBodyStyles.top;
    body.style.width = previousBodyStyles.width;
    body.style.overflow = previousBodyStyles.overflow;
    window.scrollTo(0, scrollY);
  };
  const updateQuantity = value => {
    const parsed = parseInt(value, 10);
    state.qty = Number.isNaN(parsed) ? 1 : Math.max(1, Math.min(50, parsed));
    modal.querySelector('#customQty').value = state.qty;
    modal.querySelector('#customTotal').textContent = money(unitPrice() * state.qty);
  };
  const onKeyDown = event => {
    if (event.key === 'Escape') closeModal();
  };

  modal.querySelector('#closeCustomize').onclick = closeModal;
  modal.querySelector('[data-close-customize]').onclick = closeModal;
  modal.addEventListener('click', event => {
    if (event.target === modal) closeModal();
  });
  document.addEventListener('keydown', onKeyDown);
  modal.querySelectorAll('.opt-size').forEach(button => {
    button.onclick = () => {
      state.size = button.dataset.size;
      state.sizeExtra = Number(button.dataset.extra || 0);
      modal.querySelectorAll('.opt-size').forEach(option => {
        const selected = option === button;
        option.classList.toggle('active', selected);
        option.setAttribute('aria-pressed', String(selected));
      });
      modal.querySelector('#customTotal').textContent = money(unitPrice() * state.qty);
    };
  });
  modal.querySelectorAll('.opt-topping').forEach(button => {
    button.onclick = () => {
      const topping = { name: button.dataset.topping, price: Number(button.dataset.price || 0) };
      const index = state.toppings.findIndex(item => item.name === topping.name);
      if (index >= 0) state.toppings.splice(index, 1);
      else state.toppings.push(topping);
      const selected = index < 0;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
      modal.querySelector('#customTotal').textContent = money(unitPrice() * state.qty);
    };
  });
  modal.querySelectorAll('.opt-sugar').forEach(button => {
    button.onclick = () => {
      state.sugar = button.dataset.sugar;
      modal.querySelectorAll('.opt-sugar').forEach(option => {
        const selected = option === button;
        option.classList.toggle('active', selected);
        option.setAttribute('aria-pressed', String(selected));
      });
    };
  });
  modal.querySelectorAll('.opt-ice').forEach(button => {
    button.onclick = () => {
      state.ice = button.dataset.ice;
      modal.querySelectorAll('.opt-ice').forEach(option => {
        const selected = option === button;
        option.classList.toggle('active', selected);
        option.setAttribute('aria-pressed', String(selected));
      });
    };
  });
  modal.querySelector('#customQty').oninput = event => updateQuantity(event.target.value);
  modal.querySelector('#customQty').onchange = event => updateQuantity(event.target.value);
  modal.querySelector('#customQtyDecrease').onclick = () => updateQuantity(state.qty - 1);
  modal.querySelector('#customQtyIncrease').onclick = () => updateQuantity(state.qty + 1);
  modal.querySelector('#addCustomized').onclick = () => {
    addDrinkToCart(p, source, state);
    closeModal();
    showStorefrontToast('Added to cart successfully');
    if ((!currentUser || currentUser.role === 'customer') && source === 'online') {
      renderPage('Cart');
    } else if (source === 'pos' && cashierPOSRender) {
      cashierPOSRender();
    } else {
      showCart(source);
    }
  };
  dialog.focus();
}

function showCart(source) {
  const cartSessionVersion = authSessionVersion;
  const area = $('#cartArea') || $('#dashboard');
  if ((!currentUser || currentUser.role === 'customer') && source === 'online') {
    highlightNav('Cart');
  } else {
    refreshNavLabels();
  }

  const isLoggedInCustomer = Boolean(token && currentUser && currentUser.role === 'customer');
  const onlineAvailability = source === 'online' ? storeAvailabilityState : null;
  const onlineCanOrder = source !== 'online' || onlineAvailability?.canOrder === true;
  const subtotal = cart.reduce((a, p) => a + (Number(p.unitPrice ?? p.price)) * p.quantity, 0);
  const savedProfile = customerProfileOwnerId === String(currentUser?.id) ? customerProfile : {};
  const defaultAddr = savedProfile?.address || '';
  const preferredMethod = normalizeCheckoutMethod(savedProfile?.payment_method || 'gcash');
  const getDeliveryFeeQuote = () => {
    const rawFee = storeAvailabilityState?.deliveryFee;
    if (rawFee === undefined || rawFee === null || String(rawFee).trim() === '') return null;
    const fee = Number(rawFee);
    return Number.isFinite(fee) && fee >= 0 ? fee : null;
  };

 area.innerHTML = panel('Your Cart', `${cart.length ? cart.map((p, i) => {
    const topLabel = Array.isArray(p.toppings) && p.toppings.length ? p.toppings.join(', ') : (p.topping && p.topping !== 'None' ? p.topping : 'No topping');
    const uPrice = Number(p.unitPrice ?? p.price);
    const catalogList = Array.isArray(window.menuItems) ? window.menuItems : (Array.isArray(window.drinks) ? window.drinks : []);
    const matchedDrink = catalogList.find(d =>
      (p.id && d.id === p.id) ||
      (p.name && String(d.name || '').toLowerCase() === String(p.name || '').toLowerCase())
    );
    const rawImg = p.image || p.img || p.image_url || p.photo || p.thumbnail || matchedDrink?.image || matchedDrink?.img || matchedDrink?.image_url || 'ichigo-logo.png';
    const imgSrc = esc(rawImg);

    return `<div class="cart-item-box" style="margin-bottom:10px;flex-direction:row;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
      <div style="display:flex;align-items:center;gap:12px;flex:1;min-width:220px;">
        <img src="${imgSrc}" alt="${esc(p.name)}" onerror="this.onerror=null;this.src='ichigo-logo.png';" style="width:58px;height:58px;object-fit:cover;border-radius:10px;flex-shrink:0;border:1px solid var(--border);background:rgba(255,255,255,0.04);">
        <div>
          <b>${esc(p.name)}</b>
          <p class="muted" style="margin:3px 0;">${esc(p.size)} · ${esc(p.sugar)} sugar · ${esc(p.ice)} · ${esc(topLabel)}</p>
          <small class="muted">${money(uPrice)} each</small>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <button type="button" class="small-btn dec-cart" data-i="${i}">-</button>
        <strong>${p.quantity}</strong>
        <button type="button" class="small-btn inc-cart" data-i="${i}">+</button>
        <strong class="price">${money(uPrice * p.quantity)}</strong>
        <button type="button" class="small-btn remove-cart" data-i="${i}">✕</button>
      </div>
    </div>`;
  }).join('') : '<p class="muted">Your cart is empty.</p>'}
  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding-top:10px;border-top:1px solid var(--border);">
    <button type="button" class="small-btn" id="addMoreBtn">Add more</button>
    <div><span class="muted" style="margin-right:8px;">Order Total</span><strong class="price" style="font-size:1.1rem;">${money(subtotal)}</strong></div>
  </div>
  ${cart.length ? `<div style="margin-top:14px;">
    ${source === 'online' ? `<div class="store-order-status store-cart-status ${onlineAvailability?.unavailable ? 'is-unknown' : onlineAvailability?.canOrder ? 'is-open' : 'is-closed'}" role="status"><span class="store-order-status-dot" aria-hidden="true"></span><div><strong>${onlineAvailability?.unavailable ? 'Ordering status unavailable' : onlineAvailability?.canOrder ? 'Online ordering is open' : 'Online ordering is closed'}</strong><small>${esc(onlineAvailability?.message || (onlineAvailability?.canOrder ? 'You can continue to checkout.' : 'Checkout is unavailable until online ordering reopens.'))}</small></div></div>` : ''}
    <button type="button" class="primary" id="openCheckoutBtn" style="width:100%;" ${onlineCanOrder ? '' : 'disabled'}>${source === 'online' && !onlineCanOrder ? 'Ordering unavailable' : source === 'online' && !isLoggedInCustomer ? 'Sign In to Proceed to Checkout' : 'Proceed to Checkout'}</button>
    <div id="checkoutPanel" hidden style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border);">
      <h3 style="margin:0 0 10px;">Checkout · Payment Verification</h3>
      <p id="checkoutAvailabilityNotice" class="store-order-notice" hidden role="alert"></p>
      <div class="cart-item-box" style="margin-bottom:12px;">
        ${cart.map(p => `<div style="display:flex;justify-content:space-between;gap:8px;"><span>${esc(p.name)} ×${p.quantity} (${esc(p.size)}, ${esc(p.sugar)}, ${esc(p.ice)})</span><strong class="price">${money((Number(p.unitPrice ?? p.price)) * p.quantity)}</strong></div>`).join('')}
        <div class="checkout-totals">
          <div class="checkout-total-row"><span>Subtotal</span><span id="checkoutSubtotal">${money(subtotal)}</span></div>
          <div class="checkout-total-row"><span>Delivery fee</span><span id="checkoutDeliveryFee">${money(0)}</span></div>
          <div class="checkout-total-row checkout-grand-total"><strong>Total</strong><strong class="price" id="checkoutTotal">${money(subtotal)}</strong></div>
        </div>
      </div>
      <form id="checkout" class="form-grid">
        <label>Customer name<input name="customer_name" value="${source === 'pos' ? 'Walk-in Customer' : esc(currentUser?.name || '')}" required></label>
        <label>Phone<input name="customer_phone" placeholder="09XX-XXX-XXXX" required></label>
        <label>Fulfillment<select name="fulfillment" id="checkoutFulfillment"><option value="pickup">Pick-up</option><option value="delivery">Delivery</option></select></label>
        <label>Payment method<select name="payment_method" id="checkoutPayMethod">
          <option value="gcash"${preferredMethod === 'gcash' ? ' selected' : ''}>GCash</option>
          <option value="maya"${preferredMethod === 'maya' ? ' selected' : ''}>Maya</option>
          <option value="cod"${preferredMethod === 'cod' ? ' selected' : ''}>Cash on Delivery (COD)</option>
          <option value="qrph"${preferredMethod === 'qrph' ? ' selected' : ''}>QRPh</option>
        </select></label>
        <label class="wide">Payment reference number<input name="payment_reference" placeholder="Required GCASH Reference # (e.g. 1234567890123)"></label>
        <label class="wide">Complete address<input name="delivery_address" id="checkoutAddress" value="${source === 'pos' ? '' : esc(defaultAddr)}" placeholder="Type here (e.g. Brgy. Cawayan / UEP Campus, Catarman, Northern Samar)"></label>
        <button type="submit" class="primary wide">Submit Payment & Place Order · ${money(subtotal)}</button>
      </form>
    </div>
  </div>` : ''}`);

  $('#addMoreBtn').onclick = () => {
    if ((!currentUser || currentUser.role === 'customer') && source === 'online') {
      setCustomerNav('Menu');
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };
  const openCheckoutBtn = $('#openCheckoutBtn');
  if (openCheckoutBtn) {
    openCheckoutBtn.onclick = () => {
      if (source === 'online' && !isLoggedInCustomer) {
        pendingAfterLogin = 'checkout';
        showLoginScreen('Please log in with your customer account to proceed to checkout.');
        return;
      }
      const cp = $('#checkoutPanel');
      cp.hidden = !cp.hidden;
      if (!cp.hidden) {
        updateCheckoutTotals();
        cp.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    };
  }
  document.querySelectorAll('.dec-cart').forEach(b => b.onclick = () => { const i = +b.dataset.i; if (cart[i].quantity > 1) cart[i].quantity--; else cart.splice(i, 1); showCart(source); });
  document.querySelectorAll('.inc-cart').forEach(b => b.onclick = () => { const i = +b.dataset.i; cart[i].quantity = Math.min(50, cart[i].quantity + 1); showCart(source); });
  document.querySelectorAll('.remove-cart').forEach(b => b.onclick = () => { cart.splice(+b.dataset.i, 1); showCart(source); });

  const fulfillmentSelect = $('#checkoutFulfillment');
  const form = $('#checkout');
  const updateCheckoutTotals = () => {
    const isDelivery = fulfillmentSelect?.value === 'delivery';
    const fee = isDelivery ? getDeliveryFeeQuote() : 0;
    const feeUnavailable = isDelivery && fee === null;
    const total = subtotal + (feeUnavailable ? 0 : fee);
    const feeEl = $('#checkoutDeliveryFee');
    const totalEl = $('#checkoutTotal');
    const notice = $('#checkoutAvailabilityNotice');
    const submitButton = form?.querySelector('button[type="submit"]');

    if (feeEl) feeEl.textContent = feeUnavailable ? 'Unavailable' : money(fee);
    if (totalEl) totalEl.textContent = feeUnavailable ? 'Unavailable' : money(total);
    if (submitButton) {
      submitButton.disabled = feeUnavailable || (source === 'online' && storeAvailabilityState?.canOrder !== true);
      submitButton.textContent = feeUnavailable
        ? 'Delivery fee unavailable'
        : `Submit Payment & Place Order · ${money(total)}`;
    }
    if (notice) {
      const message = feeUnavailable
        ? 'The delivery fee could not be verified. Please refresh the menu and try again.'
        : source === 'online' && storeAvailabilityState?.canOrder !== true
          ? storeAvailabilityState?.message || 'Online ordering could not be verified.'
          : '';
      notice.hidden = !message;
      notice.textContent = message;
    }
    syncCheckoutPaymentUI(feeUnavailable ? subtotal : total);
  };

  const paySelectEl = $('#checkoutPayMethod');
  if (paySelectEl) {
    paySelectEl.onchange = () => updateCheckoutTotals();
  }
  if (fulfillmentSelect) fulfillmentSelect.onchange = updateCheckoutTotals;
  updateCheckoutTotals();

  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const selectedFulfillment = fulfillmentSelect?.value || 'pickup';
    const previousFee = selectedFulfillment === 'delivery' ? getDeliveryFeeQuote() : 0;
    if (source === 'online' || selectedFulfillment === 'delivery') {
      storeAvailabilityState = await loadStoreAvailability();
      if (cartSessionVersion !== authSessionVersion) return;
      updateCheckoutTotals();
      if (source === 'online' && !storeAvailabilityState.canOrder) {
        const notice = $('#checkoutAvailabilityNotice');
        notice.hidden = false;
        notice.textContent = storeAvailabilityState.message || 'Online ordering could not be verified. Please try again later.';
        return;
      }
      const latestFee = selectedFulfillment === 'delivery' ? getDeliveryFeeQuote() : 0;
      if (selectedFulfillment === 'delivery' && latestFee === null) {
        return;
      }
      if (selectedFulfillment === 'delivery' && previousFee !== latestFee) {
        const notice = $('#checkoutAvailabilityNotice');
        notice.hidden = false;
        notice.textContent = `The delivery fee changed to ${money(latestFee)}. Review the updated total and submit again.`;
        return;
      }
    }
    if (source === 'online' && !isLoggedInCustomer) {
      pendingAfterLogin = 'checkout';
      return showLoginScreen('Please log in first before placing an order.');
    }
    const f = Object.fromEntries(new FormData(e.target));
    const chosenMethod = normalizeCheckoutMethod(f.payment_method);
    const cleanPhone = String(f.customer_phone || '').trim();
    const cleanAddr = String(f.delivery_address || '').trim();
    const cleanRef = String(f.payment_reference || '').trim();

    if (chosenMethod !== 'cod' && cleanRef.length < 4) {
      return alert(`Pakilagay ang valid ${chosenMethod.toUpperCase()} Reference Number para sa payment verification.`);
    }
    if (chosenMethod === 'cod') {
      if (cleanPhone.length < 10) {
        return alert('Pakilagay ang active mobile number (at least 10 digits) para sa Cash on Delivery confirmation.');
      }
      if (cleanAddr.length < 6) {
        return alert('Pakilagay ang kumpletong delivery address o landmark sa Catarman para sa Cash on Delivery.');
      }
    }
    if (f.fulfillment === 'delivery' && !cleanAddr) {
      return alert('Please enter your complete delivery address.');
    }

    const itemsSnapshot = cart.map(p => ({
      name: p.name,
      quantity: p.quantity,
      size: p.size,
      sugar: p.sugar,
      ice: p.ice,
      toppings: Array.isArray(p.toppings) ? p.toppings : (p.topping && p.topping !== 'None' ? [p.topping] : []),
      unit_price: Number(p.unitPrice ?? p.price)
    }));
    try {
      const d = await post('/orders', {
        ...f,
        payment_method: chosenMethod,
        items: cart.map(p => ({
          product_id: p.id,
          quantity: p.quantity,
          size: p.size,
          size_extra: Number(p.size_extra || 0),
          sugar: p.sugar,
          ice: p.ice,
          toppings: Array.isArray(p.toppings) ? p.toppings : (p.topping && p.topping !== 'None' ? [p.topping] : []),
          topping_extra: Number(p.topping_extra || 0)
        }))
      });
      if (cartSessionVersion !== authSessionVersion) return;
      const initialPayStatus = d.paymentStatus || (chosenMethod === 'cod' ? 'pending' : 'for_verification');
      lastOrder = {
        orderCode: d.orderCode,
        subtotal: d.subtotal ?? subtotal,
        deliveryFee: d.deliveryFee ?? (f.fulfillment === 'delivery' ? Math.max(0, Number(d.total ?? subtotal) - Number(d.subtotal ?? subtotal)) : 0),
        total: d.total ?? subtotal,
        orderStatus: d.orderStatus || (chosenMethod === 'cod' ? 'pending_confirmation' : 'placed'),
        paymentStatus: initialPayStatus,
        paymentMethod: chosenMethod,
        fulfillment: f.fulfillment,
        customerName: f.customer_name,
        address: cleanAddr,
        items: itemsSnapshot,
        createdAt: new Date().toLocaleString()
      };
      cart = [];
      refreshNavLabels();
      renderOrderConfirmed(area, source);
    } catch (x) {
      alert(x.message);
    }
  };
}

function createCashierPOSState() {
  return {
    search: '',
    category: 'all',
    customerName: 'Walk-in Customer',
    customerPhone: '',
    fulfillment: 'pickup',
    deliveryAddress: '',
    paymentMethod: 'cash',
    paymentReference: '',
    cashTendered: '',
    feedback: '',
    submitting: false
  };
}

function readCashierPOSHold() {
  try {
    const raw = localStorage.getItem(CASHIER_POS_HOLD_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    const validCart = Array.isArray(saved?.cart) && saved.cart.length > 0 && saved.cart.every(item => {
      const quantity = Number(item?.quantity);
      const unitPrice = Number(item?.unitPrice ?? item?.price);
      return item && typeof item === 'object'
        && item.id !== undefined && item.id !== null
        && typeof item.name === 'string'
        && Number.isInteger(quantity) && quantity >= 1 && quantity <= 50
        && Number.isFinite(unitPrice) && unitPrice >= 0;
    });
    const validState = saved?.state && typeof saved.state === 'object' && !Array.isArray(saved.state)
      && ['pickup', 'delivery'].includes(saved.state.fulfillment)
      && ['cash', 'gcash', 'maya', 'qrph'].includes(saved.state.paymentMethod);
    if (!validCart || !validState) {
      throw new Error('Saved order data is incomplete.');
    }
    return saved;
  } catch (error) {
    console.error('Could not read the saved POS order:', error);
    return { invalid: true };
  }
}

function renderCashierPOS(root, products, availability) {
  const menu = Array.isArray(products) ? products : [];
  cashierPOSState = cashierPOSState || createCashierPOSState();
  const state = cashierPOSState;
  const categories = [...new Set(menu.map(product => String(product.category || 'Milk Tea').trim()).filter(Boolean))];
  if (state.category !== 'all' && !categories.includes(state.category)) state.category = 'all';
  const deliveryFeeValue = availability?.deliveryFee;
  const deliveryFee = deliveryFeeValue === undefined || deliveryFeeValue === null || String(deliveryFeeValue).trim() === ''
    ? null
    : Number(deliveryFeeValue);
  const validDeliveryFee = deliveryFee !== null && Number.isFinite(deliveryFee) && deliveryFee >= 0;
  const subtotal = cart.reduce((sum, item) => sum + Number(item.unitPrice ?? item.price ?? 0) * Number(item.quantity || 0), 0);
  const orderDeliveryFee = state.fulfillment === 'delivery' && validDeliveryFee ? deliveryFee : 0;
  const total = subtotal + orderDeliveryFee;
  const itemCount = cart.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const isCashPickup = state.paymentMethod === 'cash' && state.fulfillment === 'pickup';
  const digitalPayment = ['gcash', 'maya', 'qrph'].includes(state.paymentMethod);
  const phoneRequired = state.paymentMethod === 'cash' && state.fulfillment === 'delivery';
  const addressRequired = state.fulfillment === 'delivery';
  const heldOrder = readCashierPOSHold();
  const productAvailable = product => product.available === true
    || product.available === 1
    || String(product.available).toLowerCase() === 'true';
  const itemMarkup = cart.map((item, index) => {
    const unitPrice = Number(item.unitPrice ?? item.price ?? 0);
    const toppings = Array.isArray(item.toppings) && item.toppings.length ? item.toppings.join(', ') : 'No topping';
    const image = item.image_url || item.image || item.img || 'ichigo-logo.png';
    return `<article class="cashier-pos-order-item">
      <img src="${esc(image)}" alt="" onerror="this.onerror=null;this.src='ichigo-logo.png'">
      <div class="cashier-pos-item-copy">
        <strong>${esc(item.name)}</strong>
        <small>${esc(item.size || 'Small')} · ${esc(item.sugar || '100%')} sugar · ${esc(item.ice || 'Regular')} · ${esc(toppings)}</small>
        <span>${money(unitPrice)} each</span>
      </div>
      <div class="cashier-pos-item-controls">
        <button type="button" class="cashier-pos-qty-btn" data-pos-dec="${index}" aria-label="Decrease ${esc(item.name)} quantity">−</button>
        <span aria-live="polite">${Number(item.quantity || 1)}</span>
        <button type="button" class="cashier-pos-qty-btn" data-pos-inc="${index}" aria-label="Increase ${esc(item.name)} quantity">+</button>
        <strong>${money(unitPrice * Number(item.quantity || 1))}</strong>
        <button type="button" class="cashier-pos-remove" data-pos-remove="${index}" aria-label="Remove ${esc(item.name)}">×</button>
      </div>
    </article>`;
  }).join('');

  root.innerHTML = `
    <section class="cashier-pos-layout" aria-label="Cashier point of sale">
      <section class="cashier-pos-catalog" aria-labelledby="cashierPosCatalogTitle">
        <header class="cashier-pos-catalog-head">
          <div>
            <span class="cashier-pos-eyebrow">COUNTER SALES</span>
            <h2 id="cashierPosCatalogTitle">Milk tea menu</h2>
            <p>Choose a drink to customize, or add it with the default recipe.</p>
          </div>
          <label class="cashier-pos-search">
            <span aria-hidden="true">⌕</span>
            <input id="cashierPosSearch" type="search" aria-label="Search products" value="${esc(state.search)}" placeholder="Search drinks or categories" autocomplete="off">
          </label>
        </header>
        <nav class="cashier-pos-categories" aria-label="Product categories">
          <button type="button" class="${state.category === 'all' ? 'is-active' : ''}" data-pos-category="all">All <span>${menu.length}</span></button>
          ${categories.map(category => `<button type="button" class="${state.category === category ? 'is-active' : ''}" data-pos-category="${esc(category)}">${esc(category)} <span>${menu.filter(product => String(product.category || 'Milk Tea').trim() === category).length}</span></button>`).join('')}
        </nav>
        <div class="cashier-pos-product-grid" aria-live="polite"></div>
        <p class="cashier-pos-key-hint">Press <kbd>F2</kbd> to search · Select a product card to customize</p>
      </section>

      <aside class="cashier-pos-order-panel" aria-labelledby="cashierPosOrderTitle">
        <header class="cashier-pos-order-header">
          <div><span class="cashier-pos-eyebrow">ACTIVE SALE</span><h2 id="cashierPosOrderTitle">Current Order</h2></div>
          <span class="cashier-pos-item-count" aria-live="polite">${itemCount} ${itemCount === 1 ? 'item' : 'items'}</span>
        </header>
        <form class="cashier-pos-order-form" id="cashierPosOrderForm">
          <div class="cashier-pos-customer-fields">
            <label>Customer name
              <input name="customer_name" id="cashierPosCustomerName" minlength="2" maxlength="120" value="${esc(state.customerName)}" required>
            </label>
            <label>Phone ${phoneRequired ? '<span class="cashier-pos-required">Required for delivery</span>' : '<span class="cashier-pos-optional">Optional</span>'}
              <input name="customer_phone" id="cashierPosCustomerPhone" type="tel" inputmode="tel" maxlength="30" value="${esc(state.customerPhone)}" ${phoneRequired ? 'required' : ''} placeholder="09XX-XXX-XXXX">
            </label>
          </div>

          <fieldset class="cashier-pos-fulfillment">
            <legend>Fulfillment</legend>
            <div class="cashier-pos-segmented">
              <button type="button" data-pos-fulfillment="pickup" class="${state.fulfillment === 'pickup' ? 'is-active' : ''}" aria-pressed="${state.fulfillment === 'pickup'}">Pick-up</button>
              <button type="button" data-pos-fulfillment="delivery" class="${state.fulfillment === 'delivery' ? 'is-active' : ''}" aria-pressed="${state.fulfillment === 'delivery'}">Delivery</button>
            </div>
            ${state.fulfillment === 'delivery' ? `<label class="cashier-pos-address">Delivery address
              <textarea name="delivery_address" id="cashierPosAddress" rows="2" minlength="6" maxlength="500" required placeholder="Street, barangay, and landmark">${esc(state.deliveryAddress)}</textarea>
            </label>` : ''}
          </fieldset>

          <section class="cashier-pos-cart" aria-label="Order items">
            <div class="cashier-pos-cart-heading"><h3>Order items</h3><span>${cart.length} ${cart.length === 1 ? 'line' : 'lines'}</span></div>
            ${cart.length ? `<div class="cashier-pos-cart-list">${itemMarkup}</div>` : `<div class="cashier-pos-cart-empty"><span aria-hidden="true">＋</span><strong>Your order is empty</strong><small>Add a drink from the menu to get started.</small></div>`}
          </section>

          <section class="cashier-pos-payment">
            <div class="cashier-pos-section-heading"><h3>Payment method</h3></div>
            <div class="cashier-pos-payment-options" role="group" aria-label="Payment method">
              ${[['cash', 'Cash'], ['gcash', 'GCash'], ['maya', 'Maya'], ['qrph', 'QRPh']].map(([value, label]) => `<button type="button" data-pos-payment="${value}" class="${state.paymentMethod === value ? 'is-active' : ''}" aria-pressed="${state.paymentMethod === value}">${label}</button>`).join('')}
            </div>
            ${digitalPayment ? `<label class="cashier-pos-reference">Payment reference number
              <input name="payment_reference" id="cashierPosReference" value="${esc(state.paymentReference)}" minlength="4" maxlength="120" required placeholder="Enter the verified reference number">
              <small>Digital payments remain pending verification before preparation.</small>
            </label>` : ''}
            ${isCashPickup ? `<div class="cashier-pos-cash-entry">
              <label for="cashierPosCashTendered">Cash tendered</label>
              <div class="cashier-pos-cash-input"><span>₱</span><input id="cashierPosCashTendered" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(state.cashTendered)}" placeholder="0.00"></div>
              <div class="cashier-pos-tender-shortcuts" aria-label="Cash amount shortcuts">
                <button type="button" data-pos-tender="exact">Exact</button>
                <button type="button" data-pos-tender="20">+ ₱20</button>
                <button type="button" data-pos-tender="50">+ ₱50</button>
                <button type="button" data-pos-tender="100">+ ₱100</button>
                <button type="button" data-pos-tender="500">+ ₱500</button>
              </div>
            </div>` : state.paymentMethod === 'cash' ? `<p class="cashier-pos-cod-note">Cash will be collected on delivery. The order will remain pending until payment is confirmed.</p>` : ''}
          </section>

          <section class="cashier-pos-totals" aria-label="Order totals">
            <div><span>Subtotal</span><strong id="cashierPosSubtotal">${money(subtotal)}</strong></div>
            <div><span>Discount <small>No POS discount configured</small></span><strong>${money(0)}</strong></div>
            <div><span>${state.fulfillment === 'delivery' ? 'Delivery fee' : 'Delivery fee'}</span><strong id="cashierPosDeliveryFee">${state.fulfillment === 'delivery' && !validDeliveryFee ? 'Unavailable' : money(orderDeliveryFee)}</strong></div>
            <div class="cashier-pos-grand-total"><span>Total</span><strong id="cashierPosTotal">${state.fulfillment === 'delivery' && !validDeliveryFee ? 'Unavailable' : money(total)}</strong></div>
            ${isCashPickup ? `<div class="cashier-pos-change-row"><span id="cashierPosChangeLabel">Change</span><strong id="cashierPosChange">${money(Math.max(0, Number(state.cashTendered || 0) - total))}</strong></div>` : ''}
          </section>
          ${state.feedback ? `<p class="cashier-pos-feedback" role="alert">${esc(state.feedback)}</p>` : ''}
          ${heldOrder ? `<div class="cashier-pos-held-order">
            <span>${heldOrder.invalid ? 'A saved order could not be read.' : 'A held order is available on this device.'}</span>
            ${heldOrder.invalid
              ? '<button type="button" class="cashier-pos-resume" data-pos-clear-hold>Clear saved data</button>'
              : '<button type="button" class="cashier-pos-resume" data-pos-resume>Resume held order</button>'}
          </div>` : ''}
          <footer class="cashier-pos-order-actions">
            <button type="button" class="cashier-pos-hold" data-pos-hold ${cart.length ? '' : 'disabled'}>Hold / Save Order</button>
            <button type="submit" class="cashier-pos-complete" data-pos-complete ${cart.length && !state.submitting ? '' : 'disabled'}>
              ${state.fulfillment === 'delivery' && !validDeliveryFee ? 'Delivery fee unavailable' : 'Complete Order &amp; Print Receipt'}
              <span>${state.fulfillment === 'delivery' && !validDeliveryFee ? '—' : money(total)}</span>
            </button>
          </footer>
        </form>
      </aside>
    </section>
  `;

  const catalog = root.querySelector('.cashier-pos-product-grid');
  const renderCatalog = () => {
    const query = state.search.trim().toLowerCase();
    const visibleProducts = menu.filter(product => {
      const category = String(product.category || 'Milk Tea').trim();
      const matchesCategory = state.category === 'all' || category === state.category;
      const matchesSearch = !query || `${product.name || ''} ${category} ${product.description || ''}`.toLowerCase().includes(query);
      return matchesCategory && matchesSearch;
    });
    catalog.innerHTML = visibleProducts.length ? visibleProducts.map(product => {
      const available = productAvailable(product);
      const image = String(product.image_url || '').trim();
      return `<article class="cashier-pos-product-card ${available ? '' : 'is-unavailable'}" data-pos-product="${esc(product.id)}" tabindex="${available ? '0' : '-1'}" aria-label="${available ? `Customize ${esc(product.name)}` : `${esc(product.name)}, unavailable`}">
        <div class="cashier-pos-product-image ${image ? '' : 'is-fallback'}">
          ${image ? `<img src="${esc(image)}" alt="${esc(product.name)}" loading="lazy" onerror="this.hidden=true;this.parentElement.classList.add('is-fallback')">` : ''}
          <span aria-hidden="true">ICHIGO</span>
          ${available ? '' : '<b>Unavailable</b>'}
        </div>
        <div class="cashier-pos-product-info">
          <span class="cashier-pos-product-category">${esc(product.category || 'Milk Tea')}</span>
          <h3>${esc(product.name || 'Unnamed product')}</h3>
          <p>${esc(product.description || 'Made fresh to order.')}</p>
          <div class="cashier-pos-product-bottom">
            <strong>${money(product.price)}</strong>
            <button type="button" class="cashier-pos-add" data-pos-add="${esc(product.id)}" ${available ? '' : 'disabled'}>${available ? '<span aria-hidden="true">+</span> Add' : 'Unavailable'}</button>
          </div>
        </div>
      </article>`;
    }).join('') : `<div class="cashier-pos-no-results"><strong>No products found</strong><span>Try another search or category.</span></div>`;

    catalog.querySelectorAll('.cashier-pos-product-card[data-pos-product]').forEach(card => {
      const product = menu.find(item => String(item.id) === card.dataset.posProduct);
      if (!product || !productAvailable(product)) return;
      card.onclick = event => {
        if (event.target.closest('.cashier-pos-add')) return;
        customize(product, 'pos');
      };
      card.onkeydown = event => {
        if (event.target !== card || !['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        customize(product, 'pos');
      };
    });
    catalog.querySelectorAll('[data-pos-add]').forEach(button => {
      button.onclick = event => {
        event.stopPropagation();
        const product = menu.find(item => String(item.id) === button.dataset.posAdd);
        if (!product || !productAvailable(product)) return;
        addDrinkToCart(product, 'pos');
        showStorefrontToast('Added to order');
        renderCashierPOS(root, menu, availability);
      };
    });
  };

  const updatePaymentSummary = () => {
    const cashInput = root.querySelector('#cashierPosCashTendered');
    const tendered = Number(cashInput?.value || state.cashTendered || 0);
    const change = root.querySelector('#cashierPosChange');
    const changeLabel = root.querySelector('#cashierPosChangeLabel');
    if (change) change.textContent = money(Math.max(0, tendered - total));
    if (changeLabel) changeLabel.textContent = tendered >= total ? 'Change' : 'Amount due';
    if (change && tendered < total) change.textContent = money(total - tendered);
    const button = root.querySelector('[data-pos-complete]');
    const customerName = String(root.querySelector('#cashierPosCustomerName')?.value || state.customerName).trim();
    const deliveryAddress = String(root.querySelector('#cashierPosAddress')?.value || state.deliveryAddress).trim();
    const phone = String(root.querySelector('#cashierPosCustomerPhone')?.value || state.customerPhone).replace(/\D/g, '');
    const paymentReference = String(root.querySelector('#cashierPosReference')?.value || state.paymentReference).trim();
    const enoughCash = !isCashPickup || (Number.isFinite(tendered) && tendered >= total);
    const deliveryReady = !addressRequired || (validDeliveryFee && deliveryAddress.length >= 6 && (!phoneRequired || phone.length >= 10));
    const paymentReady = !digitalPayment || paymentReference.length >= 4;
    if (button) {
      button.disabled = !cart.length || state.submitting || !enoughCash || !deliveryReady || !paymentReady || customerName.length < 2;
    }
  };

  renderCatalog();
  root.querySelectorAll('[data-pos-category]').forEach(button => {
    button.onclick = () => {
      state.category = button.dataset.posCategory;
      renderCashierPOS(root, menu, availability);
    };
  });
  const search = root.querySelector('#cashierPosSearch');
  search.oninput = () => {
    state.search = search.value;
    renderCatalog();
  };
  root.querySelectorAll('[data-pos-dec]').forEach(button => {
    button.onclick = () => {
      const index = Number(button.dataset.posDec);
      if (!cart[index]) return;
      if (cart[index].quantity > 1) cart[index].quantity--;
      else if (confirm(`Remove ${cart[index].name} from this order?`)) cart.splice(index, 1);
      refreshNavLabels();
      renderCashierPOS(root, menu, availability);
    };
  });
  root.querySelectorAll('[data-pos-inc]').forEach(button => {
    button.onclick = () => {
      const index = Number(button.dataset.posInc);
      if (!cart[index]) return;
      cart[index].quantity = Math.min(50, Number(cart[index].quantity || 1) + 1);
      refreshNavLabels();
      renderCashierPOS(root, menu, availability);
    };
  });
  root.querySelectorAll('[data-pos-remove]').forEach(button => {
    button.onclick = () => {
      const index = Number(button.dataset.posRemove);
      if (!cart[index] || !confirm(`Remove ${cart[index].name} from this order?`)) return;
      cart.splice(index, 1);
      refreshNavLabels();
      renderCashierPOS(root, menu, availability);
    };
  });
  root.querySelectorAll('[data-pos-fulfillment]').forEach(button => {
    button.onclick = () => {
      state.fulfillment = button.dataset.posFulfillment;
      renderCashierPOS(root, menu, availability);
    };
  });
  root.querySelectorAll('[data-pos-payment]').forEach(button => {
    button.onclick = () => {
      state.paymentMethod = button.dataset.posPayment;
      renderCashierPOS(root, menu, availability);
    };
  });
  root.querySelectorAll('[data-pos-tender]').forEach(button => {
    button.onclick = () => {
      const amount = button.dataset.posTender === 'exact' ? total : total + Number(button.dataset.posTender || 0);
      state.cashTendered = amount.toFixed(2);
      renderCashierPOS(root, menu, availability);
      root.querySelector('#cashierPosCashTendered')?.focus();
    };
  });

  ['customer_name', 'customer_phone', 'delivery_address', 'payment_reference'].forEach(name => {
    const input = root.querySelector(`[name="${name}"]`);
    if (!input) return;
    input.addEventListener('input', () => {
      if (name === 'customer_name') state.customerName = input.value;
      else if (name === 'customer_phone') state.customerPhone = input.value;
      else if (name === 'delivery_address') state.deliveryAddress = input.value;
      else state.paymentReference = input.value;
      updatePaymentSummary();
    });
  });
  const cashInput = root.querySelector('#cashierPosCashTendered');
  if (cashInput) {
    cashInput.oninput = () => {
      state.cashTendered = cashInput.value;
      updatePaymentSummary();
    };
  }
  root.querySelector('[data-pos-clear-hold]')?.addEventListener('click', () => {
    localStorage.removeItem(CASHIER_POS_HOLD_KEY);
    renderCashierPOS(root, menu, availability);
  });
  root.querySelector('[data-pos-resume]')?.addEventListener('click', () => {
    const saved = readCashierPOSHold();
    if (!saved || saved.invalid) {
      state.feedback = 'The held order could not be restored. Clear the saved data and try again.';
      renderCashierPOS(root, menu, availability);
      return;
    }
    if (cart.length && !confirm('Replace the current order with the held order?')) return;
    cart = saved.cart;
    cashierPOSState = { ...createCashierPOSState(), ...saved.state, feedback: '', submitting: false };
    localStorage.removeItem(CASHIER_POS_HOLD_KEY);
    refreshNavLabels();
    renderCashierPOS(root, menu, availability);
  });
  root.querySelector('[data-pos-hold]')?.addEventListener('click', () => {
    if (!cart.length) return;
    if (heldOrder && !heldOrder.invalid && !confirm('Replace the previously held order with this one?')) return;
    try {
      const savedState = {
        ...state,
        feedback: '',
        submitting: false,
        paymentReference: '',
        cashTendered: ''
      };
      localStorage.setItem(CASHIER_POS_HOLD_KEY, JSON.stringify({ cart, state: savedState, savedAt: new Date().toISOString() }));
      cart = [];
      cashierPOSState = createCashierPOSState();
      refreshNavLabels();
      renderCashierPOS(root, menu, availability);
      showStorefrontToast('Order saved on this device');
    } catch (error) {
      state.feedback = error.message || 'Could not save this order on the device.';
      renderCashierPOS(root, menu, availability);
    }
  });

  const orderForm = root.querySelector('#cashierPosOrderForm');
  orderForm.onsubmit = async event => {
    event.preventDefault();
    if (state.submitting || !cart.length || !orderForm.reportValidity()) return;
    state.customerName = root.querySelector('#cashierPosCustomerName').value.trim();
    state.customerPhone = root.querySelector('#cashierPosCustomerPhone').value.trim();
    state.deliveryAddress = root.querySelector('#cashierPosAddress')?.value.trim() || '';
    state.paymentReference = root.querySelector('#cashierPosReference')?.value.trim() || '';
    state.cashTendered = root.querySelector('#cashierPosCashTendered')?.value || '';

    if (state.customerName.length < 2) {
      state.feedback = 'Enter a customer name with at least two characters.';
      renderCashierPOS(root, menu, availability);
      return;
    }
    if (state.fulfillment === 'delivery' && !validDeliveryFee) {
      state.feedback = 'The delivery fee could not be verified. Refresh the POS and try again.';
      renderCashierPOS(root, menu, availability);
      return;
    }
    if (addressRequired && state.deliveryAddress.length < 6) {
      state.feedback = 'Enter a complete delivery address with at least six characters.';
      renderCashierPOS(root, menu, availability);
      return;
    }
    if (phoneRequired && state.customerPhone.replace(/\D/g, '').length < 10) {
      state.feedback = 'Enter an active mobile number of at least 10 digits for cash delivery.';
      renderCashierPOS(root, menu, availability);
      return;
    }
    if (isCashPickup && Number(state.cashTendered) < total) {
      state.feedback = 'Cash tendered must cover the order total.';
      renderCashierPOS(root, menu, availability);
      return;
    }
    if (state.fulfillment === 'delivery') {
      state.submitting = true;
      const feeCheckButton = root.querySelector('[data-pos-complete]');
      if (feeCheckButton) {
        feeCheckButton.disabled = true;
        feeCheckButton.textContent = 'Checking delivery fee…';
      }
      const refreshedAvailability = await loadStoreAvailability();
      storeAvailabilityState = refreshedAvailability;
      const refreshedFee = Number(refreshedAvailability?.deliveryFee);
      if (!Number.isFinite(refreshedFee) || refreshedFee < 0) {
        state.submitting = false;
        state.feedback = 'The delivery fee could not be verified. Refresh the POS and try again.';
        renderCashierPOS(root, menu, refreshedAvailability);
        return;
      }
      if (refreshedFee !== deliveryFee) {
        state.submitting = false;
        state.feedback = `The delivery fee changed to ${money(refreshedFee)}. Review the updated total and submit again.`;
        renderCashierPOS(root, menu, refreshedAvailability);
        return;
      }
    }

    const paymentMethod = state.paymentMethod === 'cash' && state.fulfillment === 'delivery'
      ? 'cod'
      : state.paymentMethod;
    const itemsSnapshot = cart.map(item => ({
      name: item.name,
      quantity: item.quantity,
      size: item.size,
      sugar: item.sugar,
      ice: item.ice,
      toppings: Array.isArray(item.toppings) ? item.toppings : [],
      unit_price: Number(item.unitPrice ?? item.price)
    }));
    state.submitting = true;
    const submitButton = root.querySelector('[data-pos-complete]');
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = 'Processing order…';
    }
    try {
      const result = await post('/orders', {
        customer_name: state.customerName,
        customer_phone: state.customerPhone,
        fulfillment: state.fulfillment,
        delivery_address: state.deliveryAddress,
        payment_method: paymentMethod,
        payment_reference: state.paymentReference,
        cash_tendered: isCashPickup ? Number(state.cashTendered) : undefined,
        items: cart.map(item => ({
          product_id: item.id,
          quantity: item.quantity,
          size: item.size,
          size_extra: Number(item.size_extra || 0),
          sugar: item.sugar,
          ice: item.ice,
          toppings: Array.isArray(item.toppings) ? item.toppings : [],
          topping_extra: Number(item.topping_extra || 0)
        }))
      });
      lastOrder = {
        orderCode: result.orderCode,
        subtotal: result.subtotal ?? subtotal,
        deliveryFee: result.deliveryFee ?? orderDeliveryFee,
        total: result.total ?? total,
        orderStatus: result.orderStatus || 'pending_confirmation',
        paymentStatus: result.paymentStatus || 'pending',
        paymentMethod: result.paymentMethod || paymentMethod,
        fulfillment: state.fulfillment,
        customerName: state.customerName,
        address: state.deliveryAddress,
        items: itemsSnapshot,
        cashTendered: isCashPickup ? Number(result.cashTendered ?? state.cashTendered) : null,
        change: isCashPickup
          ? Number(result.change ?? Math.max(0, Number(state.cashTendered) - Number(result.total ?? total)))
          : null,
        createdAt: new Date().toLocaleString()
      };
      cart = [];
      cashierPOSState = createCashierPOSState();
      cashierPOSRender = null;
      refreshNavLabels();
      renderOrderConfirmed(root, 'pos');
    } catch (error) {
      state.submitting = false;
      state.feedback = error.message || 'Could not complete the order. Please try again.';
      renderCashierPOS(root, menu, availability);
    }
  };

  updatePaymentSummary();
  if (cashierPOSKeyHandler) document.removeEventListener('keydown', cashierPOSKeyHandler);
  cashierPOSKeyHandler = event => {
    if (event.key === 'F2' && document.body.classList.contains('cashier-pos-mode')) {
      event.preventDefault();
      root.querySelector('#cashierPosSearch')?.focus();
    }
  };
  document.addEventListener('keydown', cashierPOSKeyHandler);
  cashierPOSRender = () => renderCashierPOS(root, menu, availability);
}

function whitePaperReceiptHtml(rec, mode = 'full') {
  const computedSub = (rec.items || []).reduce(
    (s, i) => s + Number(i.unit_price || i.unitPrice || 0) * Number(i.quantity || 1),
    0
  );
  const subVal = rec.subtotal ?? computedSub;
  const isDelivery = String(rec.fulfillment || '').toLowerCase() === 'delivery';
  const deliveryFee = Number(rec.deliveryFee ?? (isDelivery
    ? Math.max(0, Number(rec.total || 0) - Number(subVal || 0))
    : 0));
  const isPaid = String(rec.paymentStatus || '').toLowerCase() === 'paid';
  const bannerLabel = isPaid
    ? (mode === 'confirmed' ? 'PAYMENT VERIFIED · ORDER RECEIPT' : 'OFFICIAL STORE RECEIPT')
    : 'ORDER RECORD · AWAITING PAYMENT VERIFICATION';

  return `
    <div style="max-width:440px;margin:0 auto;background:#ffffff;color:#181410;border-radius:10px;padding:24px 22px;box-shadow:0 16px 38px rgba(0,0,0,0.5);border:1px solid #e6decb;font-family:'Courier New',Courier,monospace;">
      <div style="text-align:center;padding-bottom:12px;border-bottom:1.5px dashed #9e9384;">
        <div style="font-weight:900;letter-spacing:0.14em;font-size:1.25rem;color:#181410;">ICHIGO</div>
        <div style="font-size:0.78rem;color:#574c3f;">Catarman, Northern Samar</div>
        <div style="margin-top:6px;font-size:0.74rem;font-weight:800;letter-spacing:0.08em;color:#854d0e;">
          *** ${bannerLabel} ***
        </div>
      </div>

      <div style="display:grid;gap:4px;padding:12px 0;border-bottom:1.5px dashed #9e9384;font-size:0.82rem;color:#2a2219;">
        <div style="display:flex;justify-content:space-between;gap:8px;">
          <span><b>ORDER:</b> ${esc(rec.orderCode)}</span>
          <span>${esc(rec.createdAt || '')}</span>
        </div>
        ${rec.customerName ? `<div><b>CUST:</b> ${esc(rec.customerName)}</div>` : ''}
        ${rec.address ? `<div><b>ADDR:</b> ${esc(rec.address)}</div>` : ''}
      </div>

      <div style="display:grid;gap:10px;padding:12px 0;border-bottom:1.5px dashed #9e9384;">
        ${(rec.items || []).map(i => `
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
            <div>
              <div style="font-weight:800;font-size:0.9rem;color:#181410;">${esc(i.name)} x${i.quantity || 1}</div>
              <div style="font-size:0.76rem;color:#574c3f;">${esc(i.size || 'Small')} · ${esc(i.sugar || '100%')} · ${esc(i.ice || 'Regular')}${i.toppings && i.toppings.length ? ' · ' + esc(i.toppings.join(', ')) : ''}</div>
            </div>
            <div style="font-weight:800;font-size:0.9rem;color:#181410;white-space:nowrap;">${money((i.unit_price || i.unitPrice || 0) * (i.quantity || 1))}</div>
          </div>
        `).join('')}
      </div>

      <div style="display:grid;gap:6px;padding:12px 0;font-size:0.85rem;color:#241d15;">
        <div style="display:flex;justify-content:space-between;">
          <span style="color:#574c3f;">SUB TOTAL</span>
          <span>${money(subVal)}</span>
        </div>
        ${isDelivery ? `<div style="display:flex;justify-content:space-between;">
          <span style="color:#574c3f;">DELIVERY FEE</span>
          <span>${money(deliveryFee)}</span>
        </div>` : ''}
        <div style="display:flex;justify-content:space-between;">
          <span style="color:#574c3f;">PAYMENT</span>
          <b>${esc(String(rec.paymentMethod || '').toUpperCase())} (${esc(rec.paymentStatus || 'pending')})</b>
        </div>
        ${rec.cashTendered !== null && rec.cashTendered !== undefined && Number.isFinite(Number(rec.cashTendered))
          ? `<div style="display:flex;justify-content:space-between;"><span style="color:#574c3f;">CASH TENDERED</span><span>${money(rec.cashTendered)}</span></div>
             <div style="display:flex;justify-content:space-between;"><span style="color:#574c3f;">CHANGE</span><span>${money(rec.change || 0)}</span></div>`
          : ''}
        <div style="display:flex;justify-content:space-between;">
          <span style="color:#574c3f;">FULFILLMENT</span>
          <b>${esc(rec.fulfillment || '')}</b>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding-top:8px;margin-top:4px;border-top:1.5px dashed #9e9384;font-size:1.12rem;font-weight:900;color:#181410;">
          <span>TOTAL</span>
          <span>${money(rec.total)}</span>
        </div>
      </div>

      <div style="margin-top:8px;padding-top:10px;border-top:1.5px dashed #9e9384;text-align:center;">
        <div style="font-weight:800;font-size:0.88rem;color:#181410;">THANK YOU FOR YOUR ORDER!</div>
        <div style="font-size:0.74rem;color:#574c3f;margin-top:2px;">ICHIGO Ordering System · Keep this receipt</div>
        <div style="margin-top:8px;font-size:0.72rem;letter-spacing:0.2em;color:#574c3f;">||||| || |||| ||| ||||| ||</div>
      </div>
    </div>
  `;
}

function renderOrderConfirmed(area, source) {
  if (!lastOrder) return renderPage(source === 'pos' ? 'POS' : 'Menu');
  refreshNavLabels();
  const isPaid = String(lastOrder.paymentStatus || '').toLowerCase() === 'paid';
  const isCod = ['cod', 'cash'].includes(String(lastOrder.paymentMethod || '').toLowerCase());
  const heading = source === 'pos'
    ? isPaid
      ? 'Cash Received · Order Submitted'
      : isCod
        ? 'Cash on Delivery Order Submitted'
        : 'Order Submitted · Awaiting Payment Verification'
    : isPaid
      ? 'Payment Verified · Order Confirmed'
      : isCod
        ? 'COD Order Submitted · Awaiting Confirmation'
        : 'Order Submitted · Awaiting Payment Verification';
  const confirmationMessage = source === 'pos' && isPaid
    ? 'Cash was received and recorded. The order is waiting in the cashier queue for confirmation and preparation.'
    : isPaid
      ? `Order is confirmed for ${esc(lastOrder.fulfillment)}.`
      : `Payment status is currently "${esc(lastOrder.paymentStatus)}". Order preparation starts once payment/order is verified.`;

  area.innerHTML = panel(heading, `
    <div style="display:grid;gap:14px;">
      ${whitePaperReceiptHtml(lastOrder, 'confirmed')}
      <p class="muted" style="margin:0;text-align:center;">${confirmationMessage}</p>
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
        ${source === 'pos'
          ? '<button type="button" class="primary" id="printCashierReceiptBtn">PRINT RECEIPT</button><button type="button" class="small-btn" id="newCashierOrderBtn">New Order</button>'
          : '<button type="button" class="primary" id="trackMyOrderBtn">TRACK MY ORDER</button>'}
        <button type="button" class="small-btn" id="viewConfirmedReceiptBtn">View Receipt</button>
      </div>
    </div>
  `);
  const receiptPanel = area.querySelector('.panel');
  if (source === 'pos') {
    receiptPanel?.classList.add('cashier-pos-receipt-panel');
    $('#printCashierReceiptBtn').onclick = () => {
      let cleanupTimer;
      const cleanup = () => {
        document.body.classList.remove('cashier-pos-print-mode');
        window.removeEventListener('afterprint', cleanup);
        window.clearTimeout(cleanupTimer);
      };
      cleanupTimer = window.setTimeout(cleanup, 30000);
      document.body.classList.add('cashier-pos-print-mode');
      window.addEventListener('afterprint', cleanup);
      window.print();
    };
    $('#newCashierOrderBtn').onclick = () => renderPage('POS');
  } else {
    $('#trackMyOrderBtn').onclick = () => renderOrderStatus(area, source, lastOrder);
  }
  $('#viewConfirmedReceiptBtn').onclick = () => renderReceipt(area, source, lastOrder);
}

function mountCatarmanLiveMap(containerId, destinationText = '') {
  const box = document.getElementById(containerId);
  if (!box) return;

  const shopCoords = [12.5015, 124.6378];
  const lowerDest = String(destinationText || '').toLowerCase();
  let destCoords = [12.5095, 124.6525];
  if (lowerDest.includes('uep')) destCoords = [12.5128, 124.6612];
  else if (lowerDest.includes('cawayan')) destCoords = [12.4945, 124.6235];
  else if (lowerDest.includes('dalakit')) destCoords = [12.5042, 124.6421];

  if (typeof window.L !== 'undefined') {
    try {
      box.innerHTML = '';
      const map = window.L.map(box, { zoomControl: true, scrollWheelZoom: false }).setView(
        [(shopCoords[0] + destCoords[0]) / 2, (shopCoords[1] + destCoords[1]) / 2],
        14
      );
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap'
      }).addTo(map);

      window.L.circleMarker(shopCoords, { radius: 8, color: '#fbbf24', fillColor: '#f59e0b', fillOpacity: 1 })
        .addTo(map)
        .bindPopup('<b>ICHIGO Shop</b><br>Catarman, Northern Samar');

      window.L.circleMarker(destCoords, { radius: 8, color: '#22c55e', fillColor: '#16a34a', fillOpacity: 1 })
        .addTo(map)
        .bindPopup(`<b>Destination</b><br>${esc(destinationText || 'Catarman, Northern Samar')}`);

      window.L.polyline([shopCoords, destCoords], { color: '#fbbf24', weight: 4, dashArray: '6, 8' }).addTo(map);
      setTimeout(() => map.invalidateSize(), 120);
      return;
    } catch {
      // Fallback below
    }
  }

  box.innerHTML = `
    <div style="height:100%;display:flex;flex-direction:column;justify-content:space-between;padding:14px;background:radial-gradient(circle at 25% 30%, rgba(251,191,36,0.18), rgba(20,16,12,0.95));">
      <div style="display:flex;justify-content:space-between;font-size:0.78rem;color:#fbbf24;font-weight:700;">
        <span>📍 ICHIGO Shop · Catarman</span>
        <span>🏁 ${esc(destinationText || 'Catarman, Northern Samar')}</span>
      </div>
      <div style="display:flex;align-items:center;gap:8px;margin:10px 0;">
        <span style="width:12px;height:12px;border-radius:50%;background:#fbbf24;"></span>
        <div style="flex:1;height:3px;background:repeating-linear-gradient(90deg,#fbbf24 0 8px,transparent 8px 14px);"></div>
        <span style="font-size:1.1rem;">🛵</span>
        <div style="flex:1;height:3px;background:repeating-linear-gradient(90deg,rgba(255,255,255,0.35) 0 8px,transparent 8px 14px);"></div>
        <span style="width:12px;height:12px;border-radius:50%;background:#22c55e;"></span>
      </div>
      <small class="muted">Catarman, Northern Samar · Live route preview</small>
    </div>
  `;
}

function renderOrderStatus(area, source, orderObj = {}) {
  if (currentUser?.role === 'customer' && source === 'online') {
    return renderCustomerOrderTracking(area, orderObj);
  }

  const isPersistedOrder = Boolean(orderObj && (orderObj.order_code || orderObj.items_json));
  const fallbackOrder = isPersistedOrder ? null : lastOrder;
  const statusValue = orderObj.order_status || orderObj.orderStatus || fallbackOrder?.orderStatus;
  const status = String(statusValue || 'placed').toLowerCase();
  const paymentStatus = String(orderObj.payment_status || orderObj.paymentStatus || fallbackOrder?.paymentStatus || 'pending').toLowerCase();
  const code = orderObj.order_code || orderObj.orderCode || fallbackOrder?.orderCode || 'Order';
  const fulfillment = String(orderObj.fulfillment || fallbackOrder?.fulfillment || '').toLowerCase();
  const isDelivery = fulfillment === 'delivery';
  const isPaid = paymentStatus === 'paid';
  const date = customerOrderDate(orderObj.created_at || fallbackOrder?.createdAt);
  const fulfillmentMarkup = isDelivery
    ? `<p><span>Delivery address</span><strong>${esc(orderObj.delivery_address || orderObj.address || fallbackOrder?.address || 'Address not recorded')}</strong></p>`
    : fulfillment === 'pickup' ? '<p><span>Pickup</span><strong>Pick up at ICHIGO</strong></p>' : '';
  const statusClass = status === 'cancelled' ? 'is-cancelled' : ['delivered', 'completed'].includes(status) ? 'is-completed' : 'is-active';

  area.innerHTML = `<section class="customer-order-tracking-page">
    <header class="customer-order-tracking-header">
      <div><span class="customer-orders-eyebrow">ICHIGO · ORDER STATUS</span><h1>${esc(code)}</h1><p>${esc(date.date)}${date.time ? ` · ${esc(date.time)}` : ''}</p></div>
      <span class="customer-order-status-badge ${statusClass}">${esc(statusValue ? orderStatusLabel(status) : 'Status unavailable')}</span>
    </header>
    <section class="customer-order-tracking-card">
      <div class="customer-order-tracking-facts">
        <p><span>Fulfillment</span><strong>${esc(isDelivery ? 'Delivery' : fulfillment === 'pickup' ? 'Pickup' : 'Not recorded')}</strong></p>
        <p><span>Payment</span><strong>${esc(orderObj.payment_method || orderObj.paymentMethod || fallbackOrder?.paymentMethod || 'Not recorded')} · ${esc(orderStatusLabel(paymentStatus))}</strong></p>
        ${fulfillmentMarkup}
      </div>
      <div class="customer-order-tracking-progress"><h2>Order progress</h2>${customerOrderTimelineMarkup(orderObj)}</div>
      ${isDelivery && customerOrderGroup(orderObj) === 'active' ? '<p class="customer-order-location-note">This view shows the latest saved order status. Live rider location and estimated arrival are not available in this system.</p>' : ''}
      <div class="customer-order-tracking-actions">
        ${isPaid ? '<button type="button" class="customer-order-action is-primary" id="viewReceiptBtn">View Receipt</button>' : ''}
        <button type="button" class="customer-order-action is-quiet" id="backFromStatusBtn">${currentUser?.role === 'customer' ? 'Back to My Orders' : 'Back to Orders'}</button>
      </div>
    </section>
  </section>`;

  if (isPaid) $('#viewReceiptBtn').onclick = () => renderReceipt(area, source, orderObj);
  $('#backFromStatusBtn').onclick = () => {
    if (currentUser?.role === 'customer') setCustomerNav('My Orders');
    else renderPage(source === 'pos' ? 'Active Queue' : 'Orders');
  };
}

function customerTrackingTimelineMarkup(order) {
  const status = customerOrderStatus(order);
  const fulfillment = String(order.fulfillment || '').toLowerCase();
  const isDelivery = fulfillment === 'delivery';
  const date = customerOrderDate(order.created_at || order.createdAt);

  if (status === 'cancelled' || status === 'rejected') {
    const closedStatus = status === 'rejected' ? 'Order rejected' : 'Order cancelled';
    const timestamp = date.date === 'Date unavailable'
      ? ''
      : `<small>Order placed ${esc(date.date)}${date.time ? ` · ${esc(date.time)}` : ''}</small>`;
    return `<div class="customer-tracking-closed"><span aria-hidden="true">!</span><div><strong>${closedStatus}</strong>${timestamp}</div></div>`;
  }

  const steps = isDelivery
    ? [
      { key: 'pending_confirmation', label: 'Pending confirmation' },
      { key: 'confirmed', label: 'Confirmed' },
      { key: 'preparing', label: 'Preparing' },
      { key: 'ready', label: 'Ready' },
      { key: 'out_for_delivery', label: 'Out for delivery' },
      { key: 'delivered', label: 'Delivered' }
    ]
    : [
      { key: 'pending_confirmation', label: 'Pending confirmation' },
      { key: 'confirmed', label: 'Confirmed' },
      { key: 'preparing', label: 'Preparing' },
      { key: 'ready', label: 'Ready for pickup' },
      { key: 'delivered', label: 'Completed' }
    ];
  const statusIndexes = {
    placed: 0,
    pending: 0,
    pending_confirmation: 0,
    confirmed: 1,
    preparing: 2,
    ready: 3,
    out_for_delivery: isDelivery ? 4 : -1,
    delivered: steps.length - 1,
    completed: isDelivery ? -1 : steps.length - 1
  };
  const stepIndex = statusIndexes[status];
  if (!Number.isInteger(stepIndex) || stepIndex < 0) {
    return `<p class="customer-tracking-timeline-unavailable">Progress details are not available for the current status: <strong>${esc(orderStatusLabel(status || 'unknown'))}</strong>.</p>`;
  }

  return `<ol class="customer-tracking-timeline">${steps.map((step, index) => {
    const state = index < stepIndex ? 'is-done' : index === stepIndex ? 'is-current' : 'is-upcoming';
    const timestamp = index === 0 && date.date !== 'Date unavailable'
      ? `<small>Order placed ${esc(date.date)}${date.time ? ` · ${esc(date.time)}` : ''}</small>`
      : '';
    const marker = state === 'is-done' ? '✓' : '';
    return `<li class="${state}"><span class="customer-tracking-step-marker" aria-hidden="true">${marker}</span><div class="customer-tracking-step-copy"><strong>${esc(step.label)}</strong>${timestamp}</div></li>`;
  }).join('')}</ol>`;
}

function customerTrackingItemImage(item) {
  const value = item?.image_url || item?.image || item?.product_image;
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim(), window.location.origin);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function renderCustomerOrderTracking(area, initialOrder) {
  const statusSessionVersion = authSessionVersion;
  const isPersistedOrder = Boolean(initialOrder && (initialOrder.order_code || initialOrder.items_json));
  let order = isPersistedOrder ? { ...initialOrder } : { ...(lastOrder || {}), ...(initialOrder || {}) };
  let lastCheckedAt = null;
  let isRefreshing = false;
  let refreshError = '';
  let estimateLoading = String(order.fulfillment || '').toLowerCase() === 'delivery';
  let estimateError = false;
  let deliveryEstimate = '';
  let trackingPageNode = null;

  const orderCode = order.order_code || order.orderCode || 'Order details';
  const orderId = order.id;
  const statusOf = () => customerOrderStatus(order) || String(order.orderStatus || '').toLowerCase();
  const statusLabel = () => fulfillment() === 'pickup' && statusOf() === 'delivered'
    ? 'Completed'
    : orderStatusLabel(statusOf() || 'unknown');
  const statusClass = () => ['cancelled', 'rejected'].includes(statusOf())
    ? 'is-cancelled'
    : ['delivered', 'completed'].includes(statusOf()) ? 'is-completed' : 'is-active';
  const fulfillment = () => String(order.fulfillment || '').toLowerCase();
  const paymentStatus = () => String(order.payment_status || order.paymentStatus || 'pending').toLowerCase();
  const isPaid = () => paymentStatus() === 'paid';
  const getItems = () => reportItems(order) || (Array.isArray(order.items) ? order.items : []);
  const checkedLabel = () => lastCheckedAt
    ? `Last checked ${lastCheckedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : 'Checking for the latest status...';

  const etaMessage = () => {
    if (['cancelled', 'rejected'].includes(statusOf())) return 'No estimate is available for a closed order.';
    if (['delivered', 'completed'].includes(statusOf())) {
      return fulfillment() === 'delivery'
        ? 'This delivery is complete; an arrival estimate no longer applies.'
        : 'This pickup order is complete; a preparation estimate no longer applies.';
    }
    if (fulfillment() !== 'delivery') return 'A preparation-time estimate is not available for this pickup order.';
    if (estimateLoading) return "Loading the store's delivery estimate...";
    if (estimateError) return "The store's delivery estimate could not be loaded.";
    return deliveryEstimate
      ? `Store delivery estimate: ${deliveryEstimate}`
      : 'The store has not provided a delivery estimate yet.';
  };

  const render = () => {
    const trackingDate = customerOrderDate(order.created_at || order.createdAt);
    const total = customerOrderAmount(order.total);
    const subtotal = customerOrderAmount(order.subtotal);
    const savedFee = customerOrderAmount(order.delivery_fee ?? order.deliveryFee);
    const deliveryFee = savedFee !== null
      ? savedFee
      : fulfillment() === 'delivery' && total !== null && subtotal !== null && total >= subtotal
        ? Number((total - subtotal).toFixed(2))
        : null;
    const items = getItems();
    const itemsMarkup = items.length
      ? items.map(item => {
        const quantity = Number(item.quantity);
        const unitPrice = customerOrderAmount(item.unit_price ?? item.unitPrice);
        const lineTotal = Number.isFinite(quantity) && quantity > 0 && unitPrice !== null
          ? money(unitPrice * quantity)
          : 'Not recorded';
        const image = customerTrackingItemImage(item);
        const hasToppings = Array.isArray(item.toppings);
        const toppingValues = Array.isArray(item.toppings)
          ? item.toppings.map(topping => typeof topping === 'string' ? topping : topping?.name).filter(Boolean)
          : [];
        const customization = [
          item.size ? `Size: ${esc(item.size)}` : 'Size not recorded',
          item.sugar ? `Sugar: ${esc(item.sugar)}` : 'Sugar not recorded',
          item.ice ? `Ice: ${esc(item.ice)}` : 'Ice not recorded',
          toppingValues.length ? `Toppings: ${esc(toppingValues.join(', '))}` : hasToppings ? 'No toppings' : 'Toppings not recorded'
        ].join(' · ');
        return `<li class="customer-tracking-item">
          ${image ? `<img class="customer-tracking-item-image" src="${esc(image)}" alt="" loading="lazy">` : '<span class="customer-tracking-item-placeholder" aria-hidden="true"></span>'}
          <div class="customer-tracking-item-copy"><strong>${esc(item.name || 'Product name unavailable')} <span>×${Number.isFinite(quantity) && quantity > 0 ? esc(quantity) : '—'}</span></strong><small>${customization}</small></div>
          <strong class="customer-tracking-item-price">${lineTotal}</strong>
        </li>`;
      }).join('')
      : '<li class="customer-tracking-items-empty">Item details are not available for this order.</li>';
    const delivery = fulfillment() === 'delivery';
    const hasRider = order.rider_id !== null && order.rider_id !== undefined && String(order.rider_id).trim() !== '';
    const riderMarkup = delivery
      ? `<section class="customer-tracking-rider"><span class="customer-tracking-rider-icon" aria-hidden="true"></span><div><strong>${hasRider ? 'Rider assigned' : customerOrderGroup(order) === 'active' ? 'Awaiting rider assignment' : 'Rider assignment not recorded'}</strong><small>${hasRider ? 'The current order record does not provide rider name or contact details.' : customerOrderGroup(order) === 'active' ? 'Rider details will appear here if the system makes them available.' : 'No rider details are available for this order.'}</small><small>Live GPS location is not available in this system.</small></div></section>`
      : '';
    const paymentMethod = String(order.payment_method || order.paymentMethod || 'Not recorded')
      .replaceAll('_', ' ')
      .replace(/\b\w/g, letter => letter.toUpperCase());

    area.innerHTML = `<section class="customer-order-tracking-page">
      <header class="customer-order-tracking-header">
        <div class="customer-tracking-heading">
          <span class="customer-orders-eyebrow">ICHIGO · ORDER STATUS</span>
          <h1>Order <span>${esc(orderCode)}</span></h1>
          <p>${esc(trackingDate.date)}${trackingDate.time ? ` · ${esc(trackingDate.time)}` : ''}</p>
        </div>
        <div class="customer-tracking-header-actions">
          <span class="customer-order-status-badge ${statusClass()}">${esc(statusLabel())}</span>
          <button type="button" class="customer-order-action customer-tracking-refresh${isRefreshing ? ' is-refreshing' : ''}" data-tracking-refresh ${isRefreshing ? 'disabled aria-busy="true"' : ''}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9a7 7 0 0 1 11.6-2L20 12M4 12l2.9 5a7 7 0 0 0 11.6-2"/></svg>${isRefreshing ? 'Refreshing...' : 'Refresh status'}
          </button>
        </div>
      </header>
      <div class="customer-order-tracking-grid">
        <section class="customer-order-tracking-progress customer-tracking-panel">
          <div class="customer-tracking-panel-heading"><div><span class="customer-orders-eyebrow">YOUR ORDER</span><h2>Order progress</h2></div></div>
          <div class="customer-tracking-eta"><span aria-hidden="true"></span><div><strong>${delivery ? 'Estimated delivery time' : 'Preparation estimate'}</strong><p data-tracking-eta>${esc(etaMessage())}</p></div></div>
          ${customerTrackingTimelineMarkup(order)}
          <div class="customer-tracking-refresh-feedback" data-tracking-feedback role="${refreshError ? 'alert' : 'status'}" aria-live="polite">
            <span data-tracking-checked>${esc(checkedLabel())}</span>
            <span data-tracking-error>${esc(refreshError)}</span>
          </div>
        </section>
        <section class="customer-order-tracking-summary customer-tracking-panel">
          <div class="customer-tracking-panel-heading"><div><span class="customer-orders-eyebrow">ORDER DETAILS</span><h2>Order summary</h2></div></div>
          <div class="customer-tracking-facts">
            <p><span>Fulfillment</span><strong>${esc(delivery ? 'Delivery' : fulfillment() === 'pickup' ? 'Pickup' : 'Not recorded')}</strong></p>
            <p><span>Payment</span><strong>${esc(String(paymentMethod).replaceAll('_', ' '))} · ${esc(orderStatusLabel(paymentStatus()))}</strong></p>
            ${delivery ? `<p class="customer-tracking-address"><span>Delivery address</span><strong>${esc(order.delivery_address || order.address || 'Address not recorded')}</strong></p>` : ''}
          </div>
          ${riderMarkup}
          <ul class="customer-tracking-items" aria-label="Ordered products">${itemsMarkup}</ul>
          <div class="customer-tracking-totals" aria-label="Order totals">
            <p><span>Subtotal</span><strong>${subtotal !== null ? money(subtotal) : 'Not recorded'}</strong></p>
            ${delivery ? `<p><span>Delivery fee</span><strong>${deliveryFee !== null ? money(deliveryFee) : 'Not recorded'}</strong></p>` : ''}
            <p class="is-total"><span>Total amount</span><strong>${total !== null ? money(total) : 'Not recorded'}</strong></p>
          </div>
          <div class="customer-order-tracking-actions">
            ${isPaid() ? '<button type="button" class="customer-order-action is-primary" data-tracking-receipt>View receipt</button>' : ''}
            <button type="button" class="customer-order-action is-quiet" data-tracking-back>Back to My Orders</button>
          </div>
        </section>
      </div>
    </section>`;

    trackingPageNode = area.querySelector('.customer-order-tracking-page');
    const refreshButton = trackingPageNode.querySelector('[data-tracking-refresh]');
    refreshButton.onclick = () => refreshStatus();
    const receiptButton = trackingPageNode.querySelector('[data-tracking-receipt]');
    if (receiptButton) receiptButton.onclick = () => renderReceipt(area, 'online', order);
    trackingPageNode.querySelector('[data-tracking-back]').onclick = () => setCustomerNav('My Orders');
  };

  const refreshStatus = async (initial = false) => {
    if (isRefreshing) return;
    isRefreshing = true;
    refreshError = '';
    const previousPageNode = trackingPageNode;
    const refreshButton = previousPageNode?.querySelector('[data-tracking-refresh]');
    if (refreshButton) {
      refreshButton.disabled = true;
      refreshButton.setAttribute('aria-busy', 'true');
      refreshButton.classList.add('is-refreshing');
      refreshButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9a7 7 0 0 1 11.6-2L20 12M4 12l2.9 5a7 7 0 0 0 11.6-2"/></svg>Refreshing...';
    }
    const errorNode = previousPageNode?.querySelector('[data-tracking-error]');
    if (errorNode) errorNode.textContent = '';

    try {
      const rows = await api('/orders');
      if (statusSessionVersion !== authSessionVersion || !area.contains(previousPageNode)) return;
      const latestOrder = Array.isArray(rows) ? rows.find(row => {
        if (orderId !== null && orderId !== undefined) return String(row.id) === String(orderId);
        return Boolean(orderCode) && String(row.order_code || '').toLowerCase() === String(orderCode).toLowerCase();
      }) : null;
      if (!latestOrder) throw new Error('This order is no longer available to your account.');
      order = latestOrder;
      lastCheckedAt = new Date();
      refreshError = '';
      isRefreshing = false;
      render();
      const updatedButton = trackingPageNode?.querySelector('[data-tracking-refresh]');
      if (!initial && updatedButton) updatedButton.focus();
    } catch (error) {
      if (statusSessionVersion !== authSessionVersion || !area.contains(previousPageNode)) return;
      refreshError = 'Could not refresh this order. Showing the most recent details available.';
      isRefreshing = false;
      if (refreshButton) {
        refreshButton.disabled = false;
        refreshButton.removeAttribute('aria-busy');
        refreshButton.classList.remove('is-refreshing');
        refreshButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9a7 7 0 0 1 11.6-2L20 12M4 12l2.9 5a7 7 0 0 0 11.6-2"/></svg>Refresh status';
      }
      const checkedNode = previousPageNode.querySelector('[data-tracking-checked]');
      if (checkedNode) checkedNode.textContent = lastCheckedAt
        ? `Last checked ${lastCheckedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
        : 'Status could not be checked';
      const messageNode = previousPageNode.querySelector('[data-tracking-error]');
      if (messageNode) messageNode.textContent = refreshError;
      const feedbackNode = previousPageNode.querySelector('[data-tracking-feedback]');
      if (feedbackNode) feedbackNode.setAttribute('role', 'alert');
      if (!initial && error instanceof Error) console.warn('Customer order status refresh failed:', error.message);
    }
  };

  render();
  if (fulfillment() === 'delivery') {
    api('/store-status').then(settings => {
      if (!trackingPageNode || !area.contains(trackingPageNode)) return;
      deliveryEstimate = String(settings?.estimatedDeliveryTime || '').trim();
      estimateLoading = false;
      const estimateNode = trackingPageNode.querySelector('[data-tracking-eta]');
      if (estimateNode) estimateNode.textContent = etaMessage();
    }).catch(() => {
      if (!trackingPageNode || !area.contains(trackingPageNode)) return;
      estimateLoading = false;
      estimateError = true;
      const estimateNode = trackingPageNode.querySelector('[data-tracking-eta]');
      if (estimateNode) estimateNode.textContent = etaMessage();
    });
  }
  refreshStatus(true);
}

function renderReceipt(area, source, orderObj = null) {
  const isPersistedOrder = Boolean(orderObj && (orderObj.order_code || orderObj.items_json));
  const orderItems = isPersistedOrder
    ? reportItems(orderObj)
    : Array.isArray(orderObj?.items) ? orderObj.items : null;
  const orderDate = isPersistedOrder ? new Date(orderObj.created_at) : null;
  const rec = orderObj ? {
    orderCode: orderObj.order_code || orderObj.orderCode,
    subtotal: orderObj.subtotal ?? orderObj.total,
    total: orderObj.total,
    paymentStatus: orderObj.payment_status || orderObj.paymentStatus,
    paymentMethod: orderObj.payment_method || orderObj.paymentMethod,
    fulfillment: orderObj.fulfillment,
    customerName: orderObj.customer_name || orderObj.customerName,
    address: orderObj.delivery_address || orderObj.address,
    cashTendered: orderObj.cashTendered,
    change: orderObj.change,
    items: orderItems || [],
    createdAt: orderDate && !Number.isNaN(orderDate.getTime())
      ? orderDate.toLocaleString()
      : orderObj.createdAt || 'Date unavailable'
  } : lastOrder;
  if (!rec) return renderPage(source === 'pos' ? 'POS' : 'Menu');

  const returnToCustomerOrders = Boolean(isPersistedOrder && currentUser?.role === 'customer' && source === 'online');
  refreshNavLabels();
  area.innerHTML = panel('Official Receipt · ' + esc(rec.orderCode), `
    <div style="display:grid;gap:14px;">
      ${whitePaperReceiptHtml(rec, 'full')}
      <div style="text-align:center;">
        <button type="button" class="primary" id="receiptReturnBtn">${returnToCustomerOrders ? 'Back to My Orders' : 'Order Again'}</button>
      </div>
    </div>
  `);
  $('#receiptReturnBtn').onclick = () => {
    if (returnToCustomerOrders) {
      setCustomerNav('My Orders');
    } else {
      lastOrder = null;
      if ((!currentUser || currentUser.role === 'customer') && source === 'online') {
        setCustomerNav('Menu');
      } else {
        renderPage(source === 'pos' ? 'POS' : 'Menu');
      }
    }
  };
}

function ordersTable(rows, page) {
  return `<div class="section-head"><h2>${esc(page)}</h2><span class="muted">${rows.length} orders</span></div>${rows.length ? `<div class="panel table-wrap"><table class="data-table"><thead><tr><th>Order / Time</th><th>Customer</th><th>Items</th><th>Fulfillment</th><th>Total / Payment</th><th>Status / Action</th></tr></thead><tbody>${rows.map(o => {
    let items = [];
    try { items = typeof o.items_json === 'string' ? JSON.parse(o.items_json) : o.items_json || []; } catch {}
    const isPaid = String(o.payment_status || '').toLowerCase() === 'paid';
    const isCod = ['cod', 'cash'].includes(String(o.payment_method || '').toLowerCase());
    return `<tr>
      <td>${esc(o.order_code)}<br><small>${new Date(o.created_at).toLocaleString()}</small></td>
      <td>${esc(o.customer_name)}<br><small>${esc(o.customer_phone || '')}</small></td>
      <td>${items.map(i => `${esc(i.name)} ×${i.quantity} (${esc(i.size || 'Small')}, ${esc(i.sugar || '100%')}, ${esc(i.ice || 'Regular')}${Array.isArray(i.toppings) && i.toppings.length ? ', ' + esc(i.toppings.join(', ')) : ''})`).join('<br>')}</td>
      <td>${esc(o.fulfillment)}<br><small>${esc(o.delivery_address || '')}</small></td>
      <td>${money(o.total)}<br><small>${esc(o.payment_method)} · ${esc(o.payment_status)}</small></td>
      <td>${currentUser.role === 'customer' ? `<span class="stock-pill ${['delivered'].includes(o.order_status) ? 'good' : o.order_status === 'cancelled' ? 'low' : ''}">${esc(String(o.order_status || '').replaceAll('_', ' '))}</span><div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="small-btn track-row-btn" data-id="${o.id}">Track Order</button><button type="button" class="small-btn receipt-row-btn" data-id="${o.id}">Receipt</button></div>` : esc(o.order_status)}<br>${currentUser.role === 'rider' ? `<select class="rider-status" data-id="${o.id}" data-paid="${isPaid ? '1' : '0'}" data-cod="${isCod ? '1' : '0'}"><option value="out_for_delivery">Picked up / On the way</option><option value="delivered">Delivered</option></select>` : ['admin', 'cashier'].includes(currentUser.role) ? `<select class="status-select" data-id="${o.id}" data-paid="${isPaid ? '1' : '0'}" data-cod="${isCod ? '1' : '0'}"><option value="${o.order_status}">${o.order_status}</option>${['pending_confirmation', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled'].filter(x => x !== o.order_status).map(x => `<option value="${x}">${x}</option>`).join('')}</select>` : ''}${['admin', 'cashier', 'rider'].includes(currentUser.role) && !isPaid ? `<button type="button" class="small-btn verify" data-id="${o.id}">${isCod ? 'Mark COD paid' : 'Verify paid'}</button>` : ''}</td>
    </tr>`;
  }).join('')}</tbody></table></div>` : '<div class="empty">No orders found yet.</div>'}`;
}

function bindOrderActions(page) {
  document.querySelectorAll('.status-select,.rider-status').forEach(s => s.onchange = async () => {
    const isPaid = s.dataset.paid === '1';
    const isCod = s.dataset.cod === '1';
    const nextStatus = s.value;
    if (!isPaid && !isCod && nextStatus !== 'cancelled') {
      alert('Payment-first rule: Verify online payment as PAID before moving order to ' + nextStatus + '.');
      renderPage(page);
      return;
    }
    if (!isPaid && isCod && nextStatus === 'delivered') {
      alert('COD rule: Mark payment as PAID once cash is collected upon delivery.');
      renderPage(page);
      return;
    }
    try {
      await post('/orders/' + s.dataset.id + '/status', { status: nextStatus }, 'PATCH');
      renderPage(page);
    } catch (e) {
      alert(e.message);
      renderPage(page);
    }
  });

  document.querySelectorAll('.verify').forEach(b => b.onclick = async () => {
    if (!confirm('Confirm you have independently verified/collected the payment?')) return;
    try {
      await post('/orders/' + b.dataset.id + '/payment', { payment_status: 'paid' }, 'PATCH');
      renderPage(page);
    } catch (e) {
      alert(e.message);
    }
  });

  document.querySelectorAll('.track-row-btn').forEach(b => b.onclick = async () => {
    const requestSessionVersion = authSessionVersion;
    try {
      const rows = await api('/orders');
      if (requestSessionVersion !== authSessionVersion) return;
      const found = rows.find(x => String(x.id) === String(b.dataset.id));
      if (found) renderOrderStatus($('#dashboard'), 'online', found);
    } catch (e) {
      alert(e.message);
    }
  });

  document.querySelectorAll('.receipt-row-btn').forEach(b => b.onclick = async () => {
    const requestSessionVersion = authSessionVersion;
    try {
      const rows = await api('/orders');
      if (requestSessionVersion !== authSessionVersion) return;
      const found = rows.find(x => String(x.id) === String(b.dataset.id));
      if (found) renderReceipt($('#dashboard'), 'online', found);
    } catch (e) {
      alert(e.message);
    }
  });
}

function orderStatusLabel(status) {
  const value = String(status || 'placed').toLowerCase();
  if (value === 'pending_confirmation' || value === 'pending') return 'Pending';
  return value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

function orderStatusGroup(order) {
  const status = String(order.order_status || 'placed').toLowerCase();
  if (status === 'placed') return 'placed';
  if (status === 'completed') return 'completed';
  if (status === 'delivered') return 'delivered';
  if (status === 'cancelled') return 'cancelled';
  return 'pending';
}

const CUSTOMER_ACTIVE_ORDER_STATUSES = new Set([
  'placed', 'pending', 'pending_confirmation', 'confirmed', 'preparing', 'ready', 'out_for_delivery'
]);

function customerOrderStatus(order) {
  return String(order?.order_status || order?.orderStatus || '').toLowerCase();
}

function customerOrderGroup(order) {
  const status = customerOrderStatus(order);
  if (status === 'cancelled') return 'cancelled';
  if (status === 'delivered' || status === 'completed') return 'completed';
  if (CUSTOMER_ACTIVE_ORDER_STATUSES.has(status)) return 'active';
  return 'other';
}

function customerOrderAmount(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function customerOrderDate(value) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return { date: 'Date unavailable', time: '' };
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { date: 'Date unavailable', time: '' };
  return {
    date: date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }),
    time: date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  };
}

function customerOrderTimelineMarkup(order) {
  const status = customerOrderStatus(order) || 'placed';
  const date = customerOrderDate(order.created_at || order.createdAt);
  if (status === 'cancelled') {
    return `<div class="customer-order-cancelled-note"><strong>Order cancelled</strong><span>Placed ${esc(date.date)}${date.time ? ` · ${esc(date.time)}` : ''}</span></div>`;
  }

  const isDelivery = String(order.fulfillment || '').toLowerCase() === 'delivery' || status === 'out_for_delivery';
  const steps = isDelivery
    ? [
      { key: 'placed', label: 'Order received' },
      { key: 'confirmed', label: 'Confirmed' },
      { key: 'preparing', label: 'Preparing' },
      { key: 'ready', label: 'Ready' },
      { key: 'out_for_delivery', label: 'Out for delivery' },
      { key: 'delivered', label: 'Delivered' }
    ]
    : [
      { key: 'placed', label: 'Order received' },
      { key: 'confirmed', label: 'Confirmed' },
      { key: 'preparing', label: 'Preparing' },
      { key: 'ready', label: 'Ready for pickup' },
      { key: 'delivered', label: 'Completed' }
    ];
  const stepIndex = {
    placed: 0,
    pending: 0,
    pending_confirmation: 0,
    confirmed: 1,
    preparing: 2,
    ready: 3,
    out_for_delivery: isDelivery ? 4 : -1,
    delivered: steps.length - 1,
    completed: steps.length - 1
  }[status];
  if (!Number.isInteger(stepIndex) || stepIndex < 0) {
    return `<p class="customer-order-timeline-unavailable">Current status: ${esc(orderStatusLabel(status))}. Progress details are unavailable.</p>`;
  }
  return `<ol class="customer-order-timeline">${steps.map((step, index) => {
    const state = index < stepIndex ? 'is-done' : index === stepIndex ? 'is-current' : '';
    const label = index === 0 && ['pending', 'pending_confirmation'].includes(status) ? 'Awaiting confirmation' : step.label;
    const timestamp = index === 0 && date.date !== 'Date unavailable'
      ? `<small>Placed ${esc(date.date)}${date.time ? ` · ${esc(date.time)}` : ''}</small>`
      : '';
    return `<li class="${state}"><span class="customer-order-timeline-dot" aria-hidden="true"></span><span class="customer-order-timeline-copy"><strong>${esc(label)}</strong>${timestamp}</span></li>`;
  }).join('')}</ol>`;
}

function renderCustomerOrders(root, orderRows) {
  const rows = Array.isArray(orderRows) ? [...orderRows] : [];
  rows.sort((a, b) => (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0));
  const activeCount = rows.filter(order => customerOrderGroup(order) === 'active').length;
  const completedCount = rows.filter(order => customerOrderGroup(order) === 'completed').length;
  const cancelledCount = rows.filter(order => customerOrderGroup(order) === 'cancelled').length;
  let totalSpent = 0;
  let invalidPaidTotalCount = 0;
  rows.forEach(order => {
    if (String(order.payment_status || '').toLowerCase() !== 'paid' ||
        String(order.order_status || '').toLowerCase() === 'cancelled') return;
    const total = customerOrderAmount(order.total);
    if (total === null) invalidPaidTotalCount += 1;
    else totalSpent += total;
  });

  root.innerHTML = `<section class="customer-orders-page">
    <header class="customer-orders-hero">
      <div>
        <span class="customer-orders-eyebrow">ICHIGO · CUSTOMER PORTAL</span>
        <h1>My Orders</h1>
        <p>Track your milk tea cravings and view your order history.</p>
      </div>
      <span class="customer-orders-hero-mark" aria-hidden="true">▤</span>
    </header>
    <section class="customer-orders-summary" aria-label="Order summary">
      <article class="customer-orders-summary-card"><span>Active Orders</span><strong>${activeCount.toLocaleString()}</strong><small>Currently in progress</small></article>
      <article class="customer-orders-summary-card"><span>Total Orders</span><strong>${rows.length.toLocaleString()}</strong><small>${completedCount.toLocaleString()} completed · ${cancelledCount.toLocaleString()} cancelled</small></article>
      <article class="customer-orders-summary-card"><span>Total Spent</span><strong>${money(totalSpent)}</strong><small>Paid, non-cancelled orders</small></article>
    </section>
    <section class="customer-orders-panel" aria-label="Customer order history">
      <div class="customer-orders-panel-heading">
        <div><span class="customer-orders-eyebrow">ORDER HISTORY</span><h2>Your orders</h2><p id="customerOrdersResultCount" aria-live="polite"></p></div>
        <label class="customer-orders-sort"><span>Sort by</span><select id="customerOrdersSort" aria-label="Sort orders"><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
      </div>
      <div class="customer-orders-toolbar">
        <div class="customer-orders-filters" role="group" aria-label="Filter orders">
          <button type="button" class="customer-orders-filter is-active" data-filter="all" aria-pressed="true">All Orders <span>${rows.length.toLocaleString()}</span></button>
          <button type="button" class="customer-orders-filter" data-filter="active" aria-pressed="false">Ongoing <span>${activeCount.toLocaleString()}</span></button>
          <button type="button" class="customer-orders-filter" data-filter="completed" aria-pressed="false">Completed <span>${completedCount.toLocaleString()}</span></button>
          <button type="button" class="customer-orders-filter" data-filter="cancelled" aria-pressed="false">Cancelled <span>${cancelledCount.toLocaleString()}</span></button>
        </div>
        <label class="customer-orders-search"><span aria-hidden="true">⌕</span><input id="customerOrdersSearch" type="search" placeholder="Search order number or drink..." aria-label="Search order number or drink" autocomplete="off"></label>
      </div>
      ${invalidPaidTotalCount ? `<p class="customer-orders-data-note" role="status">${invalidPaidTotalCount} paid order total${invalidPaidTotalCount === 1 ? ' was' : 's were'} invalid and excluded from Total Spent.</p>` : ''}
      <div class="customer-orders-list" id="customerOrdersList" aria-live="polite"></div>
    </section>
  </section>`;

  const list = root.querySelector('#customerOrdersList');
  const search = root.querySelector('#customerOrdersSearch');
  const sort = root.querySelector('#customerOrdersSort');
  const resultCount = root.querySelector('#customerOrdersResultCount');
  const itemsByOrder = new Map(rows.map(order => [order, reportItems(order)]));
  let filter = 'all';

  const orderItems = order => itemsByOrder.get(order) ?? null;
  const openDetails = (order, trigger) => {
    const items = orderItems(order);
    const status = String(order.order_status || 'placed').toLowerCase();
    const paymentStatus = String(order.payment_status || 'pending').toLowerCase();
    const fulfillment = String(order.fulfillment || '').toLowerCase();
    const total = customerOrderAmount(order.total);
    const subtotal = customerOrderAmount(order.subtotal);
    const recordedFee = customerOrderAmount(order.delivery_fee ?? order.deliveryFee);
    const deliveryFee = recordedFee !== null
      ? recordedFee
      : fulfillment === 'delivery' && total !== null && subtotal !== null && total >= subtotal
        ? Number((total - subtotal).toFixed(2))
        : null;
    const date = customerOrderDate(order.created_at);
    const itemMarkup = items?.length ? items.map(item => {
      const quantity = Number(item.quantity ?? 1);
      const unitPrice = customerOrderAmount(item.unit_price ?? item.unitPrice);
      const lineTotal = unitPrice !== null && Number.isFinite(quantity) && quantity > 0
        ? money(unitPrice * quantity)
        : '';
      const toppings = Array.isArray(item.toppings) ? item.toppings : typeof item.toppings === 'string' && item.toppings ? [item.toppings] : [];
      const options = [item.size, item.sugar, item.ice, ...toppings].filter(Boolean).join(' · ');
      return `<li><div><strong>${esc(item.name || 'Item')}</strong><span>×${esc(String(item.quantity ?? 1))}</span>${options ? `<small>${esc(options)}</small>` : ''}</div>${lineTotal ? `<strong class="customer-order-line-total">${lineTotal}</strong>` : ''}</li>`;
    }).join('') : '<li class="customer-order-item-unavailable">Item details unavailable</li>';
    const fulfillmentLabel = fulfillment === 'delivery' ? 'Delivery' : fulfillment === 'pickup' ? 'Pickup' : 'Not recorded';
    const paymentLabel = order.payment_method ? String(order.payment_method).replaceAll('_', ' ').toUpperCase() : 'Not recorded';
    const deliveryMarkup = fulfillment === 'delivery'
      ? `<p><span>Delivery address</span><strong>${esc(order.delivery_address || 'Address not recorded')}</strong></p>`
      : fulfillment === 'pickup' ? '<p><span>Pickup</span><strong>Pick up at ICHIGO</strong></p>' : '';
    const statusClass = status === 'cancelled' ? 'is-cancelled' : ['delivered', 'completed'].includes(status) ? 'is-completed' : 'is-active';
    const paymentClass = paymentStatus === 'paid' ? 'is-paid' : paymentStatus === 'failed' ? 'is-failed' : 'is-pending';
    const canTrack = fulfillment === 'delivery' && customerOrderGroup(order) === 'active';
    const canViewReceipt = paymentStatus === 'paid';
    const orderCode = order.order_code || `#${order.id}`;

    root.insertAdjacentHTML('beforeend', `<div class="customer-order-modal-backdrop" role="presentation">
      <section class="customer-order-modal" role="dialog" aria-modal="true" aria-labelledby="customerOrderModalTitle" tabindex="-1">
        <header class="customer-order-modal-header">
          <div><span class="customer-orders-eyebrow">ORDER DETAILS</span><h2 id="customerOrderModalTitle">${esc(orderCode)}</h2></div>
          <button type="button" class="customer-order-modal-close" aria-label="Close order details">×</button>
        </header>
        <div class="customer-order-modal-content">
          <div class="customer-order-modal-facts">
            <p><span>Order status</span><strong><span class="customer-order-status-badge ${statusClass}">${esc(order.order_status ? orderStatusLabel(status) : 'Status unavailable')}</span></strong></p>
            <p><span>Payment</span><strong>${esc(paymentLabel)} · <span class="customer-order-payment-badge ${paymentClass}">${esc(orderStatusLabel(paymentStatus))}</span></strong></p>
            <p><span>Order date</span><strong>${esc(date.date)}${date.time ? ` · ${esc(date.time)}` : ''}</strong></p>
            <p><span>Fulfillment</span><strong>${esc(fulfillmentLabel)}</strong></p>
            <p><span>Customer</span><strong>${esc(order.customer_name || 'Name not recorded')}${order.customer_phone ? ` · ${esc(order.customer_phone)}` : ''}</strong></p>
            ${deliveryMarkup}
          </div>
          <section class="customer-order-modal-items"><h3>Items</h3><ul>${itemMarkup}</ul></section>
          <section class="customer-order-total-breakdown" aria-label="Order total breakdown">
            ${subtotal !== null ? `<p><span>Subtotal</span><strong>${money(subtotal)}</strong></p>` : ''}
            ${fulfillment === 'delivery' && deliveryFee !== null ? `<p><span>Delivery fee</span><strong>${money(deliveryFee)}</strong></p>` : ''}
            <p class="is-final"><span>Total charged</span><strong>${total !== null ? money(total) : 'Unavailable'}</strong></p>
          </section>
          <section class="customer-order-timeline-section"><div><h3>Order progress</h3><span class="customer-order-status-badge ${statusClass}">${esc(order.order_status ? orderStatusLabel(status) : 'Status unavailable')}</span></div>${customerOrderTimelineMarkup(order)}${canTrack ? '<p class="customer-order-location-note">The saved order status is shown here. Live rider location is not available in this system.</p>' : ''}</section>
        </div>
        <footer class="customer-order-modal-actions">
          ${canTrack ? `<button type="button" class="customer-order-action is-primary" data-modal-action="track">Track Order</button>` : ''}
          ${canViewReceipt ? `<button type="button" class="customer-order-action" data-modal-action="receipt">View Receipt</button>` : ''}
          <button type="button" class="customer-order-action is-quiet" data-modal-action="close">Close</button>
        </footer>
      </section>
    </div>`);

    const backdrop = root.querySelector('.customer-order-modal-backdrop');
    const modal = backdrop.querySelector('.customer-order-modal');
    const closeButton = backdrop.querySelector('.customer-order-modal-close');
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    const close = () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      backdrop.remove();
      if (trigger?.isConnected) trigger.focus();
      else if (previousFocus?.isConnected) previousFocus.focus();
    };
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...modal.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')];
      if (!focusable.length) {
        event.preventDefault();
        modal.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    closeButton.onclick = close;
    backdrop.querySelector('[data-modal-action="close"]').onclick = close;
    backdrop.onclick = event => { if (event.target === backdrop) close(); };
    const trackButton = backdrop.querySelector('[data-modal-action="track"]');
    if (trackButton) trackButton.onclick = () => {
      close();
      renderOrderStatus(root, 'online', order);
    };
    const receiptButton = backdrop.querySelector('[data-modal-action="receipt"]');
    if (receiptButton) receiptButton.onclick = () => {
      close();
      renderReceipt(root, 'online', order);
    };
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
    closeButton.focus();
  };

  const renderRows = () => {
    const query = search.value.trim().toLocaleLowerCase();
    const filteredRows = rows.filter(order => {
      const group = customerOrderGroup(order);
      if (filter !== 'all' && group !== filter) return false;
      if (!query) return true;
      const items = orderItems(order) || [];
      const searchable = [
        order.order_code,
        ...items.flatMap(item => [
          item.name,
          item.size,
          item.sugar,
          item.ice,
          ...(Array.isArray(item.toppings) ? item.toppings : [])
        ])
      ].filter(Boolean).join(' ').toLocaleLowerCase();
      return searchable.includes(query);
    });
    filteredRows.sort((a, b) => {
      const aTime = new Date(a.created_at).getTime() || 0;
      const bTime = new Date(b.created_at).getTime() || 0;
      return sort.value === 'oldest' ? aTime - bTime : bTime - aTime;
    });
    resultCount.textContent = `${filteredRows.length.toLocaleString()} ${filteredRows.length === 1 ? 'order' : 'orders'} shown`;
    if (!filteredRows.length) {
      list.innerHTML = rows.length
        ? `<div class="customer-orders-empty"><span aria-hidden="true">⌕</span><h3>No matching orders</h3><p>Try a different filter or search term.</p></div>`
        : `<div class="customer-orders-empty"><span aria-hidden="true">▤</span><h3>No orders yet</h3><p>Your orders will appear here after you place one.</p><button type="button" class="customer-orders-browse" id="browseMenuFromOrders">Browse Menu <span aria-hidden="true">→</span></button></div>`;
      const browseButton = list.querySelector('#browseMenuFromOrders');
      if (browseButton) browseButton.onclick = () => setCustomerNav('Menu');
      return;
    }

    list.innerHTML = filteredRows.map(order => {
      const items = orderItems(order);
      const status = String(order.order_status || '').toLowerCase();
      const group = customerOrderGroup(order);
      const paymentStatus = String(order.payment_status || '').toLowerCase();
      const fulfillment = String(order.fulfillment || '').toLowerCase();
      const date = customerOrderDate(order.created_at);
      const total = customerOrderAmount(order.total);
      const statusClass = group === 'cancelled' ? 'is-cancelled' : group === 'completed' ? 'is-completed' : group === 'active' ? 'is-active' : 'is-other';
      const paymentClass = paymentStatus === 'paid' ? 'is-paid' : paymentStatus === 'failed' ? 'is-failed' : 'is-pending';
      const canTrack = fulfillment === 'delivery' && group === 'active';
      const canViewReceipt = paymentStatus === 'paid';
      const itemMarkup = items?.length ? items.map(item => {
        const toppings = Array.isArray(item.toppings) ? item.toppings : typeof item.toppings === 'string' && item.toppings ? [item.toppings] : [];
        const options = [item.size, item.sugar, item.ice, ...toppings].filter(Boolean).join(' · ');
        return `<li><strong>${esc(item.name || 'Item')}</strong><span>×${esc(String(item.quantity ?? 1))}${options ? `<small>${esc(options)}</small>` : ''}</span></li>`;
      }).join('') : '<li class="customer-order-item-unavailable">Item details unavailable</li>';
      const fulfillmentLabel = fulfillment === 'delivery' ? 'Delivery' : fulfillment === 'pickup' ? 'Pickup' : 'Not recorded';
      const detailButtonLabel = group === 'completed' || group === 'cancelled' ? 'View Order' : 'Order Details';
      const orderCode = order.order_code || `#${order.id}`;
      const addressMarkup = fulfillment === 'delivery' && order.delivery_address
        ? `<small class="customer-order-address">${esc(order.delivery_address)}</small>`
        : '';
      return `<article class="customer-order-card" data-order-card="${esc(String(order.id))}" tabindex="0" role="group" aria-label="Order ${esc(orderCode)}. Open details.">
        <header class="customer-order-card-header">
          <div><strong>${esc(orderCode)}</strong><span>${esc(date.date)}${date.time ? ` · ${esc(date.time)}` : ''}</span></div>
          <span class="customer-order-status-badge ${statusClass}">${esc(order.order_status ? orderStatusLabel(status) : 'Status unavailable')}</span>
        </header>
        <div class="customer-order-card-body">
          <div class="customer-order-card-items"><span class="customer-order-field-label">Items</span><ul>${itemMarkup}</ul></div>
          <div class="customer-order-card-meta">
            <div><span class="customer-order-field-label">Customer</span><strong>${esc(order.customer_name || 'Name not recorded')}</strong>${order.customer_phone ? `<small>${esc(order.customer_phone)}</small>` : ''}</div>
            <div><span class="customer-order-field-label">Fulfillment</span><strong>${esc(fulfillmentLabel)}</strong>${addressMarkup}</div>
            <div><span class="customer-order-field-label">Payment</span><strong>${esc(order.payment_method ? String(order.payment_method).replaceAll('_', ' ').toUpperCase() : 'Not recorded')}</strong><span class="customer-order-payment-badge ${paymentClass}">${esc(order.payment_status ? orderStatusLabel(paymentStatus) : 'Status unavailable')}</span></div>
          </div>
          <div class="customer-order-card-total"><span class="customer-order-field-label">Order total</span><strong>${total !== null ? money(total) : 'Unavailable'}</strong></div>
        </div>
        <footer class="customer-order-card-actions">
          <button type="button" class="customer-order-action customer-order-details-btn" data-order-action="details" data-id="${esc(String(order.id))}">${detailButtonLabel}</button>
          ${canTrack ? `<button type="button" class="customer-order-action is-primary" data-order-action="track" data-id="${esc(String(order.id))}">Track Order</button>` : ''}
          ${canViewReceipt ? `<button type="button" class="customer-order-action" data-order-action="receipt" data-id="${esc(String(order.id))}">View Receipt</button>` : ''}
        </footer>
      </article>`;
    }).join('');

    list.querySelectorAll('.customer-order-card').forEach(card => {
      const order = rows.find(item => String(item.id) === card.dataset.orderCard);
      if (!order) return;
      const detailsButton = card.querySelector('[data-order-action="details"]');
      card.onclick = event => {
        if (event.target.closest('button, a, select, input')) return;
        openDetails(order, detailsButton);
      };
      card.onkeydown = event => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target === card) {
          event.preventDefault();
          openDetails(order, detailsButton);
        }
      };
      detailsButton.onclick = () => openDetails(order, detailsButton);
      const trackButton = card.querySelector('[data-order-action="track"]');
      if (trackButton) trackButton.onclick = () => renderOrderStatus(root, 'online', order);
      const receiptButton = card.querySelector('[data-order-action="receipt"]');
      if (receiptButton) receiptButton.onclick = () => renderReceipt(root, 'online', order);
    });
  };

  root.querySelectorAll('.customer-orders-filter').forEach(button => {
    button.onclick = () => {
      filter = button.dataset.filter;
      root.querySelectorAll('.customer-orders-filter').forEach(option => {
        const selected = option === button;
        option.classList.toggle('is-active', selected);
        option.setAttribute('aria-pressed', String(selected));
      });
      renderRows();
    };
  });
  search.oninput = renderRows;
  sort.onchange = renderRows;
  renderRows();
}

function cashierQueueStatus(order) {
  return String(order?.order_status || 'placed').toLowerCase();
}

function cashierQueuePaymentStatus(order) {
  return String(order?.payment_status || 'pending').toLowerCase();
}

function cashierQueueIsActive(order) {
  return !['delivered', 'completed', 'cancelled'].includes(cashierQueueStatus(order));
}

function cashierQueueStatusClass(status) {
  if (status === 'cancelled') return 'is-cancelled';
  if (['delivered', 'completed'].includes(status)) return 'is-completed';
  if (status === 'out_for_delivery') return 'is-out';
  if (status === 'ready') return 'is-ready';
  if (status === 'preparing') return 'is-preparing';
  if (status === 'confirmed') return 'is-confirmed';
  return 'is-pending';
}

function cashierQueuePaymentClass(status) {
  if (status === 'paid') return 'is-paid';
  if (status === 'failed') return 'is-failed';
  if (status === 'for_verification') return 'is-verification';
  return 'is-pending';
}

function cashierQueueStatusText(status) {
  return ['placed', 'pending', 'pending_confirmation'].includes(status)
    ? 'Pending Confirmation'
    : orderStatusLabel(status);
}

function cashierQueueNextAction(order) {
  const status = cashierQueueStatus(order);
  const paymentStatus = cashierQueuePaymentStatus(order);
  const method = String(order.payment_method || '').toLowerCase();
  const isCod = ['cash', 'cod'].includes(method);
  const isPaid = paymentStatus === 'paid';
  const fulfillment = String(order.fulfillment || 'pickup').toLowerCase();
  const terminal = ['delivered', 'completed', 'cancelled'].includes(status);
  let nextStatus = null;
  let nextLabel = '';

  if (['placed', 'pending', 'pending_confirmation'].includes(status)) {
    nextStatus = 'confirmed';
    nextLabel = 'Confirm order';
  } else if (status === 'confirmed') {
    nextStatus = 'preparing';
    nextLabel = 'Start preparing';
  } else if (status === 'preparing') {
    nextStatus = 'ready';
    nextLabel = 'Mark ready';
  } else if (status === 'ready' && fulfillment === 'pickup') {
    nextStatus = 'delivered';
    nextLabel = 'Complete pickup';
  } else if (status === 'ready' && fulfillment === 'delivery' && order.rider_id) {
    nextStatus = 'out_for_delivery';
    nextLabel = 'Mark out for delivery';
  } else if (status === 'out_for_delivery' && fulfillment === 'delivery' && order.rider_id) {
    nextStatus = 'delivered';
    nextLabel = 'Complete delivery';
  }

  if (terminal || (!isCod && !isPaid) || (nextStatus === 'delivered' && isCod && !isPaid)) {
    nextStatus = null;
  }

  let paymentAction = null;
  if (!terminal && !isPaid) {
    if (isCod && fulfillment === 'pickup') {
      paymentAction = { label: 'Mark cash paid', kind: 'payment' };
    } else if (!isCod && paymentStatus === 'for_verification') {
      paymentAction = { label: 'Verify payment', kind: 'payment' };
    }
  }

  let note = '';
  if (!terminal && !isCod && !isPaid) {
    note = paymentStatus === 'for_verification'
      ? 'Verify the submitted payment before advancing this order.'
      : 'Online payment must be verified before order progress can continue.';
  } else if (!terminal && status === 'ready' && fulfillment === 'delivery' && !order.rider_id) {
    note = 'Awaiting delivery dispatch assignment.';
  } else if (!terminal && status === 'out_for_delivery' && isCod && !isPaid) {
    note = 'COD payment is verified by the assigned rider after collection.';
  }

  return {
    statusAction: nextStatus ? { label: nextLabel, target: nextStatus, kind: 'status' } : null,
    paymentAction,
    canCancel: !terminal,
    note
  };
}

function cashierQueueTimelineMarkup(order) {
  const status = cashierQueueStatus(order);
  const fulfillment = String(order.fulfillment || 'pickup').toLowerCase();
  const isDelivery = fulfillment === 'delivery';
  const date = customerOrderDate(order.created_at);
  if (['cancelled', 'rejected'].includes(status)) {
    return `<p class="cashier-queue-timeline-closed">${esc(status === 'rejected' ? 'Order rejected' : 'Order cancelled')}${date.date !== 'Date unavailable' ? ` · Placed ${esc(date.date)}${date.time ? ` at ${esc(date.time)}` : ''}` : ''}</p>`;
  }

  const steps = isDelivery
    ? ['Pending confirmation', 'Confirmed', 'Preparing', 'Ready', 'Out for delivery', 'Delivered']
    : ['Pending confirmation', 'Confirmed', 'Preparing', 'Ready for pickup', 'Completed'];
  const indexes = {
    placed: 0,
    pending: 0,
    pending_confirmation: 0,
    confirmed: 1,
    preparing: 2,
    ready: 3,
    out_for_delivery: isDelivery ? 4 : -1,
    delivered: steps.length - 1,
    completed: isDelivery ? -1 : steps.length - 1
  };
  const currentIndex = indexes[status];
  if (!Number.isInteger(currentIndex) || currentIndex < 0) {
    return `<p class="cashier-queue-timeline-unavailable">Progress details are unavailable for ${esc(orderStatusLabel(status))}.</p>`;
  }

  return `<ol class="cashier-queue-timeline">${steps.map((label, index) => {
    const state = index < currentIndex ? 'is-done' : index === currentIndex ? 'is-current' : 'is-upcoming';
    const timestamp = index === 0 && date.date !== 'Date unavailable'
      ? `<small>Placed ${esc(date.date)}${date.time ? ` · ${esc(date.time)}` : ''}</small>`
      : '';
    return `<li class="${state}"><span class="cashier-queue-timeline-marker" aria-hidden="true">${state === 'is-done' ? '✓' : ''}</span><div><strong>${esc(label)}</strong>${timestamp}</div></li>`;
  }).join('')}</ol>`;
}

function cashierQueueLoadingMarkup() {
  return '<section class="cashier-queue-page"><div class="cashier-queue-state" role="status"><span class="cashier-queue-spinner" aria-hidden="true"></span><strong>Loading active orders...</strong><small>Fetching the latest queue from ICHIGO.</small></div></section>';
}

function cashierQueueLoadErrorMarkup(message) {
  return `<section class="cashier-queue-page"><div class="cashier-queue-state is-error" role="alert"><strong>Active orders could not be loaded</strong><small>${esc(message || 'Please try again.')}</small><button type="button" class="cashier-queue-button is-primary" data-cashier-retry>Try again</button></div></section>`;
}

function renderCashierActiveQueue(root, orderRows) {
  let rows = Array.isArray(orderRows) ? [...orderRows] : [];
  const state = {
    search: '',
    status: 'all',
    payment: 'all',
    page: 1,
    pageSize: 8,
    refreshing: false,
    busyOrderIds: new Set(),
    error: '',
    notice: '',
    lastUpdated: new Date()
  };

  const activeRows = () => rows
    .filter(cashierQueueIsActive)
    .sort((a, b) => (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0));
  const statusMatches = (order, filter) => {
    const status = cashierQueueStatus(order);
    if (filter === 'all') return true;
    if (filter === 'pending_confirmation') return ['placed', 'pending', 'pending_confirmation'].includes(status);
    if (filter === 'ready_pickup') return status === 'ready' && String(order.fulfillment || 'pickup').toLowerCase() === 'pickup';
    if (filter === 'other') return !['placed', 'pending', 'pending_confirmation', 'confirmed', 'preparing', 'ready', 'out_for_delivery'].includes(status);
    return status === filter;
  };
  const paymentMatches = (order, filter) => {
    const status = cashierQueuePaymentStatus(order);
    if (filter === 'all') return true;
    if (filter === 'unpaid') return status !== 'paid';
    return status === filter;
  };
  const formatDate = value => {
    const date = customerOrderDate(value);
    return `${date.date}${date.time ? ` · ${date.time}` : ''}`;
  };
  const formatMethod = value => {
    const method = String(value || 'Not recorded').toLowerCase();
    const labels = { cod: 'Cash on delivery', cash: 'Cash', gcash: 'GCash', maya: 'Maya', qrph: 'QR Ph', online_banking: 'Online banking' };
    return labels[method] || method.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
  };
  const itemSummary = order => {
    const items = reportItems(order);
    if (!items?.length) return { count: 0, summary: 'Item details unavailable' };
    const first = items[0];
    const count = items.reduce((total, item) => total + Math.max(1, Number(item.quantity) || 1), 0);
    const summary = `${first.name || 'Item'} ×${Number(first.quantity) || 1}${items.length > 1 ? ` · +${items.length - 1} more item${items.length === 2 ? '' : 's'}` : ''}`;
    return { count, summary };
  };
  const paymentActionLabel = action => action?.label || '';
  const currentActionState = order => cashierQueueNextAction(order);
  const actionButton = (order, action, extraClass = '') => {
    if (!action) return '';
    const busy = state.busyOrderIds.has(String(order.id));
    return `<button type="button" class="cashier-queue-button${extraClass ? ` ${extraClass}` : ''}" data-cashier-action="${esc(action.kind)}" data-order-id="${esc(String(order.id))}"${action.target ? ` data-target-status="${esc(action.target)}"` : ''}${busy || state.refreshing ? ' disabled' : ''}>${busy ? 'Saving...' : esc(action.label)}</button>`;
  };
  const orderMoney = value => {
    const amount = customerOrderAmount(value);
    return amount === null ? 'Unavailable' : money(amount);
  };
  const updateSummarySelection = () => {
    root.querySelectorAll('[data-cashier-summary-filter]').forEach(button => {
      const filter = button.dataset.cashierSummaryFilter;
      const selected = filter === 'active'
        ? state.status === 'all' && state.payment === 'all'
        : filter === 'unpaid'
          ? state.payment === 'unpaid'
          : state.status === filter && state.payment === 'all';
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  };

  const renderRows = () => {
    const search = state.search.trim().toLowerCase();
    const filteredRows = activeRows().filter(order => {
      const searchable = [order.order_code, order.id, order.customer_name, order.customer_phone].join(' ').toLowerCase();
      return (!search || searchable.includes(search)) &&
        statusMatches(order, state.status) &&
        paymentMatches(order, state.payment);
    });
    const pageCount = Math.max(1, Math.ceil(filteredRows.length / state.pageSize));
    state.page = Math.min(state.page, pageCount);
    const start = (state.page - 1) * state.pageSize;
    const pageRows = filteredRows.slice(start, start + state.pageSize);
    const body = root.querySelector('[data-cashier-table-body]');
    if (!body) return;

    body.innerHTML = pageRows.length ? pageRows.map(order => {
      const status = cashierQueueStatus(order);
      const paymentStatus = cashierQueuePaymentStatus(order);
      const actionState = currentActionState(order);
      const item = itemSummary(order);
      const fulfillment = String(order.fulfillment || 'pickup').toLowerCase();
      const total = orderMoney(order.total);
      const statusText = cashierQueueStatusText(status);
      const paymentAction = actionState.paymentAction;
      const statusAction = actionState.statusAction;
      return `<tr>
        <td data-label="Order / Time"><button type="button" class="cashier-queue-order-code" data-cashier-details="${esc(String(order.id))}">${esc(order.order_code || `#${order.id}`)}</button><small>${esc(formatDate(order.created_at))}</small></td>
        <td data-label="Customer"><strong class="cashier-queue-customer">${esc(order.customer_name || 'Customer not recorded')}</strong>${order.customer_phone ? `<small>${esc(order.customer_phone)}</small>` : ''}</td>
        <td data-label="Items"><span class="cashier-queue-item-count">${item.count} item${item.count === 1 ? '' : 's'}</span><small class="cashier-queue-item-summary">${esc(item.summary)}</small></td>
        <td data-label="Fulfillment"><span class="cashier-queue-fulfillment">${esc(fulfillment === 'delivery' ? 'Delivery' : 'Pickup')}</span>${fulfillment === 'delivery' ? `<small class="cashier-queue-address">${esc(order.delivery_address || 'Address not recorded')}</small>` : ''}</td>
        <td data-label="Total / Payment"><strong class="cashier-queue-total">${total}</strong><small>${esc(formatMethod(order.payment_method))}</small><span class="cashier-queue-payment-badge ${cashierQueuePaymentClass(paymentStatus)}">${esc(orderStatusLabel(paymentStatus))}</span></td>
        <td data-label="Status / Actions"><span class="cashier-queue-status-badge ${cashierQueueStatusClass(status)}">${esc(statusText)}</span><div class="cashier-queue-row-actions">
          ${actionButton(order, statusAction, 'is-row-primary')}
          ${actionButton(order, paymentAction)}
          <button type="button" class="cashier-queue-button is-quiet" data-cashier-details="${esc(String(order.id))}">View details</button>
        </div>${actionState.note ? `<small class="cashier-queue-action-note">${esc(actionState.note)}</small>` : ''}</td>
      </tr>`;
    }).join('') : '<tr><td class="cashier-queue-empty" colspan="6"><strong>No active orders match these filters.</strong><span>Try changing the search or filters.</span></td></tr>';

    root.querySelector('[data-cashier-result-count]').textContent = `${filteredRows.length.toLocaleString()} matching active order${filteredRows.length === 1 ? '' : 's'}`;
    root.querySelector('[data-cashier-page-summary]').textContent = filteredRows.length
      ? `Showing ${start + 1}-${Math.min(start + state.pageSize, filteredRows.length)} of ${filteredRows.length.toLocaleString()}`
      : 'No orders to show';
    const pagination = root.querySelector('[data-cashier-pagination]');
    pagination.innerHTML = `<button type="button" class="cashier-queue-page-btn" data-page="${Math.max(1, state.page - 1)}" aria-label="Previous page" ${state.page === 1 ? 'disabled' : ''}>Previous</button><span>Page ${state.page} of ${pageCount}</span><button type="button" class="cashier-queue-page-btn" data-page="${Math.min(pageCount, state.page + 1)}" aria-label="Next page" ${state.page === pageCount ? 'disabled' : ''}>Next</button>`;
    pagination.querySelectorAll('[data-page]:not(:disabled)').forEach(button => button.onclick = () => {
      state.page = Number(button.dataset.page);
      renderRows();
    });
    body.querySelectorAll('[data-cashier-details]').forEach(button => button.onclick = () => {
      const order = rows.find(row => String(row.id) === String(button.dataset.cashierDetails));
      if (order) openDetails(order, button);
    });
    body.querySelectorAll('[data-cashier-action]').forEach(button => button.onclick = () => {
      const order = rows.find(row => String(row.id) === String(button.dataset.orderId));
      if (order) runAction(order, button.dataset.cashierAction, button.dataset.targetStatus);
    });
    updateSummarySelection();
    const feedback = root.querySelector('[data-cashier-feedback]');
    feedback.textContent = state.error || state.notice;
    feedback.classList.toggle('is-error', Boolean(state.error));
    feedback.hidden = !state.error && !state.notice;
  };

  const bindModal = (order, trigger) => {
    const backdrop = root.querySelector('.cashier-queue-modal-backdrop');
    const dialog = backdrop.querySelector('.cashier-queue-modal');
    const closeButton = backdrop.querySelector('[data-cashier-modal-close]');
    const previousOverflow = document.body.style.overflow;
    const focusable = () => [...dialog.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')];
    const close = () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      backdrop.remove();
      trigger?.focus();
    };
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      } else if (event.key === 'Tab') {
        const nodes = focusable();
        if (!nodes.length) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    closeButton.onclick = close;
    backdrop.onclick = event => { if (event.target === backdrop) close(); };
    document.addEventListener('keydown', onKeyDown);
    document.body.style.overflow = 'hidden';
    closeButton.focus();
    backdrop.querySelectorAll('[data-cashier-action]').forEach(button => button.onclick = () => {
      const kind = button.dataset.cashierAction;
      const target = button.dataset.targetStatus || '';
      close();
      runAction(order, kind, target);
    });
  };

  function openDetails(order, trigger) {
    const items = reportItems(order) || [];
    const fulfillment = String(order.fulfillment || 'pickup').toLowerCase();
    const total = customerOrderAmount(order.total);
    const subtotal = customerOrderAmount(order.subtotal);
    const storedFee = customerOrderAmount(order.delivery_fee ?? order.deliveryFee);
    const deliveryFee = storedFee !== null
      ? storedFee
      : fulfillment === 'delivery' && total !== null && subtotal !== null && total >= subtotal
        ? Number((total - subtotal).toFixed(2))
        : null;
    const status = cashierQueueStatus(order);
    const paymentStatus = cashierQueuePaymentStatus(order);
    const actionState = currentActionState(order);
    const itemsMarkup = items.length ? items.map(item => {
      const quantity = Math.max(1, Number(item.quantity) || 1);
      const unit = customerOrderAmount(item.unit_price ?? item.unitPrice);
      const toppings = Array.isArray(item.toppings)
        ? item.toppings.map(topping => typeof topping === 'string' ? topping : topping?.name).filter(Boolean)
        : null;
      const customization = [
        item.size ? `Size: ${esc(item.size)}` : 'Size not recorded',
        item.sugar ? `Sugar: ${esc(item.sugar)}` : 'Sugar not recorded',
        item.ice ? `Ice: ${esc(item.ice)}` : 'Ice not recorded',
        toppings === null ? 'Toppings not recorded' : toppings.length ? `Toppings: ${esc(toppings.join(', '))}` : 'No toppings'
      ].join(' · ');
      return `<li><div><strong>${esc(item.name || 'Product not recorded')} <span>×${quantity}</span></strong><small>${customization}</small></div><strong>${unit !== null ? money(unit * quantity) : 'Unavailable'}</strong></li>`;
    }).join('') : '<li class="is-empty">Item details are unavailable.</li>';
    const cancelAction = actionState.canCancel ? `<button type="button" class="cashier-queue-button is-danger" data-cashier-action="status" data-target-status="cancelled">Cancel order</button>` : '';

    root.insertAdjacentHTML('beforeend', `<div class="cashier-queue-modal-backdrop" role="presentation">
      <section class="cashier-queue-modal" role="dialog" aria-modal="true" aria-labelledby="cashierQueueModalTitle" tabindex="-1">
        <header class="cashier-queue-modal-header"><div><span class="cashier-queue-eyebrow">ORDER DETAILS</span><h2 id="cashierQueueModalTitle">${esc(order.order_code || `#${order.id}`)}</h2></div><button type="button" class="cashier-queue-modal-close" data-cashier-modal-close aria-label="Close order details">×</button></header>
        <div class="cashier-queue-modal-content">
          <div class="cashier-queue-modal-facts">
            <p><span>Customer</span><strong>${esc(order.customer_name || 'Not recorded')}</strong></p>
            <p><span>Phone</span><strong>${esc(order.customer_phone || 'Not recorded')}</strong></p>
            <p><span>Order placed</span><strong>${esc(formatDate(order.created_at))}</strong></p>
            <p><span>Fulfillment</span><strong>${esc(fulfillment === 'delivery' ? 'Delivery' : 'Pickup')}</strong></p>
            ${fulfillment === 'delivery' ? `<p class="is-wide"><span>Delivery address</span><strong>${esc(order.delivery_address || 'Address not recorded')}</strong></p>` : ''}
            <p><span>Payment method</span><strong>${esc(formatMethod(order.payment_method))}</strong></p>
            <p><span>Payment status</span><strong><span class="cashier-queue-payment-badge ${cashierQueuePaymentClass(paymentStatus)}">${esc(orderStatusLabel(paymentStatus))}</span></strong></p>
            <p><span>Order status</span><strong><span class="cashier-queue-status-badge ${cashierQueueStatusClass(status)}">${esc(cashierQueueStatusText(status))}</span></strong></p>
          </div>
          <section class="cashier-queue-modal-items"><h3>Ordered products</h3><ul>${itemsMarkup}</ul></section>
          <div class="cashier-queue-modal-totals">
            <p><span>Subtotal</span><strong>${subtotal !== null ? money(subtotal) : 'Unavailable'}</strong></p>
            <p><span>Delivery fee</span><strong>${fulfillment !== 'delivery' ? 'Not applicable' : deliveryFee !== null ? money(deliveryFee) : 'Unavailable'}</strong></p>
            <p class="is-total"><span>Total amount</span><strong>${total !== null ? money(total) : 'Unavailable'}</strong></p>
          </div>
          <section class="cashier-queue-modal-timeline"><h3>Order timeline</h3>${cashierQueueTimelineMarkup(order)}</section>
          ${actionState.note ? `<p class="cashier-queue-modal-note">${esc(actionState.note)}</p>` : ''}
        </div>
        <footer class="cashier-queue-modal-actions">${actionButton(order, actionState.statusAction)}${actionButton(order, paymentActionLabel(actionState.paymentAction) ? { ...actionState.paymentAction, kind: 'payment' } : null)}${cancelAction}<button type="button" class="cashier-queue-button is-quiet" data-cashier-modal-close>Close</button></footer>
      </section>
    </div>`);
    bindModal(order, trigger);
  }

  async function fetchLatestRows() {
    const latestRows = await api('/orders');
    if (!Array.isArray(latestRows)) throw new Error('The orders API returned an invalid response.');
    rows = latestRows;
    state.lastUpdated = new Date();
  }

  async function refreshQueue({ quiet = false, focusRefresh = false } = {}) {
    if (state.refreshing) return;
    state.refreshing = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      await fetchLatestRows();
    } catch (error) {
      state.error = `Could not refresh the active queue. ${error.message || 'Please try again.'}`;
      if (!quiet) console.error('Cashier Active Queue refresh failed:', error);
    } finally {
      state.refreshing = false;
      render();
      if (focusRefresh) root.querySelector('[data-cashier-refresh]')?.focus();
    }
  }

  async function runAction(order, kind, targetStatus = '') {
    const id = String(order.id);
    if (state.refreshing || state.busyOrderIds.has(id)) return;
    const isPayment = kind === 'payment';
    const isCancel = kind === 'status' && targetStatus === 'cancelled';
    const isCod = ['cod', 'cash'].includes(String(order.payment_method || '').toLowerCase());
    const confirmMessage = isCancel
      ? `Cancel order ${order.order_code || `#${order.id}`}? This cannot be undone.`
      : isPayment
        ? isCod
          ? `Confirm that cash for ${order.order_code || `#${order.id}`} has actually been received?`
          : `Confirm that payment for ${order.order_code || `#${order.id}`} has been verified?`
        : `Update ${order.order_code || `#${order.id}`} to ${orderStatusLabel(targetStatus)}?`;
    if (!window.confirm(confirmMessage)) return;

    state.busyOrderIds.add(id);
    state.refreshing = true;
    state.error = '';
    state.notice = '';
    render();
    try {
      if (isPayment) {
        await post('/orders/' + encodeURIComponent(id) + '/payment', { payment_status: 'paid' }, 'PATCH');
      } else {
        await post('/orders/' + encodeURIComponent(id) + '/status', { status: targetStatus }, 'PATCH');
      }
      await fetchLatestRows();
      state.notice = isPayment ? 'Payment status saved.' : isCancel ? 'Order cancelled.' : 'Order status saved.';
    } catch (error) {
      state.error = error.message || 'The order update could not be saved.';
      console.error('Cashier Active Queue action failed:', error);
    } finally {
      state.busyOrderIds.delete(id);
      state.refreshing = false;
      render();
      root.querySelector('#cashierQueueHeading')?.focus();
    }
  }

  const render = () => {
    const active = activeRows();
    const countPending = active.filter(order => ['placed', 'pending', 'pending_confirmation'].includes(cashierQueueStatus(order))).length;
    const countPreparing = active.filter(order => cashierQueueStatus(order) === 'preparing').length;
    const countReadyPickup = active.filter(order => cashierQueueStatus(order) === 'ready' && String(order.fulfillment || 'pickup').toLowerCase() === 'pickup').length;
    const countOut = active.filter(order => cashierQueueStatus(order) === 'out_for_delivery').length;
    const countUnpaid = active.filter(order => cashierQueuePaymentStatus(order) !== 'paid').length;
    const updatedTime = state.lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    root.innerHTML = `<section class="cashier-queue-page">
      <header class="cashier-queue-hero"><div><span class="cashier-queue-eyebrow">ICHIGO · CASHIER / POS</span><h1>Active Queue</h1><p>Confirm, prepare, and hand off today's orders.</p></div><div class="cashier-queue-hero-actions"><button type="button" class="cashier-queue-button is-quiet" data-cashier-refresh ${state.refreshing ? 'disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9a7 7 0 0 1 11.6-2L20 12M4 12l2.9 5a7 7 0 0 0 11.6-2"/></svg>${state.refreshing ? 'Refreshing...' : 'Refresh'}</button><button type="button" class="cashier-queue-button is-primary" data-cashier-pos>+ New walk-in order</button></div></header>
      <section class="cashier-queue-summary" aria-label="Active queue summary">
        <button type="button" class="cashier-queue-summary-card" data-cashier-summary-filter="active"><span>Total active orders</span><strong>${active.length.toLocaleString()}</strong><small>Awaiting completion</small></button>
        <button type="button" class="cashier-queue-summary-card is-amber" data-cashier-summary-filter="pending_confirmation"><span>Pending confirmation</span><strong>${countPending.toLocaleString()}</strong><small>Needs order confirmation</small></button>
        <button type="button" class="cashier-queue-summary-card is-orange" data-cashier-summary-filter="preparing"><span>Preparing</span><strong>${countPreparing.toLocaleString()}</strong><small>Being crafted</small></button>
        <button type="button" class="cashier-queue-summary-card is-teal" data-cashier-summary-filter="ready_pickup"><span>Ready for pickup</span><strong>${countReadyPickup.toLocaleString()}</strong><small>Pickup orders ready</small></button>
        <button type="button" class="cashier-queue-summary-card is-blue" data-cashier-summary-filter="out_for_delivery"><span>Out for delivery</span><strong>${countOut.toLocaleString()}</strong><small>Currently on the way</small></button>
        <button type="button" class="cashier-queue-summary-card is-amber" data-cashier-summary-filter="unpaid"><span>Unpaid / payment pending</span><strong>${countUnpaid.toLocaleString()}</strong><small>Not yet recorded as paid</small></button>
      </section>
      <section class="cashier-queue-panel">
        <div class="cashier-queue-panel-heading"><div><h2 id="cashierQueueHeading" tabindex="-1">Active Queue</h2><p data-cashier-result-count></p></div><small>Updated ${esc(updatedTime)}</small></div>
        <div class="cashier-queue-controls">
          <label class="cashier-queue-search"><span aria-hidden="true">⌕</span><input type="search" data-cashier-search placeholder="Search order ID or customer..." value="${esc(state.search)}" aria-label="Search order ID or customer"></label>
          <label><span>Status</span><select data-cashier-status-filter aria-label="Filter by order status">
            <option value="all">All active statuses</option>
            <option value="pending_confirmation">Pending confirmation</option>
            <option value="confirmed">Confirmed</option>
            <option value="preparing">Preparing</option>
            <option value="ready_pickup">Ready for pickup</option>
            <option value="ready">Ready for dispatch</option>
            <option value="out_for_delivery">Out for delivery</option>
            <option value="other">Other active</option>
          </select></label>
          <label><span>Payment</span><select data-cashier-payment-filter aria-label="Filter by payment status">
            <option value="all">All payment statuses</option>
            <option value="unpaid">Unpaid / pending</option>
            <option value="pending">Pending</option>
            <option value="for_verification">For verification</option>
            <option value="paid">Paid</option>
            <option value="failed">Failed</option>
          </select></label>
        </div>
        <p class="cashier-queue-feedback" data-cashier-feedback role="status" aria-live="polite" hidden></p>
        <div class="cashier-queue-table-wrap"><table class="cashier-queue-table">
          <thead><tr><th>Order / Time</th><th>Customer</th><th>Items</th><th>Fulfillment</th><th>Total / Payment</th><th>Status / Actions</th></tr></thead>
          <tbody data-cashier-table-body></tbody>
        </table></div>
        <footer class="cashier-queue-footer"><span data-cashier-page-summary></span><nav data-cashier-pagination aria-label="Active order pages"></nav></footer>
      </section>
    </section>`;

    const search = root.querySelector('[data-cashier-search]');
    const statusFilter = root.querySelector('[data-cashier-status-filter]');
    const paymentFilter = root.querySelector('[data-cashier-payment-filter]');
    search.oninput = () => { state.search = search.value; state.page = 1; renderRows(); };
    statusFilter.value = state.status;
    statusFilter.onchange = () => { state.status = statusFilter.value; state.page = 1; renderRows(); };
    paymentFilter.value = state.payment;
    paymentFilter.onchange = () => { state.payment = paymentFilter.value; state.page = 1; renderRows(); };
    root.querySelector('[data-cashier-refresh]').onclick = () => refreshQueue({ focusRefresh: true });
    root.querySelector('[data-cashier-pos]').onclick = () => renderPage('POS');
    root.querySelectorAll('[data-cashier-summary-filter]').forEach(button => button.onclick = () => {
      const filter = button.dataset.cashierSummaryFilter;
      if (filter === 'active') {
        state.status = 'all';
        state.payment = 'all';
      } else if (filter === 'unpaid') {
        state.status = 'all';
        state.payment = 'unpaid';
      } else {
        state.status = filter;
        state.payment = 'all';
      }
      state.page = 1;
      statusFilter.value = state.status;
      paymentFilter.value = state.payment;
      renderRows();
    });
    renderRows();
  };

  root.innerHTML = '';
  render();
  if (cashierQueueRefreshTimer !== null) window.clearInterval(cashierQueueRefreshTimer);
  cashierQueueRefreshTimer = window.setInterval(() => {
    if (!root.querySelector('.cashier-queue-page')) {
      window.clearInterval(cashierQueueRefreshTimer);
      cashierQueueRefreshTimer = null;
      return;
    }
    if (document.visibilityState !== 'visible' ||
        root.querySelector('.cashier-queue-modal-backdrop') ||
        root.querySelector('[data-cashier-search]') === document.activeElement ||
        root.querySelector('[data-cashier-status-filter]') === document.activeElement ||
        root.querySelector('[data-cashier-payment-filter]') === document.activeElement) return;
    refreshQueue({ quiet: true });
  }, 30000);
}

function cashierHistoryLoadingMarkup() {
  return '<section class="cashier-history-page"><div class="cashier-history-state" role="status"><span class="cashier-history-spinner" aria-hidden="true"></span><strong>Loading order history...</strong><small>Retrieving saved order records.</small></div></section>';
}

function cashierHistoryErrorMarkup(message) {
  return `<section class="cashier-history-page"><div class="cashier-history-state is-error" role="alert"><strong>Order history could not be loaded</strong><small>${esc(message || 'Please try again.')}</small><button type="button" class="cashier-history-button is-primary" data-history-retry>Try again</button></div></section>`;
}

function cashierHistoryUniqueRows(orderRows) {
  const seen = new Set();
  return (Array.isArray(orderRows) ? orderRows : []).filter(order => {
    const status = String(order?.order_status || '').toLowerCase();
    if (!['delivered', 'completed', 'cancelled'].includes(status)) return false;
    const key = order.id !== null && order.id !== undefined
      ? `id:${order.id}`
      : order.order_code
        ? `code:${String(order.order_code).toLowerCase()}`
        : null;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0));
}

function cashierHistoryItemDescription(item) {
  const toppings = Array.isArray(item?.toppings)
    ? item.toppings.map(topping => typeof topping === 'string' ? topping : topping?.name).filter(Boolean)
    : null;
  const details = [
    item?.size ? `Size ${item.size}` : 'Size not recorded',
    item?.sugar ? `Sugar ${item.sugar}` : 'Sugar not recorded',
    item?.ice ? `Ice ${item.ice}` : 'Ice not recorded',
    toppings === null ? 'Toppings not recorded' : toppings.length ? `Toppings ${toppings.join(', ')}` : 'No toppings'
  ];
  return details.join('; ');
}

function cashierHistoryItemsText(order) {
  const items = reportItems(order);
  if (!items?.length) return 'Item details unavailable';
  return items.map(item => {
    const product = item && typeof item === 'object' ? item : {};
    return `${product.name || 'Product not recorded'} ×${Number(product.quantity) || 1} (${cashierHistoryItemDescription(product)})`;
  }).join(' | ');
}

function renderCashierOrderHistory(root, orderRows) {
  const rows = cashierHistoryUniqueRows(orderRows);
  const paymentMethods = [...new Set(rows.map(order => String(order.payment_method || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const pageSize = 8;
  const state = {
    search: '',
    status: 'all',
    fulfillment: 'all',
    paymentMethod: 'all',
    paymentStatus: 'all',
    datePreset: 'all',
    dateFrom: '',
    dateTo: '',
    page: 1
  };

  const dateRange = () => {
    const now = new Date();
    const today = reportDateKey(now);
    if (state.datePreset === 'today') return { from: today, to: today };
    if (state.datePreset === 'yesterday') {
      const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
      const key = reportDateKey(yesterday);
      return { from: key, to: key };
    }
    if (state.datePreset === 'week') {
      const mondayOffset = (now.getDay() + 6) % 7;
      const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset);
      return { from: reportDateKey(monday), to: today };
    }
    if (state.datePreset === 'month') {
      return { from: reportDateKey(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
    }
    if (state.datePreset === 'custom') return { from: state.dateFrom, to: state.dateTo };
    return { from: '', to: '' };
  };
  const datePresetLabel = preset => ({
    all: 'All time',
    today: 'Today',
    yesterday: 'Yesterday',
    week: 'This week',
    month: 'This month',
    custom: 'Custom range'
  }[preset] || 'All time');
  const methodLabel = value => {
    const method = String(value || 'Not recorded');
    return method.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
  };
  const dateLabel = value => {
    const result = customerOrderDate(value);
    return `${result.date}${result.time ? ` · ${result.time}` : ''}`;
  };
  const orderTotal = order => customerOrderAmount(order.total);
  const formatMoney = value => {
    const amount = customerOrderAmount(value);
    return amount === null ? 'Unavailable' : money(amount);
  };
  const setFeedback = (message, isError = false) => {
    const feedback = root.querySelector('[data-history-feedback]');
    feedback.textContent = message;
    feedback.classList.toggle('is-error', isError);
    feedback.hidden = !message;
  };
  const selectedRows = () => {
    const query = state.search.trim().toLowerCase();
    const range = dateRange();
    const invalidRange = Boolean(range.from && range.to && range.from > range.to);
    const filtered = invalidRange ? [] : rows.filter(order => {
      const status = String(order.order_status || '').toLowerCase();
      const fulfillment = String(order.fulfillment || 'pickup').toLowerCase();
      const paymentMethod = String(order.payment_method || '').trim();
      const paymentStatus = String(order.payment_status || 'pending').toLowerCase();
      if (state.status !== 'all' && status !== state.status) return false;
      if (state.fulfillment !== 'all' && fulfillment !== state.fulfillment) return false;
      if (state.paymentMethod !== 'all' && paymentMethod !== state.paymentMethod) return false;
      if (state.paymentStatus !== 'all' && paymentStatus !== state.paymentStatus) return false;
      if (range.from || range.to) {
        const created = new Date(order.created_at);
        if (Number.isNaN(created.getTime())) return false;
        const key = reportDateKey(created);
        if (range.from && key < range.from) return false;
        if (range.to && key > range.to) return false;
      }
      if (query) {
        const items = reportItems(order) || [];
        const searchable = [
          order.order_code,
          order.id,
          order.customer_name,
          ...items.map(item => item?.name)
        ].join(' ').toLowerCase();
        if (!searchable.includes(query)) return false;
      }
      return true;
    });
    return { filtered, range, invalidRange };
  };

  root.innerHTML = `<section class="cashier-history-page">
    <header class="cashier-history-hero">
      <div><span class="cashier-history-eyebrow">ICHIGO · CASHIER / POS</span><h1>Order History</h1><p>Review completed and cancelled orders, receipts, and recorded revenue.</p></div>
      <button type="button" class="cashier-history-button is-primary" data-history-export><span aria-hidden="true">↓</span> Export CSV</button>
    </header>
    <section class="cashier-history-summary" aria-label="Order history summary">
      <article class="cashier-history-summary-card"><span>Completed Orders</span><strong data-history-completed>0</strong><small>Delivered or completed records</small><i aria-hidden="true">✓</i></article>
      <article class="cashier-history-summary-card is-green"><span>Delivered Orders</span><strong data-history-delivered>0</strong><small>Successfully fulfilled</small><i aria-hidden="true">↗</i></article>
      <article class="cashier-history-summary-card is-red"><span>Cancelled Orders</span><strong data-history-cancelled>0</strong><small>Voided or cancelled</small><i aria-hidden="true">×</i></article>
      <article class="cashier-history-summary-card is-gold"><span>Total History Revenue</span><strong data-history-revenue>${money(0)}</strong><small>Paid, non-cancelled orders only</small><i aria-hidden="true">₱</i></article>
    </section>
    <section class="cashier-history-panel">
      <div class="cashier-history-panel-heading"><div><h2>Order records</h2><p data-history-result-count></p></div><span data-history-range-summary></span></div>
      <div class="cashier-history-date-filter">
        <div class="cashier-history-date-presets" role="group" aria-label="Filter by order creation date">
          ${[['all', 'All time'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom range']].map(([value, label]) => `<button type="button" class="cashier-history-filter-chip" data-date-preset="${value}" aria-pressed="${value === 'all'}">${label}</button>`).join('')}
        </div>
        <div class="cashier-history-custom-dates" data-history-custom-dates hidden>
          <label><span>From</span><input type="date" data-history-date-from aria-label="Custom date range start"></label>
          <label><span>To</span><input type="date" data-history-date-to aria-label="Custom date range end"></label>
        </div>
      </div>
      <div class="cashier-history-toolbar">
        <label class="cashier-history-search"><span aria-hidden="true">⌕</span><input type="search" data-history-search placeholder="Search order ID, customer, or product..." aria-label="Search order history"></label>
        <label><span>Payment method</span><select data-history-payment-method aria-label="Filter by payment method"><option value="all">All methods</option>${paymentMethods.map(method => `<option value="${esc(method)}">${esc(methodLabel(method))}</option>`).join('')}</select></label>
        <label><span>Payment status</span><select data-history-payment-status aria-label="Filter by payment status"><option value="all">All payment statuses</option><option value="paid">Paid</option><option value="pending">Pending</option><option value="for_verification">For verification</option><option value="failed">Failed</option></select></label>
      </div>
      <div class="cashier-history-filter-groups">
        <div class="cashier-history-filter-row"><span>Status</span><div role="group" aria-label="Filter by order status">
          ${[['all', 'All'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']].map(([value, label]) => `<button type="button" class="cashier-history-filter-chip" data-status-filter="${value}" aria-pressed="${value === 'all'}">${label}</button>`).join('')}
        </div></div>
        <div class="cashier-history-filter-row"><span>Fulfillment</span><div role="group" aria-label="Filter by fulfillment method">
          ${[['all', 'All'], ['pickup', 'Pickup'], ['delivery', 'Delivery']].map(([value, label]) => `<button type="button" class="cashier-history-filter-chip" data-fulfillment-filter="${value}" aria-pressed="${value === 'all'}">${label}</button>`).join('')}
        </div></div>
        <button type="button" class="cashier-history-clear" data-history-clear>Clear filters</button>
      </div>
      <div class="cashier-history-active-filters" data-history-active-filters aria-live="polite"></div>
      <p class="cashier-history-feedback" data-history-feedback role="status" aria-live="polite" hidden></p>
      <p class="cashier-history-filter-error" data-history-filter-error role="alert" hidden></p>
      <div class="cashier-history-table-wrap"><table class="cashier-history-table">
        <thead><tr><th>Order ID / Time</th><th>Customer</th><th>Items</th><th>Fulfillment</th><th>Total / Payment</th><th>Status</th><th>Receipt</th></tr></thead>
        <tbody data-history-table-body></tbody>
      </table></div>
      <footer class="cashier-history-footer"><span data-history-page-summary></span><nav data-history-pagination aria-label="Order history pages"></nav></footer>
    </section>
  </section>`;

  const renderActiveFilters = () => {
    const chips = [];
    if (state.datePreset !== 'all') {
      const dateText = state.datePreset === 'custom'
        ? `${state.dateFrom || 'Any date'} – ${state.dateTo || 'Any date'}`
        : datePresetLabel(state.datePreset);
      chips.push(`<span class="cashier-history-active-chip">${esc(dateText)}</span>`);
    }
    if (state.status !== 'all') chips.push(`<span class="cashier-history-active-chip">${esc(orderStatusLabel(state.status))}</span>`);
    if (state.fulfillment !== 'all') chips.push(`<span class="cashier-history-active-chip">${esc(methodLabel(state.fulfillment))}</span>`);
    if (state.paymentMethod !== 'all') chips.push(`<span class="cashier-history-active-chip">${esc(methodLabel(state.paymentMethod))}</span>`);
    if (state.paymentStatus !== 'all') chips.push(`<span class="cashier-history-active-chip">${esc(orderStatusLabel(state.paymentStatus))}</span>`);
    if (state.search.trim()) chips.push(`<span class="cashier-history-active-chip">Search: ${esc(state.search.trim())}</span>`);
    root.querySelector('[data-history-active-filters]').innerHTML = chips.join('');
  };

  const renderRows = () => {
    const { filtered, range, invalidRange } = selectedRows();
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    state.page = Math.min(state.page, pageCount);
    const start = (state.page - 1) * pageSize;
    const pageRows = filtered.slice(start, start + pageSize);
    const completedCount = filtered.filter(order => ['completed', 'delivered'].includes(String(order.order_status || '').toLowerCase())).length;
    const deliveredCount = filtered.filter(order => String(order.order_status || '').toLowerCase() === 'delivered').length;
    const cancelledCount = filtered.filter(order => String(order.order_status || '').toLowerCase() === 'cancelled').length;
    const revenue = filtered.reduce((sum, order) => {
      const status = String(order.order_status || '').toLowerCase();
      const paid = String(order.payment_status || '').toLowerCase() === 'paid';
      const total = orderTotal(order);
      return status !== 'cancelled' && paid && total !== null ? sum + total : sum;
    }, 0);

    root.querySelector('[data-history-completed]').textContent = completedCount.toLocaleString();
    root.querySelector('[data-history-delivered]').textContent = deliveredCount.toLocaleString();
    root.querySelector('[data-history-cancelled]').textContent = cancelledCount.toLocaleString();
    root.querySelector('[data-history-revenue]').textContent = money(revenue);
    root.querySelector('[data-history-result-count]').textContent = `${filtered.length.toLocaleString()} matching history order${filtered.length === 1 ? '' : 's'}`;
    root.querySelector('[data-history-range-summary]').textContent = range.from || range.to
      ? `Order date: ${range.from || 'Any start'} to ${range.to || 'Any end'}`
      : 'All order dates';
    const error = root.querySelector('[data-history-filter-error]');
    error.textContent = invalidRange ? 'The start date must be on or before the end date.' : '';
    error.hidden = !invalidRange;
    root.querySelector('[data-history-page-summary]').textContent = filtered.length
      ? `Showing ${start + 1}-${Math.min(start + pageSize, filtered.length)} of ${filtered.length.toLocaleString()} orders`
      : 'No orders match the selected filters';
    const tbody = root.querySelector('[data-history-table-body]');
    tbody.innerHTML = pageRows.length ? pageRows.map(order => {
      const created = customerOrderDate(order.created_at);
      const items = reportItems(order) || [];
      const status = String(order.order_status || '').toLowerCase();
      const paymentStatus = String(order.payment_status || 'pending').toLowerCase();
      const fulfillment = String(order.fulfillment || 'pickup').toLowerCase();
      const itemMarkup = items.length ? items.slice(0, 3).map(item => {
        const product = item && typeof item === 'object' ? item : {};
        const details = cashierHistoryItemDescription(product);
        return `<div class="cashier-history-item"><strong>${esc(product.name || 'Product not recorded')} <span>×${esc(String(product.quantity ?? 1))}</span></strong><small>${esc(details)}</small></div>`;
      }).join('') + (items.length > 3 ? `<small class="cashier-history-more-items">+${items.length - 3} more item${items.length - 3 === 1 ? '' : 's'}</small>` : '') : '<span class="cashier-history-unavailable">Item details unavailable</span>';
      return `<tr>
        <td data-label="Order ID / Time"><strong class="cashier-history-order-code">${esc(order.order_code || `#${order.id}`)}</strong><small>${esc(created.date)}${created.time ? ` · ${esc(created.time)}` : ''}</small></td>
        <td data-label="Customer"><strong class="cashier-history-customer">${esc(order.customer_name || 'Customer not recorded')}</strong>${order.customer_phone ? `<small>${esc(order.customer_phone)}</small>` : ''}</td>
        <td data-label="Items"><div class="cashier-history-items">${itemMarkup}</div></td>
        <td data-label="Fulfillment"><strong>${esc(fulfillment === 'delivery' ? 'Delivery' : 'Pickup')}</strong>${fulfillment === 'delivery' && order.delivery_address ? `<small class="cashier-history-address">${esc(order.delivery_address)}</small>` : ''}</td>
        <td data-label="Total / Payment"><strong class="cashier-history-total">${formatMoney(order.total)}</strong><small>${esc(methodLabel(order.payment_method))}</small><span class="cashier-history-badge is-payment-${esc(paymentStatus)}">${esc(orderStatusLabel(paymentStatus))}</span></td>
        <td data-label="Status"><span class="cashier-history-badge is-order-${status === 'cancelled' ? 'cancelled' : 'delivered'}">${esc(orderStatusLabel(status))}</span></td>
        <td data-label="Receipt"><button type="button" class="cashier-history-button is-receipt" data-history-receipt="${esc(String(order.id))}">View receipt</button></td>
      </tr>`;
    }).join('') : '<tr><td class="cashier-history-empty" colspan="7"><strong>No history records found</strong><span>Adjust the date range or clear filters to see more orders.</span></td></tr>';

    root.querySelectorAll('[data-date-preset]').forEach(button => {
      const selected = button.dataset.datePreset === state.datePreset;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    root.querySelectorAll('[data-status-filter]').forEach(button => {
      const selected = button.dataset.statusFilter === state.status;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    root.querySelectorAll('[data-fulfillment-filter]').forEach(button => {
      const selected = button.dataset.fulfillmentFilter === state.fulfillment;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    root.querySelector('[data-history-custom-dates]').hidden = state.datePreset !== 'custom';
    renderActiveFilters();

    const pagination = root.querySelector('[data-history-pagination]');
    pagination.innerHTML = `<button type="button" class="cashier-history-page-btn" data-history-page="${Math.max(1, state.page - 1)}" aria-label="Previous page" ${state.page === 1 ? 'disabled' : ''}>Previous</button><span>Page ${state.page} of ${pageCount}</span><button type="button" class="cashier-history-page-btn" data-history-page="${Math.min(pageCount, state.page + 1)}" aria-label="Next page" ${state.page === pageCount ? 'disabled' : ''}>Next</button>`;
    pagination.querySelectorAll('[data-history-page]:not(:disabled)').forEach(button => button.onclick = () => {
      state.page = Number(button.dataset.historyPage);
      renderRows();
    });
    tbody.querySelectorAll('[data-history-receipt]').forEach(button => button.onclick = () => {
      const order = rows.find(row => String(row.id) === String(button.dataset.historyReceipt));
      if (order) openReceipt(order, button);
    });
  };

  const openReceipt = (order, trigger) => {
    const items = reportItems(order) || [];
    const fulfillment = String(order.fulfillment || 'pickup').toLowerCase();
    const subtotal = customerOrderAmount(order.subtotal);
    const total = customerOrderAmount(order.total);
    const storedFee = customerOrderAmount(order.delivery_fee ?? order.deliveryFee);
    const deliveryFee = storedFee !== null
      ? storedFee
      : fulfillment === 'delivery' && subtotal !== null && total !== null && total >= subtotal
        ? Number((total - subtotal).toFixed(2))
        : null;
    const created = customerOrderDate(order.created_at);
    const status = String(order.order_status || '').toLowerCase();
    const paymentStatus = String(order.payment_status || 'pending').toLowerCase();
    const receiptLabel = status === 'cancelled'
      ? 'CANCELLED ORDER RECORD'
      : paymentStatus === 'paid'
        ? 'OFFICIAL STORE RECEIPT'
        : paymentStatus === 'failed'
          ? 'ORDER RECORD · PAYMENT FAILED'
          : 'ORDER RECORD · PAYMENT NOT VERIFIED';
    const toppingsMarkup = item => {
      if (!Array.isArray(item.toppings)) return 'Toppings not recorded';
      const names = item.toppings.map(topping => typeof topping === 'string' ? topping : topping?.name).filter(Boolean);
      return names.length ? `Toppings: ${names.map(esc).join(', ')}` : 'No toppings';
    };
    const itemMarkup = items.length ? items.map(item => {
      const product = item && typeof item === 'object' ? item : {};
      const quantity = Number(product.quantity);
      const unitPrice = customerOrderAmount(product.unit_price ?? product.unitPrice);
      const lineTotal = unitPrice !== null && Number.isFinite(quantity) && quantity > 0
        ? money(unitPrice * quantity)
        : 'Unavailable';
      return `<li><div><strong>${esc(product.name || 'Product not recorded')} <span>×${Number.isFinite(quantity) && quantity > 0 ? quantity : 'Unavailable'}</span></strong><small>${esc(product.size ? `Size: ${product.size}` : 'Size not recorded')} · ${esc(product.sugar ? `Sugar: ${product.sugar}` : 'Sugar not recorded')} · ${esc(product.ice ? `Ice: ${product.ice}` : 'Ice not recorded')} · ${toppingsMarkup(product)}</small></div><strong>${lineTotal}</strong></li>`;
    }).join('') : '<li class="is-empty">Item details are unavailable.</li>';
    const previousOverflow = document.body.style.overflow;

    root.insertAdjacentHTML('beforeend', `<div class="cashier-history-receipt-backdrop" role="presentation">
      <section class="cashier-history-receipt-dialog" role="dialog" aria-modal="true" aria-labelledby="cashierHistoryReceiptTitle" tabindex="-1">
        <header class="cashier-history-receipt-header"><div><span class="cashier-history-eyebrow">ICHIGO · CASHIER / POS</span><h2 id="cashierHistoryReceiptTitle">Receipt preview</h2></div><button type="button" class="cashier-history-receipt-close" data-history-receipt-close aria-label="Close receipt preview">×</button></header>
        <div class="cashier-history-receipt-content">
          <article class="cashier-history-receipt-paper">
            <header><strong>ICHIGO</strong><span>Catarman, Northern Samar</span><small>${esc(receiptLabel)}</small></header>
            <div class="cashier-history-receipt-meta">
              <p><span>Order ID</span><strong>${esc(order.order_code || `#${order.id}`)}</strong></p>
              <p><span>Order date</span><strong>${esc(created.date)}${created.time ? ` · ${esc(created.time)}` : ''}</strong></p>
              <p><span>Customer</span><strong>${esc(order.customer_name || 'Not recorded')}</strong></p>
              <p><span>Fulfillment</span><strong>${esc(fulfillment === 'delivery' ? 'Delivery' : 'Pickup')}</strong></p>
              ${fulfillment === 'delivery' ? `<p class="is-wide"><span>Delivery address</span><strong>${esc(order.delivery_address || 'Not recorded')}</strong></p>` : ''}
              <p><span>Payment method</span><strong>${esc(methodLabel(order.payment_method))}</strong></p>
              <p><span>Payment status</span><strong>${esc(orderStatusLabel(paymentStatus))}</strong></p>
              <p><span>Order status</span><strong>${esc(orderStatusLabel(status))}</strong></p>
            </div>
            <section class="cashier-history-receipt-items"><h3>Items</h3><ul>${itemMarkup}</ul></section>
            <div class="cashier-history-receipt-totals">
              <p><span>Subtotal</span><strong>${subtotal !== null ? money(subtotal) : 'Unavailable'}</strong></p>
              ${fulfillment === 'delivery' ? `<p><span>Delivery fee</span><strong>${deliveryFee !== null ? money(deliveryFee) : 'Not recorded'}</strong></p>` : ''}
              <p class="is-total"><span>Total</span><strong>${total !== null ? money(total) : 'Unavailable'}</strong></p>
            </div>
            <footer>Thank you for your order.<br>ICHIGO Ordering System</footer>
          </article>
        </div>
        <footer class="cashier-history-receipt-actions"><button type="button" class="cashier-history-button is-primary" data-history-print>Print receipt</button><button type="button" class="cashier-history-button" data-history-receipt-close>Close</button></footer>
      </section>
    </div>`);

    const backdrop = root.querySelector('.cashier-history-receipt-backdrop');
    const dialog = backdrop.querySelector('.cashier-history-receipt-dialog');
    const closeButtons = backdrop.querySelectorAll('[data-history-receipt-close]');
    const focusable = () => [...dialog.querySelectorAll('button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])')];
    const close = () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      backdrop.remove();
      trigger?.focus();
    };
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      } else if (event.key === 'Tab') {
        const nodes = focusable();
        if (!nodes.length) return;
        if (event.shiftKey && document.activeElement === nodes[0]) {
          event.preventDefault();
          nodes[nodes.length - 1].focus();
        } else if (!event.shiftKey && document.activeElement === nodes[nodes.length - 1]) {
          event.preventDefault();
          nodes[0].focus();
        }
      }
    };
    closeButtons.forEach(button => button.onclick = close);
    backdrop.onclick = event => { if (event.target === backdrop) close(); };
    backdrop.querySelector('[data-history-print]').onclick = () => {
      let cleanupTimer;
      const cleanup = () => {
        document.body.classList.remove('cashier-history-print-mode');
        window.removeEventListener('afterprint', cleanup);
        window.clearTimeout(cleanupTimer);
      };
      cleanupTimer = window.setTimeout(cleanup, 30000);
      window.addEventListener('afterprint', cleanup);
      document.body.classList.add('cashier-history-print-mode');
      window.print();
    };
    document.addEventListener('keydown', onKeyDown);
    document.body.style.overflow = 'hidden';
    backdrop.querySelector('[data-history-receipt-close]').focus();
  };

  root.querySelectorAll('[data-date-preset]').forEach(button => button.onclick = () => {
    state.datePreset = button.dataset.datePreset;
    state.page = 1;
    setFeedback('');
    renderRows();
  });
  root.querySelectorAll('[data-status-filter]').forEach(button => button.onclick = () => {
    state.status = button.dataset.statusFilter;
    state.page = 1;
    renderRows();
  });
  root.querySelectorAll('[data-fulfillment-filter]').forEach(button => button.onclick = () => {
    state.fulfillment = button.dataset.fulfillmentFilter;
    state.page = 1;
    renderRows();
  });
  root.querySelector('[data-history-search]').oninput = event => {
    state.search = event.currentTarget.value;
    state.page = 1;
    renderRows();
  };
  root.querySelector('[data-history-payment-method]').onchange = event => {
    state.paymentMethod = event.currentTarget.value;
    state.page = 1;
    renderRows();
  };
  root.querySelector('[data-history-payment-status]').onchange = event => {
    state.paymentStatus = event.currentTarget.value;
    state.page = 1;
    renderRows();
  };
  root.querySelector('[data-history-date-from]').onchange = event => {
    state.dateFrom = event.currentTarget.value;
    state.datePreset = 'custom';
    state.page = 1;
    renderRows();
  };
  root.querySelector('[data-history-date-to]').onchange = event => {
    state.dateTo = event.currentTarget.value;
    state.datePreset = 'custom';
    state.page = 1;
    renderRows();
  };
  root.querySelector('[data-history-clear]').onclick = () => {
    Object.assign(state, {
      search: '',
      status: 'all',
      fulfillment: 'all',
      paymentMethod: 'all',
      paymentStatus: 'all',
      datePreset: 'all',
      dateFrom: '',
      dateTo: '',
      page: 1
    });
    root.querySelector('[data-history-search]').value = '';
    root.querySelector('[data-history-payment-method]').value = 'all';
    root.querySelector('[data-history-payment-status]').value = 'all';
    root.querySelector('[data-history-date-from]').value = '';
    root.querySelector('[data-history-date-to]').value = '';
    setFeedback('');
    renderRows();
  };
  root.querySelector('[data-history-export]').onclick = () => {
    const { filtered } = selectedRows();
    if (!filtered.length) {
      setFeedback('There are no filtered history records to export.', true);
      return;
    }
    const csvEscape = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csvRows = [
      ['Order ID', 'Date', 'Customer', 'Items', 'Fulfillment', 'Payment Method', 'Payment Status', 'Order Status', 'Total'],
      ...filtered.map(order => [
        order.order_code || `#${order.id}`,
        dateLabel(order.created_at),
        order.customer_name || '',
        cashierHistoryItemsText(order),
        String(order.fulfillment || 'pickup').toLowerCase(),
        order.payment_method || '',
        order.payment_status || 'pending',
        orderStatusLabel(order.order_status),
        order.total ?? ''
      ])
    ];
    const csv = '\ufeff' + csvRows.map(row => row.map(csvEscape).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ichigo-order-history-${reportDateKey(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setFeedback(`Exported ${filtered.length.toLocaleString()} filtered order${filtered.length === 1 ? '' : 's'} to CSV.`);
  };
  renderRows();
}

function renderAdminOrders(root, orders) {
  const rows = [...orders].sort((a, b) => (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0));
  const paidOrders = rows.filter(order => String(order.payment_status || '').toLowerCase() === 'paid');
  const completedCount = rows.filter(order => ['completed', 'delivered'].includes(orderStatusGroup(order))).length;
  const pendingCount = rows.filter(order => !['completed', 'delivered', 'cancelled'].includes(orderStatusGroup(order))).length;
  const paidSales = paidOrders.reduce((total, order) => total + Number(order.total || 0), 0);
  const pageSize = 5;
  const allowedStatuses = ['pending_confirmation', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled'];
  let activePage = 1;

  root.innerHTML = `<section class="orders-dashboard">
    <header class="orders-hero">
      <div class="orders-hero-copy">
        <span class="orders-hero-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M3 4h2l2.2 11.1a2 2 0 0 0 2 1.6h8.9a2 2 0 0 0 1.9-1.4L22 9H7M10 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM18 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 12h11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></span>
        <div><span class="orders-eyebrow">ICHIGO · ORDER MANAGEMENT</span><h1>Orders</h1><p>Track and manage customer orders.</p></div>
      </div>
    </header>
    <section class="orders-summary" aria-label="Order summary">
      <article class="orders-summary-card"><span>Total Orders</span><strong>${rows.length.toLocaleString()}</strong><small>All customer orders</small><i aria-hidden="true">▤</i></article>
      <article class="orders-summary-card"><span>Completed Orders</span><strong>${completedCount.toLocaleString()}</strong><small>Completed or delivered</small><i aria-hidden="true">✓</i></article>
      <article class="orders-summary-card"><span>Pending Orders</span><strong>${pendingCount.toLocaleString()}</strong><small>Awaiting fulfillment</small><i aria-hidden="true">◷</i></article>
      <article class="orders-summary-card"><span>Total Sales</span><strong>${money(paidSales)}</strong><small>Paid orders only</small><i aria-hidden="true">₱</i></article>
    </section>
    <section class="orders-panel">
      <div class="orders-panel-heading"><div><h2>Order Records</h2><p id="orders-result-count">${rows.length} ${rows.length === 1 ? 'order' : 'orders'}</p></div></div>
      <div class="orders-filters">
        <label class="orders-search"><span aria-hidden="true">⌕</span><input id="ordersSearch" type="search" placeholder="Search order code, customer, or product..." aria-label="Search orders"></label>
        <label class="orders-filter-field"><span>Status</span><select id="ordersStatus"><option value="all">All statuses</option><option value="placed">Placed</option><option value="pending">Pending</option><option value="completed">Completed</option><option value="delivered">Delivered</option><option value="cancelled">Cancelled</option></select></label>
        <label class="orders-filter-field"><span>From</span><input id="ordersDateFrom" type="date" aria-label="Filter orders from date"></label>
        <label class="orders-filter-field"><span>To</span><input id="ordersDateTo" type="date" aria-label="Filter orders to date"></label>
      </div>
      <p class="orders-filter-error" id="ordersFilterError" role="status" hidden></p>
      <div class="orders-table-wrap"><table class="orders-table">
        <thead><tr><th>Order #</th><th>Customer &amp; Fulfillment</th><th>Items</th><th>Total</th><th>Payment</th><th>Status</th><th>Date</th><th>Action</th></tr></thead>
        <tbody id="ordersTableBody"></tbody>
      </table></div>
      <footer class="orders-table-footer"><span id="ordersPageSummary"></span><nav id="ordersPagination" class="orders-pagination" aria-label="Order pages"></nav></footer>
    </section>
  </section>`;

  const formatDate = value => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return { date: 'Date unavailable', time: '' };
    return {
      date: date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }),
      time: date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    };
  };
  const itemOptions = item => [item.size, item.sugar, item.ice, ...(Array.isArray(item.toppings) ? item.toppings : [])].filter(Boolean).join(' · ');
  const renderItemDetails = order => {
    const items = reportItems(order);
    if (!items?.length) return '<span class="orders-no-items">Item details unavailable</span>';
    return items.map(item => {
      const options = itemOptions(item);
      return `<div class="orders-item-line"><strong>${esc(item.name || 'Item')}</strong><span>×${esc(String(item.quantity ?? 1))}</span>${options ? `<small>${esc(options)}</small>` : ''}</div>`;
    }).join('');
  };
  const renderRows = () => {
    const query = $('#ordersSearch').value.trim().toLowerCase();
    const statusFilter = $('#ordersStatus').value;
    const dateFrom = $('#ordersDateFrom').value;
    const dateTo = $('#ordersDateTo').value;
    const invalidRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);
    $('#ordersFilterError').hidden = !invalidRange;
    $('#ordersFilterError').textContent = invalidRange ? 'The start date must be on or before the end date.' : '';
    const filteredRows = invalidRange ? [] : rows.filter(order => {
      const searchable = [order.order_code, order.customer_name, order.customer_phone, order.delivery_address, order.payment_method, JSON.stringify(order.items_json || '')].join(' ').toLowerCase();
      if (query && !searchable.includes(query)) return false;
      if (statusFilter !== 'all' && orderStatusGroup(order) !== statusFilter) return false;
      if (dateFrom || dateTo) {
        const date = new Date(order.created_at);
        if (Number.isNaN(date.getTime())) return false;
        const key = reportDateKey(date);
        if (dateFrom && key < dateFrom) return false;
        if (dateTo && key > dateTo) return false;
      }
      return true;
    });
    const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
    activePage = Math.min(activePage, pageCount);
    const pageRows = filteredRows.slice((activePage - 1) * pageSize, activePage * pageSize);
    $('#orders-result-count').textContent = `${filteredRows.length.toLocaleString()} matching ${filteredRows.length === 1 ? 'order' : 'orders'}`;
    $('#ordersPageSummary').textContent = filteredRows.length
      ? `Showing ${(activePage - 1) * pageSize + 1}–${Math.min(activePage * pageSize, filteredRows.length)} of ${filteredRows.length.toLocaleString()} orders`
      : 'No orders match the selected filters';
    $('#ordersTableBody').innerHTML = pageRows.length ? pageRows.map(order => {
      const status = String(order.order_status || 'placed').toLowerCase();
      const statusGroup = orderStatusGroup(order);
      const isPaid = String(order.payment_status || '').toLowerCase() === 'paid';
      const isCod = ['cod', 'cash'].includes(String(order.payment_method || '').toLowerCase());
      const date = formatDate(order.created_at);
      const paymentStatus = String(order.payment_status || 'unpaid').toLowerCase();
      const statusOptions = [...new Set([status, ...allowedStatuses])].map(option => `<option value="${esc(option)}" ${option === status ? 'selected' : ''}>${esc(orderStatusLabel(option))}</option>`).join('');
      const customer = `<strong>${esc(order.customer_name || 'Customer')}</strong><small>${esc(order.customer_phone || 'No phone provided')}</small><span class="orders-fulfillment">${esc(order.fulfillment || 'Pickup')}</span>${order.delivery_address ? `<small class="orders-address">${esc(order.delivery_address)}</small>` : ''}`;
      const payment = `<strong>${esc(order.payment_method || 'Payment method unavailable')}</strong><span class="orders-payment-status ${paymentStatus === 'paid' ? 'is-paid' : paymentStatus === 'failed' ? 'is-failed' : 'is-pending'}">${esc(orderStatusLabel(paymentStatus))}</span>${!isPaid ? `<button type="button" class="small-btn verify orders-verify-btn" data-id="${esc(String(order.id))}">${isCod ? 'Mark COD paid' : 'Verify payment'}</button>` : ''}`;
      return `<tr>
        <td data-label="Order #"><strong class="orders-code">${esc(order.order_code || `#${order.id}`)}</strong></td>
        <td data-label="Customer &amp; Fulfillment"><div class="orders-cell-stack">${customer}</div></td>
        <td data-label="Items"><div class="orders-items">${renderItemDetails(order)}</div></td>
        <td data-label="Total"><strong class="orders-total">${money(order.total)}</strong></td>
        <td data-label="Payment"><div class="orders-cell-stack">${payment}</div></td>
        <td data-label="Status"><div class="orders-cell-stack"><span class="orders-status-badge is-${statusGroup}">${esc(orderStatusLabel(status))}</span><select class="status-select orders-status-select" data-id="${esc(String(order.id))}" data-paid="${isPaid ? '1' : '0'}" data-cod="${isCod ? '1' : '0'}" aria-label="Update status for ${esc(order.order_code || String(order.id))}">${statusOptions}</select></div></td>
        <td data-label="Date"><div class="orders-date"><strong>${esc(date.date)}</strong>${date.time ? `<small>${esc(date.time)}</small>` : ''}</div></td>
        <td data-label="Action"><button type="button" class="small-btn orders-view-btn" data-id="${esc(String(order.id))}"><span aria-hidden="true">◉</span> View Order</button></td>
      </tr>`;
    }).join('') : '<tr><td class="orders-empty" colspan="8">No orders match your search and filters.</td></tr>';

    const pageButtons = [];
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      if (pageCount <= 5 || pageNumber === 1 || pageNumber === pageCount || Math.abs(pageNumber - activePage) <= 1) {
        pageButtons.push(`<button type="button" class="orders-page-btn${pageNumber === activePage ? ' is-active' : ''}" data-page="${pageNumber}" aria-label="Page ${pageNumber}" ${pageNumber === activePage ? 'aria-current="page"' : ''}>${pageNumber}</button>`);
      } else if (pageButtons[pageButtons.length - 1] !== '<span class="orders-page-ellipsis" aria-hidden="true">…</span>') {
        pageButtons.push('<span class="orders-page-ellipsis" aria-hidden="true">…</span>');
      }
    }
    $('#ordersPagination').innerHTML = `<button type="button" class="orders-page-btn orders-page-arrow" data-page="${Math.max(1, activePage - 1)}" aria-label="Previous page" ${activePage === 1 ? 'disabled' : ''}>‹</button>${pageButtons.join('')}<button type="button" class="orders-page-btn orders-page-arrow" data-page="${Math.min(pageCount, activePage + 1)}" aria-label="Next page" ${activePage === pageCount ? 'disabled' : ''}>›</button>`;
    document.querySelectorAll('.orders-page-btn:not(:disabled)').forEach(button => button.onclick = () => {
      activePage = Number(button.dataset.page);
      renderRows();
    });
    document.querySelectorAll('.orders-view-btn').forEach(button => button.onclick = () => {
      const order = rows.find(row => String(row.id) === String(button.dataset.id));
      if (!order) return;
      const date = formatDate(order.created_at);
      const status = String(order.order_status || 'placed').toLowerCase();
      const items = reportItems(order);
      const itemContent = items?.length ? items.map(item => {
        const options = itemOptions(item);
        return `<li><strong>${esc(item.name || 'Item')}</strong> ×${esc(String(item.quantity ?? 1))}${options ? `<small>${esc(options)}</small>` : ''}</li>`;
      }).join('') : '<li>Item details unavailable</li>';
      root.insertAdjacentHTML('beforeend', `<div class="orders-modal-backdrop" role="presentation">
        <section class="orders-modal" role="dialog" aria-modal="true" aria-labelledby="ordersModalTitle">
          <header><div><span class="orders-eyebrow">ORDER DETAILS</span><h2 id="ordersModalTitle">${esc(order.order_code || `#${order.id}`)}</h2></div><button type="button" class="orders-modal-close" aria-label="Close order details">×</button></header>
          <div class="orders-modal-content">
            <div class="orders-modal-facts">
              <p><span>Customer</span><strong>${esc(order.customer_name || 'Customer')}</strong></p>
              <p><span>Phone</span><strong>${esc(order.customer_phone || 'Not provided')}</strong></p>
              <p><span>Order status</span><strong>${esc(orderStatusLabel(status))}</strong></p>
              <p><span>Fulfillment</span><strong>${esc(order.fulfillment || 'Pickup')}</strong></p>
              <p><span>Payment</span><strong>${esc(order.payment_method || 'Unavailable')} · ${esc(orderStatusLabel(order.payment_status || 'unpaid'))}</strong></p>
              <p><span>Order date</span><strong>${esc(date.date)} ${esc(date.time)}</strong></p>
              <p class="orders-modal-address"><span>Delivery address</span><strong>${esc(order.delivery_address || 'No delivery address')}</strong></p>
            </div>
            <div class="orders-modal-items"><h3>Items</h3><ul>${itemContent}</ul></div>
            <div class="orders-modal-total"><span>Order total</span><strong>${money(order.total)}</strong></div>
          </div>
        </section>
      </div>`);
      const backdrop = root.querySelector('.orders-modal-backdrop');
      const close = () => {
        document.removeEventListener('keydown', onEscape);
        backdrop.remove();
        button.focus();
      };
      const onEscape = event => { if (event.key === 'Escape') close(); };
      backdrop.querySelector('.orders-modal-close').onclick = close;
      backdrop.onclick = event => { if (event.target === backdrop) close(); };
      document.addEventListener('keydown', onEscape);
      backdrop.querySelector('.orders-modal-close').focus();
    });
    bindOrderActions('Orders');
  };

  $('#ordersSearch').oninput = () => { activePage = 1; renderRows(); };
  $('#ordersStatus').onchange = () => { activePage = 1; renderRows(); };
  $('#ordersDateFrom').onchange = () => { activePage = 1; renderRows(); };
  $('#ordersDateTo').onchange = () => { activePage = 1; renderRows(); };
  renderRows();
}

function dispatchStatusLabel(status) {
  const labels = {
    pending_confirmation: 'Pending',
    out_for_delivery: 'Out for Delivery'
  };
  const value = String(status || 'placed').toLowerCase();
  return labels[value] || value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

function renderAdminDispatch(root, orders, staff) {
  const riderStaff = staff.filter(member => member.role === 'rider');
  const riderById = new Map(riderStaff.map(rider => [String(rider.id), rider]));
  const eligibleStatuses = new Set(['placed', 'pending_confirmation', 'confirmed', 'ready']);
  const deliveryOrders = orders
    .filter(order => order.fulfillment === 'delivery' && order.order_status !== 'delivered')
    .sort((a, b) => (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0));
  const outForDelivery = deliveryOrders.filter(order => order.order_status === 'out_for_delivery');
  const activeRiderIds = new Set(outForDelivery.map(order => String(order.rider_id)).filter(id => riderById.has(id)));
  const availableRiders = riderStaff.filter(rider => !activeRiderIds.has(String(rider.id)));
  const pendingDispatch = deliveryOrders.filter(order => !order.rider_id && eligibleStatuses.has(String(order.order_status || '').toLowerCase()));
  const todayKey = reportDateKey(new Date());
  const cancelledToday = deliveryOrders.filter(order => {
    const created = new Date(order.created_at);
    return order.order_status === 'cancelled' && !Number.isNaN(created.getTime()) && reportDateKey(created) === todayKey;
  }).length;
  let activeFilter = 'all';

  root.innerHTML = `<section class="dispatch-page">
    <header class="dispatch-hero">
      <div class="dispatch-hero-copy">
        <span class="dispatch-hero-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M3 5h11v12H3zM14 9h4l3 3v5h-7z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="7.5" cy="19" r="2" stroke="currentColor" stroke-width="1.7"/><circle cx="17.5" cy="19" r="2" stroke="currentColor" stroke-width="1.7"/></svg></span>
        <div><span class="dispatch-eyebrow">ICHIGO · DELIVERY OPERATIONS</span><h1>Delivery Dispatch</h1><p>Assign and track Catarman deliveries.</p></div>
      </div>
      <span class="dispatch-active-rider-note">${activeRiderIds.size} rider${activeRiderIds.size === 1 ? '' : 's'} on active deliveries</span>
    </header>
    <section class="dispatch-summary" aria-label="Dispatch summary">
      <article class="dispatch-summary-card"><span>Pending Dispatch</span><strong>${pendingDispatch.length.toLocaleString()}</strong><small>Unassigned eligible deliveries</small><i aria-hidden="true">▤</i></article>
      <article class="dispatch-summary-card"><span>Out for Delivery</span><strong>${outForDelivery.length.toLocaleString()}</strong><small>Currently on the way</small><i aria-hidden="true">↗</i></article>
      <article class="dispatch-summary-card"><span>Active Riders</span><strong>${activeRiderIds.size.toLocaleString()} / ${riderStaff.length.toLocaleString()}</strong><small>Assigned to active deliveries · online status unavailable</small><i aria-hidden="true">♙</i></article>
      <article class="dispatch-summary-card"><span>Cancelled Today*</span><strong>${cancelledToday.toLocaleString()}</strong><small>Delivery orders created today; cancellation time is not stored</small><i aria-hidden="true">⊘</i></article>
    </section>
    <section class="dispatch-panel">
      <div class="dispatch-panel-heading"><div><h2>Delivery dispatch</h2><p id="dispatchResultCount">${deliveryOrders.length.toLocaleString()} delivery orders</p></div><span>Assign delivery orders to riders</span></div>
      <div class="dispatch-controls">
        <div class="dispatch-filter-buttons" role="group" aria-label="Filter delivery orders by status">
          <button type="button" class="dispatch-filter-btn is-active" data-filter="all" aria-pressed="true">All</button>
          <button type="button" class="dispatch-filter-btn" data-filter="placed" aria-pressed="false"><i class="is-placed"></i>Placed</button>
          <button type="button" class="dispatch-filter-btn" data-filter="out_for_delivery" aria-pressed="false"><i class="is-out"></i>Out for Delivery</button>
          <button type="button" class="dispatch-filter-btn" data-filter="cancelled" aria-pressed="false"><i class="is-cancelled"></i>Cancelled</button>
        </div>
        <label class="dispatch-search"><span aria-hidden="true">⌕</span><input id="dispatchSearch" type="search" placeholder="Search Order ID or Customer..." aria-label="Search order ID or customer"></label>
        <button type="button" class="primary dispatch-auto-assign" id="dispatchAutoAssign"><span aria-hidden="true">＋</span> Auto-Assign Available</button>
      </div>
      <p class="dispatch-availability-note">Auto-assign uses riders with no order currently marked Out for Delivery. Rider online availability is not provided by the existing API.</p>
      <div class="dispatch-table-wrap"><table class="dispatch-table">
        <thead><tr><th>Order ID / Amount</th><th>Customer &amp; Delivery Address</th><th>Status</th><th>Assigned Rider</th><th>Assign Rider / Action</th></tr></thead>
        <tbody id="dispatchTableBody"></tbody>
      </table></div>
    </section>
  </section>`;

  const renderRows = () => {
    const query = $('#dispatchSearch').value.trim().toLowerCase();
    const filteredOrders = deliveryOrders.filter(order => {
      if (activeFilter !== 'all' && String(order.order_status || '').toLowerCase() !== activeFilter) return false;
      const searchable = [order.order_code, order.customer_name, order.customer_phone, order.delivery_address].join(' ').toLowerCase();
      return !query || searchable.includes(query);
    });
    $('#dispatchResultCount').textContent = `${filteredOrders.length.toLocaleString()} ${filteredOrders.length === 1 ? 'delivery order' : 'delivery orders'}`;
    $('#dispatchTableBody').innerHTML = filteredOrders.length ? filteredOrders.map(order => {
      const status = String(order.order_status || 'placed').toLowerCase();
      const statusClass = status === 'out_for_delivery' ? 'out' : status === 'cancelled' ? 'cancelled' : status === 'placed' ? 'placed' : 'pending';
      const isCancelled = status === 'cancelled';
      const rider = riderById.get(String(order.rider_id));
      const assignedRider = rider ? esc(rider.name) : order.rider_id ? `Rider #${esc(String(order.rider_id))}` : 'Unassigned';
      const riderOptions = `<option value="">Choose rider</option>${riderStaff.map(member => `<option value="${esc(String(member.id))}" ${String(member.id) === String(order.rider_id) ? 'selected' : ''}>${esc(member.name)}</option>`).join('')}`;
      const action = isCancelled
        ? '<span class="dispatch-locked-action">Cancelled · assignment locked</span>'
        : `<div class="dispatch-assignment-controls"><select class="dispatch-rider-select" data-id="${esc(String(order.id))}" aria-label="Select rider for ${esc(order.order_code || String(order.id))}">${riderOptions}</select><button type="button" class="dispatch-assign-btn" data-id="${esc(String(order.id))}" ${riderStaff.length ? '' : 'disabled'}>${order.rider_id ? 'Update' : 'Assign'}</button></div>`;
      return `<tr>
        <td data-label="Order ID / Amount"><div class="dispatch-order-cell"><strong>${esc(order.order_code || `#${order.id}`)}</strong><span>${money(order.total)}</span></div></td>
        <td data-label="Customer &amp; Delivery Address"><div class="dispatch-customer-cell"><strong>${esc(order.customer_name || 'Customer')}</strong><small>${esc(order.delivery_address || 'No address provided')}</small>${order.customer_phone ? `<small>${esc(order.customer_phone)}</small>` : ''}</div></td>
        <td data-label="Status"><span class="dispatch-status-badge is-${statusClass}">${esc(dispatchStatusLabel(status))}</span></td>
        <td data-label="Assigned Rider"><span class="dispatch-rider-name">${assignedRider}</span></td>
        <td data-label="Assign Rider / Action">${action}</td>
      </tr>`;
    }).join('') : '<tr><td class="dispatch-empty" colspan="5">No delivery orders match this filter.</td></tr>';

    document.querySelectorAll('.dispatch-assign-btn:not(:disabled)').forEach(button => button.onclick = async () => {
      const order = deliveryOrders.find(item => String(item.id) === String(button.dataset.id));
      const riderSelect = document.querySelector(`.dispatch-rider-select[data-id="${CSS.escape(button.dataset.id)}"]`);
      if (!order || String(order.order_status).toLowerCase() === 'cancelled') {
        alert('Cancelled orders cannot be assigned.');
        return;
      }
      if (!riderSelect || !riderSelect.value) {
        alert('Choose a rider before assigning this delivery.');
        return;
      }
      button.disabled = true;
      try {
        await post('/orders/' + order.id + '/assign', { rider_id: riderSelect.value }, 'PATCH');
        alert(order.rider_id ? 'Rider assignment updated.' : 'Delivery assigned to rider.');
        renderPage('Dispatch');
      } catch (error) {
        alert(error.message);
        button.disabled = false;
      }
    });
  };

  document.querySelectorAll('.dispatch-filter-btn').forEach(button => button.onclick = () => {
    activeFilter = button.dataset.filter;
    document.querySelectorAll('.dispatch-filter-btn').forEach(filterButton => {
      const isActive = filterButton === button;
      filterButton.classList.toggle('is-active', isActive);
      filterButton.setAttribute('aria-pressed', String(isActive));
    });
    renderRows();
  });
  $('#dispatchSearch').oninput = renderRows;
  $('#dispatchAutoAssign').onclick = async buttonEvent => {
    const assignments = pendingDispatch.slice(0, availableRiders.length);
    if (!assignments.length) {
      alert(availableRiders.length ? 'There are no unassigned delivery orders ready for dispatch.' : 'There are no riders without an active delivery.');
      return;
    }
    const confirmed = confirm(`Assign ${assignments.length} pending delivery order${assignments.length === 1 ? '' : 's'} to ${assignments.length} available rider${assignments.length === 1 ? '' : 's'}?`);
    if (!confirmed) return;
    const button = buttonEvent.currentTarget;
    button.disabled = true;
    let assignedCount = 0;
    for (let index = 0; index < assignments.length; index += 1) {
      try {
        await post('/orders/' + assignments[index].id + '/assign', { rider_id: availableRiders[index].id }, 'PATCH');
        assignedCount += 1;
      } catch (error) {
        alert(`Assigned ${assignedCount} order${assignedCount === 1 ? '' : 's'}. Could not assign ${assignments[index].order_code || 'an order'}: ${error.message}`);
        renderPage('Dispatch');
        return;
      }
    }
    alert(`Assigned ${assignedCount} delivery order${assignedCount === 1 ? '' : 's'}.`);
    renderPage('Dispatch');
  };
  renderRows();
}

function reportDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function reportItems(order) {
  if (Array.isArray(order.items_json)) return order.items_json;
  if (!order.items_json || typeof order.items_json !== 'string') return null;
  try {
    const items = JSON.parse(order.items_json);
    return Array.isArray(items) ? items : null;
  } catch (error) {
    console.error(`Could not read item details for report order ${order.order_code || order.id}.`, error);
    return null;
  }
}

function renderAdminPayments(root, orders) {
  const rows = [...orders].sort((a, b) => (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0));
  const pageSize = 10;
  const methodOf = order => {
    const method = String(order.payment_method || '').toLowerCase().trim();
    if (['cash', 'cash_on_delivery', 'cod'].includes(method)) return 'cod';
    if (method === 'gcash') return 'gcash';
    if (method === 'maya') return 'maya';
    if (method === 'qrph') return 'qrph';
    return method || 'unknown';
  };
  const paymentStatusOf = order => String(order.payment_status || 'unknown').toLowerCase().trim();
  const amountOf = order => Number(order.total || 0);
  const digitalMethods = ['gcash', 'maya', 'qrph'];
  const isPending = order => {
    const status = paymentStatusOf(order);
    const method = methodOf(order);
    return digitalMethods.includes(method)
      ? ['pending', 'for_verification'].includes(status)
      : method === 'cod' && ['pending', 'for_verification', 'failed'].includes(status);
  };
  const isPaid = order => paymentStatusOf(order) === 'paid';
  const pendingOrders = rows.filter(isPending);
  const paidOrders = rows.filter(isPaid);
  const digitalOrders = rows.filter(order => digitalMethods.includes(methodOf(order)));
  const codOrders = rows.filter(order => methodOf(order) === 'cod');
  const collected = paidOrders.reduce((sum, order) => sum + amountOf(order), 0);
  const pendingTotal = pendingOrders.reduce((sum, order) => sum + amountOf(order), 0);
  const digitalTotal = digitalOrders.reduce((sum, order) => sum + amountOf(order), 0);
  const codTotal = codOrders.reduce((sum, order) => sum + amountOf(order), 0);
  const now = new Date();
  const thisWeekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  thisWeekStart.setDate(thisWeekStart.getDate() - ((thisWeekStart.getDay() + 6) % 7));
  const previousWeekStart = new Date(thisWeekStart);
  previousWeekStart.setDate(previousWeekStart.getDate() - 7);
  const previousWeekEnd = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thisWeekCollected = paidOrders.reduce((sum, order) => {
    const date = new Date(order.created_at);
    return date >= thisWeekStart && date <= now ? sum + amountOf(order) : sum;
  }, 0);
  const previousWeekCollected = paidOrders.reduce((sum, order) => {
    const date = new Date(order.created_at);
    return date >= previousWeekStart && date <= previousWeekEnd ? sum + amountOf(order) : sum;
  }, 0);
  let trendText = 'No collections this week';
  let trendClass = '';
  if (thisWeekCollected > 0 && previousWeekCollected === 0) {
    trendText = 'Collected this week';
    trendClass = 'is-up';
  } else if (previousWeekCollected > 0) {
    const change = ((thisWeekCollected - previousWeekCollected) / previousWeekCollected) * 100;
    trendText = `${change >= 0 ? '+' : ''}${change.toFixed(1)}% vs last week`;
    trendClass = change >= 0 ? 'is-up' : 'is-down';
  }

  const methodLabel = method => ({
    gcash: 'GCash',
    maya: 'Maya',
    qrph: 'QRPh',
    cod: 'COD'
  }[method] || String(method || 'Unknown').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase()));
  const paymentStatusLabel = status => {
    if (status === 'paid') return 'Paid';
    if (status === 'failed') return 'Failed';
    if (['pending', 'for_verification'].includes(status)) return 'Pending';
    return String(status || 'Pending').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
  };
  const orderStatusInfo = statusValue => {
    const status = String(statusValue || 'placed').toLowerCase();
    const labels = {
      pending_confirmation: 'Pending Confirmation',
      out_for_delivery: 'Out for Delivery',
      delivered: 'Delivered',
      placed: 'Placed',
      cancelled: 'Cancelled',
      confirmed: 'Confirmed',
      preparing: 'Preparing',
      ready: 'Ready'
    };
    const helpers = {
      pending_confirmation: 'Awaiting confirmation',
      out_for_delivery: 'In Transit',
      delivered: 'Completed',
      placed: 'Preparing',
      cancelled: 'Voided',
      confirmed: 'Preparing',
      preparing: 'Preparing',
      ready: 'Ready for pickup'
    };
    return {
      key: status.replace(/[^a-z0-9_-]/g, ''),
      label: labels[status] || status.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase()),
      helper: helpers[status] || 'In progress'
    };
  };
  const formatDate = value => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return date.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
  };
  const itemSummary = order => {
    const items = reportItems(order);
    if (!items?.length) return 'Item details unavailable';
    return items.map(item => {
      const details = [item.size, item.sugar, item.ice].filter(Boolean);
      const addOns = item.toppings || item.addons || item.add_ons;
      if (Array.isArray(addOns)) {
        details.push(...addOns.map(addOn => typeof addOn === 'string' ? addOn : addOn?.name).filter(Boolean));
      }
      const quantity = item.quantity ?? item.qty ?? 1;
      return `${item.name || 'Item'} ×${quantity}${details.length ? ` (${details.join(', ')})` : ''}`;
    }).join('; ');
  };
  const itemMarkup = order => {
    const items = reportItems(order);
    if (!items?.length) return '<span class="payments-muted">Item details unavailable</span>';
    return items.map(item => {
      const details = [item.size, item.sugar, item.ice].filter(Boolean);
      const addOns = item.toppings || item.addons || item.add_ons;
      if (Array.isArray(addOns)) {
        details.push(...addOns.map(addOn => typeof addOn === 'string' ? addOn : addOn?.name).filter(Boolean));
      }
      const quantity = item.quantity ?? item.qty ?? 1;
      return `<div class="payments-item"><strong>${esc(item.name || 'Item')} <span>×${esc(String(quantity))}</span></strong>${details.length ? `<small>${esc(details.join(' · '))}</small>` : ''}</div>`;
    }).join('');
  };
  const filterOptions = [
    ['all', 'All', rows.length],
    ['pending', 'Pending Verification', pendingOrders.length],
    ['paid', 'Paid', paidOrders.length],
    ['gcash', 'GCash', rows.filter(order => methodOf(order) === 'gcash').length],
    ['maya', 'Maya', rows.filter(order => methodOf(order) === 'maya').length],
    ['qrph', 'QRPh', rows.filter(order => methodOf(order) === 'qrph').length],
    ['cod', 'COD', codOrders.length]
  ];

  root.innerHTML = `<section class="payments-page">
    <header class="payments-header">
      <div><span class="payments-eyebrow">ICHIGO · FINANCE</span><h1>Payments &amp; Transactions</h1><p>Review collections and verify outstanding payments across all supported methods.</p></div>
    </header>
    <section class="payments-kpis" aria-label="Payment summary">
      <article class="payments-kpi"><div class="payments-kpi-top"><span>Total Collected</span><span class="payments-kpi-icon" aria-hidden="true">₱</span></div><strong>${money(collected)}</strong><div class="payments-kpi-bottom"><small>Completed transactions</small><span class="payments-trend ${trendClass}">${esc(trendText)}</span></div></article>
      <article class="payments-kpi"><div class="payments-kpi-top"><span>Pending Verification</span><span class="payments-kpi-icon" aria-hidden="true">◷</span></div><strong>${money(pendingTotal)}</strong><div class="payments-kpi-bottom"><small>${pendingOrders.length.toLocaleString()} ${pendingOrders.length === 1 ? 'order' : 'orders'} awaiting payment</small><span class="payments-alert${pendingOrders.length ? ' is-active' : ''}">${pendingOrders.length ? 'Action required' : 'All clear'}</span></div></article>
      <article class="payments-kpi"><div class="payments-kpi-top"><span>E-Wallets &amp; QRPh</span><span class="payments-kpi-icon" aria-hidden="true">◈</span></div><strong>${money(digitalTotal)}</strong><div class="payments-kpi-bottom"><small>${digitalOrders.length.toLocaleString()} orders · GCash, Maya &amp; QRPh</small><span class="payments-kpi-count">${digitalOrders.length.toLocaleString()} total</span></div></article>
      <article class="payments-kpi"><div class="payments-kpi-top"><span>Cash on Delivery</span><span class="payments-kpi-icon" aria-hidden="true">▤</span></div><strong>${money(codTotal)}</strong><div class="payments-kpi-bottom"><small>${codOrders.length.toLocaleString()} COD ${codOrders.length === 1 ? 'order' : 'orders'}</small><span class="payments-kpi-count">${codOrders.length.toLocaleString()} total</span></div></article>
    </section>
    <section class="payments-records">
      <div class="payments-toolbar">
        <nav class="payments-filters" aria-label="Filter transactions">${filterOptions.map(([key, label, count]) => `<button type="button" class="payments-filter${adminPaymentsViewState.filter === key ? ' is-active' : ''}" data-payment-filter="${key}" aria-pressed="${adminPaymentsViewState.filter === key}">${label}<span>${count.toLocaleString()}</span></button>`).join('')}</nav>
        <div class="payments-toolbar-controls">
          <label class="payments-search"><span aria-hidden="true">⌕</span><input id="paymentsSearch" type="search" value="${esc(adminPaymentsViewState.search)}" placeholder="Search order, customer, or items…" aria-label="Search payments"></label>
          <button type="button" class="payments-export" id="paymentsExport"><span aria-hidden="true">↓</span> Export CSV</button>
        </div>
      </div>
      <p class="payments-feedback" id="paymentsFeedback" role="status" hidden></p>
      <div class="payments-table-wrap"><table class="payments-table">
        <thead><tr><th>Order ID / Date</th><th>Customer</th><th>Items</th><th>Fulfillment</th><th>Total / Method</th><th>Status / Action</th></tr></thead>
        <tbody id="paymentsTableBody"></tbody>
      </table></div>
      <footer class="payments-footer"><span id="paymentsPageSummary"></span><nav id="paymentsPagination" class="payments-pagination" aria-label="Transaction pages"></nav></footer>
    </section>
  </section>`;

  const filteredRows = () => {
    const query = adminPaymentsViewState.search.trim().toLowerCase();
    return rows.filter(order => {
      const method = methodOf(order);
      if (adminPaymentsViewState.filter === 'pending' && !isPending(order)) return false;
      if (adminPaymentsViewState.filter === 'paid' && !isPaid(order)) return false;
      if (['gcash', 'maya', 'qrph', 'cod'].includes(adminPaymentsViewState.filter) && method !== adminPaymentsViewState.filter) return false;
      if (!query) return true;
      const searchable = [
        order.order_code,
        order.customer_name,
        order.customer_phone,
        order.delivery_address,
        methodLabel(method),
        itemSummary(order)
      ].join(' ').toLowerCase();
      return searchable.includes(query);
    });
  };
  const csvEscape = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const exportCsv = () => {
    const csvRows = [
      ['Order ID', 'Date', 'Customer', 'Phone', 'Items', 'Fulfillment', 'Address', 'Total', 'Payment Method', 'Payment Status', 'Order Status'],
      ...filteredRows().map(order => [
        order.order_code || `#${order.id}`,
        formatDate(order.created_at),
        order.customer_name || '',
        order.customer_phone || '',
        itemSummary(order),
        String(order.fulfillment || 'pickup').replaceAll('_', ' '),
        order.delivery_address || '',
        amountOf(order).toFixed(2),
        methodLabel(methodOf(order)),
        paymentStatusLabel(paymentStatusOf(order)),
        orderStatusInfo(order.order_status).label
      ])
    ];
    const blob = new Blob(['\ufeff' + csvRows.map(row => row.map(csvEscape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = `ichigo-payments-${reportDateKey(new Date())}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const renderRows = () => {
    const matching = filteredRows();
    const pageCount = Math.max(1, Math.ceil(matching.length / pageSize));
    adminPaymentsViewState.page = Math.min(adminPaymentsViewState.page, pageCount);
    const start = (adminPaymentsViewState.page - 1) * pageSize;
    const visibleRows = matching.slice(start, start + pageSize);
    $('#paymentsPageSummary').textContent = matching.length
      ? `Showing ${start + 1}–${Math.min(start + pageSize, matching.length)} of ${matching.length.toLocaleString()} transactions`
      : 'No transactions match the selected filters';
    $('#paymentsTableBody').innerHTML = visibleRows.length ? visibleRows.map(order => {
      const method = methodOf(order);
      const paymentStatus = paymentStatusOf(order);
      const pendingPayment = isPending(order);
      const fulfillment = String(order.fulfillment || 'pickup').toLowerCase();
      const orderStatus = orderStatusInfo(order.order_status);
      const paymentBadgeClass = paymentStatus === 'paid' ? 'is-paid' : paymentStatus === 'failed' ? 'is-failed' : 'is-pending';
      const canVerify = pendingPayment && (digitalMethods.includes(method) || method === 'cod');
      const actionLabel = method === 'cod' ? 'Mark COD Paid' : 'Verify Paid';
      return `<tr>
        <td data-label="Order ID / Date"><div class="payments-order"><strong>${esc(order.order_code || `#${order.id}`)}</strong><small>${esc(formatDate(order.created_at))}</small></div></td>
        <td data-label="Customer"><div class="payments-customer"><strong>${esc(order.customer_name || 'Customer')}</strong><small>${esc(order.customer_phone || 'No phone recorded')}</small></div></td>
        <td data-label="Items"><div class="payments-items">${itemMarkup(order)}</div></td>
        <td data-label="Fulfillment"><div class="payments-fulfillment"><strong>${fulfillment === 'delivery' ? 'Delivery' : 'Pickup'}</strong><small>${fulfillment === 'delivery' ? esc(order.delivery_address || 'Address not recorded') : 'Pickup at store'}</small></div></td>
        <td data-label="Total / Method"><div class="payments-total"><strong>${money(amountOf(order))}</strong><span class="payments-method-badge ${esc(method)} ${paymentBadgeClass}">${esc(methodLabel(method))}<i aria-hidden="true">•</i>${esc(paymentStatusLabel(paymentStatus))}</span></div></td>
        <td data-label="Status / Action"><div class="payments-order-status"><span class="payments-status-pill is-${esc(orderStatus.key)}">${esc(orderStatus.label)}</span><small>${esc(orderStatus.helper)}</small>${canVerify ? `<button type="button" class="payments-action" data-payment-order="${esc(String(order.id))}" data-payment-method="${esc(method)}">${actionLabel}</button>` : ''}</div></td>
      </tr>`;
    }).join('') : '<tr><td class="payments-empty" colspan="6">No transactions match your search and filters.</td></tr>';

    const pageButtons = [];
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      if (pageCount <= 5 || pageNumber === 1 || pageNumber === pageCount || Math.abs(pageNumber - adminPaymentsViewState.page) <= 1) {
        pageButtons.push(`<button type="button" class="payments-page-btn${pageNumber === adminPaymentsViewState.page ? ' is-active' : ''}" data-page="${pageNumber}" aria-label="Page ${pageNumber}" ${pageNumber === adminPaymentsViewState.page ? 'aria-current="page"' : ''}>${pageNumber}</button>`);
      } else if (pageButtons[pageButtons.length - 1] !== '<span class="payments-page-ellipsis" aria-hidden="true">…</span>') {
        pageButtons.push('<span class="payments-page-ellipsis" aria-hidden="true">…</span>');
      }
    }
    $('#paymentsPagination').innerHTML = `<button type="button" class="payments-page-btn" data-page="${Math.max(1, adminPaymentsViewState.page - 1)}" aria-label="Previous page" ${adminPaymentsViewState.page === 1 ? 'disabled' : ''}>‹</button>${pageButtons.join('')}<button type="button" class="payments-page-btn" data-page="${Math.min(pageCount, adminPaymentsViewState.page + 1)}" aria-label="Next page" ${adminPaymentsViewState.page === pageCount ? 'disabled' : ''}>›</button>`;
    document.querySelectorAll('.payments-page-btn:not(:disabled)').forEach(button => button.onclick = () => {
      adminPaymentsViewState.page = Number(button.dataset.page);
      renderRows();
    });
    document.querySelectorAll('[data-payment-order]').forEach(button => button.onclick = async () => {
      const orderId = button.dataset.paymentOrder;
      const isCod = button.dataset.paymentMethod === 'cod';
      const confirmMessage = isCod
        ? 'Confirm that COD cash has been collected for this order?'
        : 'Confirm that you have independently verified this payment?';
      if (!confirm(confirmMessage)) return;
      button.disabled = true;
      button.textContent = 'Updating…';
      let updateConfirmed = false;
      try {
        await post(`/orders/${encodeURIComponent(orderId)}/payment`, { payment_status: 'paid' }, 'PATCH');
        updateConfirmed = true;
        const refreshedOrders = await api('/orders');
        renderAdminPayments(root, Array.isArray(refreshedOrders) ? refreshedOrders : []);
      } catch (error) {
        const feedback = $('#paymentsFeedback');
        if (feedback) {
          feedback.hidden = false;
          feedback.textContent = `${updateConfirmed ? 'Payment was marked paid, but the transaction list could not be refreshed' : 'Payment update failed'}: ${error.message}`;
          feedback.classList.add('is-error');
        }
        button.disabled = false;
        button.textContent = isCod ? 'Mark COD Paid' : 'Verify Paid';
      }
    });
  };

  document.querySelectorAll('[data-payment-filter]').forEach(button => button.onclick = () => {
    adminPaymentsViewState.filter = button.dataset.paymentFilter;
    adminPaymentsViewState.page = 1;
    document.querySelectorAll('[data-payment-filter]').forEach(filter => {
      const active = filter.dataset.paymentFilter === adminPaymentsViewState.filter;
      filter.classList.toggle('is-active', active);
      filter.setAttribute('aria-pressed', String(active));
    });
    renderRows();
  });
  $('#paymentsSearch').oninput = event => {
    adminPaymentsViewState.search = event.target.value;
    adminPaymentsViewState.page = 1;
    renderRows();
  };
  $('#paymentsExport').onclick = exportCsv;
  renderRows();
}

function reportBucketKey(date, view) {
  if (view === 'monthly') return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  if (view === 'weekly') {
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return reportDateKey(monday);
  }
  return reportDateKey(date);
}

function reportBucketLabel(date, view) {
  if (view === 'monthly') return date.toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
  const label = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return view === 'weekly' ? `Week of ${label}` : label;
}

function renderReportSalesChart(series) {
  const width = 920, height = 300, left = 64, right = 46, top = 24, bottom = 250;
  const plotWidth = width - left - right, plotHeight = bottom - top;
  const maxSales = Math.max(...series.map(row => row.sales), 1);
  const maxOrders = Math.max(...series.map(row => row.orders), 1);
  const step = plotWidth / Math.max(series.length, 1);
  const barWidth = Math.max(2, Math.min(34, step * 0.58));
  const grid = [0, 0.25, 0.5, 0.75, 1].map(ratio => {
    const y = bottom - plotHeight * ratio;
    return `<g><line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" stroke="#e8e1d5" stroke-dasharray="3 5"/><text x="${left - 10}" y="${y + 4}" text-anchor="end" fill="#6b6257" font-size="13">${money(maxSales * ratio)}</text></g>`;
  }).join('');
  const bars = series.map((row, index) => {
    const x = left + index * step + (step - barWidth) / 2;
    const barHeight = row.sales ? Math.max(2, (row.sales / maxSales) * plotHeight) : 0;
    return `<g><title>${esc(row.label)}: ${money(row.sales)} · ${row.orders} paid orders</title><rect x="${x}" y="${bottom - barHeight}" width="${barWidth}" height="${barHeight}" rx="3" fill="url(#reportSalesGradient)"/></g>`;
  }).join('');
  const linePoints = series.map((row, index) => {
    const x = left + index * step + step / 2;
    const y = bottom - (row.orders / maxOrders) * plotHeight;
    return `${index ? 'L' : 'M'}${x},${y}`;
  }).join(' ');
  const tickEvery = Math.max(1, Math.ceil(series.length / 9));
  const labels = series.map((row, index) => {
    if (index % tickEvery !== 0 && index !== series.length - 1) return '';
    const x = left + index * step + step / 2;
    return `<text x="${x}" y="${height - 18}" text-anchor="middle" fill="#5f574d" font-size="13">${esc(row.label)}</text>`;
  }).join('');
  const points = series.map((row, index) => {
    const x = left + index * step + step / 2;
    const y = bottom - (row.orders / maxOrders) * plotHeight;
    return `<circle cx="${x}" cy="${y}" r="3.5" fill="#fff" stroke="#9b6b28" stroke-width="2"><title>${row.orders} paid orders</title></circle>`;
  }).join('');

  return `<svg class="report-sales-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Paid sales bars and paid order trend">
    <defs><linearGradient id="reportSalesGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9ad5e"/><stop offset="1" stop-color="#9b6b28"/></linearGradient></defs>
    ${grid}${bars}<path d="${linePoints}" fill="none" stroke="#3b342a" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>${points}${labels}
  </svg>`;
}

function renderReportsPage(root, orders, products, inventoryData) {
  if (!Array.isArray(orders) || !Array.isArray(products) || !inventoryData || !Array.isArray(inventoryData.items)) {
    throw new Error('The reports API returned data in an unexpected format.');
  }

  const now = new Date();
  const defaultEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const defaultStart = new Date(defaultEnd);
  defaultStart.setDate(defaultStart.getDate() - 6);
  const startValue = reportDateKey(defaultStart);
  const endValue = reportDateKey(defaultEnd);
  const productById = new Map(products.map(product => [String(product.id), product]));

  const render = (fromValue, toValue, view) => {
    const start = new Date(`${fromValue}T00:00:00`);
    const end = new Date(`${toValue}T00:00:00`);
    if (!fromValue || !toValue || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
      const error = $('#reportFilterError');
      if (error) error.textContent = 'Choose a valid date range; the start date must be on or before the end date.';
      return;
    }

    const fromKey = reportDateKey(start), toKey = reportDateKey(end);
    const rangeOrders = orders.filter(order => {
      const created = new Date(order.created_at);
      if (Number.isNaN(created.getTime())) return false;
      const key = reportDateKey(created);
      return key >= fromKey && key <= toKey;
    });
    const paidOrders = rangeOrders.filter(order =>
      String(order.payment_status || '').toLowerCase() === 'paid' &&
      String(order.order_status || '').toLowerCase() !== 'cancelled'
    );
    const salesTotal = paidOrders.reduce((sum, order) => {
      const amount = Number(order.total);
      if (!Number.isFinite(amount) || amount < 0) throw new Error(`Invalid recorded total for order ${order.order_code || order.id}.`);
      return sum + amount;
    }, 0);
    const paidCount = paidOrders.length;
    const averageOrder = paidCount ? salesTotal / paidCount : 0;
    const itemTotals = new Map();
    const categoryTotals = new Map();
    const paymentTotals = new Map();
    let incompleteItemCount = 0;

    paidOrders.forEach(order => {
      const orderTotal = Number(order.total);
      const methodKey = String(order.payment_method || 'Unspecified').trim().toLowerCase();
      const methodName = {
        gcash: 'GCash',
        qrph: 'QRPh',
        cod: 'Cash on Delivery (COD)',
        cash_on_delivery: 'Cash on Delivery (COD)',
        online_banking: 'Online Banking'
      }[methodKey] || methodKey.replace(/_/g, ' ').replace(/\b\w/g, char => char.toUpperCase());
      const method = paymentTotals.get(methodName) || { orders: 0, sales: 0 };
      method.orders += 1;
      method.sales += orderTotal;
      paymentTotals.set(methodName, method);

      const orderItems = reportItems(order);
      if (!orderItems || !orderItems.length) {
        incompleteItemCount += 1;
        return;
      }
      orderItems.forEach(item => {
        const quantity = Number(item.quantity);
        const unitPrice = Number(item.unit_price ?? item.unitPrice);
        const product = productById.get(String(item.product_id));
        const name = String(item.name || product?.name || '').trim();
        if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0 || !name) {
          incompleteItemCount += 1;
          console.warn(`Skipped incomplete item details for report order ${order.order_code || order.id}.`);
          return;
        }
        const revenue = quantity * unitPrice;
        const categoryName = String(product?.category || 'Uncategorized');
        const currentItem = itemTotals.get(name) || { quantity: 0, revenue: 0 };
        currentItem.quantity += quantity;
        currentItem.revenue += revenue;
        itemTotals.set(name, currentItem);
        const category = categoryTotals.get(categoryName) || { sales: 0, orderIds: new Set() };
        category.sales += revenue;
        category.orderIds.add(String(order.id || order.order_code));
        categoryTotals.set(categoryName, category);
      });
    });

    const bestSellers = [...itemTotals.entries()].sort((a, b) => b[1].quantity - a[1].quantity || b[1].revenue - a[1].revenue).slice(0, 5);
    const categories = [...categoryTotals.entries()].sort((a, b) => b[1].sales - a[1].sales);
    const payments = [...paymentTotals.entries()].sort((a, b) => b[1].sales - a[1].sales);
    const seriesMap = new Map();
    for (let date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) {
      const bucketDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
      const key = reportBucketKey(bucketDate, view);
      if (!seriesMap.has(key)) {
        const labelDate = new Date(bucketDate);
        if (view === 'weekly') labelDate.setDate(labelDate.getDate() - ((labelDate.getDay() + 6) % 7));
        seriesMap.set(key, { key, label: reportBucketLabel(labelDate, view), sales: 0, orders: 0 });
      }
    }
    paidOrders.forEach(order => {
      const date = new Date(order.created_at);
      const key = reportBucketKey(date, view);
      const bucket = seriesMap.get(key);
      if (bucket) {
        bucket.sales += Number(order.total || 0);
        bucket.orders += 1;
      }
    });
    const series = [...seriesMap.values()];
    const recentOrders = rangeOrders.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 8);
    const inventory = inventoryData.items;
    const lowStock = inventory.filter(item => Number(item.quantity) <= Number(item.reorder_level));
    const maxStockQuantity = Math.max(...inventory.map(item => Number(item.quantity) || 0), 1);
    const generatedAt = new Date().toLocaleString();
    const dateRangeLabel = `${start.toLocaleDateString()} – ${end.toLocaleDateString()}`;
    const bestSellerName = bestSellers.length ? bestSellers[0][0] : 'No paid item sales';
    const reportWarning = incompleteItemCount
      ? `<p class="report-data-warning">${incompleteItemCount} paid order${incompleteItemCount === 1 ? '' : 's'} contain incomplete item details. Product and category breakdowns exclude those details; paid order totals remain based on recorded order totals.</p>`
      : '';

    const breakdownRows = [
      ...categories.map(([name, data]) => `<tr><td>Category</td><td>${esc(name)}</td><td>${data.orderIds.size}</td><td>${money(data.sales)}</td></tr>`),
      ...payments.map(([name, data]) => `<tr><td>Payment method</td><td>${esc(name)}</td><td>${data.orders}</td><td>${money(data.sales)}</td></tr>`)
    ].join('');
    const categoryMarkup = categories.length
      ? categories.map(([name, data]) => `<div class="report-breakdown-row"><span>${esc(name)} <small>${data.orderIds.size} ${data.orderIds.size === 1 ? 'order' : 'orders'}</small></span><strong>${money(data.sales)}</strong></div>`).join('')
      : '<p class="report-empty">No paid product details for this date range.</p>';
    const paymentMarkup = payments.length
      ? payments.map(([name, data]) => `<div class="report-breakdown-row"><span>${esc(name)} <small>${data.orders} paid ${data.orders === 1 ? 'order' : 'orders'}</small></span><strong>${money(data.sales)}</strong></div>`).join('')
      : '<p class="report-empty">No paid orders for this date range.</p>';
    const topMarkup = bestSellers.length
      ? bestSellers.map(([name, data], index) => `<li><span class="report-rank">${String(index + 1).padStart(2, '0')}</span><span class="report-product-name">${esc(name)}</span><span class="report-quantity">${data.quantity} sold</span><strong>${money(data.revenue)}</strong></li>`).join('')
      : '<li class="report-empty">No paid product sales for this date range.</li>';
    const recentMarkup = recentOrders.length
      ? recentOrders.map(order => `<tr><td>${esc(order.order_code || `#${order.id}`)}</td><td>${esc(order.customer_name || 'Customer')}</td><td>${money(order.total)}</td><td>${esc(new Date(order.created_at).toLocaleString())}</td><td><span class="report-status">${esc(String(order.payment_status || 'unknown').replace(/_/g, ' '))}</span></td></tr>`).join('')
      : '<tr><td colspan="5" class="report-empty">No orders found in the selected date range.</td></tr>';
    const inventoryMarkup = inventory.length
      ? inventory.slice(0, 6).map(item => {
        const quantity = Number(item.quantity) || 0;
        const isLow = quantity <= Number(item.reorder_level);
        const percent = Math.max(2, Math.min(100, quantity / maxStockQuantity * 100));
        return `<div class="report-stock-row"><div><span>${esc(item.item_name)}</span><strong>${quantity} ${esc(item.unit || '')}</strong></div><div class="report-stock-track"><i class="${isLow ? 'is-low' : ''}" style="width:${percent}%"></i></div></div>`;
      }).join('')
      : '<p class="report-empty">No inventory records are available.</p>';

    root.innerHTML = `<section class="reports-page">
      <header class="reports-heading">
        <div><span class="report-eyebrow">ICHIGO · BUSINESS INTELLIGENCE</span><h1>Sales Reports</h1><p>Review paid sales, order trends, and inventory from your recorded business data.</p></div>
        <div class="report-actions"><button type="button" class="report-action-btn" data-report-print>Print Report</button><button type="button" class="report-action-btn report-action-primary" data-report-print>Export / Save as PDF</button></div>
      </header>
      <div class="report-print-header">
        <div class="report-print-brand"><img src="/ichigo-logo.png" alt="ICHIGO logo"><div><strong>ICHIGO ORDERING SYSTEM</strong><span>Catarman, Northern Samar</span></div></div>
        <div class="report-print-title"><h1>Sales Performance Report</h1><span>Selected dates: ${esc(dateRangeLabel)}</span><span>Generated: ${esc(generatedAt)}</span></div>
      </div>
      <div class="report-controls report-no-print">
        <div class="report-date-controls">
          <label>View<select id="reportGranularity"><option value="daily"${view === 'daily' ? ' selected' : ''}>Daily</option><option value="weekly"${view === 'weekly' ? ' selected' : ''}>Weekly</option><option value="monthly"${view === 'monthly' ? ' selected' : ''}>Monthly</option></select></label>
          <label>From<input id="reportFrom" type="date" value="${esc(fromValue)}"></label>
          <label>To<input id="reportTo" type="date" value="${esc(toValue)}"></label>
          <button type="button" id="applyReportFilters" class="report-action-btn">Apply range</button>
        </div>
        <span id="reportFilterError" class="report-filter-error" role="alert"></span>
      </div>
      <div class="report-range-caption">Showing ${esc(view)} results · ${esc(dateRangeLabel)} · Paid sales exclude cancelled orders</div>
      ${reportWarning}
      <section class="report-kpi-grid">
        <article class="report-kpi"><span>Total Sales</span><strong>${paidCount ? money(salesTotal) : '—'}</strong><small>${paidCount ? `${paidCount} paid orders` : 'No paid sales in this range'}</small><i aria-hidden="true">₱</i></article>
        <article class="report-kpi"><span>Paid Orders</span><strong>${paidCount}</strong><small>Paid, non-cancelled orders</small><i aria-hidden="true">↗</i></article>
        <article class="report-kpi"><span>Average Order Value</span><strong>${paidCount ? money(averageOrder) : '—'}</strong><small>${paidCount ? 'Per paid order' : 'No paid orders to average'}</small><i aria-hidden="true">◉</i></article>
        <article class="report-kpi"><span>Best-Selling Product</span><strong class="report-kpi-product">${esc(bestSellerName)}</strong><small>${bestSellers.length ? `${bestSellers[0][1].quantity} units · ${money(bestSellers[0][1].revenue)}` : 'No product sales recorded'}</small><i aria-hidden="true">☆</i></article>
      </section>
      <div class="report-chart-grid">
        <section class="report-card report-sales-card"><div class="report-card-heading"><div><span class="report-card-icon">▥</span><h2>Sales Overview</h2></div><div class="report-legend"><span><i></i> Paid sales</span><span><i class="legend-line"></i> Paid orders</span></div></div>
          ${paidCount ? `<div class="report-chart-wrap">${renderReportSalesChart(series)}</div>` : '<div class="report-chart-empty">No paid sales to chart for the selected dates.</div>'}
        </section>
        <section class="report-card"><div class="report-card-heading"><div><span class="report-card-icon">♛</span><h2>Top-Selling Products</h2></div></div><ol class="report-top-list">${topMarkup}</ol></section>
      </div>
      <div class="report-breakdown-grid">
        <section class="report-card"><div class="report-card-heading"><div><span class="report-card-icon">◒</span><h2>Sales by Category</h2></div></div><div class="report-breakdown-list">${categoryMarkup}</div></section>
        <section class="report-card"><div class="report-card-heading"><div><span class="report-card-icon">▣</span><h2>Sales by Payment Method</h2></div></div><div class="report-breakdown-list">${paymentMarkup}</div></section>
      </div>
      <section class="report-card report-table-card"><div class="report-card-heading"><div><span class="report-card-icon">▤</span><h2>Sales Breakdown</h2></div></div>
        <div class="report-table-wrap"><table class="report-table"><thead><tr><th>Breakdown</th><th>Category / Method</th><th>Paid orders</th><th>Paid sales</th></tr></thead><tbody>${breakdownRows || '<tr><td colspan="4" class="report-empty">No paid sales breakdown for this date range.</td></tr>'}</tbody></table></div>
      </section>
      <div class="report-bottom-grid">
        <section class="report-card"><div class="report-card-heading"><div><span class="report-card-icon">▤</span><h2>Inventory Summary</h2></div></div>
          <div class="report-inventory-stats"><span>${inventory.length} tracked items</span><span>${lowStock.length} at or below reorder level</span><strong>Value ${money(inventoryData.totalValue)}</strong></div>
          <div class="report-stock-list">${inventoryMarkup}</div>
        </section>
        <section class="report-card report-table-card"><div class="report-card-heading"><div><span class="report-card-icon">◷</span><h2>Recent Orders</h2></div><span class="report-subtle">Latest ${recentOrders.length} in range</span></div>
          <div class="report-table-wrap"><table class="report-table"><thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Date</th><th>Payment</th></tr></thead><tbody>${recentMarkup}</tbody></table></div>
        </section>
      </div>
      <footer class="report-print-footer">ICHIGO Ordering System · Catarman, Northern Samar · Generated ${esc(generatedAt)}</footer>
    </section>`;

    root.querySelectorAll('[data-report-print]').forEach(button => button.onclick = () => window.print());
    $('#applyReportFilters').onclick = () => {
      const nextFrom = $('#reportFrom').value, nextTo = $('#reportTo').value, nextView = $('#reportGranularity').value;
      if (!nextFrom || !nextTo || nextFrom > nextTo) {
        $('#reportFilterError').textContent = 'Choose a valid date range; the start date must be on or before the end date.';
        return;
      }
      render(nextFrom, nextTo, nextView);
    };
  };

  render(startValue, endValue, 'daily');
}

function bindOverviewNavigation(container) {
  container.querySelectorAll('[data-overview-page]').forEach(button => {
    button.onclick = () => {
      const targetPage = Array.from(document.querySelectorAll('#portalNav .nav-btn'))
        .find(navButton => navButton.dataset.page === button.dataset.overviewPage);
      if (targetPage) targetPage.click();
    };
  });
}

function renderAdminOverview(root, summary, ordersResult, salesResult) {
  const allOrders = Array.isArray(ordersResult.data) ? ordersResult.data : null;
  const dailyRows = Array.isArray(salesResult.data) ? salesResult.data : null;
  const summaryOrders = summary && summary.orders ? summary.orders : {};
  const metricNumber = value => {
    const number = Number(value);
    return value === null || value === undefined || !Number.isFinite(number)
      ? '—'
      : number.toLocaleString();
  };
  const metricMoney = value => {
    const number = Number(value);
    return value === null || value === undefined || !Number.isFinite(number) ? '—' : money(number);
  };
  const errorMessage = result => result.error && result.error.message
    ? result.error.message
    : 'This data could not be loaded.';

  const byDayKey = new Map();
  if (dailyRows) {
    dailyRows.forEach(row => {
      const date = new Date(row.day);
      const amount = Number(row.paid_sales);
      if (Number.isNaN(date.getTime()) || !Number.isFinite(amount)) {
        console.warn('Skipping an invalid daily sales record in the overview chart.');
        return;
      }
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      byDayKey.set(key, {
        label: date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        value: amount
      });
    });
  }

  const now = new Date();
  const dailySeries = [];
  for (let offset = 6; offset >= 0; offset--) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    dailySeries.push(byDayKey.get(key) || {
      label: date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      value: 0
    });
  }
  const sevenDayPaidSales = dailySeries.reduce((total, day) => total + day.value, 0);

  const orderedOrders = allOrders
    ? [...allOrders].sort((a, b) => {
      const aDate = Date.parse(a.created_at);
      const bDate = Date.parse(b.created_at);
      return (Number.isFinite(bDate) ? bDate : 0) - (Number.isFinite(aDate) ? aDate : 0);
    })
    : null;

  const itemCounts = new Map();
  if (allOrders) {
    allOrders.forEach(order => {
      if (String(order.order_status || '').toLowerCase() === 'cancelled') return;
      let items;
      try {
        items = typeof order.items_json === 'string' ? JSON.parse(order.items_json) : order.items_json;
      } catch (error) {
        console.warn(`Skipping unreadable item details for order ${order.order_code || order.id}.`, error);
        return;
      }
      if (!Array.isArray(items)) return;
      items.forEach(item => {
        const name = String(item.name || '').trim();
        const quantity = Number(item.quantity);
        if (!name || !Number.isFinite(quantity) || quantity <= 0) return;
        itemCounts.set(name, (itemCounts.get(name) || 0) + quantity);
      });
    });
  }

  const topDrinkSeries = Array.from(itemCounts, ([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
    .slice(0, 5);
  const eligibleDispatchStatuses = new Set(['placed', 'pending_confirmation', 'confirmed', 'ready']);
  const pendingDispatch = allOrders
    ? allOrders.filter(order => order.fulfillment === 'delivery'
      && eligibleDispatchStatuses.has(String(order.order_status || '').toLowerCase())
      && !order.rider_id).length
    : null;
  const outForDelivery = allOrders
    ? allOrders.filter(order => order.fulfillment === 'delivery'
      && String(order.order_status || '').toLowerCase() === 'out_for_delivery').length
    : null;

  const recentOrdersMarkup = orderedOrders === null
    ? `<div class="overview-state overview-state-error">${esc(errorMessage(ordersResult))}</div>`
    : orderedOrders.length
      ? orderedOrders.slice(0, 4).map(order => {
        const status = String(order.order_status || 'placed').toLowerCase();
        const statusClass = status === 'out_for_delivery' ? 'out' : orderStatusGroup(order);
        const createdAt = new Date(order.created_at);
        const dateLabel = Number.isNaN(createdAt.getTime())
          ? 'Date unavailable'
          : createdAt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
        return `<article class="overview-order-row">
          <div class="overview-order-ref"><strong>${esc(order.order_code || `#${order.id}`)}</strong><small>${esc(dateLabel)}</small></div>
          <div class="overview-order-customer"><strong>${esc(order.customer_name || 'Customer name unavailable')}</strong><small>Customer</small></div>
          <strong class="overview-order-total">${order.total === null || order.total === undefined ? '—' : esc(money(order.total))}</strong>
          <span class="overview-status is-${statusClass}">${esc(orderStatusLabel(status))}</span>
        </article>`;
      }).join('')
      : '<div class="overview-state">No orders have been recorded yet.</div>';

  const salesChartMarkup = dailyRows === null
    ? `<div class="overview-state overview-state-error">${esc(errorMessage(salesResult))}</div>`
    : sevenDayPaidSales === 0
      ? '<div class="overview-state">No paid sales were recorded in the last seven days.</div>'
      : renderBarChartSvg(dailySeries, {
      height: 210,
      color: '#b77b2e',
      accent: '#e8bd68',
      labelLimit: 10,
      ariaLabel: 'Paid revenue by day for the last seven days',
      formatVal: value => '₱' + Number(value).toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 }),
      formatTooltip: value => money(value)
      });
  const topDrinksMarkup = allOrders === null
    ? `<div class="overview-state overview-state-error">${esc(errorMessage(ordersResult))}</div>`
    : topDrinkSeries.length
      ? renderBarChartSvg(topDrinkSeries, {
        height: 210,
        color: '#a66b27',
        accent: '#dfb65e',
        labelLimit: 9,
        ariaLabel: 'Top five drinks by cups ordered across non-cancelled orders',
        formatVal: value => `${value}x`
      })
      : '<div class="overview-state">No non-cancelled drink items are available to chart.</div>';
  const topDrinkListMarkup = topDrinkSeries.length
    ? `<ol class="overview-product-list">${topDrinkSeries.map((drink, index) => `
      <li><span>${String(index + 1).padStart(2, '0')}</span><strong title="${esc(drink.label)}">${esc(drink.label)}</strong><b>${metricNumber(drink.value)} cups</b></li>
    `).join('')}</ol>`
    : '';

  root.innerHTML = `
    <main class="overview-dashboard">
      <section class="overview-kpi-grid" aria-label="Business summary">
        <article class="overview-kpi">
          <span class="overview-kpi-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 5h16v14H4z"/><path d="M8 9h8M8 13h5M8 17h3"/></svg></span>
          <div class="overview-kpi-copy"><span>Total orders</span><strong>${metricNumber(summaryOrders.total_orders)}</strong><small>All recorded orders</small></div>
        </article>
        <article class="overview-kpi">
          <span class="overview-kpi-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3v18M17 7.5c0-1.6-2-2.5-5-2.5S7 6.1 7 8s1.5 2.7 5 3.5 5 1.8 5 3.8-2 3.2-5 3.2-5-1.2-5-3"/></svg></span>
          <div class="overview-kpi-copy"><span>Paid revenue</span><strong>${metricMoney(summary.revenue)}</strong><small>Payments marked paid</small></div>
        </article>
        <article class="overview-kpi">
          <span class="overview-kpi-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span>
          <div class="overview-kpi-copy"><span>Pending orders</span><strong>${metricNumber(summary.pending)}</strong><small>Orders not yet completed</small></div>
        </article>
        <article class="overview-kpi">
          <span class="overview-kpi-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 4h12l-1 16H7L6 4Z"/><path d="M8 4c0-2 8-2 8 0M9 10h6M10 14h4"/></svg></span>
          <div class="overview-kpi-copy"><span>Available drinks</span><strong>${metricNumber(summary.products)}</strong><small>Currently available on menu</small></div>
        </article>
      </section>

      <section class="overview-chart-grid" aria-label="Sales analytics">
        <article class="overview-panel">
          <header class="overview-panel-heading">
            <div><span class="overview-section-kicker">REVENUE</span><h2>Sales performance</h2></div>
            <span class="overview-panel-total">${metricMoney(sevenDayPaidSales)}<small>7-day paid sales</small></span>
          </header>
          <p class="overview-panel-description">Daily revenue from orders marked as paid over the last seven calendar days.</p>
          ${salesChartMarkup}
        </article>
        <article class="overview-panel">
          <header class="overview-panel-heading">
            <div><span class="overview-section-kicker">MENU INSIGHTS</span><h2>Top selling drinks</h2></div>
            <span class="overview-panel-note">Top 5</span>
          </header>
          <p class="overview-panel-description">Cups ordered across non-cancelled orders. Hover or focus a bar for its full product name.</p>
          ${topDrinksMarkup}
          ${topDrinkListMarkup}
        </article>
      </section>

      <section class="overview-lower-grid">
        <article class="overview-panel overview-operations">
          <header class="overview-panel-heading">
            <div><span class="overview-section-kicker">STORE WORKFLOW</span><h2>Business operations</h2></div>
          </header>
          <p class="overview-panel-description">Keep delivery moving, manage staff access, and review paid sales from the existing admin tools.</p>
          <div class="overview-quick-links">
            <button type="button" class="overview-quick-link" data-overview-page="Dispatch"><span class="overview-link-icon" aria-hidden="true">↗</span><span><strong>Dispatch</strong><small>Assign delivery orders</small></span></button>
            <button type="button" class="overview-quick-link" data-overview-page="Staff"><span class="overview-link-icon" aria-hidden="true">↗</span><span><strong>Staff</strong><small>Manage staff access</small></span></button>
            <button type="button" class="overview-quick-link" data-overview-page="Reports"><span class="overview-link-icon" aria-hidden="true">↗</span><span><strong>Reports</strong><small>Review paid sales</small></span></button>
          </div>
          <div class="overview-operations-facts">
            <div><span>Awaiting dispatch</span><strong>${pendingDispatch === null ? '—' : metricNumber(pendingDispatch)}</strong></div>
            <div><span>Out for delivery</span><strong>${outForDelivery === null ? '—' : metricNumber(outForDelivery)}</strong></div>
          </div>
          ${allOrders === null ? `<div class="overview-inline-error">${esc(errorMessage(ordersResult))}</div>` : ''}
        </article>

        <article class="overview-panel overview-recent">
          <header class="overview-panel-heading">
            <div><span class="overview-section-kicker">ORDER ACTIVITY</span><h2>Recent orders</h2></div>
            <button type="button" class="overview-text-link" data-overview-page="Orders">View all <span aria-hidden="true">→</span></button>
          </header>
          <div class="overview-recent-list">${recentOrdersMarkup}</div>
        </article>
      </section>
    </main>`;

  bindOverviewNavigation(root);
}

function renderProductManagement(root, products) {
  const isAvailable = product => product.available === true
    || product.available === 1
    || String(product.available).toLowerCase() === 'true';
  const categories = Array.from(new Set(products
    .map(product => String(product.category || '').trim())
    .filter(Boolean)))
    .sort((a, b) => a.localeCompare(b));
  const availableCount = products.filter(isAvailable).length;
  const outOfStockCount = products.length - availableCount;
  const categoryOptions = categories.map(category => `<option value="${esc(category)}"></option>`).join('');
  const cupIcon = '<span class="products-thumb-fallback" aria-hidden="true">🧋</span>';
  const imageMarkup = product => `<button type="button" class="products-thumb-wrap products-details-trigger" data-product-details="${esc(String(product.id))}" aria-label="View details for ${esc(product.name || 'product')}">${product.image_url ? `<img src="${esc(product.image_url)}" alt="" loading="lazy">` : ''}${cupIcon}</button>`;
  const pageSize = 10;
  let searchTerm = '';
  let activeCategory = -1;
  let availabilityFilter = 'all';
  let currentPage = 1;

  root.innerHTML = `
    <main class="products-dashboard">
      <section class="products-summary-grid" aria-label="Product summary">
        <article class="products-summary-card"><span class="products-summary-icon" aria-hidden="true">▤</span><div><span>Total Menu Items</span><strong>${products.length.toLocaleString()}</strong><small>Total items in catalog</small></div></article>
        <article class="products-summary-card"><span class="products-summary-icon is-available" aria-hidden="true">✓</span><div><span>Available Now</span><strong>${availableCount.toLocaleString()}</strong><small>Ready to order</small></div></article>
        <article class="products-summary-card"><span class="products-summary-icon is-unavailable" aria-hidden="true">–</span><div><span>Out of Stock</span><strong>${outOfStockCount.toLocaleString()}</strong><small>Marked unavailable</small></div></article>
      </section>

      <section class="products-panel products-inventory-panel">
        <header class="products-panel-heading products-inventory-heading">
          <div><span class="products-kicker">CATALOG</span><h2>Menu inventory <span class="products-total-pill">${products.length.toLocaleString()} products</span></h2></div>
        </header>
        <div class="products-toolbar">
          <div class="products-category-filters" role="group" aria-label="Filter products by category">
            <button type="button" class="products-category-chip is-active" data-category-index="-1" aria-pressed="true">All products <span>${products.length}</span></button>
            ${categories.map((category, index) => `<button type="button" class="products-category-chip" data-category-index="${index}" aria-pressed="false">${esc(category)} <span>${products.filter(product => String(product.category || '').trim() === category).length}</span></button>`).join('')}
          </div>
          <div class="products-search-filters">
            <label class="products-search-field"><span aria-hidden="true">⌕</span><input id="productsSearch" type="search" placeholder="Search product or category…" autocomplete="off"><span class="visually-hidden">Search products by name or category</span></label>
            <label class="products-availability-field"><span class="visually-hidden">Filter by availability</span><select id="productsAvailability"><option value="all">All availability</option><option value="available">Available</option><option value="out">Unavailable</option></select></label>
            <button type="button" class="products-secondary-btn products-clear-filters" id="productsClearFilters" disabled>Clear filters</button>
            <button type="button" class="products-primary-btn products-add-open" id="productAddOpen" aria-haspopup="dialog" aria-controls="productAddModal">＋ Add Milk Tea Product</button>
          </div>
        </div>
        <div class="products-table-wrap">
          <table class="products-table">
            <thead><tr><th scope="col">Product</th><th scope="col">Category</th><th scope="col">Price</th><th scope="col">Availability</th><th scope="col">Actions</th></tr></thead>
            <tbody id="productsTableBody"></tbody>
          </table>
        </div>
        <footer class="products-pagination" id="productsPagination"></footer>
      </section>
    </main>
    <div class="products-modal products-add-modal" id="productAddModal" hidden>
      <div class="products-modal-backdrop" data-product-add-close></div>
      <section class="products-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="productAddTitle">
        <header class="products-panel-heading"><div><span class="products-kicker">MENU MANAGEMENT</span><h2 id="productAddTitle">Add Milk Tea Product</h2><p>Product availability is separate from tracked inventory stock.</p></div><button type="button" class="products-modal-close" data-product-add-close aria-label="Close add product form">×</button></header>
        <form id="newProduct" class="products-form">
          <label class="products-field">Drink name<input name="name" required autocomplete="off" placeholder="e.g. Okinawa Brown Sugar Milk Tea"></label>
          <label class="products-field">Category<input name="category" list="productCategoryOptions" value="Milk Tea" required autocomplete="off" placeholder="Choose or enter a category"><datalist id="productCategoryOptions">${categoryOptions}</datalist></label>
          <label class="products-field">Price (₱)<input name="price" type="number" min="0.01" step="0.01" required inputmode="decimal" placeholder="115.00"></label>
          <label class="products-field">Availability<select name="available"><option value="true" selected>Available</option><option value="false">Unavailable</option></select></label>
          <div class="products-field products-image-field">
            <label for="newProductImageUrl">Product photo URL</label>
            <input id="newProductImageUrl" name="image_url" autocomplete="url" placeholder="Paste an image URL">
            <div class="products-image-preview" aria-live="polite">
              <img data-product-preview alt="Preview of the selected product image" hidden>
              <span data-product-preview-fallback>${cupIcon}<small>Image preview</small></span>
            </div>
          </div>
          <label class="products-field products-description-field">Description<textarea name="description" rows="2" placeholder="Describe the drink and its flavor."></textarea></label>
          <p class="products-form-message" id="newProductMessage" role="alert" aria-live="polite"></p>
          <div class="products-form-actions">
            <button type="submit" class="products-primary-btn">＋ Add product</button>
            <button type="button" class="products-secondary-btn" data-product-add-cancel>Cancel</button>
          </div>
        </form>
      </section>
    </div>
    <div class="products-modal" id="productEditModal" hidden>
      <div class="products-modal-backdrop" data-product-close></div>
      <section class="products-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="productEditTitle">
        <header class="products-panel-heading"><div><span class="products-kicker">MENU MANAGEMENT</span><h2 id="productEditTitle">Edit product</h2></div><button type="button" class="products-modal-close" data-product-close aria-label="Close edit form">×</button></header>
        <form id="productEditForm" class="products-form products-edit-form">
          <label class="products-field">Drink name<input name="name" required autocomplete="off"></label>
          <label class="products-field">Category<input name="category" list="editProductCategoryOptions" required autocomplete="off" placeholder="Choose or enter a category"><datalist id="editProductCategoryOptions">${categoryOptions}</datalist></label>
          <label class="products-field">Price (₱)<input name="price" type="number" min="0.01" step="0.01" required inputmode="decimal"></label>
          <label class="products-field">Availability<select name="available"><option value="true">Available</option><option value="false">Unavailable</option></select></label>
          <div class="products-field products-image-field">
            <label for="editProductImageUrl">Product photo URL</label>
            <input id="editProductImageUrl" name="image_url" autocomplete="url" placeholder="Paste an image URL">
            <div class="products-image-preview" aria-live="polite">
              <img data-product-preview alt="Preview of the selected product image" hidden>
              <span data-product-preview-fallback>${cupIcon}<small>Image preview</small></span>
            </div>
          </div>
          <label class="products-field products-description-field">Description<textarea name="description" rows="2"></textarea></label>
          <p class="products-form-message" id="editProductMessage" role="alert" aria-live="polite"></p>
          <div class="products-form-actions">
            <button type="submit" class="products-primary-btn">Save changes</button>
            <button type="button" class="products-secondary-btn" data-product-close>Cancel</button>
          </div>
        </form>
      </section>
    </div>
    <div class="products-modal products-details-modal" id="productDetailsModal" hidden>
      <div class="products-modal-backdrop" data-details-close></div>
      <section class="products-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="productDetailsTitle">
        <header class="products-panel-heading"><div><span class="products-kicker">MENU ITEM</span><h2 id="productDetailsTitle">Product details</h2></div><button type="button" class="products-modal-close" data-details-close aria-label="Close product details">×</button></header>
        <div class="products-detail-content" id="productDetailsContent"></div>
      </section>
    </div>
    <div class="products-modal products-confirm-modal" id="productDeleteModal" hidden>
      <div class="products-modal-backdrop" data-delete-close></div>
      <section class="products-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="productDeleteTitle">
        <header class="products-panel-heading"><div><span class="products-kicker">DELETE PRODUCT</span><h2 id="productDeleteTitle">Remove this menu item?</h2></div><button type="button" class="products-modal-close" data-delete-close aria-label="Close confirmation">×</button></header>
        <p class="products-delete-copy">This will remove <strong id="productDeleteName"></strong> from the menu. Historical order information will not be deleted.</p>
        <p class="products-form-message" id="productDeleteMessage" role="alert" aria-live="polite"></p>
        <div class="products-form-actions"><button type="button" class="products-action-btn is-delete" id="productDeleteConfirm">Delete product</button><button type="button" class="products-secondary-btn" data-delete-close>Cancel</button></div>
      </section>
    </div>`;

  const form = root.querySelector('#newProduct');
  const formMessage = root.querySelector('#newProductMessage');
  const addModal = root.querySelector('#productAddModal');
  const modal = root.querySelector('#productEditModal');
  const editForm = root.querySelector('#productEditForm');
  const bindImagePreview = previewForm => {
    const input = previewForm.querySelector('[name="image_url"]');
    const image = previewForm.querySelector('[data-product-preview]');
    const fallback = previewForm.querySelector('[data-product-preview-fallback]');
    const update = () => {
      const source = input.value.trim();
      image.hidden = true;
      fallback.hidden = false;
      if (!source) {
        image.removeAttribute('src');
        return;
      }
      image.onload = () => {
        if (input.value.trim() !== source) return;
        image.hidden = false;
        fallback.hidden = true;
      };
      image.onerror = () => {
        if (input.value.trim() !== source) return;
        image.hidden = true;
        fallback.hidden = false;
      };
      image.src = source;
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
    previewForm.addEventListener('reset', () => window.setTimeout(update, 0));
    return update;
  };
  const updateNewProductPreview = bindImagePreview(form);
  root.querySelector('#productAddOpen').onclick = () => {
    formMessage.textContent = '';
    addModal.hidden = false;
    updateModalScrollLock();
    form.elements.name.focus();
  };
  root.querySelector('[data-product-add-cancel]').onclick = () => {
    form.reset();
    formMessage.textContent = '';
    updateNewProductPreview();
    closeModal(addModal);
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const productData = Object.fromEntries(new FormData(form));
    productData.name = String(productData.name || '').trim();
    productData.category = String(productData.category || '').trim();
    productData.image_url = String(productData.image_url || '').trim();
    productData.available = productData.available === 'true';
    const submitButton = form.querySelector('[type="submit"]');
    submitButton.disabled = true;
    formMessage.textContent = '';
    try {
      await post('/products', productData);
      closeModal(addModal);
      await renderPage('Products');
      showStorefrontToast('Product added successfully.');
    } catch (error) {
      formMessage.textContent = error.message;
      submitButton.disabled = false;
    }
  };

  const detailsModal = root.querySelector('#productDetailsModal');
  const deleteModal = root.querySelector('#productDeleteModal');
  const allModals = [addModal, modal, detailsModal, deleteModal];
  const updateModalScrollLock = () => document.body.classList.toggle(
    'products-modal-open',
    allModals.some(openModal => !openModal.hidden)
  );
  const closeModal = targetModal => {
    targetModal.hidden = true;
    updateModalScrollLock();
  };
  const closeEditModal = () => closeModal(modal);
  const handleModalEscape = event => {
    if (event.key === 'Escape') closeModal(event.currentTarget);
  };
  allModals.forEach(openModal => openModal.addEventListener('keydown', handleModalEscape));
  root.querySelectorAll('[data-product-add-close]').forEach(button => {
    button.onclick = () => closeModal(addModal);
  });
  root.querySelectorAll('[data-product-close]').forEach(button => {
    button.onclick = closeEditModal;
  });
  modal.onclick = event => {
    if (event.target === modal.querySelector('.products-modal-backdrop')) closeEditModal();
  };
  const updateEditProductPreview = bindImagePreview(editForm);
  const openEditModal = product => {
    editForm.elements.name.value = product.name || '';
    editForm.elements.category.value = product.category || '';
    editForm.elements.price.value = product.price ?? '';
    editForm.elements.available.value = String(isAvailable(product));
    editForm.elements.image_url.value = product.image_url || '';
    editForm.elements.description.value = product.description || '';
    root.querySelector('#editProductMessage').textContent = '';
    modal.hidden = false;
    updateModalScrollLock();
    updateEditProductPreview();
    editForm.elements.name.focus();
  };
  editForm.onsubmit = async event => {
    event.preventDefault();
    if (!editForm.reportValidity()) return;
    const product = products.find(item => String(item.id) === String(modal.dataset.productId));
    if (!product) {
      root.querySelector('#editProductMessage').textContent = 'This product is no longer available. Refresh the list and try again.';
      return;
    }
    const productData = Object.fromEntries(new FormData(editForm));
    productData.name = String(productData.name || '').trim();
    productData.category = String(productData.category || '').trim();
    productData.image_url = String(productData.image_url || '').trim();
    productData.available = productData.available === 'true';
    const submitButton = editForm.querySelector('[type="submit"]');
    const message = root.querySelector('#editProductMessage');
    submitButton.disabled = true;
    message.textContent = '';
    try {
      await post('/products/' + encodeURIComponent(String(product.id)), productData, 'PATCH');
      closeEditModal();
      await renderPage('Products');
      showStorefrontToast('Product updated successfully.');
    } catch (error) {
      message.textContent = error.message;
      submitButton.disabled = false;
    }
  };

  const search = root.querySelector('#productsSearch');
  const availability = root.querySelector('#productsAvailability');
  const tableBody = root.querySelector('#productsTableBody');
  const pagination = root.querySelector('#productsPagination');
  const renderProductRows = () => {
    let matchingProducts = products.filter(product => {
      const searchable = `${product.name || ''} ${product.category || ''}`.toLocaleLowerCase();
      if (searchTerm && !searchable.includes(searchTerm)) return false;
      if (activeCategory >= 0 && String(product.category || '').trim() !== categories[activeCategory]) return false;
      if (availabilityFilter === 'available' && !isAvailable(product)) return false;
      if (availabilityFilter === 'out' && isAvailable(product)) return false;
      return true;
    });
    const pageCount = Math.ceil(matchingProducts.length / pageSize);
    currentPage = Math.min(currentPage, Math.max(pageCount, 1));
    const startIndex = (currentPage - 1) * pageSize;
    const visibleProducts = matchingProducts.slice(startIndex, startIndex + pageSize);
    tableBody.innerHTML = visibleProducts.length
      ? visibleProducts.map(product => {
        const availableProduct = isAvailable(product);
        const id = esc(String(product.id));
        const name = String(product.name || 'Unnamed product');
        return `<tr>
          <td data-label="Product"><div class="products-item">${imageMarkup(product)}<span class="products-item-copy"><button type="button" class="products-name-trigger" data-product-details="${id}">${esc(name)}</button><small>${esc(product.description || 'No description provided')}</small></span></div></td>
          <td data-label="Category"><span class="products-category-label">${esc(product.category || 'Uncategorized')}</span></td>
          <td data-label="Price"><strong class="products-price">${esc(money(product.price))}</strong></td>
          <td data-label="Availability"><div class="products-availability-control">
            <span class="products-availability ${availableProduct ? 'is-available' : 'is-unavailable'}"><i></i>${availableProduct ? 'Available' : 'Unavailable'}</span>
            <button type="button" class="products-availability-toggle ${availableProduct ? 'is-enabled' : ''}" role="switch" aria-checked="${availableProduct}" aria-label="${availableProduct ? 'Mark unavailable' : 'Make available'}: ${esc(name)}" data-toggle-product="${id}"><span></span></button>
          </div></td>
          <td data-label="Actions"><div class="products-row-actions">
            <button type="button" class="products-action-btn is-edit" data-product-id="${id}">✎ Edit</button>
            <button type="button" class="products-action-btn is-delete" data-delete-product="${id}">⌫ Delete</button>
          </div></td>
        </tr>`;
      }).join('')
      : '<tr><td class="products-empty-row" colspan="5">No products match these filters.</td></tr>';

    const firstShown = matchingProducts.length ? startIndex + 1 : 0;
    const lastShown = Math.min(startIndex + pageSize, matchingProducts.length);
    const pageNumbers = pageCount <= 7
      ? Array.from({ length: pageCount }, (_, index) => index + 1)
      : Array.from(new Set([1, currentPage - 1, currentPage, currentPage + 1, pageCount].filter(number => number >= 1 && number <= pageCount))).sort((a, b) => a - b);
    let previousNumber = 0;
    const pageButtons = pageNumbers.map(number => {
      const gap = previousNumber && number - previousNumber > 1 ? '<span class="products-page-gap">…</span>' : '';
      previousNumber = number;
      return `${gap}<button type="button" class="products-page-number ${number === currentPage ? 'is-current' : ''}" data-product-page="${number}" aria-current="${number === currentPage ? 'page' : 'false'}">${number}</button>`;
    }).join('');
    pagination.innerHTML = `
      <span class="products-pagination-count">Showing <strong>${firstShown}–${lastShown}</strong> of <strong>${matchingProducts.length}</strong> matching products <small>· ${products.length} total</small></span>
      <nav class="products-page-controls" aria-label="Product pages">
        <button type="button" class="products-page-step" data-product-page="${currentPage - 1}" ${currentPage <= 1 ? 'disabled' : ''}>‹ Previous</button>
        ${pageButtons}
        <button type="button" class="products-page-step" data-product-page="${currentPage + 1}" ${currentPage >= pageCount ? 'disabled' : ''}>Next ›</button>
      </nav>`;

    root.querySelectorAll('[data-product-page]').forEach(button => {
      button.onclick = () => {
        if (button.disabled) return;
        currentPage = Number(button.dataset.productPage);
        renderProductRows();
      };
    });
    root.querySelectorAll('.products-thumb-wrap img').forEach(image => {
      image.onload = () => image.parentElement.classList.add('is-loaded');
      image.onerror = () => image.remove();
      if (image.complete && image.naturalWidth > 0) image.parentElement.classList.add('is-loaded');
      else if (image.complete) image.remove();
    });
    root.querySelectorAll('[data-product-details]').forEach(button => {
      button.onclick = () => {
        const product = products.find(item => String(item.id) === button.dataset.productDetails);
        if (!product) return;
        const availableProduct = isAvailable(product);
        const content = root.querySelector('#productDetailsContent');
        content.innerHTML = `
          <div class="products-details-image">${product.image_url ? `<img src="${esc(product.image_url)}" alt="${esc(product.name || 'Product image')}">` : ''}<span class="products-thumb-fallback" ${product.image_url ? 'hidden' : ''} aria-hidden="true">🧋</span></div>
          <div class="products-details-copy"><span class="products-category-label">${esc(product.category || 'Uncategorized')}</span><h3>${esc(product.name || 'Unnamed product')}</h3><p>${esc(product.description || 'No description provided.')}</p><strong class="products-price">${esc(money(product.price))}</strong><span class="products-availability ${availableProduct ? 'is-available' : 'is-unavailable'}"><i></i>${availableProduct ? 'Available' : 'Unavailable'}</span></div>`;
        const image = content.querySelector('img');
        if (image) image.onerror = () => {
          image.remove();
          content.querySelector('.products-details-image .products-thumb-fallback').hidden = false;
        };
        detailsModal.hidden = false;
        updateModalScrollLock();
        detailsModal.querySelector('button[data-details-close]').focus();
      };
    });
    root.querySelectorAll('[data-product-id]').forEach(button => {
      button.onclick = () => {
        const product = products.find(item => String(item.id) === button.dataset.productId);
        if (!product) return;
        modal.dataset.productId = String(product.id);
        openEditModal(product);
      };
    });
    root.querySelectorAll('[data-toggle-product]').forEach(button => {
      button.onclick = async () => {
        const product = products.find(item => String(item.id) === button.dataset.toggleProduct);
        if (!product) return;
        button.disabled = true;
        try {
          await post('/products/' + encodeURIComponent(String(product.id)), {
            ...product,
            available: !isAvailable(product)
          }, 'PATCH');
          await renderPage('Products');
          showStorefrontToast(`"${product.name}" availability updated.`);
        } catch (error) {
          showStorefrontToast(error.message || 'Could not update product availability.');
          button.disabled = false;
        }
      };
    });
    root.querySelectorAll('[data-delete-product]').forEach(button => {
      button.onclick = async () => {
        const product = products.find(item => String(item.id) === button.dataset.deleteProduct);
        if (!product) return;
        deleteModal.dataset.productId = String(product.id);
        root.querySelector('#productDeleteName').textContent = product.name || 'this product';
        root.querySelector('#productDeleteMessage').textContent = '';
        root.querySelector('#productDeleteConfirm').disabled = false;
        deleteModal.hidden = false;
        updateModalScrollLock();
        root.querySelector('#productDeleteConfirm').focus();
      };
    });
  };

  const clearFilters = root.querySelector('#productsClearFilters');
  const updateClearFilters = () => {
    clearFilters.disabled = !searchTerm && activeCategory === -1 && availabilityFilter === 'all';
  };
  search.oninput = () => {
    searchTerm = search.value.trim().toLocaleLowerCase();
    currentPage = 1;
    updateClearFilters();
    renderProductRows();
  };
  availability.onchange = () => {
    availabilityFilter = availability.value;
    currentPage = 1;
    updateClearFilters();
    renderProductRows();
  };
  root.querySelectorAll('.products-category-chip').forEach(button => {
    button.onclick = () => {
      activeCategory = Number(button.dataset.categoryIndex);
      currentPage = 1;
      root.querySelectorAll('.products-category-chip').forEach(chip => {
        const selected = chip === button;
        chip.classList.toggle('is-active', selected);
        chip.setAttribute('aria-pressed', String(selected));
      });
      updateClearFilters();
      renderProductRows();
    };
  });
  clearFilters.onclick = () => {
    searchTerm = '';
    activeCategory = -1;
    availabilityFilter = 'all';
    currentPage = 1;
    search.value = '';
    availability.value = 'all';
    root.querySelectorAll('.products-category-chip').forEach(chip => {
      const selected = Number(chip.dataset.categoryIndex) === -1;
      chip.classList.toggle('is-active', selected);
      chip.setAttribute('aria-pressed', String(selected));
    });
    updateClearFilters();
    renderProductRows();
  };
  root.querySelectorAll('[data-details-close], [data-delete-close]').forEach(button => {
    button.onclick = () => closeModal(button.closest('.products-modal'));
  });
  const deleteConfirm = root.querySelector('#productDeleteConfirm');
  deleteConfirm.onclick = async () => {
    const product = products.find(item => String(item.id) === deleteModal.dataset.productId);
    if (!product) {
      root.querySelector('#productDeleteMessage').textContent = 'This product is no longer available. Refresh the list and try again.';
      return;
    }
    const message = root.querySelector('#productDeleteMessage');
    deleteConfirm.disabled = true;
    message.textContent = '';
    try {
      await api('/products/' + encodeURIComponent(String(product.id)), { method: 'DELETE' });
      closeModal(deleteModal);
      await renderPage('Products');
      showStorefrontToast('Product deleted successfully.');
    } catch (error) {
      message.textContent = error.message || 'Could not delete this product.';
      deleteConfirm.disabled = false;
    }
  };
  allModals.forEach(openModal => openModal.addEventListener('click', event => {
    if (event.target === openModal.querySelector('.products-modal-backdrop')) closeModal(openModal);
  }));
  renderProductRows();
  updateClearFilters();
}

function renderAdminStaff(root, staff) {
  const roleLabels = { admin: 'Admin', cashier: 'Cashier', rider: 'Rider' };
  const adminCount = staff.filter(member => member.role === 'admin').length;
  const currentUserId = String(currentUser?.id ?? '');
  const pageSize = 10;
  let searchTerm = '';
  let roleFilter = 'all';
  let currentPage = 1;

  const staffInitials = name => String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0])
    .join('')
    .toUpperCase() || 'ST';

  root.innerHTML = `
    <div class="staff-dashboard">
      <header class="staff-heading">
        <div>
          <span class="staff-eyebrow">TEAM MANAGEMENT</span>
          <h2>Staff management</h2>
          <p>Manage ICHIGO accounts and staff roles.</p>
        </div>
        <span class="staff-team-count">${staff.length} staff account${staff.length === 1 ? '' : 's'}</span>
      </header>

      <section class="staff-summary-grid" aria-label="Staff summary">
        <article class="staff-summary-card"><span class="staff-summary-icon">♙</span><div><span>Total staff</span><strong>${staff.length}</strong><small>Registered staff accounts</small></div></article>
        <article class="staff-summary-card"><span class="staff-summary-icon is-admin">♛</span><div><span>Admins</span><strong>${staff.filter(member => member.role === 'admin').length}</strong><small>Administrator accounts</small></div></article>
        <article class="staff-summary-card"><span class="staff-summary-icon is-cashier">▣</span><div><span>Cashiers</span><strong>${staff.filter(member => member.role === 'cashier').length}</strong><small>Cashier accounts</small></div></article>
        <article class="staff-summary-card"><span class="staff-summary-icon is-rider">⌁</span><div><span>Riders</span><strong>${staff.filter(member => member.role === 'rider').length}</strong><small>Rider accounts</small></div></article>
        <article class="staff-summary-card"><span class="staff-summary-icon is-status">◷</span><div><span>Active staff</span><strong aria-label="Unavailable">—</strong><small>Activation status not provided</small></div></article>
      </section>

      <section class="staff-panel">
        <div class="staff-panel-heading">
          <div>
            <span class="staff-eyebrow">ACCOUNT SETUP</span>
            <h2>Create staff account</h2>
            <p>Create a secure account with the appropriate staff role.</p>
          </div>
        </div>
        <form id="addStaffForm" class="staff-form" autocomplete="off">
          <label class="staff-field">Full name
            <input name="name" type="text" maxlength="120" placeholder="e.g. Juan Dela Cruz" autocomplete="name" required>
          </label>
          <label class="staff-field">Email address
            <input name="email" type="email" maxlength="160" placeholder="name@example.com" autocomplete="email" required>
          </label>
          <label class="staff-field staff-password-field">Password <span class="staff-field-hint">Minimum 8 characters</span>
            <span class="staff-password-control">
              <input id="staffPassword" name="password" type="password" minlength="8" autocomplete="new-password" aria-describedby="staffPasswordHint" required>
              <button type="button" class="staff-password-toggle" aria-label="Show password" aria-pressed="false">Show</button>
            </span>
            <span class="staff-password-meter" aria-hidden="true"><span id="staffPasswordMeter"></span></span>
            <small id="staffPasswordHint" class="staff-password-hint" aria-live="polite">Enter at least 8 characters.</small>
          </label>
          <label class="staff-field">Role
            <select name="role" required>
              <option value="cashier">Cashier</option>
              <option value="rider">Rider</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          <div class="staff-form-actions">
            <button type="submit" class="staff-primary-button">＋ Create account</button>
            <button type="reset" class="staff-secondary-button" id="staffFormCancel">Cancel</button>
          </div>
          <p id="staffFeedback" class="staff-feedback" role="status" aria-live="polite" hidden></p>
        </form>
      </section>

      <section class="staff-panel staff-list-panel">
        <div class="staff-list-heading">
          <div>
            <span class="staff-eyebrow">ACCOUNT DIRECTORY</span>
            <h2>Staff accounts</h2>
            <p>Search and manage staff access by role.</p>
          </div>
          <span class="staff-list-total">${staff.length} total</span>
        </div>
        <div class="staff-filters">
          <label class="staff-search-field">
            <span class="staff-filter-label">Search staff</span>
            <input id="staffSearch" type="search" placeholder="Search name or email" autocomplete="off">
          </label>
          <label class="staff-filter-field">
            <span class="staff-filter-label">Role</span>
            <select id="staffRoleFilter">
              <option value="all">All roles</option>
              <option value="admin">Admins</option>
              <option value="cashier">Cashiers</option>
              <option value="rider">Riders</option>
            </select>
          </label>
          <label class="staff-filter-field">
            <span class="staff-filter-label">Account status</span>
            <select id="staffStatusFilter" disabled aria-describedby="staffStatusHelp">
              <option>Status not provided</option>
            </select>
          </label>
        </div>
        <p id="staffStatusHelp" class="staff-status-note">The current staff API does not include an active/inactive field, so status filtering and activation controls are unavailable.</p>
        <div class="staff-table-wrap">
          <table class="staff-table">
            <thead><tr><th scope="col">Staff member</th><th scope="col">Email address</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody id="staffRows"></tbody>
          </table>
        </div>
        <div class="staff-list-footer">
          <span id="staffResultCount" class="staff-result-count"></span>
          <nav class="staff-pagination" aria-label="Staff pages">
            <button type="button" class="staff-page-button" id="staffPrevious" aria-label="Previous page">‹ Previous</button>
            <span id="staffPageStatus" aria-live="polite"></span>
            <button type="button" class="staff-page-button" id="staffNext" aria-label="Next page">Next ›</button>
          </nav>
        </div>
      </section>

      <dialog id="staffRoleDialog" class="staff-dialog">
        <form id="staffRoleForm" class="staff-dialog-card">
          <span class="staff-eyebrow">ACCOUNT ACCESS</span>
          <h2>Edit staff role</h2>
          <p id="staffRoleMember" class="staff-dialog-copy"></p>
          <label class="staff-field">Role
            <select name="role" required>
              <option value="admin">Admin</option>
              <option value="cashier">Cashier</option>
              <option value="rider">Rider</option>
            </select>
          </label>
          <div class="staff-dialog-actions">
            <button type="button" class="staff-secondary-button" data-staff-role-cancel>Cancel</button>
            <button type="submit" class="staff-primary-button">Continue</button>
          </div>
        </form>
      </dialog>

      <dialog id="staffConfirmDialog" class="staff-dialog">
        <div class="staff-dialog-card">
          <span class="staff-eyebrow">CONFIRM ACTION</span>
          <h2 id="staffConfirmTitle">Confirm change</h2>
          <p id="staffConfirmMessage" class="staff-dialog-copy"></p>
          <div class="staff-dialog-actions">
            <button type="button" class="staff-secondary-button" data-staff-confirm-cancel>Cancel</button>
            <button type="button" class="staff-primary-button is-danger" data-staff-confirm-accept>Confirm</button>
          </div>
        </div>
      </dialog>
    </div>`;

  const rows = root.querySelector('#staffRows');
  const search = root.querySelector('#staffSearch');
  const roleSelect = root.querySelector('#staffRoleFilter');
  const resultCount = root.querySelector('#staffResultCount');
  const pageStatus = root.querySelector('#staffPageStatus');
  const previous = root.querySelector('#staffPrevious');
  const next = root.querySelector('#staffNext');
  const feedback = root.querySelector('#staffFeedback');
  const form = root.querySelector('#addStaffForm');
  const passwordInput = root.querySelector('#staffPassword');
  const passwordHint = root.querySelector('#staffPasswordHint');
  const passwordMeter = root.querySelector('#staffPasswordMeter');
  const passwordToggle = root.querySelector('.staff-password-toggle');
  const roleDialog = root.querySelector('#staffRoleDialog');
  const roleForm = root.querySelector('#staffRoleForm');
  const confirmDialog = root.querySelector('#staffConfirmDialog');

  const showFeedback = (message, isError = false) => {
    feedback.textContent = message;
    feedback.hidden = !message;
    feedback.classList.toggle('is-error', isError);
  };

  const confirmAction = ({ title, message, label, danger = false }) => new Promise(resolve => {
    root.querySelector('#staffConfirmTitle').textContent = title;
    root.querySelector('#staffConfirmMessage').textContent = message;
    const accept = confirmDialog.querySelector('[data-staff-confirm-accept]');
    accept.textContent = label;
    accept.classList.toggle('is-danger', danger);
    const onClose = () => resolve(confirmDialog.returnValue === 'confirm');
    confirmDialog.addEventListener('close', onClose, { once: true });
    confirmDialog.querySelector('[data-staff-confirm-cancel]').onclick = () => confirmDialog.close('cancel');
    accept.onclick = () => confirmDialog.close('confirm');
    confirmDialog.oncancel = event => {
      event.preventDefault();
      confirmDialog.close('cancel');
    };
    confirmDialog.onclick = event => {
      if (event.target === confirmDialog) confirmDialog.close('cancel');
    };
    confirmDialog.showModal();
  });

  const renderRows = () => {
    const filtered = staff.filter(member => {
      const searchable = `${member.name || ''} ${member.email || ''}`.toLocaleLowerCase();
      return searchable.includes(searchTerm) && (roleFilter === 'all' || member.role === roleFilter);
    });
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    currentPage = Math.min(currentPage, totalPages);
    const start = (currentPage - 1) * pageSize;
    const pageRows = filtered.slice(start, start + pageSize);

    rows.innerHTML = pageRows.length ? pageRows.map(member => {
      const isCurrentUser = String(member.id) === currentUserId;
      const lastAdmin = member.role === 'admin' && adminCount <= 1;
      const roleClass = roleLabels[member.role] ? `is-${member.role}` : 'is-unknown';
      return `<tr>
        <td data-label="Staff member"><div class="staff-member-cell"><span class="staff-avatar" aria-hidden="true">${esc(staffInitials(member.name))}</span><div><strong>${esc(member.name || 'Unnamed staff')}</strong>${isCurrentUser ? '<small class="staff-you-label">Current account</small>' : ''}</div></div></td>
        <td data-label="Email address"><span class="staff-email">${esc(member.email || '—')}</span></td>
        <td data-label="Role"><span class="staff-role-badge ${roleClass}">${esc(roleLabels[member.role] || 'Unknown')}</span></td>
        <td data-label="Status"><span class="staff-status-badge is-untracked" title="The current API does not provide account activation status">Not tracked</span></td>
        <td data-label="Actions"><div class="staff-row-actions">
          ${isCurrentUser
            ? '<span class="staff-protected-label">Protected</span>'
            : `<button type="button" class="staff-row-button" data-staff-edit="${esc(member.id)}" ${lastAdmin ? 'disabled title="At least one administrator account must remain."' : ''}>Edit role</button>
              <button type="button" class="staff-row-button is-delete" data-staff-delete="${esc(member.id)}" ${lastAdmin ? 'disabled title="At least one administrator account must remain."' : ''}>Delete</button>`}
        </div></td>
      </tr>`;
    }).join('') : `<tr><td class="staff-empty-cell" colspan="5">${staff.length ? 'No staff accounts match these filters.' : 'No staff accounts are available.'}</td></tr>`;

    resultCount.textContent = `Showing ${filtered.length ? start + 1 : 0}–${Math.min(start + pageSize, filtered.length)} of ${filtered.length} matching · ${staff.length} total`;
    pageStatus.textContent = `Page ${currentPage} of ${totalPages}`;
    previous.disabled = currentPage <= 1;
    next.disabled = currentPage >= totalPages;
  };

  const updatePasswordFeedback = () => {
    const length = passwordInput.value.length;
    const progress = Math.min(100, Math.round((length / 8) * 100));
    passwordMeter.style.width = `${progress}%`;
    passwordMeter.classList.toggle('is-valid', length >= 8);
    passwordHint.textContent = length >= 8
      ? 'Meets the 8-character minimum.'
      : `${Math.max(0, 8 - length)} more character${8 - length === 1 ? '' : 's'} needed.`;
  };

  passwordInput.addEventListener('input', updatePasswordFeedback);
  passwordToggle.onclick = () => {
    const show = passwordInput.type === 'password';
    passwordInput.type = show ? 'text' : 'password';
    passwordToggle.textContent = show ? 'Hide' : 'Show';
    passwordToggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    passwordToggle.setAttribute('aria-pressed', String(show));
  };
  form.onreset = () => {
    setTimeout(() => {
      passwordInput.type = 'password';
      passwordToggle.textContent = 'Show';
      passwordToggle.setAttribute('aria-label', 'Show password');
      passwordToggle.setAttribute('aria-pressed', 'false');
      updatePasswordFeedback();
      showFeedback('');
    }, 0);
  };
  form.onsubmit = async event => {
    event.preventDefault();
    showFeedback('');
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await post('/staff', Object.fromEntries(new FormData(form)));
      await renderPage('Staff');
      const freshFeedback = root.querySelector('#staffFeedback');
      if (freshFeedback) {
        freshFeedback.textContent = 'Staff account created.';
        freshFeedback.hidden = false;
      }
    } catch (error) {
      showFeedback(error.message, true);
      submit.disabled = false;
    }
  };

  search.oninput = () => {
    searchTerm = search.value.trim().toLocaleLowerCase();
    currentPage = 1;
    renderRows();
  };
  roleSelect.onchange = () => {
    roleFilter = roleSelect.value;
    currentPage = 1;
    renderRows();
  };
  previous.onclick = () => {
    currentPage = Math.max(1, currentPage - 1);
    renderRows();
  };
  next.onclick = () => {
    currentPage += 1;
    renderRows();
  };

  rows.onclick = async event => {
    const button = event.target.closest('[data-staff-edit], [data-staff-delete]');
    if (!button) return;
    if (button.matches('[data-staff-edit]')) {
      const member = staff.find(item => String(item.id) === button.dataset.staffEdit);
      if (!member || String(member.id) === currentUserId || (member.role === 'admin' && adminCount <= 1)) return;
      roleForm.elements.role.value = member.role;
      roleForm.dataset.staffId = String(member.id);
      root.querySelector('#staffRoleMember').textContent = `${member.name} · ${member.email}`;
      roleDialog.showModal();
      return;
    }

    const member = staff.find(item => String(item.id) === button.dataset.staffDelete);
    if (!member || String(member.id) === currentUserId) return;
    if (member.role === 'admin' && adminCount <= 1) {
      showFeedback('At least one administrator account must remain.', true);
      return;
    }
    const accepted = await confirmAction({
      title: 'Delete staff account?',
      message: `This permanently deletes ${member.name}'s account. This cannot be undone, and existing records may depend on the account.`,
      label: 'Delete account',
      danger: true
    });
    if (!accepted) return;
    button.disabled = true;
    try {
      await api(`/staff/${encodeURIComponent(String(member.id))}`, { method: 'DELETE' });
      await renderPage('Staff');
      const freshFeedback = root.querySelector('#staffFeedback');
      if (freshFeedback) {
        freshFeedback.textContent = 'Staff account deleted.';
        freshFeedback.hidden = false;
      }
    } catch (error) {
      showFeedback(error.message, true);
      button.disabled = false;
    }
  };

  root.querySelector('[data-staff-role-cancel]').onclick = () => roleDialog.close();
  roleDialog.oncancel = event => {
    event.preventDefault();
    roleDialog.close();
  };
  roleForm.onsubmit = async event => {
    event.preventDefault();
    const member = staff.find(item => String(item.id) === roleForm.dataset.staffId);
    const nextRole = roleForm.elements.role.value;
    if (!member || String(member.id) === currentUserId) {
      roleDialog.close();
      showFeedback('Your own account cannot be changed here.', true);
      return;
    }
    if (member.role === nextRole) {
      roleDialog.close();
      return;
    }
    if (member.role === 'admin' && nextRole !== 'admin' && adminCount <= 1) {
      roleDialog.close();
      showFeedback('At least one administrator account must remain.', true);
      return;
    }
    roleDialog.close();
    const accepted = await confirmAction({
      title: 'Update staff role?',
      message: `Change ${member.name}'s role from ${roleLabels[member.role] || 'Unknown'} to ${roleLabels[nextRole]}.`,
      label: 'Update role'
    });
    if (!accepted) return;
    try {
      await post(`/staff/${encodeURIComponent(String(member.id))}/role`, { role: nextRole }, 'PATCH');
      await renderPage('Staff');
      const freshFeedback = root.querySelector('#staffFeedback');
      if (freshFeedback) {
        freshFeedback.textContent = 'Staff role updated.';
        freshFeedback.hidden = false;
      }
    } catch (error) {
      showFeedback(error.message, true);
    }
  };

  renderRows();
}

function renderAdminCustomers(root, customers, orders) {
  if (!Array.isArray(customers) || !Array.isArray(orders)) {
    throw new Error('Customer data could not be loaded.');
  }

  const VIP_ORDER_THRESHOLD = 10;
  const VIP_SPEND_THRESHOLD = 1500;
  const pageSize = 10;
  const customerById = new Map(customers.map(customer => [String(customer.id), customer]));
  const ordersByCustomerId = new Map();
  let invalidPaidTotals = 0;
  let searchTerm = '';
  let typeFilter = 'all';
  let sortMode = 'newest';
  let currentPage = 1;

  orders.forEach(order => {
    if (order.user_id === null || order.user_id === undefined) return;
    const customerId = String(order.user_id);
    if (!customerById.has(customerId)) return;
    if (!ordersByCustomerId.has(customerId)) ordersByCustomerId.set(customerId, []);
    ordersByCustomerId.get(customerId).push(order);
  });

  const customerStats = new Map();
  customers.forEach(customer => {
    const linkedOrders = (ordersByCustomerId.get(String(customer.id)) || [])
      .slice()
      .sort((a, b) => (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0));
    const paidOrders = [];
    let lifetimeSpend = 0;

    linkedOrders.forEach(order => {
      if (String(order.payment_status || '').toLowerCase() !== 'paid' ||
          String(order.order_status || '').toLowerCase() === 'cancelled') return;
      const rawTotal = order.total;
      const total = Number(rawTotal);
      if (rawTotal === null || rawTotal === undefined || String(rawTotal).trim() === '' ||
          !Number.isFinite(total) || total < 0) {
        invalidPaidTotals += 1;
        return;
      }
      paidOrders.push(order);
      lifetimeSpend += total;
    });

    const paidOrderCount = paidOrders.length;
    const type = paidOrderCount >= VIP_ORDER_THRESHOLD || lifetimeSpend >= VIP_SPEND_THRESHOLD
      ? 'vip'
      : paidOrderCount >= 2 ? 'repeat' : 'new';
    const phoneNumbers = [...new Set(linkedOrders
      .map(order => String(order.customer_phone || '').trim())
      .filter(Boolean))];
    customerStats.set(String(customer.id), {
      customer,
      linkedOrders,
      paidOrders,
      paidOrderCount,
      totalOrders: linkedOrders.length,
      lifetimeSpend,
      averageOrderValue: paidOrderCount ? lifetimeSpend / paidOrderCount : null,
      phoneNumbers,
      type
    });
  });

  const stats = [...customerStats.values()];
  const repeatBuyerCount = stats.filter(item => item.paidOrderCount >= 2).length;
  const newCustomerCount = stats.filter(item => item.paidOrderCount <= 1).length;
  const topSpender = stats
    .filter(item => item.paidOrderCount > 0)
    .sort((a, b) => b.lifetimeSpend - a.lifetimeSpend ||
      String(a.customer.name || '').localeCompare(String(b.customer.name || '')))[0] || null;

  const initials = name => String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0])
    .join('')
    .toUpperCase() || 'IC';
  const displayDate = (value, includeTime = false) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return date.toLocaleString(undefined, includeTime
      ? { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
      : { year: 'numeric', month: 'short', day: 'numeric' });
  };
  const customerMoney = value => `₱${Number(value).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
  const displayMoney = value => {
    if (value === null || value === undefined || String(value).trim() === '') return 'Unavailable';
    const amount = Number(value);
    return Number.isFinite(amount) && amount >= 0 ? customerMoney(amount) : 'Unavailable';
  };
  const customerTypeLabel = type => ({
    new: 'New Customer',
    repeat: 'Repeat Buyer',
    vip: 'VIP Customer'
  }[type] || 'New Customer');
  root.innerHTML = `
    <section class="customers-page">
      <header class="customers-heading">
        <div>
          <span class="customers-eyebrow">ICHIGO · CUSTOMER RELATIONSHIPS</span>
          <h1>Customer directory</h1>
          <p>Understand customer activity and review account-linked order history.</p>
        </div>
        <span class="customers-count-pill">${customers.length.toLocaleString()} customer${customers.length === 1 ? '' : 's'} total</span>
      </header>

      <section class="customers-summary-grid" aria-label="Customer analytics">
        <article class="customers-summary-card"><span class="customers-summary-icon">♙</span><div><span>Total customers</span><strong>${customers.length.toLocaleString()}</strong><small>Registered customer accounts</small></div></article>
        <article class="customers-summary-card"><span class="customers-summary-icon is-repeat">↻</span><div><span>Repeat buyers</span><strong>${repeatBuyerCount.toLocaleString()}</strong><small>2 or more paid, non-cancelled orders</small></div></article>
        <article class="customers-summary-card"><span class="customers-summary-icon is-new">✦</span><div><span>New customers</span><strong>${newCustomerCount.toLocaleString()}</strong><small>0–1 qualifying paid orders</small></div></article>
        <article class="customers-summary-card"><span class="customers-summary-icon is-top">♛</span><div><span>Top customer spend</span><strong>${topSpender ? esc(customerMoney(topSpender.lifetimeSpend)) : '—'}</strong><small>${topSpender ? `${esc(topSpender.customer.name)} · ${topSpender.paidOrderCount} qualifying orders` : 'No qualifying paid orders'}</small></div></article>
      </section>
      <p class="customers-analytics-note">Spend and loyalty use paid, non-cancelled orders with valid totals. VIP: 10+ qualifying orders or ₱1,500+ spend.</p>

      <section class="customers-directory-panel">
        <div class="customers-directory-heading">
          <div><span class="customers-eyebrow">CUSTOMER DIRECTORY</span><h2>Registered customers</h2></div>
          <button type="button" class="customers-export-button" id="customersExport">↓ Export customers</button>
        </div>
        <div class="customers-toolbar">
          <label class="customers-search-field">
            <span>Search customers</span>
            <input id="customersSearch" type="search" placeholder="Name, email, or order phone" autocomplete="off">
          </label>
          <label class="customers-toolbar-field">
            <span>Sort by</span>
            <select id="customersSort">
              <option value="newest">Newest customer</option>
              <option value="spend">Highest lifetime spend</option>
              <option value="orders">Most orders</option>
            </select>
          </label>
          <label class="customers-toolbar-field">
            <span>Customer type</span>
            <select id="customersTypeFilter">
              <option value="all">All customers</option>
              <option value="new">New customers</option>
              <option value="repeat">Repeat buyers</option>
              <option value="vip">VIP customers</option>
            </select>
          </label>
        </div>
        ${invalidPaidTotals ? `<p class="customers-data-warning" role="status">${invalidPaidTotals} paid order total${invalidPaidTotals === 1 ? ' was' : 's were'} invalid and excluded from spend and loyalty calculations.</p>` : ''}
        <div class="customers-table-wrap">
          <table class="customers-table">
            <thead><tr><th scope="col">Customer</th><th scope="col">Email address</th><th scope="col">Total orders</th><th scope="col">Lifetime spend</th><th scope="col">Customer type</th><th scope="col">Actions</th></tr></thead>
            <tbody id="customersTableBody"></tbody>
          </table>
        </div>
        <footer class="customers-table-footer">
          <span id="customersPageSummary" class="customers-page-summary" aria-live="polite"></span>
          <nav id="customersPagination" class="customers-pagination" aria-label="Customer pages"></nav>
        </footer>
      </section>
      <dialog id="customerDetailDialog" class="customers-dialog" aria-label="Customer details"></dialog>
    </section>`;

  const search = root.querySelector('#customersSearch');
  const sortSelect = root.querySelector('#customersSort');
  const typeSelect = root.querySelector('#customersTypeFilter');
  const tbody = root.querySelector('#customersTableBody');
  const pageSummary = root.querySelector('#customersPageSummary');
  const pagination = root.querySelector('#customersPagination');
  const detailDialog = root.querySelector('#customerDetailDialog');

  const sortedFilteredCustomers = () => {
    const filtered = stats.filter(item => {
      const searchable = [
        item.customer.name,
        item.customer.email,
        ...item.phoneNumbers
      ].join(' ').toLocaleLowerCase();
      const matchesType = typeFilter === 'all'
        || (typeFilter === 'repeat' ? item.paidOrderCount >= 2 : item.type === typeFilter);
      return searchable.includes(searchTerm) && matchesType;
    });
    const dateValue = customer => {
      const date = new Date(customer.created_at);
      return Number.isNaN(date.getTime()) ? 0 : date.getTime();
    };
    filtered.sort((a, b) => {
      if (sortMode === 'spend') return b.lifetimeSpend - a.lifetimeSpend || b.paidOrderCount - a.paidOrderCount;
      if (sortMode === 'orders') return b.totalOrders - a.totalOrders || b.lifetimeSpend - a.lifetimeSpend;
      return dateValue(b.customer) - dateValue(a.customer);
    });
    return filtered;
  };

  const renderCustomerRows = () => {
    const filtered = sortedFilteredCustomers();
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    currentPage = Math.min(currentPage, pageCount);
    const pageCustomers = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
    const start = filtered.length ? (currentPage - 1) * pageSize + 1 : 0;
    const end = Math.min(currentPage * pageSize, filtered.length);

    tbody.innerHTML = pageCustomers.length ? pageCustomers.map(item => {
      const customer = item.customer;
      return `<tr>
        <td data-label="Customer"><div class="customers-name-cell"><span class="customers-avatar" aria-hidden="true">${esc(initials(customer.name))}</span><div><strong>${esc(customer.name || 'Unnamed customer')}</strong><small>Joined ${esc(displayDate(customer.created_at))}</small></div></div></td>
        <td data-label="Email address"><span class="customers-email">${esc(customer.email || '—')}</span></td>
        <td data-label="Total orders"><strong class="customers-number">${item.totalOrders.toLocaleString()}</strong></td>
        <td data-label="Lifetime spend"><strong class="customers-spend">${esc(customerMoney(item.lifetimeSpend))}</strong><small class="customers-spend-caption">Paid, non-cancelled</small></td>
        <td data-label="Customer type"><span class="customers-loyalty-badge is-${item.type}">${customerTypeLabel(item.type)}</span></td>
        <td data-label="Actions"><button type="button" class="customers-view-button" data-customer-view="${esc(String(customer.id))}">View details</button></td>
      </tr>`;
    }).join('') : `<tr><td class="customers-empty-cell" colspan="6">${customers.length ? 'No customers match your search and filter.' : 'No registered customers yet.'}</td></tr>`;

    pageSummary.textContent = filtered.length
      ? `Showing ${start}–${end} of ${filtered.length.toLocaleString()} matching customers · ${customers.length.toLocaleString()} total`
      : `Showing 0 of 0 matching customers · ${customers.length.toLocaleString()} total`;
    pagination.innerHTML = `<button type="button" class="customers-page-button" data-customer-page="${Math.max(1, currentPage - 1)}" aria-label="Previous page" ${currentPage === 1 ? 'disabled' : ''}>‹ Previous</button><span>Page ${currentPage} of ${pageCount}</span><button type="button" class="customers-page-button" data-customer-page="${Math.min(pageCount, currentPage + 1)}" aria-label="Next page" ${currentPage === pageCount ? 'disabled' : ''}>Next ›</button>`;
  };

  const closeDetails = () => {
    if (detailDialog.open) detailDialog.close();
  };

  const openCustomerDetails = customerId => {
    const item = customerStats.get(String(customerId));
    if (!item) return;
    const customer = item.customer;
    const phone = item.phoneNumbers[0] || 'Not available on the customer profile';
    const orderHistory = item.linkedOrders.map(order => {
      const date = new Date(order.created_at);
      return { order, timestamp: Number.isNaN(date.getTime()) ? 0 : date.getTime() };
    }).sort((a, b) => b.timestamp - a.timestamp);
    const historyMarkup = orderHistory.length ? orderHistory.map(({ order }) => {
      const orderStatus = String(order.order_status || 'placed').toLowerCase();
      const paymentStatus = String(order.payment_status || 'unknown').toLowerCase();
      const orderStatusClass = orderStatus === 'cancelled'
        ? 'is-cancelled'
        : ['delivered', 'completed'].includes(orderStatus) ? 'is-completed'
          : orderStatus === 'out_for_delivery' ? 'is-delivery' : 'is-pending';
      const paymentStatusClass = paymentStatus === 'paid'
        ? 'is-paid'
        : paymentStatus === 'failed' ? 'is-failed'
          : paymentStatus === 'for_verification' ? 'is-review' : 'is-pending';
      const orderItems = reportItems(order);
      const itemMarkup = orderItems?.length ? orderItems.map(orderItem => {
        const name = orderItem && typeof orderItem === 'object' ? orderItem.name : orderItem;
        const quantity = orderItem && typeof orderItem === 'object' ? orderItem.quantity ?? 1 : 1;
        const options = orderItem && typeof orderItem === 'object'
          ? [orderItem.size, orderItem.sugar, orderItem.ice, ...(Array.isArray(orderItem.toppings) ? orderItem.toppings : [])].filter(Boolean).join(' · ')
          : '';
        return `<li><span><strong>${esc(name || 'Item')}</strong> ×${esc(String(quantity))}</span>${options ? `<small>${esc(options)}</small>` : ''}</li>`;
      }).join('') : '<li class="customers-no-items">Item details unavailable</li>';
      return `<article class="customers-order-card">
        <div class="customers-order-heading"><div><strong>${esc(order.order_code || `#${order.id}`)}</strong><small>${esc(displayDate(order.created_at, true))}</small></div><strong class="customers-order-amount">${esc(displayMoney(order.total))}</strong></div>
        <ul class="customers-order-items">${itemMarkup}</ul>
        <div class="customers-order-badges">
          <span class="customers-status-badge ${paymentStatusClass}">Payment · ${esc(orderStatusLabel(paymentStatus))}</span>
          <span class="customers-status-badge ${orderStatusClass}">Order · ${esc(orderStatusLabel(orderStatus))}</span>
          <span class="customers-fulfillment-badge">${esc(order.fulfillment || 'Fulfillment not recorded')}</span>
        </div>
      </article>`;
    }).join('') : '<p class="customers-history-empty">No orders are linked to this customer account.</p>';

    detailDialog.innerHTML = `<section class="customers-detail-card" role="document">
      <header class="customers-detail-heading">
        <div class="customers-profile">
          <span class="customers-avatar is-large" aria-hidden="true">${esc(initials(customer.name))}</span>
          <div><span class="customers-eyebrow">CUSTOMER PROFILE</span><h2 id="customerDetailTitle">${esc(customer.name || 'Unnamed customer')}</h2><p>${esc(customer.email || 'Email unavailable')}</p></div>
        </div>
        <button type="button" class="customers-detail-close" data-customer-close aria-label="Close customer details">×</button>
      </header>
      <div class="customers-profile-meta">
        <p><span>Customer ID</span><strong>#${esc(String(customer.id))}</strong></p>
        <p><span>Phone</span><strong>${esc(phone)}</strong></p>
        <p><span>Registered</span><strong>${esc(displayDate(customer.created_at))}</strong></p>
        <p><span>Loyalty</span><strong><span class="customers-loyalty-badge is-${item.type}">${customerTypeLabel(item.type)}</span></strong></p>
      </div>
      <section class="customers-detail-analytics" aria-label="Customer activity">
        <article><span>All orders</span><strong>${item.totalOrders.toLocaleString()}</strong></article>
        <article><span>Qualifying paid orders</span><strong>${item.paidOrderCount.toLocaleString()}</strong></article>
        <article><span>Lifetime spend</span><strong>${esc(customerMoney(item.lifetimeSpend))}</strong></article>
        <article><span>Average order value</span><strong>${item.averageOrderValue === null ? '—' : esc(customerMoney(item.averageOrderValue))}</strong></article>
      </section>
      <section class="customers-history-section">
        <div class="customers-history-heading"><div><span class="customers-eyebrow">ACCOUNT-LINKED ACTIVITY</span><h3>Order history</h3></div><span>${item.totalOrders.toLocaleString()} ${item.totalOrders === 1 ? 'order' : 'orders'}</span></div>
        <p class="customers-history-note">History is matched by customer ID. Lifetime spend excludes unpaid, cancelled, and invalid-total orders.</p>
        <div class="customers-order-history">${historyMarkup}</div>
      </section>
    </section>`;
    detailDialog.setAttribute('aria-labelledby', 'customerDetailTitle');
    detailDialog.showModal();
    detailDialog.querySelector('[data-customer-close]').onclick = closeDetails;
    detailDialog.oncancel = event => {
      event.preventDefault();
      closeDetails();
    };
    detailDialog.onclick = event => {
      if (event.target === detailDialog) closeDetails();
    };
  };

  tbody.onclick = event => {
    const button = event.target.closest('[data-customer-view]');
    if (button) openCustomerDetails(button.dataset.customerView);
  };
  pagination.onclick = event => {
    const button = event.target.closest('[data-customer-page]');
    if (!button || button.disabled) return;
    currentPage = Number(button.dataset.customerPage);
    renderCustomerRows();
  };
  search.oninput = () => {
    searchTerm = search.value.trim().toLocaleLowerCase();
    currentPage = 1;
    renderCustomerRows();
  };
  sortSelect.onchange = () => {
    sortMode = sortSelect.value;
    currentPage = 1;
    renderCustomerRows();
  };
  typeSelect.onchange = () => {
    typeFilter = typeSelect.value;
    currentPage = 1;
    renderCustomerRows();
  };
  root.querySelector('#customersExport').onclick = () => {
    const exportRows = sortedFilteredCustomers();
    const csvEscape = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csv = [
      ['Customer ID', 'Customer Name', 'Email Address', 'Total Orders', 'Qualifying Paid Orders', 'Lifetime Spend (PHP)', 'Customer Type', 'Registered'],
      ...exportRows.map(item => [
        item.customer.id,
        item.customer.name,
        item.customer.email,
        item.totalOrders,
        item.paidOrderCount,
        item.lifetimeSpend.toFixed(2),
        customerTypeLabel(item.type),
        item.customer.created_at
      ])
    ].map(row => row.map(csvEscape).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ichigo-customers-${reportDateKey(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  renderCustomerRows();
}

async function loadStoreAvailability() {
  try {
    return await api('/store-status');
  } catch (error) {
    return {
      unavailable: true,
      canOrder: false,
      isOpen: false,
      message: error.message || 'Store availability could not be verified.'
    };
  }
}

function renderAdminSettings(root, cfg, availability) {
  const days = [
    ['monday', 'Monday', 'Mon'],
    ['tuesday', 'Tuesday', 'Tue'],
    ['wednesday', 'Wednesday', 'Wed'],
    ['thursday', 'Thursday', 'Thu'],
    ['friday', 'Friday', 'Fri'],
    ['saturday', 'Saturday', 'Sat'],
    ['sunday', 'Sunday', 'Sun']
  ];
  const parseLegacyTime = value => {
    const match = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(String(value || '').trim());
    if (!match) return '';
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour < 1 || hour > 12 || minute > 59) return '';
    hour = (hour % 12) + (match[3].toUpperCase() === 'PM' ? 12 : 0);
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  };
  let weekly = {};
  let scheduleWarning = '';
  if (cfg.weekly_schedule) {
    try {
      weekly = typeof cfg.weekly_schedule === 'string'
        ? JSON.parse(cfg.weekly_schedule)
        : cfg.weekly_schedule;
      if (!weekly || typeof weekly !== 'object' || Array.isArray(weekly)) throw new Error();
    } catch {
      weekly = {};
      scheduleWarning = 'The saved weekly schedule could not be read. Review all days before saving.';
    }
  } else {
    const legacy = /^\s*(\d{1,2}:\d{2}\s*[AP]M)\s*[-–—]\s*(\d{1,2}:\d{2}\s*[AP]M)\s*$/i.exec(String(cfg.opening_hours || ''));
    const open = legacy && parseLegacyTime(legacy[1]);
    const close = legacy && parseLegacyTime(legacy[2]);
    if (open && close) {
      weekly = Object.fromEntries(days.map(([key]) => [key, { closed: false, open, close }]));
      scheduleWarning = 'Your existing daily hours are shown for each day. Adjust individual days and save to create a weekly schedule.';
    }
  }

  let schedule = Object.fromEntries(days.map(([key]) => {
    const entry = weekly[key];
    return [key, {
      closed: entry?.closed === true || entry?.closed === 'true',
      open: String(entry?.open || ''),
      close: String(entry?.close || '')
    }];
  }));
  let selectedScheduleDay = days.some(([key]) => key === availability?.day)
    ? availability.day
    : days[0][0];
  const formatSavedAt = value => {
    if (!value || Number.isNaN(new Date(value).getTime())) return 'Last saved time is not available.';
    return `Last saved ${new Date(value).toLocaleString('en-PH', {
      timeZone: 'Asia/Manila',
      dateStyle: 'medium',
      timeStyle: 'short'
    })}`;
  };
  const statusLabel = availability?.unavailable
    ? 'UNVERIFIED'
    : availability?.canOrder ? 'OPEN' : 'CLOSED';
  const statusMessage = availability?.unavailable
    ? availability.message
    : availability?.message || (availability?.canOrder
      ? 'Online ordering is available during today’s operating hours.'
      : 'Online ordering is currently closed.');

  root.innerHTML = `
    <section class="admin-settings-page">
      <header class="settings-page-heading">
        <div><span class="settings-eyebrow">BUSINESS CONFIGURATION</span><h1>Settings</h1><p>Manage your store profile, operating schedule, and delivery rules.</p></div>
        <span class="settings-status-pill ${availability?.unavailable ? 'is-unknown' : availability?.canOrder ? 'is-open' : 'is-closed'}"><i aria-hidden="true"></i>${statusLabel}</span>
      </header>
      <form id="adminSettingsForm" class="settings-form" novalidate>
        <div class="settings-top-grid">
          <section class="settings-card">
            <header class="settings-card-heading"><span class="settings-card-icon" aria-hidden="true">⌂</span><div><h2>Store Profile &amp; Contact</h2><p>Business details used across your store and customer messages.</p></div></header>
            <div class="settings-field-grid">
              <label class="settings-field">Store name<input name="store_name" type="text" maxlength="120" value="${esc(cfg.store_name || '')}" required autocomplete="organization"></label>
              <label class="settings-field">Store tagline<input name="welcome_message" type="text" maxlength="180" value="${esc(cfg.welcome_message || '')}" autocomplete="off"></label>
              <label class="settings-field">Contact phone<input name="phone" type="tel" maxlength="40" value="${esc(cfg.phone || '')}" autocomplete="tel"></label>
              <label class="settings-field">Business email<input name="business_email" type="email" maxlength="160" value="${esc(cfg.business_email || '')}" autocomplete="email"></label>
              <label class="settings-field is-wide">Store address<textarea name="store_address" rows="2" maxlength="500" autocomplete="street-address">${esc(cfg.store_address || '')}</textarea></label>
            </div>
          </section>

          <section class="settings-card settings-hours-card">
            <header class="settings-card-heading"><span class="settings-card-icon" aria-hidden="true">◷</span><div><h2>Operating Hours &amp; Ordering Status</h2><p>Set the weekly schedule and control online ordering.</p></div></header>
            <label class="settings-order-toggle">
              <span class="settings-toggle-copy"><strong>Accepting Orders</strong><small class="settings-live-status ${availability?.unavailable ? 'is-unknown' : availability?.canOrder ? 'is-open' : 'is-closed'}"><i aria-hidden="true"></i>${availability?.unavailable ? 'Ordering status could not be verified' : `Store is currently ${statusLabel} ${availability?.canOrder ? '& accepting online orders' : '& not accepting online orders'}`}</small></span>
              <input type="checkbox" name="accepting_orders" value="true" ${cfg.accepting_orders === undefined || !['false', '0', 'off'].includes(String(cfg.accepting_orders).toLowerCase()) ? 'checked' : ''}>
              <span class="settings-toggle-track" aria-hidden="true"></span>
            </label>
            ${scheduleWarning ? `<p class="settings-inline-note">${esc(scheduleWarning)}</p>` : ''}
            <div class="settings-schedule-heading"><strong>Opening Hours</strong><span>Catarman time · Asia/Manila</span></div>
            <div class="settings-schedule-editor">
              <label class="settings-time-field"><span>Opening Time</span><input type="time" name="selected_open_time" value="${esc(schedule[selectedScheduleDay].open)}" aria-label="Opening time"></label>
              <label class="settings-time-field"><span>Closing Time</span><input type="time" name="selected_close_time" value="${esc(schedule[selectedScheduleDay].close)}" aria-label="Closing time"></label>
              <label class="settings-day-closed-toggle"><input type="checkbox" name="selected_day_closed" ${schedule[selectedScheduleDay].closed ? 'checked' : ''}><span>Closed</span></label>
            </div>
            <div class="settings-schedule-heading settings-weekly-heading"><strong>Quick day pills / Weekly Schedule</strong></div>
            <div class="settings-weekly-pills" role="group" aria-label="Select a day to edit its hours">
              ${days.map(([key, label, short]) => `<button type="button" class="settings-day-pill${key === selectedScheduleDay ? ' is-selected' : ''}${schedule[key].closed ? ' is-closed' : ''}" data-schedule-day="${key}" aria-pressed="${key === selectedScheduleDay ? 'true' : 'false'}" aria-label="${label}${schedule[key].closed ? ', closed' : ', open'}"><i aria-hidden="true"></i>${short}</button>`).join('')}
            </div>
            <p class="settings-help">Select a day to edit its hours or mark it closed. Online ordering follows this schedule; cashier POS orders remain available.</p>
          </section>
        </div>

        <section class="settings-card settings-delivery-card">
          <header class="settings-card-heading"><span class="settings-card-icon" aria-hidden="true">⇢</span><div><h2>Delivery &amp; Order Rules</h2><p>Set delivery fees, minimum requirements, and customer ETAs.</p></div></header>
          <div class="settings-field-grid settings-delivery-grid">
            <label class="settings-field">Delivery fee <span class="settings-input-suffix"><span>₱</span><input name="delivery_fee" type="number" min="0" max="99999999.99" step="0.01" value="${esc(cfg.delivery_fee ?? '')}" inputmode="decimal"></span><small>${cfg.delivery_fee === undefined ? 'No fee is saved yet; delivery orders currently have no added charge.' : 'Current saved fee applied to new delivery orders.'} Enter 0 for free delivery.</small></label>
            <label class="settings-field">Minimum order amount <span class="settings-input-suffix"><span>₱</span><input name="minimum_order_amount" type="number" min="0" max="99999999.99" step="0.01" value="${esc(cfg.minimum_order_amount ?? '')}" placeholder="100.00" inputmode="decimal"></span><small>Configured minimum order value.</small></label>
            <label class="settings-field">Estimated delivery time<input name="estimated_delivery_time" type="text" maxlength="40" value="${esc(cfg.estimated_delivery_time ?? '')}" placeholder="25-40 mins"><small>Displayed estimate for customer orders.</small></label>
            <p class="settings-help settings-dispatch-note">Delivery dispatch operations automatically alert assigned riders upon order confirmation.</p>
            <details class="settings-additional-rules">
              <summary>Additional delivery settings</summary>
              <div class="settings-field-grid">
                <label class="settings-field">Delivery radius <span class="settings-input-suffix"><input name="delivery_radius_km" type="number" min="0" max="1000" step="0.1" value="${esc(cfg.delivery_radius_km ?? '')}" inputmode="decimal"><span>km</span></span><small>Maximum delivery distance configured for the store.</small></label>
                <label class="settings-field">Tax rate <span class="settings-input-suffix"><input name="tax_rate" type="number" min="0" max="100" step="0.01" value="${esc(cfg.tax_rate ?? '')}" inputmode="decimal"><span>%</span></span><small>Current saved tax setting. Order totals continue using existing backend rules.</small></label>
              </div>
            </details>
          </div>
        </section>

        <footer class="settings-form-footer">
          <div class="settings-save-meta"><span id="settingsSavedAt">${esc(formatSavedAt(cfg.saved_at))}</span><span id="settingsDirtyState" aria-live="polite">No unsaved changes</span></div>
          <div class="settings-form-actions"><button type="button" class="settings-reset-btn" id="settingsReset" disabled>Reset changes</button><button type="submit" class="settings-save-btn" id="settingsSave" disabled>Save settings</button></div>
        </footer>
        <p id="settingsFeedback" class="settings-feedback" role="status" aria-live="polite"></p>
      </form>
    </section>`;

  const form = root.querySelector('#adminSettingsForm');
  const feedback = root.querySelector('#settingsFeedback');
  const saveButton = root.querySelector('#settingsSave');
  const resetButton = root.querySelector('#settingsReset');
  const toggle = form.elements.accepting_orders;
  const openingTime = form.elements.selected_open_time;
  const closingTime = form.elements.selected_close_time;
  const dayClosed = form.elements.selected_day_closed;

  const syncSelectedSchedule = () => {
    const selected = schedule[selectedScheduleDay];
    selected.closed = dayClosed.checked;
    if (!selected.closed) {
      selected.open = openingTime.value;
      selected.close = closingTime.value;
    }
  };
  const renderSelectedSchedule = () => {
    const selected = schedule[selectedScheduleDay];
    openingTime.value = selected.open;
    closingTime.value = selected.close;
    dayClosed.checked = selected.closed;
    openingTime.disabled = selected.closed;
    closingTime.disabled = selected.closed;
    openingTime.required = !selected.closed;
    closingTime.required = !selected.closed;
    form.querySelectorAll('[data-schedule-day]').forEach(button => {
      const key = button.dataset.scheduleDay;
      const day = schedule[key];
      const label = days.find(([dayKey]) => dayKey === key)?.[1] || key;
      button.classList.toggle('is-selected', key === selectedScheduleDay);
      button.classList.toggle('is-closed', day.closed);
      button.setAttribute('aria-pressed', key === selectedScheduleDay ? 'true' : 'false');
      button.setAttribute('aria-label', `${label}${day.closed ? ', closed' : ', open'}`);
    });
  };

  const collectValues = () => {
    syncSelectedSchedule();
    const values = Object.fromEntries(new FormData(form));
    values.accepting_orders = toggle.checked ? 'true' : 'false';
    delete values.selected_open_time;
    delete values.selected_close_time;
    delete values.selected_day_closed;
    values.weekly_schedule = JSON.stringify(Object.fromEntries(days.map(([key]) => {
      const entry = schedule[key];
      return [key, {
        closed: entry.closed,
        open: entry.closed ? '' : entry.open,
        close: entry.closed ? '' : entry.close
      }];
    })));
    ['delivery_fee', 'minimum_order_amount', 'estimated_delivery_time'].forEach(name => {
      if (String(values[name] ?? '').trim() === '') delete values[name];
    });
    return values;
  };
  let savedValues = collectValues();

  const updateDirtyState = () => {
    adminSettingsDirty = JSON.stringify(collectValues()) !== JSON.stringify(savedValues);
    root.querySelector('#settingsDirtyState').textContent = adminSettingsDirty ? 'Unsaved changes' : 'No unsaved changes';
    saveButton.disabled = !adminSettingsDirty;
    resetButton.disabled = !adminSettingsDirty;
  };

  const updateScheduleControls = () => {
    syncSelectedSchedule();
    renderSelectedSchedule();
    updateDirtyState();
  };

  form.querySelectorAll('[data-schedule-day]').forEach(button => {
    button.addEventListener('click', () => {
      syncSelectedSchedule();
      selectedScheduleDay = button.dataset.scheduleDay;
      renderSelectedSchedule();
      updateDirtyState();
    });
  });
  dayClosed.addEventListener('change', updateScheduleControls);
  form.addEventListener('input', updateDirtyState);
  form.addEventListener('change', updateDirtyState);

  resetButton.onclick = () => {
    ['store_name', 'welcome_message', 'phone', 'business_email', 'store_address', 'delivery_fee', 'minimum_order_amount', 'estimated_delivery_time', 'delivery_radius_km', 'tax_rate']
      .forEach(name => { form.elements[name].value = savedValues[name] ?? ''; });
    toggle.checked = savedValues.accepting_orders === 'true';
    schedule = JSON.parse(savedValues.weekly_schedule);
    selectedScheduleDay = days.some(([key]) => key === availability?.day)
      ? availability.day
      : days[0][0];
    renderSelectedSchedule();
    updateDirtyState();
    feedback.className = 'settings-feedback';
    feedback.textContent = 'Changes reset to the last saved settings.';
  };

  form.onsubmit = async event => {
    event.preventDefault();
    feedback.className = 'settings-feedback';
    feedback.textContent = '';
    const clearedSavedSetting = [
      ['delivery_fee', 'Delivery fee'],
      ['minimum_order_amount', 'Minimum order amount'],
      ['estimated_delivery_time', 'Estimated delivery time']
    ].find(([name]) => savedValues[name] !== undefined && form.elements[name].value.trim() === '');
    if (clearedSavedSetting) {
      feedback.className = 'settings-feedback is-error';
      feedback.textContent = `${clearedSavedSetting[1]} cannot be blank. Restore the saved value or enter a new one.`;
      form.elements[clearedSavedSetting[0]].focus();
      return;
    }
    if (!form.reportValidity()) return;

    const values = collectValues();
    const selectedSchedule = JSON.parse(values.weekly_schedule);
    for (const [key, label] of days) {
      const entry = selectedSchedule[key];
      if (entry.closed) continue;
      if (!entry.open || !entry.close || entry.close <= entry.open) {
        feedback.className = 'settings-feedback is-error';
        feedback.textContent = `${label}: closing time must be later than opening time.`;
        return;
      }
    }

    saveButton.disabled = true;
    resetButton.disabled = true;
    saveButton.textContent = 'Saving…';
    feedback.className = 'settings-feedback is-saving';
    feedback.textContent = 'Saving settings…';
    try {
      const result = await post('/settings', values, 'PUT');
      savedValues = values;
      adminSettingsDirty = false;
      root.querySelector('#settingsDirtyState').textContent = 'No unsaved changes';
      root.querySelector('#settingsSavedAt').textContent = formatSavedAt(result.saved_at);
      const refreshedAvailability = await loadStoreAvailability();
      storeAvailabilityState = refreshedAvailability;
      const statusPill = root.querySelector('.settings-status-pill');
      statusPill.className = `settings-status-pill ${refreshedAvailability.unavailable ? 'is-unknown' : refreshedAvailability.canOrder ? 'is-open' : 'is-closed'}`;
      statusPill.innerHTML = `<i aria-hidden="true"></i>${refreshedAvailability.unavailable ? 'UNVERIFIED' : refreshedAvailability.canOrder ? 'OPEN' : 'CLOSED'}`;
      const liveStatus = root.querySelector('.settings-live-status');
      liveStatus.className = `settings-live-status ${refreshedAvailability.unavailable ? 'is-unknown' : refreshedAvailability.canOrder ? 'is-open' : 'is-closed'}`;
      liveStatus.innerHTML = `<i aria-hidden="true"></i>${refreshedAvailability.unavailable ? 'Ordering status could not be verified' : `Store is currently ${refreshedAvailability.canOrder ? 'OPEN & accepting online orders' : 'CLOSED & not accepting online orders'}`}`;
      feedback.className = refreshedAvailability.unavailable
        ? 'settings-feedback is-warning'
        : 'settings-feedback is-success';
      feedback.textContent = refreshedAvailability.unavailable
        ? `Settings saved, but availability could not be refreshed: ${refreshedAvailability.message}`
        : 'Settings saved successfully.';
    } catch (error) {
      feedback.className = 'settings-feedback is-error';
      feedback.textContent = error.message || 'Could not save settings. Please try again.';
      adminSettingsDirty = true;
      updateDirtyState();
    } finally {
      saveButton.textContent = 'Save settings';
      updateDirtyState();
    }
  };

  updateScheduleControls();
  adminSettingsDirty = false;
  saveButton.disabled = true;
  resetButton.disabled = true;
}

async function renderPage(page) {
  const renderSessionVersion = authSessionVersion;
  if (cashierQueueRefreshTimer !== null) {
    window.clearInterval(cashierQueueRefreshTimer);
    cashierQueueRefreshTimer = null;
  }
  document.body.classList.toggle('overview-mode', page === 'Overview');
  const isCashierPOSPage = page === 'POS' && currentUser?.role === 'cashier';
  document.body.classList.toggle('cashier-pos-mode', isCashierPOSPage);
  document.body.classList.remove('cashier-pos-print-mode');
  if (!isCashierPOSPage) {
    if (cashierPOSKeyHandler) document.removeEventListener('keydown', cashierPOSKeyHandler);
    cashierPOSKeyHandler = null;
    cashierPOSRender = null;
  }
  document.body.classList.toggle('cashier-active-queue-mode', page === 'Active Queue' && currentUser?.role === 'cashier');
  document.body.classList.toggle('cashier-history-mode', page === 'Order History' && currentUser?.role === 'cashier');
  document.body.classList.toggle('admin-products-mode', page === 'Products' && ['admin', 'cashier'].includes(currentUser?.role));
  document.body.classList.remove('products-modal-open');
  document.body.classList.toggle('admin-staff-mode', page === 'Staff' && currentUser?.role === 'admin');
  document.body.classList.toggle('admin-customers-mode', page === 'Customers' && currentUser?.role === 'admin');
  document.body.classList.toggle('admin-settings-mode', page === 'Settings' && currentUser?.role === 'admin');
  document.body.classList.toggle('customer-settings-mode', page === 'Settings' && currentUser?.role === 'customer');
  document.body.classList.toggle('admin-payments-mode', page === 'Payments' && currentUser?.role === 'admin');
  document.body.classList.toggle('reports-mode', page === 'Reports');
  document.body.classList.toggle('reviews-mode', page === 'Reviews' && currentUser?.role === 'customer');
  document.body.classList.toggle('customer-profile-mode', page === 'Profile' && currentUser?.role === 'customer');
  document.body.classList.toggle('customer-orders-mode', page === 'My Orders' && currentUser?.role === 'customer');
  document.body.classList.toggle('inventory-mode', page === 'Inventory');
  document.body.classList.toggle('orders-mode', page === 'Orders');
  document.body.classList.toggle('dispatch-mode', page === 'Dispatch');
  highlightNav(page);
  const root = $('#dashboard');
  const pageBanner = document.querySelector('.page-banner');
  if (pageBanner && page === 'Overview') {
    if (!pageBanner.querySelector('.overview-header-actions')) {
      pageBanner.insertAdjacentHTML('beforeend', `<div class="overview-header-actions">
        <button type="button" class="overview-action is-secondary" data-overview-page="Orders"><span aria-hidden="true">▤</span>Manage orders</button>
        <button type="button" class="overview-action is-primary" data-overview-page="Reports"><span aria-hidden="true">↗</span>View reports</button>
      </div>`);
    }
    bindOverviewNavigation(pageBanner);
  } else if (pageBanner) {
    const overviewActions = pageBanner.querySelector('.overview-header-actions');
    if (overviewActions) overviewActions.remove();
  }
  root.innerHTML = isCashierPOSPage
    ? '<div class="cashier-pos-loading" role="status">Loading products and preparing the order panel…</div>'
    : currentUser?.role === 'cashier' && page === 'Active Queue'
    ? cashierQueueLoadingMarkup()
    : currentUser?.role === 'cashier' && page === 'Order History'
      ? cashierHistoryLoadingMarkup()
    : '<div class="empty">Loading ICHIGO workspace…</div>';
  try {
    if (page === 'Overview') {
      const readOptionalData = request => request
        .then(data => ({ data }))
        .catch(error => ({ error }));
      const [summary, ordersResult, salesResult] = await Promise.all([
        api('/admin/summary'),
        readOptionalData(api('/orders')),
        readOptionalData(api('/reports/daily'))
      ]);
      renderAdminOverview(root, summary, ordersResult, salesResult);
    }
    else if (page === 'Products') {
      const ps = await api('/products');
      if (!Array.isArray(ps)) throw new Error('Product data could not be loaded.');
      if (currentUser && ['admin', 'cashier'].includes(currentUser.role)) {
        renderProductManagement(root, ps);
      } else {
        root.innerHTML = '<div class="empty">Product management is only available to Admin and Cashier accounts.</div>';
      }
    }
    else if (page === 'POS') {
      if (!isCashierPOSPage) {
        root.innerHTML = '<div class="empty">The point of sale is only available to Cashier accounts.</div>';
      } else {
        const [products, availability] = await Promise.all([
          api('/products'),
          loadStoreAvailability()
        ]);
        if (!Array.isArray(products)) throw new Error('Product data could not be loaded.');
        storeAvailabilityState = availability;
        cashierPOSState = cashierPOSState || createCashierPOSState();
        renderCashierPOS(root, products, availability);
      }
    }
    else if (page === 'Inventory') {
      const [inv, sups] = await Promise.all([api('/inventory'), api('/suppliers')]);
      const seenInventoryIds = new Set();
      const invItems = (inv.items || []).filter(item => {
        if (item.id === undefined || item.id === null) return true;
        const id = String(item.id);
        if (seenInventoryIds.has(id)) return false;
        seenInventoryIds.add(id);
        return true;
      });
      const quantityLabel = value => Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
      const chartItems = invItems
        .map((item, index) => ({ item, index }))
        .sort((a, b) => (Number(b.item.quantity) || 0) - (Number(a.item.quantity) || 0) || a.index - b.index)
        .slice(0, 7)
        .map(({ item }) => item);
      const maxQuantity = Math.max(...chartItems.map(item => Number(item.quantity) || 0), 0);
      const chartMagnitude = Math.pow(10, Math.floor(Math.log10(maxQuantity || 1)));
      const chartFraction = maxQuantity / chartMagnitude;
      const chartMultiplier = chartFraction <= 1 ? 1 : chartFraction <= 2 ? 2 : chartFraction <= 2.5 ? 2.5 : chartFraction <= 5 ? 5 : 10;
      const chartMaximum = maxQuantity ? chartMultiplier * chartMagnitude : 1;
      const chartTicks = [1, 0.75, 0.5, 0.25, 0].map(value => quantityLabel(chartMaximum * value));
      const stockChart = invItems.length
        ? `<div class="inventory-chart-display">
          <div class="inventory-chart-y-axis" aria-hidden="true"><div class="inventory-chart-ticks">${chartTicks.map(tick => `<span>${tick}</span>`).join('')}</div></div>
          <div class="inventory-chart-plot">
            <div class="inventory-chart-gridlines" aria-hidden="true">${[0, 25, 50, 75, 100].map(position => `<i style="top:${position}%"></i>`).join('')}</div>
            <div class="inventory-chart-columns" style="grid-template-columns:repeat(${chartItems.length},minmax(0,1fr))">${chartItems.map(item => {
          const quantity = Number(item.quantity) || 0;
          const reorderLevel = Number(item.reorder_level) || 0;
          const isLow = quantity <= reorderLevel;
          const height = Math.max(0, Math.min(100, quantity / chartMaximum * 100));
          return `<div class="inventory-chart-column">
            <span class="inventory-bar-value">${quantityLabel(quantity)}</span>
            <div class="inventory-bar-track" role="progressbar" aria-label="${esc(item.item_name)} stock level" aria-valuenow="${quantity}" aria-valuemin="0" aria-valuemax="${chartMaximum}"><i class="${isLow ? 'is-low' : ''}" style="height:${height}%;width:${height}%"></i></div>
            <span class="inventory-bar-label" title="${esc(item.item_name)}">${esc(item.item_name)}</span>
            <small class="inventory-bar-unit">${esc(item.unit || '')}</small>
          </div>`;
        }).join('')}</div>
          </div>
        </div><p class="inventory-chart-caption">${chartItems.length < invItems.length ? `Showing the ${chartItems.length} highest on-hand quantities of ${invItems.length} tracked items.` : 'Current on-hand quantities across tracked items.'}</p>`
        : '<div class="inventory-empty">No inventory records yet. Add your first stock item below.</div>';
      const stockRows = invItems.length
        ? invItems.map(item => {
          const quantity = Number(item.quantity) || 0;
          const isLow = quantity <= (Number(item.reorder_level) || 0);
          const searchable = [item.item_name, item.category, item.unit, item.supplier_name].filter(Boolean).join(' ').toLowerCase();
          return `<tr class="inventory-row" data-search="${esc(searchable)}">
            <td><strong class="inventory-item-name">${esc(item.item_name)}</strong><small class="inventory-item-id">Item #${esc(String(item.id))}</small></td>
            <td><span class="inventory-category">${esc(item.category || 'Uncategorized')}</span></td>
            <td><strong class="inventory-quantity">${quantityLabel(quantity)}</strong> <small class="inventory-unit">${esc(item.unit || '')}</small></td>
            <td>${money(item.unit_cost)}</td>
            <td>${esc(item.supplier_name || '—')}</td>
            <td><span class="inventory-status ${isLow ? 'is-low' : 'is-good'}">${isLow ? 'Low Stock' : 'In Stock'}</span></td>
            <td><button type="button" class="small-btn restock-btn" data-id="${esc(String(item.id))}" data-name="${esc(item.item_name)}">Restock</button></td>
          </tr>`;
        }).join('')
        : '<tr><td colspan="7" class="inventory-table-empty">No inventory records found. Add an item to start tracking stock.</td></tr>';

      root.innerHTML = `<section class="inventory-page">
        <header class="inventory-heading">
          <div class="inventory-title-group"><span class="inventory-title-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z M4.5 7.8 12 12l7.5-4.2M12 12v8.4" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg></span><div><span class="inventory-eyebrow">ICHIGO · ADMIN INVENTORY</span><h1>Inventory</h1><p>Manage your stock, supplies, and reorder levels.</p></div></div>
          <span class="inventory-item-total">${invItems.length} tracked ${invItems.length === 1 ? 'item' : 'items'}</span>
        </header>
        <section class="inventory-summary" aria-label="Inventory summary">
          <article class="inventory-summary-card"><span>Total Stock Value</span><strong>${money(inv.totalValue)}</strong><small>Current quantity × unit cost</small><i aria-hidden="true">₱</i></article>
          <article class="inventory-summary-card"><span>Low Stock Items</span><strong>${Number(inv.lowStock) || 0}</strong><small>At or below reorder level</small><i aria-hidden="true">!</i></article>
          <article class="inventory-summary-card"><span>Total Suppliers</span><strong>${sups.length}</strong><small>Available for stock orders</small><i aria-hidden="true">◇</i></article>
        </section>
        <section class="inventory-panel inventory-chart-panel">
          <div class="inventory-section-heading"><div><span class="inventory-section-icon">▥</span><div><h2>Stock Levels</h2><p>Current quantity on hand by inventory item.</p></div></div><span class="inventory-chart-legend"><i></i> Quantity on hand</span></div>
          ${stockChart}
        </section>
        <section class="inventory-panel inventory-form-panel">
          <div class="inventory-section-heading"><div><span class="inventory-section-icon">＋</span><div><h2>Add Inventory Item</h2><p>Add a stock record with its unit, cost, and supplier.</p></div></div></div>
          <form id="addInvForm" class="form-grid inventory-form">
            <label>Item name<input name="item_name" required placeholder="e.g. Matcha powder"></label>
            <label>Category<input name="category" value="Ingredients" placeholder="Ingredients, Packaging..."></label>
            <label>Unit<input name="unit" value="pcs" placeholder="pcs, kg, bottles"></label>
            <label>Quantity<input name="quantity" type="number" step="0.01" min="0" value="0" required></label>
            <label>Reorder level<input name="reorder_level" type="number" step="0.01" min="0" value="5" required></label>
            <label>Unit cost (₱)<input name="unit_cost" type="number" step="0.01" min="0" value="0" required></label>
            <label class="wide">Supplier<select name="supplier_id"><option value="">No supplier</option>${sups.map(supplier => `<option value="${esc(String(supplier.id))}">${esc(supplier.supplier_name)}</option>`).join('')}</select></label>
            <button type="submit" class="primary wide inventory-add-btn">Add Item</button>
          </form>
        </section>
        <section class="inventory-panel inventory-list-panel">
          <div class="inventory-section-heading inventory-list-heading"><div><span class="inventory-section-icon">☷</span><div><h2>Stock List</h2><p id="inventoryResultCount">${invItems.length} inventory ${invItems.length === 1 ? 'record' : 'records'}</p></div></div>
            <label class="inventory-search"><span aria-hidden="true">⌕</span><input id="inventorySearch" type="search" placeholder="Search items..." aria-label="Search inventory items"></label>
          </div>
          <div class="inventory-table-wrap"><table class="inventory-table"><thead><tr><th>Item</th><th>Category</th><th>Stock</th><th>Unit Cost</th><th>Supplier</th><th>Status</th><th>Restock</th></tr></thead><tbody>${stockRows}<tr id="inventoryNoResults" hidden><td colspan="7" class="inventory-table-empty">No inventory items match your search.</td></tr></tbody></table></div>
        </section>
      </section>`;

      $('#addInvForm').onsubmit = async e => { e.preventDefault(); try { await post('/inventory', Object.fromEntries(new FormData(e.target))); renderPage('Inventory'); } catch (x) { alert(x.message); } };
      $('#inventorySearch').oninput = () => {
        const query = $('#inventorySearch').value.trim().toLowerCase();
        const rows = [...document.querySelectorAll('.inventory-row')];
        let visibleCount = 0;
        rows.forEach(row => {
          row.hidden = !row.dataset.search.includes(query);
          if (!row.hidden) visibleCount += 1;
        });
        $('#inventoryNoResults').hidden = visibleCount > 0 || !rows.length;
        $('#inventoryResultCount').textContent = query
          ? `${visibleCount} matching ${visibleCount === 1 ? 'item' : 'items'}`
          : `${invItems.length} inventory ${invItems.length === 1 ? 'record' : 'records'}`;
      };
      document.querySelectorAll('.restock-btn').forEach(b => b.onclick = async () => {
        const qty = prompt('Add quantity for ' + b.dataset.name, '10');
        if (qty === null) return;
        const quantity = Number(qty);
        if (!Number.isFinite(quantity) || quantity <= 0) {
          alert('Enter a valid restock quantity greater than 0.');
          return;
        }
        try { await post('/inventory/' + b.dataset.id + '/restock', { quantity }); renderPage('Inventory'); } catch (x) { alert(x.message); }
      });
    }
    else if (page === 'Staff') {
      const staff = await api('/staff');
      if (!Array.isArray(staff)) throw new Error('Staff data could not be loaded.');
      renderAdminStaff(root, staff);
    }
    else if (page === 'Customers') {
      const [customers, customerOrders] = await Promise.all([api('/customers'), api('/orders')]);
      renderAdminCustomers(root, customers, customerOrders);
    }
    else if (page === 'Cart') {
      if (currentUser?.role === 'customer') await loadCustomerProfile();
      storeAvailabilityState = await loadStoreAvailability();
      if (renderSessionVersion !== authSessionVersion) return;
      root.innerHTML = '<div id="cartArea"></div>';
      showCart('online');
    }
    else if (page === 'Settings' && currentUser?.role === 'customer') {
      const savedProfile = await loadCustomerProfile();
      if (renderSessionVersion !== authSessionVersion) return;
      const prefs = {
        theme: savedProfile.theme || 'Gold & Dark',
        dateFmt: savedProfile.date_format || 'MM/DD/YYYY hh:mm A',
        notifs: savedProfile.notifications_enabled !== false
      };
      const currentTheme = prefs.theme === 'Warm Espresso' ? 'Warm Espresso' : 'Gold & Dark';
      const paymentMethod = normalizeCheckoutMethod(savedProfile.payment_method || 'gcash');
      const hasSavedPaymentMethod = Boolean(savedProfile.payment_method);
      const profileName = String(currentUser?.name || '');
      const profileEmail = currentUser?.email || '';
      const avatar = savedProfile.avatar || '';

      const formatPreviewDateTime = (fmt, dateObj = new Date()) => {
        const cleanFmt = String(fmt || 'MM/DD/YYYY hh:mm A').trim();
        const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
        const mNum = String(dateObj.getMonth() + 1);
        const dd = String(dateObj.getDate()).padStart(2, '0');
        const dNum = String(dateObj.getDate());
        const yyyy = String(dateObj.getFullYear());
        const yy = yyyy.slice(-2);

        const h24 = dateObj.getHours();
        const hh24 = String(h24).padStart(2, '0');
        const ampm = h24 >= 12 ? 'PM' : 'AM';
        const h12Num = h24 % 12 || 12;
        const hh12 = String(h12Num).padStart(2, '0');
        const min = String(dateObj.getMinutes()).padStart(2, '0');
        const sec = String(dateObj.getSeconds()).padStart(2, '0');

        return cleanFmt
          .replaceAll('YYYY', yyyy)
          .replaceAll('YY', yy)
          .replaceAll('MM', mm)
          .replaceAll('DD', dd)
          .replaceAll('HH', hh24)
          .replaceAll('hh', hh12)
          .replaceAll('mm', min)
          .replaceAll('ss', sec)
          .replaceAll('A', ampm)
          .replaceAll('a', ampm.toLowerCase())
          .replace(/\bM\b/g, mNum)
          .replace(/\bD\b/g, dNum)
          .replace(/\bH\b/g, String(h24))
          .replace(/\bh\b/g, String(h12Num));
      };

      root.innerHTML = `
        <main class="customer-settings-page" data-theme="${esc(currentTheme)}">
          <header class="customer-settings-heading">
            <div>
              <span class="customer-settings-eyebrow">ICHIGO · CUSTOMER PORTAL</span>
              <h1>Settings</h1>
              <p>Manage your account, preferences, and order shortcuts.</p>
            </div>
            <span class="customer-settings-preview" id="settingsLiveStatus">Preview · ${esc(formatPreviewDateTime(prefs.dateFmt))}</span>
          </header>

          <section class="customer-settings-card settings-account-card">
            <div class="settings-card-heading">
              <div>
                <span class="customer-settings-eyebrow">ACCOUNT</span>
                <h2>Accounts</h2>
              </div>
              <span class="settings-account-status"><span></span> Signed in</span>
            </div>
            <div class="settings-account-content">
              <div class="settings-identity">
                <div class="settings-avatar">
                  ${avatar ? `<img src="${esc(avatar)}" alt="${esc(profileName ? `${profileName}'s profile photo` : 'Profile photo')}" onerror="this.hidden=true;this.nextElementSibling.hidden=false;">` : ''}
                  <span ${avatar ? 'hidden' : ''}>${esc(profileName.trim().split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase() || 'I')}</span>
                </div>
                <div class="settings-identity-copy">
                  <h3>${esc(profileName || 'Customer')}</h3>
                  <p>${esc(profileEmail)}</p>
                </div>
                <button type="button" class="settings-secondary-btn" id="editProfileFromSettings">Edit Profile</button>
              </div>
              <div class="settings-payment-row">
                <div>
                  <h3>Preferred payment method</h3>
                  <p id="paymentMethodHint">${hasSavedPaymentMethod ? 'Your saved checkout preference.' : 'No saved preference yet; GCash is selected by default.'}</p>
                </div>
                <select id="settingsPaySelect" aria-label="Preferred payment method">
                  <option value="gcash"${paymentMethod === 'gcash' ? ' selected' : ''}>GCash</option>
                  <option value="maya"${paymentMethod === 'maya' ? ' selected' : ''}>Maya</option>
                  <option value="cod"${paymentMethod === 'cod' ? ' selected' : ''}>Cash on Delivery (COD)</option>
                  <option value="qrph"${paymentMethod === 'qrph' ? ' selected' : ''}>QRPh</option>
                </select>
              </div>
              <small class="settings-inline-status" id="paymentSavedMsg" aria-live="polite"></small>
            </div>
          </section>

          <section class="customer-settings-card settings-preferences-card">
            <div class="settings-card-heading">
              <div>
                <span class="customer-settings-eyebrow">PERSONALIZE</span>
                <h2>Preferences</h2>
              </div>
              <span class="settings-heading-mark" aria-hidden="true">✦</span>
            </div>
            <div class="settings-preference-block">
              <h3>Theme</h3>
              <div class="settings-theme-options" role="group" aria-label="Theme preference">
                <button type="button" class="settings-theme-option${currentTheme === 'Gold & Dark' ? ' is-selected' : ''}" data-theme="Gold & Dark" aria-pressed="${currentTheme === 'Gold & Dark'}">
                  <span class="settings-theme-swatch theme-gold-dark" aria-hidden="true"></span>
                  <span><b>Gold &amp; Dark</b><small>ICHIGO signature</small></span>
                  <span class="settings-theme-check" aria-hidden="true">✓</span>
                </button>
                <button type="button" class="settings-theme-option${currentTheme === 'Warm Espresso' ? ' is-selected' : ''}" data-theme="Warm Espresso" aria-pressed="${currentTheme === 'Warm Espresso'}">
                  <span class="settings-theme-swatch theme-warm-espresso" aria-hidden="true"></span>
                  <span><b>Warm Espresso</b><small>Soft, warm neutrals</small></span>
                  <span class="settings-theme-check" aria-hidden="true">✓</span>
                </button>
              </div>
            </div>
            <div class="settings-preference-block settings-date-block">
              <div>
                <h3>Date &amp; time format</h3>
                <p>Saved format preview for this page. Other pages currently keep their existing date display.</p>
              </div>
              <label class="settings-date-input" for="prefDateFmt">
                <span>Format</span>
                <input id="prefDateFmt" type="text" value="${esc(prefs.dateFmt || 'MM/DD/YYYY hh:mm A')}" placeholder="MM/DD/YYYY hh:mm A">
              </label>
              <div class="settings-format-presets">
                <span>Quick presets</span>
                <button type="button" class="settings-preset-btn fmt-preset" data-fmt="MM/DD/YYYY hh:mm A">12-hour</button>
                <button type="button" class="settings-preset-btn fmt-preset" data-fmt="DD/MM/YYYY HH:mm">24-hour</button>
                <button type="button" class="settings-preset-btn fmt-preset" data-fmt="YYYY-MM-DD HH:mm:ss">ISO</button>
              </div>
            </div>
            <div class="settings-notification-row">
              <div>
                <h3>Order &amp; delivery updates</h3>
                <p>Saved to your account as a preference; customer notifications are not connected to a delivery service yet.</p>
              </div>
              <label class="settings-toggle" for="prefNotifs">
                <input type="checkbox" id="prefNotifs" ${prefs.notifs ? 'checked' : ''}>
                <span aria-hidden="true"></span>
                <span class="sr-only">Enable order and delivery notification preference</span>
              </label>
            </div>
            <div class="settings-save-row">
              <button type="button" class="settings-primary-btn" id="savePrefsBtn">Save Preferences</button>
              <small id="prefSavedMsg" class="settings-inline-status" role="status" aria-live="polite"></small>
            </div>
          </section>

          <section class="settings-contact-grid">
            <article class="customer-settings-card settings-contact-card">
              <span class="settings-card-icon" aria-hidden="true">✉</span>
              <div>
                <span class="customer-settings-eyebrow">WE'RE HERE TO HELP</span>
                <h2>Contact Support</h2>
                <a class="settings-support-email" href="mailto:support@ichigo-catarman.ph">support@ichigo-catarman.ph</a>
                <p>Direct messaging is not connected in the customer portal.</p>
              </div>
            </article>
            <article class="customer-settings-card settings-contact-card settings-notification-summary">
              <span class="settings-card-icon" aria-hidden="true">◉</span>
              <div>
                <span class="customer-settings-eyebrow">PREFERENCES</span>
                <h2>Notifications</h2>
                <p>Your order update preference is <strong>${prefs.notifs ? 'on' : 'off'}</strong>. This is saved to your account and does not send notifications.</p>
              </div>
            </article>
          </section>

          <section class="settings-shortcuts" aria-label="Order shortcuts">
            <article class="customer-settings-card settings-shortcut-card">
              <div class="settings-shortcut-icon" aria-hidden="true">▤</div>
              <div>
                <span class="customer-settings-eyebrow">YOUR ORDERS</span>
                <h2>Order History</h2>
                <p>Review and track your past and active orders.</p>
              </div>
              <button type="button" class="settings-secondary-btn" id="goMyOrdersBtn">View Orders <span aria-hidden="true">→</span></button>
            </article>
            <article class="customer-settings-card settings-shortcut-card">
              <div class="settings-shortcut-icon" aria-hidden="true">◇</div>
              <div>
                <span class="customer-settings-eyebrow">PAYMENT DETAILS</span>
                <h2>Transactions</h2>
                <p>Payment method and status are shown with each order.</p>
              </div>
              <button type="button" class="settings-secondary-btn" id="goTransactionsBtn">View Orders <span aria-hidden="true">→</span></button>
            </article>
          </section>

          <footer class="settings-logout-row">
            <p>Want to leave your account?</p>
            <button type="button" class="settings-logout-btn" id="settingsLogoutBtn">Log Out</button>
          </footer>
        </main>
      `;

      const updateDatePreview = () => {
        const format = ($('#prefDateFmt').value || '').trim() || 'MM/DD/YYYY hh:mm A';
        $('#settingsLiveStatus').textContent = `Preview · ${formatPreviewDateTime(format)}`;
        root.querySelectorAll('.fmt-preset').forEach(button => {
          button.classList.toggle('is-selected', button.dataset.fmt === $('#prefDateFmt').value);
        });
      };

      root.querySelectorAll('.settings-theme-option').forEach(button => {
        button.onclick = () => {
          const selected = button.dataset.theme;
          root.querySelector('.customer-settings-page').dataset.theme = selected;
          root.querySelectorAll('.settings-theme-option').forEach(option => {
            const isSelected = option === button;
            option.classList.toggle('is-selected', isSelected);
            option.setAttribute('aria-pressed', String(isSelected));
          });
        };
      });

      $('#editProfileFromSettings').onclick = () => setCustomerNav('Profile');
      $('#goMyOrdersBtn').onclick = () => setCustomerNav('My Orders');
      $('#goTransactionsBtn').onclick = () => setCustomerNav('My Orders');

      $('#settingsPaySelect').onchange = async () => {
        const select = $('#settingsPaySelect');
        const selectedMethod = select.value;
        select.disabled = true;
        $('#paymentSavedMsg').textContent = 'Saving payment preference…';
        try {
          await saveCustomerProfile({ payment_method: selectedMethod });
          $('#paymentSavedMsg').textContent = `Default payment updated to ${selectedMethod.toUpperCase()}.`;
          $('#paymentMethodHint').textContent = 'Saved as your default at checkout.';
        } catch (error) {
          select.value = customerProfile?.payment_method || 'gcash';
          $('#paymentSavedMsg').textContent = error.message || 'Could not save your payment preference.';
        } finally {
          select.disabled = false;
        }
      };

      $('#prefDateFmt').oninput = updateDatePreview;
      root.querySelectorAll('.fmt-preset').forEach(button => {
        button.onclick = () => {
          $('#prefDateFmt').value = button.dataset.fmt;
          updateDatePreview();
        };
      });
      updateDatePreview();

      $('#savePrefsBtn').onclick = async () => {
        const chosenFmt = ($('#prefDateFmt').value || '').trim() || 'MM/DD/YYYY hh:mm A';
        const nextPrefs = {
          theme: root.querySelector('.customer-settings-page').dataset.theme,
          dateFmt: chosenFmt,
          notifs: $('#prefNotifs').checked
        };
        const saveButton = $('#savePrefsBtn');
        saveButton.disabled = true;
        $('#prefSavedMsg').textContent = 'Saving preferences…';
        try {
          await saveCustomerProfile({
            theme: nextPrefs.theme,
            date_format: nextPrefs.dateFmt,
            notifications_enabled: nextPrefs.notifs
          });
          document.body.dataset.ichigoTheme = nextPrefs.theme;
          $('#settingsLiveStatus').textContent = `Preview · ${formatPreviewDateTime(nextPrefs.dateFmt)}`;
          $('#prefSavedMsg').textContent = 'Preferences saved to your account.';
          root.querySelector('.settings-notification-summary strong').textContent = nextPrefs.notifs ? 'on' : 'off';
        } catch (error) {
          $('#prefSavedMsg').textContent = error.message || 'Could not save preferences.';
        } finally {
          saveButton.disabled = false;
        }
      };

      $('#settingsLogoutBtn').onclick = logoutNow;
    }
    else if (page === 'Settings') {
      const [cfg, availability] = await Promise.all([api('/settings'), loadStoreAvailability()]);
      renderAdminSettings(root, cfg, availability);
    }
    else if (page === 'Reports') {
      const [allOrders, products, inventoryData] = await Promise.all([
        api('/orders'),
        api('/products'),
        api('/inventory')
      ]);
      renderReportsPage(root, allOrders, products, inventoryData);
    }
    else if (page === 'Menu') {
      const [ps, availability] = await Promise.all([
        api('/products'),
        loadStoreAvailability()
      ]);
      storeAvailabilityState = availability;
      const isGuest = !currentUser || !token;
      const isCust = page === 'Menu' && (!currentUser || currentUser?.role === 'customer');
      const cats = [...new Set(ps.map(p => p.category || 'Milk Tea'))];
      const bestSellers = ps.slice(0, 4);
      const heroProduct = bestSellers.find(p => p.image_url);

      const card = p => `
        <article class="product-card" data-id="${p.id}" tabindex="0" aria-label="Customize ${esc(p.name)}">
          <div class="product-thumb-wrap">
            <img src="${esc(p.image_url || '')}" alt="${esc(p.name)}" onerror="this.style.display='none'">
          </div>
          <div class="product-info">
            <h3>${esc(p.name)}</h3>
            <p>${esc(p.description || p.category)}</p>
            <div class="product-actions">
              <span class="price">${money(p.price)}</span>
              <button type="button" class="small-btn card-add" aria-label="Add ${esc(p.name)} to cart">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6"/></svg>
                Add to Cart
              </button>
            </div>
          </div>
        </article>
      `;

      root.innerHTML = `
        ${isCust ? `
          <section class="storefront-hero" aria-labelledby="storefrontHeroTitle">
            <div class="hero-copy">
              <span class="hero-kicker">A little sweetness, a lot of heart</span>
              <h1 id="storefrontHeroTitle">ICHIGO</h1>
              <p class="hero-tagline">Fresh Milk Tea in Catarman!</p>
              <p class="hero-note">Sip the happiness. One cup at a time.</p>
              <button type="button" class="hero-order-btn" id="heroOrderBtn">Order Now <span aria-hidden="true">›</span></button>
            </div>
            <div class="hero-product" aria-hidden="true">
              <span class="hero-orbit"></span>
              ${heroProduct
                ? `<img src="${esc(heroProduct.image_url)}" alt="" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><div class="hero-cup" hidden><span class="cup-seal">ICHIGO</span><i></i><i></i><i></i></div>`
                : `<div class="hero-cup"><span class="cup-seal">ICHIGO</span><i></i><i></i><i></i></div>`
              }
              <span class="hero-caption">${esc(heroProduct?.name || 'Made fresh, just for you')}</span>
            </div>
            <span class="hero-petal hero-petal-one" aria-hidden="true"></span>
            <span class="hero-petal hero-petal-two" aria-hidden="true"></span>
            <span class="hero-petal hero-petal-three" aria-hidden="true"></span>
          </section>
        ` : ''}
        ${isCust ? `<section class="store-order-status ${availability?.unavailable ? 'is-unknown' : availability?.canOrder ? 'is-open' : 'is-closed'}" role="status">
          <span class="store-order-status-dot" aria-hidden="true"></span>
          <div><strong>${availability?.unavailable ? 'Ordering status unavailable' : availability?.canOrder ? 'Online ordering is open' : 'Online ordering is closed'}</strong>
          <small>${esc(availability?.message || (availability?.canOrder
            ? `Accepting orders${availability.openingTime && availability.closingTime ? ` today from ${availability.openingTime} to ${availability.closingTime}` : ''}.`
            : 'Please check back during operating hours.'))}</small></div>
        </section>` : ''}
        <div class="section-head">
          <h2>MENU CATALOG · Fresh Milk Tea in Catarman!</h2>
          <span class="muted">${isGuest ? 'Tap any drink card to customize · Sign in at checkout' : 'Tap any drink card to customize & order'}</span>
        </div>
        <label class="menu-search">Search drinks
          <div class="search-box-wrap">
            <span class="search-box-icon">🔍</span>
            <input id="menuSearch" type="search" placeholder="Search milk tea, matcha, mango, ube, tropical...">
          </div>
        </label>
        ${isCust && bestSellers.length ? `
          <section class="menu-category">
            <div class="section-head"><h2>BEST SELLER</h2><span class="muted">Popular picks</span></div>
            <div class="product-rail">${bestSellers.map(card).join('')}</div>
          </section>
        ` : ''}
        ${cats.map(c => `
          <section class="menu-category">
            <div class="section-head"><h2>${esc(c)}</h2><span class="muted">${ps.filter(p => (p.category || 'Milk Tea') === c).length} drinks</span></div>
            <div class="product-rail">${ps.filter(p => (p.category || 'Milk Tea') === c).map(card).join('')}</div>
          </section>
        `).join('')}
        <div id="cartArea"></div>
      `;

      document.querySelectorAll('.product-card').forEach(cardEl => {
        cardEl.onclick = event => {
          if (event.target.closest('.card-add')) return;
          const prod = ps.find(x => String(x.id) === String(cardEl.dataset.id));
          if (prod) customize(prod, 'online');
        };
        cardEl.onkeydown = event => {
          if (event.target !== cardEl || (event.key !== 'Enter' && event.key !== ' ')) return;
          event.preventDefault();
          const prod = ps.find(x => String(x.id) === String(cardEl.dataset.id));
          if (prod) customize(prod, 'online');
        };
        const addButton = cardEl.querySelector('.card-add');
        addButton.onclick = event => {
          event.stopPropagation();
          const prod = ps.find(x => String(x.id) === String(cardEl.dataset.id));
          if (!prod) return;
          if (isCust) {
            addDrinkToCart(prod, 'online');
            showStorefrontToast('Added to cart successfully');
          } else {
            customize(prod, 'online');
          }
        };
      });

      const heroOrderBtn = $('#heroOrderBtn');
      if (heroOrderBtn) {
        heroOrderBtn.onclick = () => {
          const search = $('#menuSearch');
          if (search) {
            search.scrollIntoView({ behavior: 'smooth', block: 'center' });
            search.focus({ preventScroll: true });
          }
        };
      }

      $('#menuSearch').oninput = () => {
        const q = ($('#menuSearch').value || '').trim().toLowerCase();
        document.querySelectorAll('.product-card').forEach(cardEl => {
          cardEl.style.display = (!q || cardEl.textContent.toLowerCase().includes(q)) ? '' : 'none';
        });
      };
    }
    else if (page === 'Reviews') {
      const rows = await api('/reviews');
      const isLoggedInCustomer = Boolean(token && currentUser && currentUser.role === 'customer');
      const avg = rows.length ? (rows.reduce((s, r) => s + Number(r.rating || 5), 0) / rows.length).toFixed(1) : null;
      const counts = [5, 4, 3, 2, 1].map(star => ({
        star,
        n: rows.filter(r => Number(r.rating) === star).length
      }));
      const averageStars = Array.from({ length: 5 }, (_, index) =>
        index < Math.round(Number(avg || 0)) ? '★' : '☆'
      ).join('');
      const distributionHtml = counts.map(({ star, n }) => {
        const pct = rows.length ? Math.round((n / rows.length) * 100) : 0;
        return `<div class="reviews-rating-row">
          <span class="reviews-rating-label">${star} <span aria-hidden="true">★</span></span>
          <div class="reviews-rating-track" role="img" aria-label="${n} ${star}-star ${n === 1 ? 'review' : 'reviews'}">
            <i style="width:${pct}%"></i>
          </div>
          <span class="reviews-rating-count">${n}</span>
        </div>`;
      }).join('');

      const reviewCards = rows.map(review => {
        const rating = Number(review.rating || 5);
        const customerName = review.customer_name || 'Customer';
        const initials = String(customerName).trim().split(/\s+/).slice(0, 2).map(part => part.charAt(0)).join('').toUpperCase();
        const reviewText = String(review.review_text || '').trim();
        const createdAt = new Date(review.created_at);
        const validDate = !Number.isNaN(createdAt.getTime());
        const dateLabel = validDate ? createdAt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
        const searchableText = `${customerName} ${reviewText}`.toLowerCase();
        return `<article class="customer-review-card" data-rating="${rating}" data-created="${esc(review.created_at || '')}" data-search="${esc(searchableText)}">
          <div class="customer-review-author">
            <span class="customer-review-avatar" aria-hidden="true">${esc(initials || 'C')}</span>
            <div class="customer-review-author-copy">
              <strong>${esc(customerName)}</strong>
              <span class="customer-review-stars" aria-label="${rating} out of 5 stars">${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}</span>
            </div>
          </div>
          <div class="customer-review-body">
            ${reviewText
              ? `<p>${esc(reviewText)}</p>`
              : '<p class="customer-review-no-comment">This customer left a rating without a written comment.</p>'}
            ${validDate ? `<time datetime="${esc(review.created_at)}">${esc(dateLabel)}</time>` : ''}
          </div>
        </article>`;
      }).join('');

      const reviewFormHtml = isLoggedInCustomer
        ? `<form id="reviewForm" class="reviews-form">
            <div class="reviews-form-fields">
              <label>Rating
                <select name="rating">
                  <option value="5">★★★★★ · Excellent</option>
                  <option value="4">★★★★☆ · Good</option>
                  <option value="3">★★★☆☆ · Okay</option>
                  <option value="2">★★☆☆☆ · Fair</option>
                  <option value="1">★☆☆☆☆ · Poor</option>
                </select>
              </label>
              <label>Order ID <span>(optional)</span><input name="order_id" type="number" min="1" placeholder="Your order number"></label>
              <label class="reviews-form-comment">Write your review<textarea name="review_text" rows="4" maxlength="1000" placeholder="Tell us about your ICHIGO experience..."></textarea></label>
            </div>
            <div class="reviews-form-submit">
              <p id="reviewSubmitFeedback" class="reviews-form-feedback" role="status" aria-live="polite"></p>
              <button type="submit" class="primary">Submit review</button>
            </div>
          </form>`
        : `<div class="reviews-signin-prompt">
            <p>Sign in with your customer account to share a review.</p>
            <button type="button" class="primary" id="signInToReviewBtn">Sign In to Review</button>
          </div>`;

      root.innerHTML = `
        <main class="reviews-page">
          <header class="reviews-page-header">
            <div class="reviews-page-title">
              <span class="reviews-page-mark" aria-hidden="true">✦</span>
              <div><span class="reviews-eyebrow">ICHIGO COMMUNITY</span><h1>Customer Reviews</h1>
                <p>See what our customers are saying about ICHIGO Milk Tea.</p></div>
            </div>
            ${isLoggedInCustomer ? '<button type="button" class="reviews-write-button" data-review-form-link><span aria-hidden="true">✎</span> Write a Review</button>' : ''}
          </header>

          <section class="reviews-summary" aria-label="Customer rating summary">
            <div class="reviews-score">
              <span class="reviews-score-emblem" aria-hidden="true">★</span>
              <div class="reviews-score-value"><strong>${avg === null ? '—' : avg}</strong><span>${avg === null ? '' : '/ 5'}</span></div>
              <span class="reviews-score-stars" aria-label="${avg === null ? 'No ratings yet' : `${avg} out of 5 stars`}">${averageStars}</span>
              <p>${rows.length ? `Based on ${rows.length} ${rows.length === 1 ? 'review' : 'reviews'}` : 'No ratings yet'}</p>
            </div>
            <div class="reviews-breakdown">
              <h2>Rating Breakdown</h2>
              ${distributionHtml}
            </div>
            <div class="reviews-total">
              <span class="reviews-total-icon" aria-hidden="true">▤</span>
              <span>Total Reviews</span>
              <strong>${rows.length}</strong>
              <small>Customer feedback</small>
            </div>
          </section>

          <section class="reviews-feed" aria-labelledby="reviewsFeedTitle">
            <div class="reviews-feed-heading">
              <div><span class="reviews-eyebrow">REAL CUSTOMER FEEDBACK</span><h2 id="reviewsFeedTitle">What customers are saying</h2></div>
              <span class="reviews-feed-count">${rows.length} ${rows.length === 1 ? 'review' : 'reviews'}</span>
            </div>
            <div class="reviews-toolbar" role="search">
              <label class="reviews-filter-label">Rating
                <select id="reviewsRatingFilter" aria-label="Filter reviews by rating">
                  <option value="all">All Ratings</option>
                  ${[5, 4, 3, 2, 1].map(star => `<option value="${star}">${star} ${star === 1 ? 'Star' : 'Stars'}</option>`).join('')}
                </select>
              </label>
              <label class="reviews-filter-label">Date
                <select id="reviewsDateFilter" aria-label="Filter reviews by date">
                  <option value="all">All Time</option>
                  <option value="30">Last 30 Days</option>
                  <option value="90">Last 90 Days</option>
                  <option value="year">This Year</option>
                </select>
              </label>
              <label class="reviews-search-label">Search reviews
                <input id="reviewsSearch" type="search" placeholder="Search reviews..." autocomplete="off">
              </label>
            </div>
            <div id="customerReviewsList" class="customer-reviews-list">
              ${reviewCards || '<div class="reviews-empty-state"><span aria-hidden="true">✦</span><h3>No reviews yet</h3><p>Be the first to share your ICHIGO experience.</p></div>'}
            </div>
            <div id="reviewsNoResults" class="reviews-empty-state" hidden>
              <h3>No matching reviews</h3><p>Try adjusting your rating, date, or search.</p>
            </div>
          </section>

          <section class="reviews-submit-panel" id="customerReviewForm" aria-labelledby="reviewFormTitle">
            <div class="reviews-submit-heading">
              <span class="reviews-submit-icon" aria-hidden="true">✎</span>
              <div><span class="reviews-eyebrow">YOUR EXPERIENCE MATTERS</span><h2 id="reviewFormTitle">Share your review</h2>
                <p>Your honest feedback helps other customers discover their next favorite drink.</p></div>
            </div>
            ${reviewFormHtml}
          </section>
        </main>
      `;

      const signInReviewBtn = $('#signInToReviewBtn');
      if (signInReviewBtn) {
        signInReviewBtn.onclick = () => {
          pendingAfterLogin = 'review';
          showLoginScreen('Please sign in to post a product review.');
        };
      }
      const reviewFormLink = root.querySelector('[data-review-form-link]');
      if (reviewFormLink) {
        reviewFormLink.onclick = () => {
          const reviewPanel = $('#customerReviewForm');
          reviewPanel?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          $('#reviewForm select[name="rating"]')?.focus({ preventScroll: true });
        };
      }

      const ratingFilter = $('#reviewsRatingFilter');
      const dateFilter = $('#reviewsDateFilter');
      const searchInput = $('#reviewsSearch');
      const applyReviewFilters = () => {
        const selectedRating = ratingFilter.value;
        const selectedDate = dateFilter.value;
        const query = searchInput.value.trim().toLowerCase();
        const now = new Date();
        let visibleCount = 0;
        root.querySelectorAll('.customer-review-card').forEach(card => {
          const created = new Date(card.dataset.created);
          let matchesDate = selectedDate === 'all' || !Number.isNaN(created.getTime());
          if (matchesDate && selectedDate === '30') {
            const cutoff = new Date(now);
            cutoff.setDate(cutoff.getDate() - 30);
            matchesDate = created >= cutoff && created <= now;
          } else if (matchesDate && selectedDate === '90') {
            const cutoff = new Date(now);
            cutoff.setDate(cutoff.getDate() - 90);
            matchesDate = created >= cutoff && created <= now;
          } else if (matchesDate && selectedDate === 'year') {
            matchesDate = created.getFullYear() === now.getFullYear();
          }
          const matchesRating = selectedRating === 'all' || card.dataset.rating === selectedRating;
          const matchesSearch = !query || card.dataset.search.includes(query);
          const visible = matchesDate && matchesRating && matchesSearch;
          card.hidden = !visible;
          if (visible) visibleCount++;
        });
        const noResults = $('#reviewsNoResults');
        if (noResults) noResults.hidden = visibleCount > 0 || rows.length === 0;
      };
      ratingFilter.onchange = applyReviewFilters;
      dateFilter.onchange = applyReviewFilters;
      searchInput.oninput = applyReviewFilters;

      const revForm = $('#reviewForm');
      if (revForm) revForm.onsubmit = async e => {
        e.preventDefault();
        const submitButton = revForm.querySelector('button[type="submit"]');
        const feedback = $('#reviewSubmitFeedback');
        try {
          const f = Object.fromEntries(new FormData(e.target));
          submitButton.disabled = true;
          submitButton.textContent = 'Submitting…';
          if (feedback) {
            feedback.className = 'reviews-form-feedback';
            feedback.textContent = '';
          }
          await post('/reviews', { ...f, rating: Number(f.rating), order_id: f.order_id ? Number(f.order_id) : null });
          await renderPage('Reviews');
          const successFeedback = $('#reviewSubmitFeedback');
          if (successFeedback) {
            successFeedback.className = 'reviews-form-feedback is-success';
            successFeedback.textContent = 'Thank you. Your review has been submitted.';
          }
        } catch (x) {
          if (feedback) {
            feedback.className = 'reviews-form-feedback is-error';
            feedback.textContent = x.message || 'Could not submit your review. Please try again.';
          }
        } finally {
          if (submitButton.isConnected) {
            submitButton.disabled = false;
            submitButton.textContent = 'Submit review';
          }
        }
      };
    }
    else if (page === 'Profile') {
      const savedProfile = await loadCustomerProfile();
      if (renderSessionVersion !== authSessionVersion) return;
      const fullName = currentUser?.name || '';
      const email = currentUser?.email || '';
      const address = savedProfile.address || '';
      const payMethod = savedProfile.payment_method ? normalizeCheckoutMethod(savedProfile.payment_method) : '';
      const selectedPayMethod = payMethod || 'gcash';
      const lang = savedProfile.language || 'English';
      const favs = Array.isArray(savedProfile.favorites)
        ? savedProfile.favorites.filter(favorite => typeof favorite === 'string' && favorite.trim()).map(favorite => favorite.trim())
        : [];
      const avatar = savedProfile.avatar || '';
      let favoriteProducts = [];
      let favoriteCatalogError = false;
      try {
        const products = await api('/products');
        favoriteProducts = Array.isArray(products) ? products : [];
      } catch {
        favoriteCatalogError = true;
      }
      if (renderSessionVersion !== authSessionVersion) return;

      const paymentMethodLabel = method => ({
        gcash: 'GCash',
        maya: 'Maya',
        cod: 'Cash on Delivery (COD)',
        qrph: 'QRPh'
      })[method] || 'No saved payment method';

      const renderFavoriteList = favorites => favorites.length
        ? favorites.map((favorite, index) => {
          const product = favoriteProducts.find(item =>
            String(item.name || '').trim().toLowerCase() === favorite.toLowerCase()
          );
          return `<div class="profile-favorite-item">
            ${product?.image_url
              ? `<img src="${esc(product.image_url)}" alt="" onerror="this.hidden=true">`
              : '<span class="profile-favorite-placeholder" aria-hidden="true">♥</span>'}
            <span>${esc(favorite)}</span>
            <button type="button" class="profile-favorite-remove" data-del-fav="${index}" aria-label="Remove ${esc(favorite)} from favorites">×</button>
          </div>`;
        }).join('')
        : '<p class="profile-favorites-empty">No favorite drinks saved yet.</p>';

      root.innerHTML = `
        <main class="customer-profile-page">
          <header class="customer-profile-hero">
            <div class="customer-profile-intro">
              <span class="customer-profile-eyebrow">YOUR ICHIGO ACCOUNT</span>
              <h1>My Profile</h1>
              <p>Manage your account information and preferences.</p>
            </div>
            <div class="customer-profile-identity">
              <div class="customer-profile-avatar">
                ${avatar
                  ? `<img id="profAvatarImg" src="${esc(avatar)}" alt="${esc(fullName || 'Customer')} profile photo" />`
                  : `<span id="profAvatarInitial">${esc(fullName.charAt(0).toUpperCase() || '?')}</span>`}
                <label for="profPhotoInput" class="customer-profile-photo-button" aria-label="Change profile photo" title="Change profile photo">✎</label>
                <input id="profPhotoInput" type="file" accept="image/*" hidden />
              </div>
              <div class="customer-profile-identity-copy">
                <h2>${esc(fullName || 'Customer')}</h2>
                <p>${esc(email || 'No email available')}</p>
              </div>
              <div class="customer-profile-payment-summary">
                <span aria-hidden="true">▣</span>
                <div><small>Payment preference</small><strong>${esc(payMethod ? paymentMethodLabel(payMethod) : 'Not set · GCash is the checkout default')}</strong></div>
              </div>
            </div>
          </header>

          <section class="customer-profile-card customer-profile-address" aria-labelledby="profileAddressTitle">
            <div class="customer-profile-card-heading">
              <span class="customer-profile-card-icon" aria-hidden="true">⌖</span>
              <div><h2 id="profileAddressTitle">My Address</h2><p>Your saved delivery address</p></div>
            </div>
            <label class="customer-profile-address-field">
              <span aria-hidden="true">⌂</span>
              <input id="profAddress" type="text" value="${esc(address)}" placeholder="Add a delivery address" aria-label="Delivery address">
            </label>
          </section>

          <div class="customer-profile-sections">
            <section class="customer-profile-card" aria-labelledby="profilePaymentTitle">
              <div class="customer-profile-card-heading">
                <span class="customer-profile-card-icon" aria-hidden="true">▤</span>
                <div><h2 id="profilePaymentTitle">Payment Information</h2><p>Your preferred checkout method</p></div>
              </div>
              <label class="customer-profile-control">Payment method
                <select id="profPayMethod">
                  <option value="gcash"${selectedPayMethod === 'gcash' ? ' selected' : ''}>GCash</option>
                  <option value="maya"${selectedPayMethod === 'maya' ? ' selected' : ''}>Maya</option>
                  <option value="cod"${selectedPayMethod === 'cod' ? ' selected' : ''}>Cash on Delivery (COD)</option>
                  <option value="qrph"${selectedPayMethod === 'qrph' ? ' selected' : ''}>QRPh</option>
                </select>
              </label>
            </section>

            <section class="customer-profile-card" aria-labelledby="profilePreferencesTitle">
              <div class="customer-profile-card-heading">
                <span class="customer-profile-card-icon" aria-hidden="true">⚙</span>
                <div><h2 id="profilePreferencesTitle">Settings &amp; Preferences</h2><p>Customize your experience</p></div>
              </div>
              <label class="customer-profile-control">Language
                <select id="profLang">
                  <option value="English"${lang === 'English' ? ' selected' : ''}>English</option>
                  <option value="Filipino"${lang === 'Filipino' ? ' selected' : ''}>Filipino</option>
                  <option value="Waray"${lang === 'Waray' ? ' selected' : ''}>Waray</option>
                </select>
              </label>
              <div class="customer-profile-support">
                <label for="profileSupportInfo">Contact Support</label>
                <div class="customer-profile-support-row">
                  <input id="profileSupportInfo" type="text" readonly value="support@ichigo-catarman.ph">
                  <button id="contactSupportBtn" type="button" class="small-btn">Message</button>
                </div>
              </div>
            </section>
          </div>

          <section class="customer-profile-card customer-profile-favorites" aria-labelledby="profileFavoritesTitle">
            <div class="customer-profile-card-heading">
              <span class="customer-profile-card-icon is-heart" aria-hidden="true">♥</span>
              <div><h2 id="profileFavoritesTitle">Favorite Drinks</h2><p>Your saved favorites for this account</p></div>
            </div>
            ${favoriteCatalogError && favs.length ? '<p class="profile-favorites-note is-error" role="status">Product images could not be loaded. Your saved favorite names are still available.</p>' : ''}
            <div id="profFavList" class="profile-favorites-list">${renderFavoriteList(favs)}</div>
            <div class="profile-favorite-add">
              <input id="newFavInput" type="text" list="profileFavoriteOptions" placeholder="Choose or type a drink..." aria-label="Favorite drink name">
              <datalist id="profileFavoriteOptions">${favoriteProducts.map(product => `<option value="${esc(product.name)}"></option>`).join('')}</datalist>
              <button id="addFavBtn" type="button" class="small-btn">Add Favorite</button>
            </div>
          </section>

          <div class="customer-profile-actions">
            <button id="saveProfileBtn" type="button" class="primary">Save Profile</button>
            <button id="goSettingsBtn" type="button" class="small-btn">Open Full Settings</button>
            <p id="profileMsg" class="customer-profile-feedback" role="status" aria-live="polite"></p>
          </div>
        </main>
      `;

      let currentAvatar = avatar;
      let currentFavs = [...favs];

      const updateFavoriteList = () => {
        $('#profFavList').innerHTML = renderFavoriteList(currentFavs);
        root.querySelectorAll('[data-del-fav]').forEach(button => {
          button.onclick = () => {
            currentFavs.splice(Number(button.dataset.delFav), 1);
            updateFavoriteList();
          };
        });
      };

      $('#profPhotoInput').onchange = e => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          currentAvatar = String(reader.result || '');
          const box = $('#profAvatarInitial')?.parentElement || $('#profAvatarImg')?.parentElement;
          if (box) box.innerHTML = `<img id="profAvatarImg" src="${esc(currentAvatar)}" alt="${esc(fullName || 'Customer')} profile photo">`;
          $('#profileMsg').textContent = 'Photo selected! Click "Save Profile" to keep it.';
        };
        reader.readAsDataURL(file);
      };

      updateFavoriteList();
      $('#addFavBtn').onclick = () => {
        const val = $('#newFavInput').value.trim();
        if (!val) return;
        currentFavs.push(val);
        $('#newFavInput').value = '';
        updateFavoriteList();
      };

      $('#contactSupportBtn').onclick = () => {
        $('#profileMsg').textContent = 'Support ticket ready: Chat with ICHIGO Catarman at support@ichigo-catarman.ph or 0917-000-ICHIGO.';
      };

      $('#saveProfileBtn').onclick = async () => {
        const saveButton = $('#saveProfileBtn');
        saveButton.disabled = true;
        $('#profileMsg').textContent = 'Saving your profile…';
        try {
          await saveCustomerProfile({
          address: $('#profAddress').value.trim(),
          payment_method: $('#profPayMethod').value || null,
          language: $('#profLang').value,
          favorites: currentFavs,
          avatar: currentAvatar
          });
          $('#profileMsg').textContent = 'Profile, address, preferences, and photo saved to your account.';
        } catch (error) {
          $('#profileMsg').textContent = error.message || 'Could not save your profile.';
        } finally {
          saveButton.disabled = false;
        }
      };

      $('#goSettingsBtn').onclick = () => setCustomerNav('Settings');
    }
    else if (page === 'Orders') {
      const orders = await api('/orders');
      renderAdminOrders(root, Array.isArray(orders) ? orders : []);
    }
    else if (page === 'Payments' && currentUser?.role === 'admin') {
      const orders = await api('/orders');
      renderAdminPayments(root, Array.isArray(orders) ? orders : []);
    }
    else if (page === 'My Orders' && currentUser?.role === 'customer') {
      const orders = await api('/orders');
      if (renderSessionVersion !== authSessionVersion) return;
      if (!Array.isArray(orders)) throw new Error('Your orders could not be loaded.');
      renderCustomerOrders(root, orders);
    }
    else if (page === 'Active Queue' && currentUser?.role === 'cashier') {
      const rows = await api('/orders');
      if (!Array.isArray(rows)) throw new Error('The orders API returned an invalid response.');
      renderCashierActiveQueue(root, rows);
    }
    else if (page === 'Order History' && currentUser?.role === 'cashier') {
      const rows = await api('/orders');
      if (!Array.isArray(rows)) throw new Error('The orders API returned an invalid response.');
      renderCashierOrderHistory(root, rows);
    }
    else if (page === 'Active Queue' || page === 'Order History' || page === 'My Orders' || page === 'Payments' || page === 'My Deliveries') {
      const rows = await api('/orders');
      let filtered = rows;
      if (page === 'Active Queue') filtered = rows.filter(o => !['delivered', 'cancelled'].includes(o.order_status));
      if (page === 'Order History') filtered = rows.filter(o => ['delivered', 'cancelled'].includes(o.order_status));
      if (page === 'My Deliveries') filtered = rows.filter(o => o.fulfillment === 'delivery' && o.rider_id === currentUser?.id);
      root.innerHTML = ordersTable(filtered, page);
    }
    else if (page === 'Dispatch') {
      const [orders, riders] = await Promise.all([api('/orders'), api('/staff')]);
      renderAdminDispatch(root, Array.isArray(orders) ? orders : [], Array.isArray(riders) ? riders : []);
    }
    else if (page === 'Delivery Board') {
          const [mine, available] = await Promise.all([api('/orders'), api('/rider/available')]);
          const active = mine.find(o => o.fulfillment === 'delivery' && o.order_status === 'out_for_delivery');
          const delivered = mine.filter(o => o.order_status === 'delivered');
          const remainingCount = available.length + (active ? 1 : 0);
          const cod = delivered
            .filter(o => ['cod', 'cash'].includes(String(o.payment_method || '').toLowerCase()))
            .reduce((a, o) => a + Number(o.total || 0), 0);

          const parseItems = o => {
            try {
              return typeof o.items_json === 'string' ? JSON.parse(o.items_json) : (o.items_json || []);
            } catch {
              return [];
            }
          };

          const paymentBadge = o => {
            const method = String(o.payment_method || 'COD').toUpperCase();
            const status = String(o.payment_status || 'pending');
            const lower = method.toLowerCase();
            const cls = lower.includes('gcash') ? 'is-gcash'
              : lower.includes('maya') ? 'is-maya'
              : lower.includes('qrph') ? 'is-qrph'
              : 'is-cod';
            return `<span class="rider-pay-pill ${cls}">${esc(method)} · ${esc(status)}</span>`;
          };

          const orderCard = o => {
            const items = parseItems(o);
            return `
              <div class="rider-order-card">
                <div class="rider-route-banner">En Route: ICHIGO Shop <span>➜</span> ${esc(o.delivery_address || 'Catarman delivery destination')}</div>
                <div class="rider-order-details">
                  <div class="rider-active-top">
                    <h2>🛵 Active Delivery Assignment</h2>
                    ${paymentBadge(o)}
                  </div>
                  <p><b>Order ID:</b> ${esc(o.order_code)}</p>
                  <p><b>Customer:</b> ${esc(o.customer_name)} ${o.customer_phone ? '(' + esc(o.customer_phone) + ')' : ''}</p>
                  <p><b>Address:</b> ${esc(o.delivery_address || 'Catarman, Northern Samar')}</p>
                  <p><b>Items:</b> ${items.map(i => `${esc(i.name)} ×${i.quantity}`).join(', ') || 'Order items'}</p>
                  <p><b>Total:</b> ${money(o.total)}</p>
                  <div class="rider-map-preview"><span class="map-start"></span><span class="map-line"></span><span class="map-end"></span><small>Catarman live route preview</small></div>
                  <div class="rider-actions">
                    ${o.customer_phone ? `<a class="rider-action call" href="tel:${esc(o.customer_phone.replace(/[^0-9+]/g, ''))}">☎ Call Customer</a>` : `<button class="rider-action call" disabled>☎ No phone number</button>`}
                    <button class="rider-action notify" id="notifyArriving" data-id="${o.id}">▣ Notify: "Arriving soon"</button>
                    <button class="rider-action delivered" id="markDelivered" data-id="${o.id}">✓ Mark as Delivered / Completed</button>
                    <a class="rider-action directions" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent((o.delivery_address || '') + ' Catarman Northern Samar')}">↗ Open directions</a>
                  </div>
                </div>
              </div>
            `;
          };

          const kpiCards = `
            <section class="rider-kpi-strip" aria-label="Shift Dispatch Summary">
              <div class="rider-kpi-card">
                <div class="rider-kpi-meta">
                  <span class="rider-kpi-label">Remaining Tasks</span>
                  <strong class="rider-kpi-value">${remainingCount}</strong>
                </div>
                <span class="rider-kpi-icon" aria-hidden="true">📋</span>
              </div>
              <div class="rider-kpi-card">
                <div class="rider-kpi-meta">
                  <span class="rider-kpi-label">Cash on Hand (COD)</span>
                  <strong class="rider-kpi-value">${money(cod)}</strong>
                </div>
                <span class="rider-kpi-icon" aria-hidden="true">₱</span>
              </div>
              <div class="rider-kpi-card">
                <div class="rider-kpi-meta">
                  <span class="rider-kpi-label">Completed Deliveries</span>
                  <strong class="rider-kpi-value">${delivered.length}</strong>
                </div>
                <span class="rider-kpi-icon" aria-hidden="true">✓</span>
              </div>
            </section>
          `;

          const last = delivered[0];
          const bannerDismissed = last && localStorage.getItem('dismissed_banner_' + last.id) === 'true';
          const deliveryBanner = (last && !bannerDismissed) ? `
            <div class="rider-success-banner" role="status" aria-live="polite">
              <div class="rider-success-left">
                <div class="rider-success-badge">✓</div>
                <div>
                  <div class="rider-success-title">ICHIGO • DELIVER SUCCESSFUL</div>
                  <div class="rider-success-sub">Your delivery for Order #${esc(last.order_code)} has been completed!</div>
                </div>
              </div>
              <div class="rider-success-meta">
                <div><span>Order ID</span><strong>: ${esc(last.order_code)}</strong></div>
                <div><span>Customer</span><strong>: ${esc(last.customer_name)}</strong></div>
                <div><span>Delivery Address</span><strong>: ${esc(last.delivery_address || 'Catarman, Northern Samar')}</strong></div>
                <div><span>Payment Method</span><strong>: ${esc(String(last.payment_method || '').toUpperCase())} · ${esc(last.payment_status || 'paid')}</strong></div>
                <div><span>Total</span><strong>: ${money(last.total)}</strong></div>
              </div>
              <button type="button" class="rider-dismiss-btn" data-banner-id="${last.id}" aria-label="Dismiss banner">Dismiss ✕</button>
            </div>
          ` : '';
          const shiftDispatchSummary = `
            <section class="rider-dispatch-bottom" aria-label="Shift Dispatch Summary">
              <h3>📊 Shift Dispatch Summary</h3>
              <div class="rider-dispatch-rows">
                <div><span>Available Assignments</span><strong>${available.length}</strong></div>
                <div><span>Active Delivery</span><strong>${active ? '1' : '0'}</strong></div>
                <div><span>Completed This Shift</span><strong>${delivered.length}</strong></div>
                <div><span>Cash on Hand (COD)</span><strong>${money(cod)}</strong></div>
              </div>
            </section>
          `;

          if (active) {
            root.innerHTML = deliveryBanner + orderCard(active) + shiftDispatchSummary;
            $('#notifyArriving').onclick = async () => {
              try {
                const d = await post('/rider/notify/' + active.id, {});
                alert(d.message);
              } catch (e) {
                alert(e.message);
              }
            };
            $('#markDelivered').onclick = async () => {
              if (!confirm('Confirm that this order has been delivered to the customer?')) return;
              try {
                await post('/orders/' + active.id + '/status', { status: 'delivered' }, 'PATCH');
                localStorage.removeItem('dismissed_banner_' + active.id);
                renderPage('Delivery Board');
              } catch (e) {
                alert(e.message);
              }
            };
          } else {
            let currentFilter = 'all';
            let searchQuery = '';

            const renderAssignmentsGrid = () => {
              const q = searchQuery.trim().toLowerCase();
              const filtered = available.filter(o => {
                const method = String(o.payment_method || '').toLowerCase();
                const matchesFilter =
                  currentFilter === 'all' ||
                  (currentFilter === 'cod' && (method === 'cod' || method === 'cash')) ||
                  (currentFilter === 'ewallet' && ['gcash', 'maya', 'qrph'].some(k => method.includes(k)));

                const matchesSearch =
                  !q ||
                  String(o.order_code || '').toLowerCase().includes(q) ||
                  String(o.customer_name || '').toLowerCase().includes(q) ||
                  String(o.delivery_address || '').toLowerCase().includes(q);

                return matchesFilter && matchesSearch;
              });

              const listContainer = root.querySelector('#riderAssignmentsGrid');
              if (!listContainer) return;

              if (!filtered.length) {
                listContainer.innerHTML = `
                  <div class="empty-assignments rider-empty-wide">
                    <h3>No Available Assignments</h3>
                    <p>There are currently no matching delivery orders waiting for a rider.</p>
                    <button type="button" class="small-btn" data-refresh-assignments>↻ Refresh</button>
                  </div>
                `;
                const refreshBtn = listContainer.querySelector('[data-refresh-assignments]');
                if (refreshBtn) refreshBtn.onclick = () => renderPage('Delivery Board');
                return;
              }

          const SUPABASE_MILK_TEA_BUCKET_URL =
  'https://qumxplswlndbwcucnkru.supabase.co/storage/v1/object/public/milk-tea-images';

function getMilkTeaImageUrl(item, orderObj) {
  const direct = item?.image || item?.image_url || item?.img || item?.photo || '';
  if (direct) return direct;

  const label = String(
    item?.name || item?.product_name || orderObj?.items_summary || orderObj?.items || ''
  ).toLowerCase();

  const fileMap = [
    { keys: ['assam'], file: '01_assam_black_milk_tea.jpg' },
    { keys: ['ceylon'], file: '02_ceylon_milk_tea.jpg' },
    { keys: ['classic', 'pearl'], file: '03_classic_pearl_milk_tea.jpg' },
    { keys: ['hokkaido'], file: '04_hokkaido_milk_tea.jpg' },
    { keys: ['okinawa'], file: '05_okinawa_milk_tea.jpg' },
    { keys: ['wintermelon'], file: '06_wintermelon_milk_tea.jpg' },
    { keys: ['mango'], file: '07_mango_milk_tea.jpg' },
    { keys: ['strawberry'], file: '08_strawberry_milk_tea.jpg' },
    { keys: ['lychee'], file: '09_lychee_milk_tea.jpg' },
    { keys: ['passion'], file: '10_passion_fruit_milk_tea.jpg' },
    { keys: ['kyoto'], file: '12_kyoto_matcha.jpg' },
    { keys: ['matcha'], file: '11_matcha_milk_tea.jpg' },
    { keys: ['taro'], file: '14_taro_milk_tea.jpg' },
    { keys: ['thai'], file: '15_thai_milk_tea.jpg' },
    { keys: ['ube'], file: '16_ube_milk_tea.jpg' },
    { keys: ['brown sugar'], file: '17_brown_sugar_milk_tea.jpg' },
    { keys: ['cream brulee', 'brulee'], file: '18_cream_brulee_milk_tea.jpg' },
    { keys: ['salted cheese', 'cheese'], file: '19_salted_cheese_milk_tea.jpg' },
    { keys: ['choco', 'chocolate'], file: '20_choco_milk_tea.jpg' }
  ];

  const matched = fileMap.find(entry => entry.keys.some(k => label.includes(k)));
  return matched ? `${SUPABASE_MILK_TEA_BUCKET_URL}/${matched.file}` : '';
}

listContainer.innerHTML = filtered.map(o => {
  const items = parseItems(o);
  const firstItem = items[0] || {};
  const itemName = String(firstItem.name || firstItem.product_name || 'Milk Tea').trim();
  const itemImg = getMilkTeaImageUrl(firstItem, o);

  const itemsText = items.length
    ? items.map(it => `${esc(it.name || it.product_name || 'Milk Tea')} ×${esc(it.qty || it.quantity || 1)}`).join(', ')
    : esc(o.items_summary || o.items || 'Milk Tea Order');

  return `
    <article class="rider-assign-card">
      ${itemImg ? `
        <div class="rider-assign-thumb">
          <img src="${esc(itemImg)}" alt="${esc(itemName)}" onerror="this.closest('.rider-assign-thumb').remove()">
        </div>
      ` : ''}
      <div class="rider-assign-body">
        <div class="rider-assign-top">
          <strong class="rider-assign-code">Order #${esc(o.order_code)}</strong>
          ${paymentBadge(o)}
        </div>
        <div class="rider-assign-customer">👤 ${esc(o.customer_name)}</div>
        <div class="rider-assign-items">🧋 <strong>Items:</strong> ${itemsText}</div>
        <div class="rider-assign-address" data-full-address="${esc(o.delivery_address || 'Catarman, Northern Samar')}" title="Click to copy address">📍 ${esc(o.delivery_address || 'Catarman, Northern Samar')}</div>
        <div class="rider-assign-bottom">
          <span class="rider-assign-total">Total: <strong>${money(o.total)}</strong></span>
          <button type="button" class="rider-accept-btn claim-order" data-id="${o.id}" data-order-code="${esc(o.order_code)}">🛵 Accept &amp; Start Delivery Route →</button>
        </div>
      </div>
    </article>
  `;
}).join('');
              listContainer.querySelectorAll('.claim-order').forEach(b => {
                b.onclick = async () => {
                  if (b.disabled) return;
                  const orderId = b.dataset.id;
                  b.disabled = true;
                  b.textContent = 'Accepting...';
                  try {
                    await post('/rider/claim/' + orderId, {});
                    renderPage('Delivery Board');
                  } catch (e) {
                    alert(e.message);
                    b.disabled = false;
                    b.innerHTML = '🛵 Accept &amp; Start Delivery Route →';
                  }
                };
              });

              listContainer.querySelectorAll('.rider-assign-address').forEach(addr => {
                addr.onclick = () => {
                  const full = addr.dataset.fullAddress;
                  if (!full) return;
                  navigator.clipboard?.writeText(full).catch(() => {});
                  const prev = addr.textContent;
                  addr.textContent = '✓ Copied address';
                  setTimeout(() => { addr.textContent = prev; }, 1400);
                };
              });
            };

            root.innerHTML = deliveryBanner + kpiCards + `
              <section class="rider-board-section">
                <div class="rider-board-toolbar">
                  <div class="rider-board-heading">
                    <span class="rider-box-icon" aria-hidden="true">📦</span>
                    <h2>Available Delivery Assignments</h2>
                  </div>
                  <div class="rider-board-controls">
                    <div class="rider-filter-pills" role="group" aria-label="Filter assignments by payment method">
                      <button type="button" class="rider-pill is-active" data-filter="all">All</button>
                      <button type="button" class="rider-pill" data-filter="cod">COD</button>
                      <button type="button" class="rider-pill" data-filter="ewallet">GCash / Maya / QRPh</button>
                    </div>
                    <div class="rider-search-wrap">
                      <input type="search" id="riderAssignmentSearch" class="rider-search-input" placeholder="Search by Order ID or Customer..." aria-label="Search by Order ID or Customer">
                    </div>
                  </div>
                </div>
                <div id="riderAssignmentsGrid" class="rider-assignments-grid"></div>
              </section>
            `;

            root.querySelectorAll('.rider-pill').forEach(btn => {
              btn.onclick = () => {
                currentFilter = btn.dataset.filter;
                root.querySelectorAll('.rider-pill').forEach(p => p.classList.remove('is-active'));
                btn.classList.add('is-active');
                renderAssignmentsGrid();
              };
            });

            const searchInput = root.querySelector('#riderAssignmentSearch');
            if (searchInput) {
              searchInput.oninput = e => {
                searchQuery = e.target.value || '';
                renderAssignmentsGrid();
              };
            }

            renderAssignmentsGrid();
          }

          const dismissBtn = root.querySelector('.rider-dismiss-btn');
          if (dismissBtn) {
            dismissBtn.onclick = () => {
              const banner = root.querySelector('.rider-success-banner');
              if (banner) {
                localStorage.setItem('dismissed_banner_' + dismissBtn.dataset.bannerId, 'true');
                banner.remove();
              }
            };
          }
        }
    else if (page === 'Earnings') {
      const rows = await api('/orders');
      const done = rows.filter(o => o.order_status === 'delivered');
      root.innerHTML = `<div class="stat-grid"><div class="stat"><span>Completed deliveries</span><strong>${done.length}</strong></div><div class="stat"><span>COD collected (recorded)</span><strong>${money(done.filter(o => ['cod', 'cash'].includes(String(o.payment_method || '').toLowerCase())).reduce((a, o) => a + Number(o.total), 0))}</strong></div><div class="stat"><span>Delivery pay</span><strong>Not configured</strong></div><div class="stat"><span>Payout requests</span><strong>—</strong></div></div>${panel('Earnings information', '<p class="muted">Rider compensation, tips and payout processing need store-defined pay rates and payout configuration. This view currently summarizes completed orders only.</p>')}`;
    }
    else root.innerHTML = '<div class="empty">Section not available yet.</div>';
    bindOrderActions(page);
  } catch (e) {
    if (page === 'POS' && currentUser?.role === 'cashier') {
      root.innerHTML = `<div class="cashier-pos-loading is-error" role="alert">
        <strong>Could not load the point of sale.</strong>
        <p>${esc(e.message || 'Check the connection and try again.')}</p>
        <button type="button" class="cashier-pos-retry" data-pos-retry>Retry</button>
      </div>`;
      root.querySelector('[data-pos-retry]').onclick = () => renderPage('POS');
    } else if (page === 'Active Queue' && currentUser?.role === 'cashier') {
      root.innerHTML = cashierQueueLoadErrorMarkup(e.message);
      root.querySelector('[data-cashier-retry]').onclick = () => renderPage('Active Queue');
    } else if (page === 'Order History' && currentUser?.role === 'cashier') {
      root.innerHTML = cashierHistoryErrorMarkup(e.message);
      root.querySelector('[data-history-retry]').onclick = () => renderPage('Order History');
    } else if (page === 'Products') {
      root.innerHTML = `<div class="empty">${esc(e.message)}<br><br><button type="button" class="small-btn" data-products-retry>Retry</button></div>`;
      root.querySelector('[data-products-retry]').onclick = () => renderPage('Products');
    } else {
      root.innerHTML = `<div class="empty">${esc(e.message)}<br><br>Check that your backend API and database tables are configured.</div>`;
    }
  }
}

document.addEventListener('change', e => {
  if (e.target && e.target.id === 'checkoutPayMethod') {
    const panel = e.target.closest('#checkoutPanel');
    const totalText = panel?.querySelector('#checkoutTotal')?.textContent;
    const parsed = Number(String(totalText || '').replace(/[^0-9.]/g, ''));
    syncCheckoutPaymentUI(totalText && totalText !== 'Unavailable' && Number.isFinite(parsed) ? parsed : undefined);
  }
});

restoreSession();