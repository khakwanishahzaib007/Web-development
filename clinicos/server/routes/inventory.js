import { Router } from 'express';
import { allow } from '../auth.js';
import { cents, optionalDate, parse, text, z } from '../lib/validate.js';
import { needsFeature } from '../services/plans.js';
import { createItem, editItem, moveStock, setItemActive, withAlerts } from '../services/stock.js';
import { changedFields } from './patients.js';

const count = (label) => z.number({ error: `Enter ${label}.` }).int('Use whole numbers.').min(0, 'This cannot be negative.').max(1_000_000, 'That number is too large.');
const itemInput = {
  name: z.string({ error: 'Name the item.' }).trim().min(2, 'Name the item.').max(120, 'That name is too long.'),
  sku: text(40), category: z.string({ error: 'Choose a category.' }).trim().min(2, 'Choose a category.').max(60, 'That is too long.'),
  unit: z.string({ error: 'Enter a unit.' }).trim().min(1, 'Enter a unit.').max(30, 'That is too long.'),
  reorder_level: count('a reorder level'), unit_cost: cents.default(0), expiry_date: optionalDate,
};
const stockInput = z.object({
  type: z.enum(['restock', 'usage', 'adjustment'], 'Choose what happened.'), quantity: count('a quantity'), note: text(200), expiry_date: optionalDate,
});

export function inventoryRoutes({ events }) {
  const router = Router();
  router.use(allow('inventory:manage'), needsFeature('inventory'));
  const reply = (req, res, item, status = 200) => {
    events.publish(req.clinic.id, 'inventory');
    res.status(status).json(withAlerts(req.clinic)(item));
  };
  router.get('/', async (req, res) => {
    res.json({ items: (await req.store.inventory.list()).map(withAlerts(req.clinic)) });
  });
  router.get('/transactions', async (req, res) => {
    const { item } = parse(z.object({ item: z.string().max(64).optional() }), req.query);
    res.json({ transactions: await req.store.inventory.transactions({ itemId: item }) });
  });
  router.post('/', async (req, res) => {
    const input = parse(z.object({ ...itemInput, quantity: count('a quantity') }), req.body);
    reply(req, res, await req.recorded('inventory.create', () => createItem(req.store, req.user.id, input), (i) => ({ subject: i.name, entity_id: i.id, detail: `${i.quantity} ${i.unit}`, metadata: { quantity: i.quantity } })), 201);
  });
  router.put('/:id', async (req, res) => {
    const input = parse(z.object(itemInput), req.body);
    const before = await req.store.inventory.find(req.params.id);
    reply(req, res, await req.recorded('inventory.update', () => editItem(req.store, req.params.id, input), (i) => ({ subject: i.name, entity_id: i.id, detail: changedFields(before, input) })));
  });
  router.post('/:id/stock', async (req, res) => {
    const input = parse(stockInput, req.body);
    const { item } = await req.recorded(`inventory.${input.type}`, () => moveStock(req.store, req.user.id, req.params.id, input),
      ({ item: i, delta }) => ({ subject: i.name, entity_id: i.id, metadata: { delta, quantity: i.quantity }, detail: `${delta > 0 ? '+' : ''}${delta} ${i.unit}, now ${i.quantity}` }));
    reply(req, res, item);
  });
  router.post('/:id/active', async (req, res) => {
    const { active } = parse(z.object({ active: z.boolean() }), req.body);
    reply(req, res, await req.recorded(active ? 'inventory.restore' : 'inventory.remove', () => setItemActive(req.store, req.params.id, active), (i) => ({ subject: i.name, entity_id: i.id })));
  });
  return router;
}
