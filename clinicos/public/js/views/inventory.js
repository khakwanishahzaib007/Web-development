import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { fromCents, money, shortDate, toCents, units } from '../format.js';
import { clinic, live } from '../state.js';
import { ApiError } from '../api.js';
import { confirm, empty, field, input, openForm, openMenu, pill, report, segmented, select, toast, uid } from '../ui.js';

const CATEGORIES = ['Protective wear', 'Injection', 'Anaesthesia', 'Dental materials', 'Dressings', 'Cleaning', 'Instruments', 'Office'];
const UNITS = ['box', 'pack', 'piece', 'bottle', 'cartridge', 'syringe', 'roll', 'tube'];
const MOVE = { restock: 'Restock', usage: 'Used', adjustment: 'Count corrected' };
const signed = (n) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`);
const whole = (el, name) => { const n = Number(el.value); if (el.value.trim() === '' || !Number.isInteger(n)) throw new ApiError('', 400, { [name]: 'Enter a whole number.' }); return n; };

export async function inventoryView(root) {
  const wanted = new URLSearchParams(location.search).get('show');
  let show = ['low', 'expiring'].includes(wanted) ? wanted : 'all';
  let items = [];
  const summary = h('p', { class: 'muted', role: 'status' });
  const table = h('div', { class: 'panel' });
  const history = h('div');
  const search = input('q', { type: 'search', placeholder: 'Search by name or code', 'aria-label': 'Search inventory' });
  const category = select('category', [['', 'All categories']], { 'aria-label': 'Category' });
  const when = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: clinic().timezone });

  replace(root, h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Inventory'), summary), h('div', { class: 'actions' }, h('button', { class: 'btn btn-primary', type: 'button', onClick: () => edit() }, icon('plus'), 'Add item'))),
    h('div', { class: 'toolbar stock-bar' }, search, category, segmented('Show', [['all', 'All'], ['low', 'Low stock'], ['expiring', 'Expiring soon'], ['removed', 'Removed']], show, (v) => { show = v; draw(); })),
    h('div', { class: 'stack' }, table, h('section', { class: 'panel', 'aria-labelledby': 'moves' }, h('h2', { id: 'moves', class: 'panel-title' }, 'Recent stock changes'), history)));

  function edit(item) {
    const lists = { category: uid('cats'), unit: uid('units') };
    const known = [...new Set([...CATEGORIES, ...items.map((i) => i.category)])];
    openForm({
      title: item ? `Edit ${item.name}` : 'Add item', submit: item ? 'Save item' : 'Add item', wide: true,
      body: h('div', { class: 'form-grid' }, field('Name', input('name', { value: item?.name, autofocus: true, placeholder: 'Nitrile gloves, medium' }), { span: true }),
        field('Category', input('category', { value: item?.category, list: lists.category })), field('Code', input('sku', { value: item?.sku }), { optional: true }),
        field('Unit', input('unit', { value: item?.unit, list: lists.unit, placeholder: 'box' })), field('Cost per unit', input('unit_cost', { inputmode: 'decimal', value: item ? fromCents(item.unit_cost) : '', placeholder: '0.00' }), { optional: true }),
        !item && field('Quantity now', input('quantity', { type: 'number', min: 0, step: 1, value: 0 })), field('Reorder at', input('reorder_level', { type: 'number', min: 0, step: 1, value: item?.reorder_level ?? 5 }), { hint: 'Marked as low stock at this number or below.' }),
        field('Expiry date', input('expiry_date', { type: 'date', value: item?.expiry_date }), { optional: true }),
        h('datalist', { id: lists.category }, known.map((c) => h('option', { value: c }))), h('datalist', { id: lists.unit }, UNITS.map((u) => h('option', { value: u })))),
      async onSubmit(form) {
        const f = form.elements;
        const cost = toCents(f.unit_cost.value || '0');
        if (Number.isNaN(cost)) throw new ApiError('', 400, { unit_cost: 'Enter an amount, such as 8.50.' });
        const payload = { name: f.name.value, sku: f.sku.value, category: f.category.value, unit: f.unit.value, unit_cost: cost, reorder_level: whole(f.reorder_level, 'reorder_level'), expiry_date: f.expiry_date.value };
        if (item) await api.put(`/inventory/${item.id}`, payload); else await api.post('/inventory', { ...payload, quantity: whole(f.quantity, 'quantity') });
        toast(`${payload.name} is saved.`);
        await load();
      },
    });
  }
  function move(item, type) {
    const kind = select('type', [['restock', 'Restock: add to stock'], ['usage', 'Deduct: used or thrown away'], ['adjustment', 'Correct: set the number counted']], { value: type });
    const quantity = input('quantity', { type: 'number', min: 0, step: 1, autofocus: true });
    const quantityField = field('Quantity', quantity);
    const expiry = field('New expiry date', input('expiry_date', { type: 'date' }), { optional: true });
    const result = h('p', { class: 'muted', role: 'status' });
    const update = () => {
      quantityField.querySelector('label').textContent = { restock: 'Quantity to add', usage: 'Quantity to deduct', adjustment: 'Number counted' }[kind.value];
      expiry.hidden = kind.value !== 'restock';
      const n = Number(quantity.value);
      const next = { restock: item.quantity + n, usage: item.quantity - n, adjustment: n }[kind.value];
      result.textContent = quantity.value === '' || !Number.isInteger(n) || next < 0 ? `${units(item.quantity, item.unit)} in stock now.` : `${units(item.quantity, item.unit)} in stock now, ${next} after this.`;
    };
    kind.addEventListener('change', update);
    quantity.addEventListener('input', update);
    update();
    openForm({
      title: item.name, submit: 'Save change',
      body: h('div', { class: 'stack' }, field('What happened', kind), quantityField, expiry, field('Note', input('note', { maxlength: 200, placeholder: 'Supplier, reason or patient room' }), { optional: true }), result),
      async onSubmit(form) {
        const saved = await api.post(`/inventory/${item.id}/stock`, { type: kind.value, quantity: whole(quantity, 'quantity'), note: form.elements.note.value, expiry_date: kind.value === 'restock' ? form.elements.expiry_date.value : null });
        toast(`${saved.name}: ${units(saved.quantity, saved.unit)} in stock.${saved.low ? ' Time to reorder.' : ''}`);
        await load();
      },
    });
  }
  const moves = (list, named) => (list.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'When'), named && h('th', { scope: 'col' }, 'Item'), h('th', { scope: 'col' }, 'Change'), h('th', { scope: 'col', class: 'right' }, 'Quantity'), h('th', { scope: 'col' }, 'By'), h('th', { scope: 'col' }, 'Note'))),
    h('tbody', null, list.map((x) => h('tr', null, h('td', { class: 'num nowrap' }, when(x.created_at)), named && h('td', null, x.item_name), h('td', null, MOVE[x.type]), h('td', { class: 'num right' }, h('strong', null, signed(x.quantity_delta))), h('td', null, x.user_name), h('td', null, x.note ?? '')))))) : empty('No changes yet', 'Restocks and deductions are listed here.'));
  async function showHistory(item) {
    const { transactions } = await api.get('/inventory/transactions', { item: item.id });
    const dialog = h('dialog', { class: 'wide', 'aria-label': `History of ${item.name}` }, h('header', { class: 'dialog-head' }, h('h2', null, `History of ${item.name}`), h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': 'Close', onClick: () => dialog.close() }, icon('close'))), moves(transactions, false));
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }
  const setActive = async (item, active) => {
    await api.post(`/inventory/${item.id}/active`, { active });
    toast(active ? `${item.name} is back.` : `${item.name} is removed.`);
    await load();
  };
  const more = (i) => (i.active ? [
    { label: 'Correct the count', onSelect: () => move(i, 'adjustment') }, { label: 'Edit item', onSelect: () => edit(i) }, { label: 'Show history', onSelect: () => showHistory(i).catch(report) },
    { label: 'Remove item', danger: true, onSelect: () => confirm({ title: `Remove ${i.name}?`, action: 'Remove item', text: 'It leaves the list and its alerts stop. Its history is kept, and you can bring it back.', onConfirm: () => setActive(i, false) }) },
  ] : [{ label: 'Bring back', onSelect: () => setActive(i, true).catch(report) }, { label: 'Show history', onSelect: () => showHistory(i).catch(report) }]);

  function draw() {
    const active = items.filter((i) => i.active);
    const [low, expiring] = [active.filter((i) => i.low).length, active.filter((i) => i.expiry).length];
    summary.textContent = `${active.length} items, ${low} low, ${expiring} expiring or expired`;
    const q = search.value.trim().toLowerCase();
    const rows = items.filter((i) => (show === 'removed' ? !i.active : i.active) && (show !== 'low' || i.low) && (show !== 'expiring' || i.expiry)
      && (!category.value || i.category === category.value) && (!q || i.name.toLowerCase().includes(q) || i.sku?.toLowerCase().includes(q)));
    replace(table, rows.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Item'), h('th', { scope: 'col' }, 'Category'), h('th', { scope: 'col', class: 'right' }, 'In stock'), h('th', { scope: 'col', class: 'right' }, 'Reorder at'), h('th', { scope: 'col', class: 'right' }, 'Unit cost'), h('th', { scope: 'col' }, 'Expires'), h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Actions')))),
      h('tbody', null, rows.map((i) => h('tr', { data: { item: i.id } }, h('td', null, h('strong', null, i.name), i.sku && h('p', { class: 'small muted' }, i.sku)), h('td', null, i.category),
        h('td', { class: 'num right' }, h('strong', null, units(i.quantity, i.unit)), i.low && h('p', null, pill('pending', 'Low stock'))), h('td', { class: 'num right' }, i.reorder_level), h('td', { class: 'num right' }, money(i.unit_cost)),
        h('td', { class: 'num nowrap' }, i.expiry_date ? shortDate(i.expiry_date) : '–', i.expiry && h('p', null, i.expiry === 'expired' ? pill('pending', 'Expired') : pill('partial', 'Expiring soon'))),
        h('td', null, h('div', { class: 'row-actions' }, i.active && [h('button', { class: 'btn', type: 'button', onClick: () => move(i, 'restock') }, 'Restock'), h('button', { class: 'btn', type: 'button', onClick: () => move(i, 'usage') }, 'Deduct')],
          h('button', { class: 'btn btn-quiet btn-icon', type: 'button', 'aria-label': `More for ${i.name}`, 'aria-haspopup': 'menu', onClick: (e) => openMenu(e.currentTarget, more(i)) }, icon('more'))))))))) : empty(items.length ? 'Nothing matches' : 'No items yet', items.length ? 'Try another search or filter.' : 'Add the consumables you want to keep track of.'));
  }
  async function load() {
    const [stock, log] = await Promise.all([api.get('/inventory'), api.get('/inventory/transactions')]);
    items = stock.items;
    const chosen = category.value;
    replace(category, h('option', { value: '' }, 'All categories'), [...new Set(items.map((i) => i.category))].sort().map((c) => h('option', { value: c }, c)));
    category.value = chosen;
    if (category.selectedIndex < 0) category.value = '';
    draw();
    replace(history, moves(log.transactions.slice(0, 20), true));
  }
  search.addEventListener('input', draw);
  category.addEventListener('change', draw);
  await load();
  return { title: 'Inventory', keys: { '/': () => search.focus(), n: () => edit() }, destroy: live.on(['inventory'], () => load().catch(report)) };
}
