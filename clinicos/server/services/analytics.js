import { hasFeature } from './plans.js';
import { addDays, minutesBetween, toMinutes, weekday } from '../lib/time.js';
import { expiryLimit } from './stock.js';

/** Total length of possibly overlapping [from, to] intervals, in minutes. */
export function mergedMinutes(intervals) {
  let total = 0;
  let end = -Infinity;
  for (const [from, to] of [...intervals].sort((a, b) => a[0] - b[0])) {
    if (to > end) total += to - Math.max(from, end);
    end = Math.max(end, to);
  }
  return total / 60000;
}
const average = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

export async function dailyAnalytics(store, clinic, date, now = new Date()) {
  const appointments = (await store.appointments.forDay(date)).filter((a) => a.status !== 'cancelled');
  const off = await store.timeOff.onDay(date);
  const payments = await store.billing.paymentsOn(date);
  const billed = await store.billing.billedOn(date);
  const waits = (list) => list.filter((a) => a.checked_in_at && a.consult_started_at).map((a) => minutesBetween(a.checked_in_at, a.consult_started_at));

  const arrived = appointments.filter((a) => ['checked_in', 'in_consultation', 'completed'].includes(a.status));
  // Walk-ins never had a booking to miss, so they stay out of the no-show rate.
  const booked = appointments.filter((a) => a.source !== 'walk_in');
  const noShows = booked.filter((a) => a.status === 'no_show').length;
  const due = noShows + booked.filter((a) => arrived.includes(a)).length;

  const doctors = (await store.staff.list())
    // Someone who has since left still belongs in the figures for days they worked.
    .filter((d) => (d.practises && d.active) || appointments.some((a) => a.doctor_id === d.id) || payments.some((p) => p.doctor_id === d.id))
    .map((doctor) => {
    const own = appointments.filter((a) => a.doctor_id === doctor.id);
    const onShift = doctor.work_days && doctor.work_days.split(',').includes(String(weekday(date)));
    const [opens, closes] = onShift ? [toMinutes(doctor.work_start), toMinutes(doctor.work_end)] : [0, 0];
    const away = off.filter((o) => !o.doctor_id || o.doctor_id === doctor.id).map((o) => (o.start_time ? [toMinutes(o.start_time), toMinutes(o.end_time)] : [0, 1440]))
      .map(([from, to]) => [Math.max(from, opens) * 60000, Math.min(to, closes) * 60000]).filter(([from, to]) => to > from);
    const shift = Math.round(closes - opens - mergedMinutes(away));
    const consulting = mergedMinutes(own.filter((a) => a.consult_started_at).map((a) => [
      Date.parse(a.consult_started_at), a.completed_at ? Date.parse(a.completed_at) : now.getTime(),
    ]));
    return {
      id: doctor.id, full_name: doctor.full_name, specialty: doctor.specialty,
      patients: new Set(own.filter((a) => arrived.includes(a)).map((a) => a.patient_id)).size,
      completed: own.filter((a) => a.status === 'completed').length,
      average_wait_min: average(waits(own)),
      consult_min: Math.round(consulting), shift_min: shift,
      utilisation: shift ? Math.min(1, consulting / shift) : null,
      collected_cents: payments.filter((p) => p.doctor_id === doctor.id).reduce((sum, p) => sum + p.amount_cents, 0),
    };
  });

  const from = addDays(date, -13);
  const collected = new Map((await store.billing.collectedByDay(from, date)).map((r) => [r.date, Number(r.total_cents)]));
  return {
    date,
    ...(await hasFeature(store, 'inventory') ? { low_stock: await store.inventory.low(), expiring_items: await store.inventory.expiringBy(expiryLimit(clinic)) } : { low_stock: null }),
    revenue_cents: payments.reduce((sum, p) => sum + p.amount_cents, 0),
    billed_cents: billed.total_cents,
    outstanding_cents: billed.outstanding_cents,
    patients: new Set(arrived.map((a) => a.patient_id)).size,
    walk_ins: arrived.filter((a) => a.source === 'walk_in').length,
    still_expected: appointments.filter((a) => a.status === 'scheduled').length,
    no_shows: noShows, bookings_due: due, no_show_rate: due ? noShows / due : null,
    average_wait_min: average(waits(appointments)), waits_counted: waits(appointments).length,
    doctors,
    revenue_by_day: Array.from({ length: 14 }, (_, i) => {
      const day = addDays(from, i);
      return { date: day, total_cents: collected.get(day) ?? 0 };
    }),
  };
}
