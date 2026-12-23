import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Sentry from '@sentry/node';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  const localEnv = await fs.readFile(path.join(here, '.env'), 'utf8');
  for (const line of localEnv.split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].trim();
  }
} catch { /* environment variables may be injected by the host instead */ }

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.SENTRY_ENVIRONMENT || 'local-review',
  tracesSampleRate: process.env.SENTRY_DSN ? 1 : 0,
  dataCollection: { userInfo: false, cookies: false, genAI: { inputs: false, outputs: false } },
});
