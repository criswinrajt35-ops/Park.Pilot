import handler from './_handler.cjs';

const app = handler.default ?? handler;

export default function vercelApiCatchAll(req, res) {
  try {
    return app(req, res);
  } catch (err) {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Serverless API handler failed.'
        })
      );
    }
  }
}
