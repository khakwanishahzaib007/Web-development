/**
 * Pushes "something changed" to every open screen of one clinic. Messages carry
 * a topic only, never patient data; the client re-reads through the normal,
 * permission-checked API. In-process: with several app servers, set
 * LIVE_POLL_SECONDS so screens ask /api/changes instead.
 */
export function createEvents({ streamMinutes = 15 } = {}) {
  const clinics = new Map();
  return {
    subscribe(clinicId, req, res) {
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
      res.write('retry: 3000\n\n');
      if (!clinics.has(clinicId)) clinics.set(clinicId, new Set());
      const listeners = clinics.get(clinicId);
      listeners.add(res);
      const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
      // Reconnecting re-runs the session check, so a stream cannot outlive a sign-out for long.
      const recycle = setTimeout(() => res.end(), streamMinutes * 60_000);
      res.on('close', () => {
        clearInterval(heartbeat);
        clearTimeout(recycle);
        listeners.delete(res);
        if (!listeners.size) clinics.delete(clinicId);
      });
    },
    publish(clinicId, topic) {
      for (const res of clinics.get(clinicId) ?? []) res.write(`event: change\ndata: ${JSON.stringify({ topic })}\n\n`);
    },
    close() {
      for (const listeners of clinics.values()) for (const res of listeners) res.end();
    },
  };
}
