require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Initialize Supabase Client
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

const secret = process.env.JWT_SECRET;
if (!secret || secret === 'development_only_change_me') {
  throw new Error('Set a private JWT_SECRET in the server environment before starting ICHIGO.');
}

function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ message: 'Please log in first.' });
  try {
    req.user = jwt.verify(token, secret);
    next();
  } catch {
    return res.status(401).json({ message: 'Your session expired. Please log in again.' });
  }
}

function allow(...roles) {
  return (req, res, next) => roles.includes(req.user.role)
    ? next()
    : res.status(403).json({ message: 'You do not have permission to access this feature.' });
}

const STORE_DAYS = [
  ['Mon', 'monday'],
  ['Tue', 'tuesday'],
  ['Wed', 'wednesday'],
  ['Thu', 'thursday'],
  ['Fri', 'friday'],
  ['Sat', 'saturday'],
  ['Sun', 'sunday']
];

function timeToMinutes(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function normalizeWeeklySchedule(value) {
  let schedule = value;
  if (typeof schedule === 'string') {
    try {
      schedule = JSON.parse(schedule);
    } catch {
      throw new Error('Weekly schedule must be valid JSON.');
    }
  }
  if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)) {
    throw new Error('A weekly schedule is required.');
  }

  return Object.fromEntries(STORE_DAYS.map(([, day]) => {
    const entry = schedule[day];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`Operating hours for ${day} are required.`);
    }
    if (entry.closed === true || entry.closed === 'true') {
      return [day, { closed: true, open: '', close: '' }];
    }
    const open = String(entry.open || '');
    const close = String(entry.close || '');
    const openMinutes = timeToMinutes(open);
    const closeMinutes = timeToMinutes(close);
    if (openMinutes === null || closeMinutes === null || closeMinutes <= openMinutes) {
      throw new Error(`Enter valid opening and closing times for ${day}. Closing must be after opening.`);
    }
    return [day, { closed: false, open, close }];
  }));
}

function legacyHoursToSchedule(value) {
  const match = /^\s*(\d{1,2}:\d{2}\s*[AP]M)\s*[-–—]\s*(\d{1,2}:\d{2}\s*[AP]M)\s*$/i.exec(String(value || ''));
  if (!match) return null;
  const to24Hour = raw => {
    const parts = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(raw.trim());
    if (!parts) return null;
    let hour = Number(parts[1]);
    const minute = Number(parts[2]);
    if (hour < 1 || hour > 12 || minute > 59) return null;
    hour = (hour % 12) + (parts[3].toUpperCase() === 'PM' ? 12 : 0);
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  };
  const open = to24Hour(match[1]);
  const close = to24Hour(match[2]);
  if (!open || !close || timeToMinutes(close) <= timeToMinutes(open)) return null;
  return Object.fromEntries(STORE_DAYS.map(([, day]) => [day, { closed: false, open, close }]));
}

function storeOrderStatus(settings, now = new Date()) {
  const acceptingValue = settings.accepting_orders === undefined
    ? 'true'
    : String(settings.accepting_orders).trim().toLowerCase();
  if (!['true', 'false', '1', '0', 'on', 'off'].includes(acceptingValue)) {
    throw new Error('Accepting Orders setting is invalid.');
  }
  const acceptingOrders = ['true', '1', 'on'].includes(acceptingValue);
  let schedule;
  if (settings.weekly_schedule) {
    schedule = normalizeWeeklySchedule(settings.weekly_schedule);
  } else {
    schedule = legacyHoursToSchedule(settings.opening_hours);
  }

  const parts = new Map(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(now).map(part => [part.type, part.value]));
  const day = STORE_DAYS.find(([short]) => short === parts.get('weekday'))?.[1];
  const today = day && schedule ? schedule[day] : null;
  const currentMinutes = Number(parts.get('hour')) * 60 + Number(parts.get('minute'));
  const withinHours = !today
    ? true
    : !today.closed && currentMinutes >= timeToMinutes(today.open) && currentMinutes < timeToMinutes(today.close);
  const canOrder = acceptingOrders && withinHours;
  let message = '';
  if (!acceptingOrders) message = 'Online ordering is paused by the store.';
  else if (!withinHours) message = today && today.closed
    ? 'Online ordering is closed for today.'
    : 'Online ordering is closed outside today’s operating hours.';
  return {
    acceptingOrders,
    isOpen: canOrder,
    canOrder,
    day,
    openingTime: today && !today.closed ? today.open : null,
    closingTime: today && !today.closed ? today.close : null,
    message
  };
}

async function readStoreSettings() {
  const { data, error } = await supabase
    .from('store_settings')
    .select('setting_key, setting_value, updated_at');
  if (error) throw error;
  return data || [];
}

const MAX_DELIVERY_FEE = 99999999.99;

function getConfiguredDeliveryFee(settings) {
  if (settings.delivery_fee === undefined || String(settings.delivery_fee).trim() === '') return 0;
  const fee = Number(settings.delivery_fee);
  if (!Number.isFinite(fee) || fee < 0 || fee > MAX_DELIVERY_FEE) {
    throw new Error('Delivery Fee setting is invalid.');
  }
  return Math.round((fee + Number.EPSILON) * 100) / 100;
}

function calculateOrderTotals(subtotal, fulfillment, settings) {
  const deliveryFee = fulfillment === 'delivery' ? getConfiguredDeliveryFee(settings) : 0;
  return {
    deliveryFee,
    total: fulfillment === 'delivery' ? Number((subtotal + deliveryFee).toFixed(2)) : subtotal
  };
}

async function publishEvent(topic, userId, orderId, payload) {
  try {
    await supabase.from('system_events').insert({
      topic,
      user_id: userId || null,
      order_id: orderId || null,
      payload: payload || {}
    });
  } catch (err) {
    console.error('Event publish failed:', err.message);
  }
}

app.get('/api/health', async (req, res) => {
  try {
    const { error } = await supabase.from('products').select('id').limit(1);
    if (error) throw error;
    res.json({ status: 'ok', database: 'connected' });
  } catch (e) {
    res.status(500).json({ status: 'error', database: 'not connected', detail: e.message });
  }
});

app.post('/api/register', async (req, res) => {
  try {
    const { name, email, password, role = 'customer' } = req.body;
    if (!name || !email || !password) return res.status(400).json({ message: 'Name, email and password are required.' });
    if (password.length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters.' });
    if (role !== 'customer') return res.status(403).json({ message: 'Admin, cashier and rider accounts must be created by an administrator.' });

    const hash = await bcrypt.hash(password, 12);
    const { data, error } = await supabase
      .from('users')
      .insert({ name, email: String(email).trim().toLowerCase(), password_hash: hash, role: 'customer' })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') return res.status(400).json({ message: 'That email is already registered.' });
      throw error;
    }
    res.status(201).json({ message: 'Account created. You can now log in.', userId: data.id });
  } catch (e) {
    res.status(400).json({ message: 'Could not create account.' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { email, password, role } = req.body;
    const { data: users } = await supabase
      .from('users')
      .select('*')
      .eq('email', String(email || '').trim().toLowerCase())
      .limit(1);

    const user = users && users[0];
    if (!user || !(await bcrypt.compare(password || '', user.password_hash))) {
      return res.status(401).json({ message: 'Incorrect email or password.' });
    }
    if (role && role !== user.role) {
      return res.status(403).json({ message: `This account is registered as ${user.role}.` });
    }
    const token = jwt.sign({ id: user.id, name: user.name, role: user.role }, secret, { expiresIn: '8h' });
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (e) {
    res.status(500).json({ message: 'Login failed.' });
  }
});

app.get('/api/me', auth, async (req, res) => {
  try {
    const { data: user, error } = await supabase
      .from('users')
      .select('id, name, email, role')
      .eq('id', req.user.id)
      .maybeSingle();
    if (error) throw error;
    if (!user) return res.status(401).json({ message: 'Your account could not be found. Please log in again.' });
    res.json({ user });
  } catch (e) {
    console.error('GET /api/me error:', e.message);
    res.status(500).json({ message: 'Could not verify your account.' });
  }
});

app.get('/api/customer/profile', auth, allow('customer'), async (req, res) => {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({ message: 'Customer profiles require a server-only SUPABASE_SERVICE_ROLE_KEY.' });
  }
  try {
    const { error: initializeError } = await supabase
      .from('customer_profiles')
      .upsert({ user_id: req.user.id }, { onConflict: 'user_id', ignoreDuplicates: true });
    if (initializeError) throw initializeError;

    const { data, error } = await supabase
      .from('customer_profiles')
      .select('*')
      .eq('user_id', req.user.id)
      .single();
    if (error) throw error;
    res.json({ profile: data });
  } catch (e) {
    console.error('GET /api/customer/profile error:', e.message);
    res.status(500).json({ message: 'Could not load your customer profile. Check the customer profile database migration.' });
  }
});

app.put('/api/customer/profile', auth, allow('customer'), async (req, res) => {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({ message: 'Customer profiles require a server-only SUPABASE_SERVICE_ROLE_KEY.' });
  }
  const body = req.body || {};
  const has = key => Object.prototype.hasOwnProperty.call(body, key);
  const updates = {};

  if (has('address')) {
    if (typeof body.address !== 'string' || body.address.length > 2000) {
      return res.status(400).json({ message: 'Address must be 2,000 characters or fewer.' });
    }
    updates.address = body.address.trim();
  }
  if (has('payment_method')) {
    const method = body.payment_method;
    if (method !== null && !['gcash', 'maya', 'cod', 'qrph'].includes(method)) {
      return res.status(400).json({ message: 'Choose a supported preferred payment method.' });
    }
    updates.payment_method = method;
  }
  if (has('language')) {
    if (!['English', 'Filipino', 'Waray'].includes(body.language)) {
      return res.status(400).json({ message: 'Choose a supported language.' });
    }
    updates.language = body.language;
  }
  if (has('favorites')) {
    if (!Array.isArray(body.favorites) || body.favorites.length > 50
        || body.favorites.some(favorite => typeof favorite !== 'string' || !favorite.trim() || favorite.length > 120)) {
      return res.status(400).json({ message: 'Favorites must contain up to 50 valid drink names.' });
    }
    updates.favorites = body.favorites.map(favorite => favorite.trim());
  }
  if (has('avatar')) {
    if (typeof body.avatar !== 'string' || body.avatar.length > 1400000
        || (body.avatar && !/^data:image\/(?:png|jpeg|webp|gif);base64,/.test(body.avatar)
          && !/^https:\/\/[^ ]+$/i.test(body.avatar))) {
      return res.status(400).json({ message: 'Profile photo must be a supported image or HTTPS image URL under 1 MB.' });
    }
    updates.avatar = body.avatar;
  }
  if (has('theme')) {
    if (!['Gold & Dark', 'Warm Espresso'].includes(body.theme)) {
      return res.status(400).json({ message: 'Choose a supported theme.' });
    }
    updates.theme = body.theme;
  }
  if (has('date_format')) {
    if (typeof body.date_format !== 'string' || !body.date_format.trim() || body.date_format.length > 100) {
      return res.status(400).json({ message: 'Date format must be between 1 and 100 characters.' });
    }
    updates.date_format = body.date_format.trim();
  }
  if (has('notifications_enabled')) {
    if (typeof body.notifications_enabled !== 'boolean') {
      return res.status(400).json({ message: 'Notifications preference must be true or false.' });
    }
    updates.notifications_enabled = body.notifications_enabled;
  }
  if (!Object.keys(updates).length) {
    return res.status(400).json({ message: 'No valid customer profile fields were provided.' });
  }

  try {
    const { data, error } = await supabase
      .from('customer_profiles')
      .upsert({ user_id: req.user.id, ...updates, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
      .select('*')
      .single();
    if (error) throw error;
    res.json({ profile: data, message: 'Customer profile saved.' });
  } catch (e) {
    console.error('PUT /api/customer/profile error:', e.message);
    res.status(500).json({ message: 'Could not save your customer profile. Check the customer profile database migration.' });
  }
});

app.get('/api/products', async (req, res) => {
  try {
    let canManageProducts = false;
    const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (t) {
      try { canManageProducts = ['admin', 'cashier'].includes(jwt.verify(t, secret).role); } catch {}
    }
    let query = supabase.from('products').select('*');
    if (!canManageProducts) query = query.eq('available', true);
    const { data, error } = await query.order('category', { ascending: true }).order('name', { ascending: true });
    if (error) throw error;
    res.json(data);
  } catch (e) {
    res.status(500).json({ message: 'Could not load products.' });
  }
});

app.post('/api/products', auth, allow('admin', 'cashier'), async (req, res) => {
  const { name, category, description, price, image_url, available } = req.body;
  const productName = String(name || '').trim();
  const productCategory = String(category || 'Milk Tea').trim();
  const productDescription = String(description || '');
  const imageUrl = String(image_url || '').trim();
  const productPrice = Number(price);
  const availabilityIsValid = available === undefined || [true, false, 'true', 'false', 0, 1].includes(available);
  if (!productName || productName.length > 120 || !productCategory || productCategory.length > 80
      || !Number.isFinite(productPrice) || productPrice <= 0 || imageUrl.length > 500 || !availabilityIsValid) {
    return res.status(400).json({ message: 'Enter a product name, category, valid positive price, image URL within the allowed limits, and valid availability.' });
  }
  try {
    const { data, error } = await supabase
      .from('products')
      .insert({
        name: productName,
        category: productCategory,
        description: productDescription,
        price: productPrice,
        image_url: imageUrl,
        available: available === undefined ? true : available === true || available === 'true' || available === 1
      })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json({ id: data.id, message: 'Product added.' });
  } catch (e) {
    res.status(500).json({ message: 'Could not add product.' });
  }
});

app.post('/api/orders', auth, allow('customer', 'cashier'), async (req, res) => {
  try {
    let orderSettings = null;
    if (req.user.role === 'customer') {
      orderSettings = Object.fromEntries((await readStoreSettings())
        .map(row => [row.setting_key, row.setting_value]));
      const status = storeOrderStatus(orderSettings);
      if (!status.canOrder) {
        return res.status(409).json({ message: status.message || 'Online ordering is currently unavailable.' });
      }
    }

    const {
      fulfillment = 'pickup',
      customer_name,
      customer_phone,
      delivery_address,
      items,
      payment_method = 'cash',
      payment_reference,
      cash_tendered,
      proof_image
    } = req.body;

    if (!customer_name || !Array.isArray(items) || !items.length) {
      return res.status(400).json({ message: 'Customer name and at least one item are required.' });
    }
    const cleanFulfillment = fulfillment === 'delivery' ? 'delivery' : 'pickup';
    const cleanPhone = String(customer_phone || '').trim();
    const cleanAddress = String(delivery_address || '').trim();
    const cleanRef = String(payment_reference || '').trim();

    if (cleanFulfillment === 'delivery' && !cleanAddress) {
      return res.status(400).json({ message: 'Complete delivery address is required for delivery orders.' });
    }

    const rawMethod = String(payment_method || 'cash').trim().toLowerCase();
    const isCashierPickupCash = req.user.role === 'cashier'
      && cleanFulfillment === 'pickup'
      && rawMethod === 'cash';
    const method = isCashierPickupCash
      ? 'cash'
      : ['cash', 'cod', 'cash_on_delivery'].includes(rawMethod) ? 'cod' : rawMethod;
    const allowedMethods = ['cash', 'gcash', 'maya', 'cod', 'qrph', 'online_banking'];
    if (!allowedMethods.includes(method)) {
      return res.status(400).json({ message: 'Unsupported payment method.' });
    }
    if (method === 'cash' && !isCashierPickupCash) {
      return res.status(400).json({ message: 'Cash payment at pickup is only available to cashier accounts.' });
    }

    const online = ['gcash', 'maya', 'qrph', 'online_banking'].includes(method);
    const hasProof = Boolean(cleanRef.length >= 4 || proof_image);

    if (online && !hasProof) {
      return res.status(400).json({
        message: `A valid ${method.toUpperCase()} reference number or proof is required for payment-first verification.`
      });
    }

    if (method === 'cod' && cleanFulfillment === 'delivery') {
      if (!cleanPhone || cleanPhone.replace(/\D/g, '').length < 10) {
        return res.status(400).json({ message: 'An active mobile number is required for Cash on Delivery.' });
      }
      if (!cleanAddress || cleanAddress.length < 6) {
        return res.status(400).json({ message: 'Complete delivery address and landmark are required for Cash on Delivery.' });
      }
    }

    const productIds = [...new Set(items.map(i => Number(i.product_id)).filter(Boolean))];
    const { data: products, error: prodErr } = await supabase
      .from('products')
      .select('id, name, price')
      .eq('available', true)
      .in('id', productIds);

    if (prodErr) throw prodErr;
    const map = new Map((products || []).map(p => [Number(p.id), p]));
    let subtotal = 0, safeItems = [];

    for (const item of items) {
      const p = map.get(Number(item.product_id));
      const qty = Math.max(1, Math.min(50, Number(item.quantity) || 1));
      if (!p) return res.status(400).json({ message: 'One of the selected products is unavailable.' });
      const sizeExtra = Number(item.size_extra) || 0, toppingExtra = Number(item.topping_extra) || 0;
      const unit = Number(p.price) + sizeExtra + toppingExtra;
      subtotal += unit * qty;
      safeItems.push({
        product_id: p.id,
        name: p.name,
        quantity: qty,
        size: item.size || 'Small',
        sugar: item.sugar || '100%',
        ice: item.ice || 'Regular',
        toppings: Array.isArray(item.toppings) ? item.toppings : [],
        unit_price: unit
      });
    }

    if (cleanFulfillment === 'delivery' && !orderSettings) {
      orderSettings = Object.fromEntries((await readStoreSettings())
        .map(row => [row.setting_key, row.setting_value]));
    }
    // Store the item subtotal and charged total separately so the fee remains recoverable without changing old orders.
    const { deliveryFee, total } = calculateOrderTotals(subtotal, cleanFulfillment, orderSettings || {});
    const tenderedCash = isCashierPickupCash ? Number(cash_tendered) : null;
    if (isCashierPickupCash && (!Number.isFinite(tenderedCash) || tenderedCash < total)) {
      return res.status(400).json({ message: 'Cash tendered must cover the server-calculated order total.' });
    }
    const paymentStatus = isCashierPickupCash ? 'paid' : online ? 'for_verification' : 'pending';
    const initialOrderStatus = online ? 'placed' : 'pending_confirmation';
    const code = 'ICH-' + Date.now().toString().slice(-9);

    const { data: orderData, error: orderErr } = await supabase
      .from('orders')
      .insert({
        order_code: code,
        user_id: req.user.id,
        source: req.user.role === 'cashier' ? 'pos' : 'online',
        fulfillment: cleanFulfillment,
        customer_name: String(customer_name).trim(),
        customer_phone: cleanPhone,
        delivery_address: cleanAddress,
        items_json: safeItems,
        subtotal,
        total,
        payment_method: method,
        payment_status: paymentStatus,
        order_status: initialOrderStatus,
        proof_image: proof_image || (cleanRef || null)
      })
      .select()
      .single();

    if (orderErr) throw orderErr;
    await publishEvent('order.created', req.user.id, orderData.id, {
      orderCode: code,
      total,
      deliveryFee,
      paymentMethod: method,
      paymentStatus,
      orderStatus: initialOrderStatus,
      fulfillment: cleanFulfillment
    });
    res.status(201).json({
      message: isCashierPickupCash
        ? 'Cash payment recorded. Order is awaiting confirmation.'
        : online
          ? 'Order received. Payment proof is queued for verification.'
          : 'COD order received. Awaiting confirmation before preparation.',
      orderId: orderData.id,
      orderCode: code,
      subtotal,
      deliveryFee,
      total,
      paymentMethod: method,
      paymentStatus,
      orderStatus: initialOrderStatus,
      ...(isCashierPickupCash ? {
        cashTendered: tenderedCash,
        change: Number((tenderedCash - total).toFixed(2))
      } : {})
    });
 } catch (e) {
    console.error('POST /api/orders error:', e);
    res.status(500).json({
      message: 'Could not place order.',
      error: e?.message || e?.details || String(e)
    });
  }
});

app.get('/api/orders', auth, async (req, res) => {
  try {
    let query = supabase.from('orders').select('*').order('created_at', { ascending: false });
    if (req.user.role === 'customer') {
      query = query.eq('user_id', req.user.id);
    } else if (req.user.role === 'rider') {
      query = query.eq('rider_id', req.user.id).eq('fulfillment', 'delivery');
    }
    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (e) {
    res.status(500).json({ message: 'Could not load orders.' });
  }
});

app.get('/api/staff', auth, allow('admin'), async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('id, name, email, role, created_at')
      .in('role', ['admin', 'cashier', 'rider'])
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data);
  } catch (e) {
    res.status(500).json({ message: 'Could not load staff.' });
  }
});

app.post('/api/staff', auth, allow('admin'), async (req, res) => {
  try {
    const { name, email, password, role } = req.body;
    if (!name || !email || !password || !['admin', 'cashier', 'rider'].includes(role)) {
      return res.status(400).json({ message: 'Name, email, password and a valid staff role are required.' });
    }
    if (String(password).length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters.' });

    const hash = await bcrypt.hash(password, 12);
    const { data, error } = await supabase
      .from('users')
      .insert({ name, email: String(email).trim().toLowerCase(), password_hash: hash, role })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') return res.status(400).json({ message: 'That email is already registered.' });
      throw error;
    }
    res.status(201).json({ message: 'Staff account created.', id: data.id });
  } catch (e) {
    res.status(400).json({ message: 'Could not create staff account.' });
  }
});

async function countStaffAdminAccounts() {
  const { count, error } = await supabase
    .from('users')
    .select('id', { count: 'exact', head: true })
    .eq('role', 'admin');
  if (error) throw error;
  return count;
}

app.patch('/api/staff/:id/role', auth, allow('admin'), async (req, res) => {
  const { role } = req.body;
  if (!['admin', 'cashier', 'rider'].includes(role)) return res.status(400).json({ message: 'Invalid staff role.' });
  if (String(req.params.id) === String(req.user.id)) return res.status(400).json({ message: 'You cannot change your own role.' });
  try {
    const { data: target, error: targetError } = await supabase
      .from('users')
      .select('id, role')
      .eq('id', req.params.id)
      .in('role', ['admin', 'cashier', 'rider'])
      .maybeSingle();
    if (targetError) throw targetError;
    if (!target) return res.status(404).json({ message: 'Staff member not found.' });

    if (target.role === 'admin' && role !== 'admin') {
      const count = await countStaffAdminAccounts();
      if (count === null || count <= 1) {
        return res.status(400).json({ message: 'At least one administrator account must remain.' });
      }
    }

    const { data, error } = await supabase
      .from('users')
      .update({ role })
      .eq('id', req.params.id)
      .eq('role', target.role)
      .select('id');
    if (error) throw error;
    if (!data?.length) return res.status(404).json({ message: 'Staff member not found.' });
    res.json({ message: 'Staff role updated.' });
  } catch (e) {
    res.status(500).json({ message: 'Could not update staff role.' });
  }
});

app.delete('/api/staff/:id', auth, allow('admin'), async (req, res) => {
  if (String(req.params.id) === String(req.user.id)) return res.status(400).json({ message: 'You cannot delete your own account.' });
  try {
    const { data: target, error: targetError } = await supabase
      .from('users')
      .select('id, role')
      .eq('id', req.params.id)
      .in('role', ['admin', 'cashier', 'rider'])
      .maybeSingle();
    if (targetError) throw targetError;
    if (!target) return res.status(404).json({ message: 'Staff member not found.' });

    if (target.role === 'admin') {
      const count = await countStaffAdminAccounts();
      if (count === null || count <= 1) {
        return res.status(400).json({ message: 'At least one administrator account must remain.' });
      }
    }

    const { data, error } = await supabase
      .from('users')
      .delete()
      .eq('id', req.params.id)
      .eq('role', target.role)
      .select();
    if (error) throw error;
    if (!data?.length) return res.status(404).json({ message: 'Staff member not found.' });
    res.json({ message: 'Staff account deleted.' });
  } catch (e) {
    res.status(400).json({ message: 'Could not delete staff account. Existing order records may depend on this account.' });
  }
});

app.get('/api/settings', auth, allow('admin'), async (req, res) => {
  try {
    const data = await readStoreSettings();
    const settings = Object.fromEntries(data.map(row => [row.setting_key, row.setting_value]));
    const savedAt = data.map(row => row.updated_at).filter(Boolean)
      .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] || null;
    res.json({ ...settings, saved_at: savedAt });
  } catch (e) {
    res.status(500).json({ message: 'Could not load store settings.' });
  }
});

app.put('/api/settings', auth, allow('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const allowed = [
      'store_name', 'store_address', 'phone', 'opening_hours', 'delivery_radius_km',
      'tax_rate', 'welcome_message', 'business_email', 'accepting_orders', 'weekly_schedule',
      'delivery_fee', 'minimum_order_amount', 'estimated_delivery_time'
    ];
    const updates = [];
    for (const key of allowed) {
      if (body[key] === undefined) continue;
      let value = String(body[key]).trim();
      if (key === 'weekly_schedule') {
        try {
          value = JSON.stringify(normalizeWeeklySchedule(body[key]));
        } catch (error) {
          return res.status(400).json({ message: error.message });
        }
      }
      if (key === 'accepting_orders' && !['true', 'false'].includes(value.toLowerCase())) {
        return res.status(400).json({ message: 'Accepting Orders must be enabled or disabled.' });
      }
      if (key === 'business_email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        return res.status(400).json({ message: 'Enter a valid business email address.' });
      }
      if (key === 'store_name' && !value) {
        return res.status(400).json({ message: 'Store name is required.' });
      }
      if (key === 'delivery_radius_km' || key === 'tax_rate') {
        if (value === '') {
          updates.push({ setting_key: key, setting_value: value });
          continue;
        }
        const number = Number(value);
        const maximum = key === 'tax_rate' ? 100 : 1000;
        if (!Number.isFinite(number) || number < 0 || number > maximum) {
          return res.status(400).json({ message: `Enter a valid ${key === 'tax_rate' ? 'tax rate' : 'delivery radius'}.` });
        }
        value = String(number);
      }
      if (key === 'delivery_fee') {
        const number = Number(value);
        if (value === '' || !Number.isFinite(number) || number < 0 || number > MAX_DELIVERY_FEE) {
          return res.status(400).json({ message: 'Delivery Fee must be a non-negative amount.' });
        }
        value = (Math.round((number + Number.EPSILON) * 100) / 100).toFixed(2);
      }
      if (key === 'minimum_order_amount') {
        const number = Number(value);
        if (value === '' || !Number.isFinite(number) || number < 0 || number > MAX_DELIVERY_FEE) {
          return res.status(400).json({ message: 'Minimum Order Amount must be a non-negative amount.' });
        }
        value = (Math.round((number + Number.EPSILON) * 100) / 100).toFixed(2);
      }
      if (key === 'estimated_delivery_time' && (!value || value.length > 40)) {
        return res.status(400).json({ message: 'Estimated Delivery Time is required and must be 40 characters or fewer.' });
      }
      updates.push({ setting_key: key, setting_value: value });
    }
    if (!updates.length) return res.status(400).json({ message: 'No settings were provided.' });
    const savedAt = new Date().toISOString();
    const { data, error } = await supabase
      .from('store_settings')
      .upsert(updates.map(setting => ({ ...setting, updated_at: savedAt })), { onConflict: 'setting_key' })
      .select('setting_key, setting_value, updated_at');
    if (error) throw error;
    const persistedAt = (data || []).map(row => row.updated_at).filter(Boolean)
      .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] || savedAt;
    res.json({ message: 'Store settings saved.', saved_at: persistedAt });
  } catch (e) {
    console.error('PUT /api/settings error:', e.message);
    res.status(500).json({ message: 'Could not save settings.' });
  }
});

app.get('/api/store-status', async (req, res) => {
  try {
    const settings = Object.fromEntries((await readStoreSettings())
      .map(row => [row.setting_key, row.setting_value]));
    res.set('Cache-Control', 'no-store');
    res.json({
      ...storeOrderStatus(settings),
      deliveryFee: getConfiguredDeliveryFee(settings),
      estimatedDeliveryTime: String(settings.estimated_delivery_time || '').trim()
    });
  } catch (e) {
    res.status(503).json({ message: 'Store availability could not be verified.' });
  }
});

app.get('/api/customers', auth, allow('admin'), async (req, res) => {
  try {
    const [{ data: users, error: uErr }, { data: orders, error: oErr }] = await Promise.all([
      supabase.from('users').select('id, name, email, created_at').eq('role', 'customer').order('created_at', { ascending: false }),
      supabase.from('orders').select('user_id, total')
    ]);
    if (uErr) throw uErr;
    if (oErr) throw oErr;

    const statsByUser = new Map();
    for (const o of (orders || [])) {
      if (!o.user_id) continue;
      const cur = statsByUser.get(Number(o.user_id)) || { order_count: 0, lifetime_total: 0 };
      cur.order_count += 1;
      cur.lifetime_total += Number(o.total || 0);
      statsByUser.set(Number(o.user_id), cur);
    }

    const formatted = (users || []).map(u => {
      const st = statsByUser.get(Number(u.id)) || { order_count: 0, lifetime_total: 0 };
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        created_at: u.created_at,
        order_count: st.order_count,
        lifetime_total: st.lifetime_total
      };
    });
    res.json(formatted);
  } catch (e) {
    res.status(500).json({ message: 'Could not load customers.' });
  }
});

app.get('/api/reports/daily', auth, allow('admin'), async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('orders')
      .select('total, payment_status, created_at')
      .order('created_at', { ascending: false });
    if (error) throw error;

    const map = new Map();
    for (const o of (data || [])) {
      const dayKey = new Date(o.created_at).toISOString().slice(0, 10);
      const cur = map.get(dayKey) || { day: dayKey, paid_sales: 0, orders_count: 0 };
      cur.orders_count += 1;
      if (o.payment_status === 'paid') cur.paid_sales += Number(o.total || 0);
      map.set(dayKey, cur);
    }

    const rows = [...map.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-7);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ message: 'Could not load sales report.' });
  }
});

app.patch('/api/products/:id', auth, allow('admin', 'cashier'), async (req, res) => {
  const { name, category, description, price, image_url, available } = req.body;
  const productName = String(name || '').trim();
  const productCategory = String(category || 'Milk Tea').trim();
  const productDescription = String(description || '');
  const imageUrl = String(image_url || '').trim();
  const productPrice = Number(price);
  const availabilityIsValid = [true, false, 'true', 'false', 0, 1].includes(available);
  if (!productName || productName.length > 120 || !productCategory || productCategory.length > 80
      || !Number.isFinite(productPrice) || productPrice <= 0 || imageUrl.length > 500 || !availabilityIsValid) {
    return res.status(400).json({ message: 'Enter a product name, category, valid positive price, image URL within the allowed limits, and a valid availability value.' });
  }
  try {
    const { data, error } = await supabase
      .from('products')
      .update({
        name: productName,
        category: productCategory,
        description: productDescription,
        price: productPrice,
        image_url: imageUrl,
        available: available === true || available === 'true' || available === 1
      })
      .eq('id', req.params.id)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ message: 'Product not found.' });
    res.json({ message: 'Product updated.' });
  } catch (e) {
    res.status(500).json({ message: 'Could not update product.' });
  }
});

app.delete('/api/products/:id', auth, allow('admin', 'cashier'), async (req, res) => {
  try {
    const { data, error } = await supabase.from('products').delete().eq('id', req.params.id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ message: 'Product not found.' });
    res.json({ message: 'Product deleted.' });
  } catch (e) {
    res.status(400).json({ message: 'This product is used in an order or cannot be deleted.' });
  }
});

app.patch('/api/orders/:id/assign', auth, allow('admin', 'cashier'), async (req, res) => {
  const riderId = Number(req.body.rider_id);
  try {
    const { data: rider } = await supabase.from('users').select('id').eq('id', riderId).eq('role', 'rider').single();
    if (!rider) return res.status(400).json({ message: 'Choose a valid rider account.' });

    const { data, error } = await supabase
      .from('orders')
      .update({ rider_id: riderId, fulfillment: 'delivery', order_status: 'out_for_delivery' })
      .eq('id', req.params.id)
      .select();
    if (error || !data.length) return res.status(404).json({ message: 'Order not found.' });
    res.json({ message: 'Delivery assigned to rider.' });
  } catch (e) {
    res.status(500).json({ message: 'Could not assign rider.' });
  }
});

app.patch('/api/rider/availability', auth, allow('rider'), async (req, res) => {
  res.json({ message: req.body.online ? 'You are now online.' : 'You are now offline.', online: !!req.body.online });
});

app.get('/api/rider/available', auth, allow('rider'), async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('orders')
      .select('id, order_code, customer_name, customer_phone, delivery_address, items_json, total, payment_method, payment_status, order_status, fulfillment, rider_id, created_at')
      .eq('fulfillment', 'delivery')
      .is('rider_id', null)
      .in('order_status', ['placed', 'pending_confirmation', 'confirmed', 'ready'])
      .order('created_at', { ascending: true });
    if (error) throw error;
    res.json(Array.isArray(data) ? data : []);
  } catch (e) {
    console.error('GET /api/rider/available error:', e.message);
    res.status(500).json({ message: 'Could not load available deliveries.' });
  }
});

// Order IDs in this system are positive integers. Validate before hitting the DB.
function parseOrderId(raw) {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

app.post('/api/rider/claim/:id', auth, allow('rider'), async (req, res) => {
  const orderId = parseOrderId(req.params.id);
  if (!orderId) return res.status(400).json({ message: 'A valid order ID is required.' });
  try {
    // The .is('rider_id', null) + .in(status) guard is the single atomic check that
    // makes the claim safe: only one rider can move an unclaimed, claimable order.
    const { data, error } = await supabase
      .from('orders')
      .update({ rider_id: req.user.id, order_status: 'out_for_delivery' })
      .eq('id', orderId)
      .is('rider_id', null)
      .eq('fulfillment', 'delivery')
      .in('order_status', ['placed', 'pending_confirmation', 'confirmed', 'ready'])
      .select('id')
      .maybeSingle();

    if (error) {
      console.error('POST /api/rider/claim error:', error.message);
      return res.status(500).json({ message: 'Could not accept delivery.' });
    }
    if (!data) {
      // Distinguish a genuinely missing order from one already taken/completed.
      const { data: existing } = await supabase
        .from('orders')
        .select('id, rider_id, order_status, fulfillment')
        .eq('id', orderId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ message: 'Order not found.' });
      if (existing.fulfillment !== 'delivery') {
        return res.status(409).json({ message: 'This order is not a delivery order.' });
      }
      if (['delivered', 'cancelled'].includes(String(existing.order_status))) {
        return res.status(409).json({ message: 'This order is already completed or cancelled.' });
      }
      return res.status(409).json({ message: 'This delivery was already claimed by another rider.' });
    }
    await publishEvent('rider.delivery.claimed', null, orderId, {
      rider_id: req.user.id,
      rider_name: req.user.name
    });
    res.json({ message: 'Delivery accepted.', orderId });
  } catch (e) {
    console.error('POST /api/rider/claim error:', e.message);
    res.status(500).json({ message: 'Could not accept delivery.' });
  }
});

app.post('/api/rider/notify/:id', auth, allow('rider'), async (req, res) => {
  try {
    const { data: order } = await supabase
      .from('orders')
      .select('id, user_id, order_code, customer_name')
      .eq('id', req.params.id)
      .eq('rider_id', req.user.id)
      .eq('order_status', 'out_for_delivery')
      .single();

    if (!order) return res.status(404).json({ message: 'This active delivery was not found.' });

    await publishEvent('rider.arriving', order.user_id, order.id, {
      order_code: order.order_code,
      message: 'Your ICHIGO rider is arriving soon.',
      rider_name: req.user.name
    });
    res.json({ message: 'Arrival notification recorded for the customer.' });
  } catch (e) {
    res.status(500).json({ message: 'Could not send the arrival notification.' });
  }
});

app.patch('/api/orders/:id/status', auth, allow('admin', 'cashier', 'rider'), async (req, res) => {
  const allowed = ['pending_confirmation', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled'];
  const status = req.body.status;
  if (!allowed.includes(status)) return res.status(400).json({ message: 'Invalid order status.' });

  if (req.user.role === 'rider') {
    if (!['out_for_delivery', 'delivered'].includes(status)) return res.status(403).json({ message: 'Riders can only update delivery milestones.' });
    const { data: owned } = await supabase.from('orders').select('id').eq('id', req.params.id).eq('rider_id', req.user.id);
    if (!owned || !owned.length) return res.status(403).json({ message: 'This delivery is not assigned to your account.' });
  }

  try {
    const { data: existing, error: findErr } = await supabase
      .from('orders')
      .select('id, user_id, order_code, payment_method, payment_status, order_status, fulfillment, rider_id')
      .eq('id', req.params.id)
      .single();

    if (findErr || !existing) return res.status(404).json({ message: 'Order not found.' });

    const isCod = ['cod', 'cash'].includes(String(existing.payment_method || '').toLowerCase());
    if (req.user.role === 'cashier') {
      const currentStatus = String(existing.order_status || 'placed').toLowerCase();
      const isTerminal = ['delivered', 'completed', 'cancelled'].includes(currentStatus);
      let nextStatus = null;
      if (['placed', 'pending', 'pending_confirmation'].includes(currentStatus)) nextStatus = 'confirmed';
      else if (currentStatus === 'confirmed') nextStatus = 'preparing';
      else if (currentStatus === 'preparing') nextStatus = 'ready';
      else if (currentStatus === 'ready') {
        if (existing.fulfillment === 'pickup') nextStatus = 'delivered';
        else if (existing.fulfillment === 'delivery' && existing.rider_id) nextStatus = 'out_for_delivery';
      } else if (currentStatus === 'out_for_delivery' && existing.fulfillment === 'delivery' && existing.rider_id) {
        nextStatus = 'delivered';
      }

      const validCashierTransition = status === 'cancelled'
        ? !isTerminal
        : status === nextStatus;
      if (!validCashierTransition) {
        return res.status(409).json({ message: 'This order cannot move to that status from its current state. Refresh the queue and try again.' });
      }
    }

    if (status !== 'cancelled' && !isCod && existing.payment_status !== 'paid') {
      return res.status(400).json({ message: 'Payment-first rule: Verify online payment as paid before updating order progress.' });
    }
    if (status === 'delivered' && isCod && existing.payment_status !== 'paid') {
      return res.status(400).json({ message: 'COD rule: Mark payment as paid/collected upon delivery completion.' });
    }

    let updateQuery = supabase
      .from('orders')
      .update({ order_status: status })
      .eq('id', req.params.id);
    if (req.user.role === 'cashier') {
      updateQuery = updateQuery.eq('order_status', existing.order_status).select('id');
    }
    const { data: updated, error } = await updateQuery;
    if (error) throw error;
    if (req.user.role === 'cashier' && !updated?.length) {
      return res.status(409).json({ message: 'This order was updated by another staff member. Refresh the queue before continuing.' });
    }
    await publishEvent('order.status.updated', existing.user_id, Number(req.params.id), { orderCode: existing.order_code, status });
    res.json({ message: 'Order status updated.' });
  } catch (e) {
    res.status(500).json({ message: 'Could not update order.' });
  }
});

app.patch('/api/orders/:id/payment', auth, allow('admin', 'cashier', 'rider'), async (req, res) => {
  const status = req.body.payment_status;
  if (!['paid', 'failed', 'for_verification', 'pending'].includes(status)) return res.status(400).json({ message: 'Invalid payment status.' });
  try {
    const { data: existing, error: findErr } = await supabase
      .from('orders')
      .select('id, user_id, order_code, payment_method, payment_status, fulfillment, order_status, rider_id')
      .eq('id', req.params.id)
      .single();

    if (findErr || !existing) return res.status(404).json({ message: 'Order not found.' });

    const isCod = ['cod', 'cash'].includes(String(existing.payment_method || '').toLowerCase());
    if (req.user.role === 'cashier') {
      if (status !== 'paid') {
        return res.status(400).json({ message: 'Cashiers can only verify and mark an unpaid order as paid.' });
      }
      if (existing.payment_status === 'paid') {
        return res.status(409).json({ message: 'This payment is already marked as paid.' });
      }
      if (isCod && existing.fulfillment === 'delivery' && !['delivered', 'cancelled'].includes(existing.order_status)) {
        return res.status(409).json({ message: 'Cash on delivery can only be marked paid after delivery is complete or the collected payment is confirmed.' });
      }
    }
    if (req.user.role === 'rider') {
      if (!isCod || Number(existing.rider_id) !== Number(req.user.id)) {
        return res.status(403).json({ message: 'Riders can only update payment status for their assigned COD deliveries.' });
      }
    }

    let updateQuery = supabase
      .from('orders')
      .update({ payment_status: status })
      .eq('id', req.params.id);
    if (req.user.role === 'cashier') {
      updateQuery = updateQuery.eq('payment_status', existing.payment_status).select('id');
    }
    const { data: updated, error } = await updateQuery;
    if (error) throw error;
    if (req.user.role === 'cashier' && !updated?.length) {
      return res.status(409).json({ message: 'This payment was updated by another staff member. Refresh the queue before continuing.' });
    }
    await publishEvent('payment.status.updated', existing.user_id, Number(req.params.id), { orderCode: existing.order_code, payment_status: status });
    res.json({ message: 'Payment status updated.' });
  } catch (e) {
    res.status(500).json({ message: 'Could not update payment.' });
  }
});

app.get('/api/events', auth, async (req, res) => {
  try {
    const since = Number(req.query.since) || 0;
    let query = supabase.from('system_events').select('id, topic, user_id, order_id, payload, created_at').gt('id', since).order('id', { ascending: true }).limit(100);

    if (req.user.role === 'customer') {
      query = query.or(`user_id.eq.${req.user.id},user_id.is.null`);
    }
    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (e) {
    res.status(500).json({ message: 'Could not retrieve integration events.' });
  }
});

app.get('/api/inventory', auth, allow('admin'), async (req, res) => {
  try {
    const { data: items, error } = await supabase
      .from('inventory_items')
      .select('*, suppliers(supplier_name, lead_time_days)')
      .order('item_name', { ascending: true });
    if (error) throw error;

    const formatted = items.map(i => ({
      ...i,
      supplier_name: i.suppliers ? i.suppliers.supplier_name : null,
      lead_time_days: i.suppliers ? i.suppliers.lead_time_days : null
    }));

    const totalValue = formatted.reduce((sum, x) => sum + Number(x.quantity) * Number(x.unit_cost), 0);
    const lowStock = formatted.filter(x => Number(x.quantity) <= Number(x.reorder_level)).length;
    res.json({ items: formatted, totalValue, lowStock });
  } catch (e) {
    res.status(500).json({ message: 'Could not load inventory.' });
  }
});

app.post('/api/inventory', auth, allow('admin'), async (req, res) => {
  const { item_name, category, unit, quantity, reorder_level, unit_cost, supplier_id } = req.body;
  if (!item_name || Number(quantity) < 0 || Number(reorder_level) < 0 || Number(unit_cost) < 0) {
    return res.status(400).json({ message: 'Enter a valid item, quantity, reorder level and cost.' });
  }
  try {
    const { data: item, error } = await supabase
      .from('inventory_items')
      .insert({
        item_name,
        category: category || 'Ingredients',
        unit: unit || 'pcs',
        quantity: Number(quantity),
        reorder_level: Number(reorder_level) || 0,
        unit_cost: Number(unit_cost) || 0,
        supplier_id: supplier_id || null
      })
      .select()
      .single();

    if (error) throw error;

    if (Number(quantity) > 0) {
      await supabase.from('stock_movements').insert({
        inventory_item_id: item.id,
        movement_type: 'adjustment',
        quantity: Number(quantity),
        unit_cost: Number(unit_cost) || 0,
        reference_note: 'Opening stock',
        created_by: req.user.id
      });
    }
    res.status(201).json({ message: 'Inventory item added.', id: item.id });
  } catch (e) {
    res.status(500).json({ message: 'Could not add inventory item.' });
  }
});

app.post('/api/inventory/:id/restock', auth, allow('admin'), async (req, res) => {
  const addQty = Number(req.body.quantity);
  const unitCost = Number(req.body.unit_cost);
  const note = String(req.body.reference_note || 'Restock purchase').trim();
  if (!addQty || addQty <= 0) return res.status(400).json({ message: 'Enter a valid restock quantity greater than 0.' });

  try {
    const { data: item, error: getErr } = await supabase
      .from('inventory_items')
      .select('*')
      .eq('id', req.params.id)
      .single();
    if (getErr || !item) return res.status(404).json({ message: 'Inventory item not found.' });

    const nextQty = Number(item.quantity || 0) + addQty;
    const nextCost = Number.isFinite(unitCost) && unitCost > 0 ? unitCost : Number(item.unit_cost || 0);

    const { error: updErr } = await supabase
      .from('inventory_items')
      .update({ quantity: nextQty, unit_cost: nextCost, updated_at: new Date().toISOString() })
      .eq('id', req.params.id);
    if (updErr) throw updErr;

    await supabase.from('stock_movements').insert({
      inventory_item_id: item.id,
      movement_type: 'restock',
      quantity: addQty,
      unit_cost: nextCost,
      reference_note: note,
      created_by: req.user.id
    });

    res.json({ message: 'Stock updated.' });
  } catch (e) {
    res.status(500).json({ message: 'Could not restock item.' });
  }
});

app.get('/api/suppliers', auth, allow('admin'), async (req, res) => {
  try {
    const { data, error } = await supabase.from('suppliers').select('*').order('supplier_name', { ascending: true });
    if (error) throw error;
    res.json(data);
  } catch (e) {
    res.status(500).json({ message: 'Could not load suppliers.' });
  }
});

app.post('/api/suppliers', auth, allow('admin'), async (req, res) => {
  const { supplier_name, contact_person, phone, email, lead_time_days } = req.body;
  if (!supplier_name) return res.status(400).json({ message: 'Supplier name is required.' });
  try {
    const { data, error } = await supabase
      .from('suppliers')
      .insert({ supplier_name, contact_person: contact_person || '', phone: phone || '', email: email || '', lead_time_days: Math.max(0, Number(lead_time_days) || 0) })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json({ message: 'Supplier added.', id: data.id });
  } catch (e) {
    res.status(500).json({ message: 'Could not add supplier.' });
  }
});

app.get('/api/inventory/movements', auth, allow('admin'), async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('stock_movements')
      .select('*, inventory_items(item_name, unit), users(name)')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    const formatted = data.map(m => ({
      ...m,
      item_name: m.inventory_items ? m.inventory_items.item_name : null,
      unit: m.inventory_items ? m.inventory_items.unit : null,
      staff_name: m.users ? m.users.name : null
    }));
    res.json(formatted);
  } catch (e) {
    res.status(500).json({ message: 'Could not load stock history.' });
  }
});

// Public read so guests/customers can browse reviews before signing in
app.get('/api/reviews', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('product_reviews')
      .select('*, users(name)')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    const formatted = data.map(r => ({
      ...r,
      customer_name: r.users ? r.users.name : null
    }));
    res.json(formatted);
  } catch (e) {
    res.status(500).json({ message: 'Could not load reviews.' });
  }
});

app.post('/api/reviews', auth, allow('customer'), async (req, res) => {
  const rating = Number(req.body.rating), review = String(req.body.review_text || '').slice(0, 1000);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ message: 'Choose a rating from 1 to 5.' });
  try {
    const { data, error } = await supabase
      .from('product_reviews')
      .insert({ user_id: req.user.id, order_id: req.body.order_id || null, rating, review_text: review })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json({ message: 'Thank you for your review.', id: data.id });
  } catch (e) {
    res.status(500).json({ message: 'Could not submit review.' });
  }
});

app.get('/api/admin/summary', auth, allow('admin'), async (req, res) => {
  try {
    const { count: totalOrders } = await supabase.from('orders').select('*', { count: 'exact', head: true });
    const { data: paidOrders } = await supabase.from('orders').select('total').eq('payment_status', 'paid');
    const revenue = paidOrders ? paidOrders.reduce((sum, o) => sum + Number(o.total || 0), 0) : 0;

    const { count: pending } = await supabase.from('orders').select('*', { count: 'exact', head: true }).in('order_status', ['placed', 'pending_confirmation', 'confirmed', 'preparing']);
    const { count: products } = await supabase.from('products').select('*', { count: 'exact', head: true }).eq('available', true);

    res.json({
      orders: { total_orders: totalOrders || 0, revenue },
      revenue,
      pending: pending || 0,
      products: products || 0
    });
  } catch (e) {
    res.status(500).json({ message: 'Could not load dashboard.' });
  }
});

app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`ICHIGO is running at http://localhost:${port} connected to Supabase!`));