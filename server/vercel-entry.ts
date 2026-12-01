import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from './app';

const app = createApiApp();

export default function vercelHandler(req: IncomingMessage, res: ServerResponse) {
  if (req.url && !req.url.startsWith('/api')) {
    req.url = req.url.startsWith('/') ? `/api${req.url}` : `/api/${req.url}`;
  }
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}

