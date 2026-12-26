import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import nodemailer from 'nodemailer';

/**
 * How mail leaves the building:
 *   smtp  a real server, from SMTP_URL
 *   file  development: each message is saved as an .eml file you can open
 *   off   production without SMTP_URL: features that need mail step aside
 */
export function createMailer({ mode, url, from, appUrl, outboxDir }) {
  const envelope = (m) => ({
    messageId: `<${m.id}@${new URL(appUrl).hostname}>`, // the same on a retry, so mail apps can drop a duplicate
    from: { name: m.fromName, address: from }, replyTo: m.replyTo ?? undefined, to: { name: '', address: m.to },
    subject: m.subject, text: m.text, html: m.html, headers: { 'Auto-Submitted': 'auto-generated' },
  });
  if (mode === 'smtp') {
    const transport = nodemailer.createTransport(url, { connectionTimeout: 15_000, socketTimeout: 30_000 });
    return { mode, appUrl, send: (m) => transport.sendMail(envelope(m)), check: () => transport.verify(), close: () => transport.close() };
  }
  if (mode === 'file') {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
    return {
      mode, appUrl,
      async send(m) {
        await mkdir(outboxDir, { recursive: true, mode: 0o700 });
        const { message } = await transport.sendMail(envelope(m));
        await writeFile(join(outboxDir, `${new Date().toISOString().replaceAll(':', '')}-${m.id.slice(0, 8)}.eml`), message, { mode: 0o600 });
      },
      check: async () => {}, close: () => {},
    };
  }
  return { mode: 'off', appUrl, send: async () => { throw new Error('Mail is off.'); }, check: async () => {}, close: () => {} };
}
