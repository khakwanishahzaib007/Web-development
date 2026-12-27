/**
 * Guided set-up for a new clinic: four steps, any of which can be skipped.
 * Adding a doctor and a service are read from what exists. The other two leave
 * nothing to look at, so finishing them is written down.
 */
const read = (clinic) => (clinic.onboarding ? JSON.parse(clinic.onboarding) : { closed: true });
export const isGuided = (clinic) => !read(clinic).closed;

export async function onboardingOf(store, clinic) {
  const saved = read(clinic);
  const steps = {
    profile: Boolean(saved.profile), doctor: (await store.staff.doctors()).length > 0,
    service: (await store.staff.services()).length > 0, share: Boolean(saved.share),
  };
  return { steps, done: Object.values(steps).filter(Boolean).length, total: 4, closed: Boolean(saved.closed) };
}

export function updateOnboarding(store, { done, closed }) {
  return store.tx(async () => {
    const saved = read(await store.staff.clinic());
    await store.staff.updateSettings({ onboarding: JSON.stringify({ ...saved, ...(done ? { [done]: true } : {}), ...(closed === undefined ? {} : { closed }) }) });
    return onboardingOf(store, await store.staff.clinic());
  });
}
