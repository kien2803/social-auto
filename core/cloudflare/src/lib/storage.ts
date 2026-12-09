import type { Context } from 'hono';
import type { Env } from '../env';

const MSG = 'R2 storage is not configured — enable R2 on the Cloudflare account, run `wrangler r2 bucket create social-auto-videos`, then uncomment the [[r2_buckets]] binding in wrangler.toml';

/** Returns the R2 binding or a 503 JSON response when R2 isn't provisioned
 *  yet — a loud, actionable error instead of a TypeError 500. */
export function storageOr503(c: Context<{ Bindings: Env }>): R2Bucket | Response {
  if (!c.env.STORAGE) {
    return c.json({ error: 'storage_not_configured', message: MSG }, 503);
  }
  return c.env.STORAGE;
}
