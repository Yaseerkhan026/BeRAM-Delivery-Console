// Read-only checks, also run before COMMIT so invalid merged seeds roll back.
async function validateDatabase(connection) {
  const read = async (table) => (await connection.query({ sql: `SELECT * FROM ${table} ORDER BY id`, dateStrings: true }))[0];
  const users = await read('users');
  const stores = await read('stores');
  const profiles = await read('rider_profiles');
  const orders = await read('orders');
  const history = await read('order_status_history');
  const fail = (message) => { throw new Error(`Database consistency: ${message}`); };
  const userMap = new Map(users.map((r) => [String(r.id), r]));
  const storeMap = new Map(stores.map((r) => [String(r.id), r]));
  const profileMap = new Map(profiles.map((r) => [String(r.user_id), r]));
  const coordinates = (lat, lon) => lat !== null && lon !== null && Number.isFinite(Number(lat))
    && Number.isFinite(Number(lon)) && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lon)) <= 180;
  for (const store of stores) if (!coordinates(store.latitude, store.longitude)) fail(`store ${store.id} coordinates`);
  for (const user of users) {
    if (!/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(user.password_hash)) fail(`user ${user.id} password is not a bcrypt hash`);
  }
  for (const profile of profiles) {
    if (userMap.get(String(profile.user_id))?.role !== 'rider') fail(`profile ${profile.id} must reference a rider`);
    if (!coordinates(profile.current_latitude, profile.current_longitude)) fail(`profile ${profile.id} coordinates`);
  }
  const histories = new Map();
  const orderIds = new Set(orders.map((o) => String(o.id)));
  for (const entry of history) {
    if (!orderIds.has(String(entry.order_id))) fail(`orphan history ${entry.id}`);
    if (entry.changed_by !== null && !userMap.has(String(entry.changed_by))) fail(`history ${entry.id} actor`);
    const key = String(entry.order_id);
    if (!histories.has(key)) histories.set(key, []);
    histories.get(key).push(entry);
  }
  const transitions = {
    placed: ['accepted', 'cancelled'], accepted: ['rider_assigned', 'cancelled'],
    rider_assigned: ['picked_up', 'cancelled'], picked_up: ['delivered', 'cancelled'],
    delivered: [], cancelled: [],
  };
  const timestampFields = { placed: 'created_at', accepted: 'accepted_at', rider_assigned: 'rider_assigned_at',
    picked_up: 'picked_up_at', delivered: 'delivered_at', cancelled: 'cancelled_at' };
  const active = new Map();
  const orderNumbers = new Set();
  for (const order of orders) {
    const label = `order ${order.id}`;
    if (orderNumbers.has(order.order_number.toLowerCase())) fail(`${label} duplicate identifier`);
    orderNumbers.add(order.order_number.toLowerCase());
    if (!storeMap.has(String(order.store_id))) fail(`${label} store reference`);
    if (!(Number(order.amount) > 0)) fail(`${label} amount`);
    if (!coordinates(order.customer_latitude, order.customer_longitude)) fail(`${label} coordinates`);
    if (order.rider_id !== null && (userMap.get(String(order.rider_id))?.role !== 'rider'
      || !profileMap.has(String(order.rider_id)))) fail(`${label} rider reference`);
    if (['rider_assigned', 'picked_up', 'delivered'].includes(order.status) && order.rider_id === null) fail(`${label} missing rider`);
    if (['placed', 'accepted'].includes(order.status) && order.rider_id !== null) fail(`${label} unexpected rider`);
    if (['rider_assigned', 'picked_up'].includes(order.status)) {
      const key = String(order.rider_id);
      active.set(key, (active.get(key) || 0) + 1);
      if (active.get(key) > 2) fail(`rider ${key} exceeds two active orders`);
    }
    const entries = histories.get(String(order.id)) || [];
    let previous = null;
    let previousTime = '';
    const visited = new Set();
    for (const entry of entries) {
      if (entry.old_status !== previous || (previous === null ? entry.new_status !== 'placed'
        : !transitions[previous]?.includes(entry.new_status))) fail(`${label} history chain`);
      if (!entry.created_at || entry.created_at < previousTime) fail(`${label} history chronology`);
      if (order[timestampFields[entry.new_status]] !== entry.created_at) fail(`${label} history timestamp`);
      visited.add(entry.new_status);
      previous = entry.new_status;
      previousTime = entry.created_at;
    }
    if (previous !== order.status) fail(`${label} history does not match current status`);
    for (const [status, field] of Object.entries(timestampFields)) {
      if (!visited.has(status) && order[field] !== null) fail(`${label} unexpected ${field}`);
    }
  }
  for (const profile of profiles) {
    if (Number(profile.is_available) !== ((active.get(String(profile.user_id)) || 0) < 2 ? 1 : 0)) fail(`profile ${profile.id} availability disagrees with capacity`);
  }
  return { users: users.length, stores: stores.length, riderProfiles: profiles.length,
    orders: orders.length, historyRows: history.length, maxActiveOrders: Math.max(0, ...active.values()) };
}

module.exports = { validateDatabase };
