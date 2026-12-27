export const inventory = (t) => ({
  list: () => t.all('SELECT * FROM inventory_items WHERE clinic_id = :clinicId ORDER BY active DESC, name'),
  find: (id) => t.get('SELECT * FROM inventory_items WHERE clinic_id = :clinicId AND id = :id', { id }),
  findSku: (sku, exceptId = '') => t.get(
    'SELECT id, name FROM inventory_items WHERE clinic_id = :clinicId AND active = 1 AND sku = :sku AND id <> :exceptId', { sku, exceptId }),
  low: () => t.all(
    `SELECT id, name, quantity, unit, reorder_level FROM inventory_items
     WHERE clinic_id = :clinicId AND active = 1 AND quantity <= reorder_level ORDER BY quantity, name`),
  async expiringBy(date) {
    const row = await t.get(
      `SELECT COUNT(*) AS n FROM inventory_items WHERE clinic_id = :clinicId AND active = 1 AND quantity > 0 AND expiry_date <= :date`, { date });
    return Number(row.n);
  },
  create: (data) => t.insert('inventory_items', { ...data, quantity: 0, updated_at: new Date().toISOString() }),
  update: (id, changes) => t.update('inventory_items', id, { ...changes, updated_at: new Date().toISOString() }),
  /** The only way a quantity changes: with a transaction row. Returns false if it would go below zero. */
  move: (id, { userId, type, delta, note = null, at = new Date().toISOString() }) => t.tx(async () => {
    const changed = await t.run(
      `UPDATE inventory_items SET quantity = quantity + :delta, updated_at = :at
       WHERE clinic_id = :clinicId AND id = :id AND quantity + :delta >= 0`, { id, delta, at });
    if (!changed) return false;
    await t.insert('inventory_transactions', { item_id: id, user_id: userId, type, quantity_delta: delta, note, created_at: at });
    return true;
  }),
  transactions: ({ itemId, limit = 100 } = {}) => t.all(
    `SELECT x.id, x.item_id, x.type, x.quantity_delta, x.note, x.created_at, i.name AS item_name, i.unit, u.full_name AS user_name
     FROM inventory_transactions x
     JOIN inventory_items i ON i.clinic_id = x.clinic_id AND i.id = x.item_id
     JOIN users u ON u.clinic_id = x.clinic_id AND u.id = x.user_id
     WHERE x.clinic_id = :clinicId ${itemId ? 'AND x.item_id = :itemId' : ''}
     ORDER BY x.created_at DESC LIMIT :limit`, itemId ? { itemId, limit } : { limit }),
});
