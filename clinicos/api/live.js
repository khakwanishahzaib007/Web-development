// Entry point for a real installation on Vercel. The public demo uses index.js.
import { loadConfig } from '../server/config.js';
import { createHosted } from '../server/hosted.js';

export default createHosted(loadConfig());
