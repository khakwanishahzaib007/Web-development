import { badRequest, conflict, HttpError, notFound } from '../lib/errors.js';
import { addDays, clinicNow } from '../lib/time.js';

const EXPIRY_WARNING_DAYS = 30;

export const expiryLimit = (clinic) => addDays(clinicNow(clinic.timezone).date, EXPIRY_WARNING_DAYS);
/** Adds the alerts a person looks for. Expired or expiring stock only matters while some is left. */
export function withAlerts(clinic) {
  const today = clinicNow(clinic.timezone).date;
  const limit = expiryLimit(clinic);
  return (item) => ({
    ...item, active: Boolean(item.active), low: Boolean(item.active) && item.quantity <= item.reorder_level,
    expiry: !item.active || !item.expiry_date || !item.quantity ? null : item.expiry_date < today ? 'expired' : item.expiry_date <= limit ? 'soon' : null,
  });
}

async function find(store, id) {
  const item = await store.inventory.find(id);
  if (!item) throw notFound('Item');
  return item;
}
async function assertSkuFree(store, sku, exceptId) {
  const taken = sku && (await store.inventory.findSku(sku, exceptId));
  if (taken) throw new HttpError(409, `${taken.name} already uses that code.`, { sku: `${taken.name} already uses that code.` });
}

export function createItem(store, userId, { quantity, ...fields }) {
  return store.tx(async () => {
    await assertSkuFree(store, fields.sku);
    const id = await store.inventory.create(fields);
    if (quantity) await store.inventory.move(id, { userId, type: 'restock', delta: quantity, note: 'Opening stock' });
    return store.inventory.find(id);
  });
}
export function editItem(store, id, fields) {
  return store.tx(async () => {
    const item = await find(store, id);
    if (item.active) await assertSkuFree(store, fields.sku, id);
    await store.inventory.update(id, fields);
    return store.inventory.find(id);
  });
}
export function setItemActive(store, id, active) {
  return store.tx(async () => {
    const item = await find(store, id);
    if (active) await assertSkuFree(store, item.sku, id);
    await store.inventory.update(id, { active: active ? 1 : 0 });
    return store.inventory.find(id);
  });
}

/** Restock adds, usage takes away, and an adjustment sets the number actually counted on the shelf. */
export function moveStock(store, userId, id, { type, quantity, note, expiry_date }) {
  return store.tx(async () => {
    const item = await find(store, id);
    if (!item.active) throw conflict('This item was removed. Bring it back before changing its stock.');
    const delta = { restock: quantity, usage: -quantity, adjustment: quantity - item.quantity }[type];
    if (delta === 0) throw badRequest(type === 'adjustment' ? 'That is already the recorded quantity.' : 'Enter at least 1.', { quantity: type === 'adjustment' ? 'That is already the recorded quantity.' : 'Enter at least 1.' });
    if (!(await store.inventory.move(id, { userId, type, delta, note }))) {
      throw badRequest(`Only ${item.quantity} left.`, { quantity: `Only ${item.quantity} left. If the shelf says otherwise, record a count instead.` });
    }
    if (type === 'restock' && expiry_date) await store.inventory.update(id, { expiry_date });
    return { item: await store.inventory.find(id), delta };
  });
}
