import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from './app';

const app = createApiApp();

export default function vercelHandler(req: IncomingMessage, res: ServerResponse) {
  const rawUrl = req.url || '/api';
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    const rewrittenPath = parsed.searchParams.get('__api_path');
    if (rewrittenPath !== null) {
      parsed.searchParams.delete('__api_path');
      const cleanPath = rewrittenPath.replace(/^\/+/, '');
      const remainingQs = parsed.searchParams.toString();
      const restored = `/api${cleanPath ? `/${cleanPath}` : ''}${remainingQs ? `?${remainingQs}` : ''}`;
      req.url = restored;
      (req as { originalUrl?: string }).originalUrl = restored;
    } else if (!parsed.pathname.startsWith('/api')) {
      const normalized = `/api${parsed.pathname.startsWith('/') ? parsed.pathname : `/${parsed.pathname}`}${parsed.search}`;
      req.url = normalized;
      (req as { originalUrl?: string }).originalUrl = normalized;
    }
  } catch {
    if (req.url && !req.url.startsWith('/api')) {
      const fallback = req.url.startsWith('/') ? `/api${req.url}` : `/api/${req.url}`;
      req.url = fallback;
      (req as { originalUrl?: string }).originalUrl = fallback;
    }
  }
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}

