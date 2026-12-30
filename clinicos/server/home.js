import { readFileSync } from 'node:fs';

const TEMPLATE = readFileSync(new URL('./home.html', import.meta.url), 'utf8');
const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** The page that introduces ClinicOS to clinics that do not use it yet. Without a demo to open, nothing mentions one. */
export function homePage({ appUrl, demoUrl }) {
  const values = { app_url: appUrl, host: new URL(appUrl).host, demo_url: demoUrl ?? '' };
  return TEMPLATE
    .replace(/<!--demo-->(.*?)<!--\/demo-->/g, demoUrl ? '$1' : '')
    .replace(/{{(\w+)}}/g, (_, name) => escape(values[name]));
}
