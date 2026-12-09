import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { videoRoutes } from './videos';
import { signToken } from '../lib/jwt';
import type { Env } from '../env';
import type { VideoRow } from '../repos/types';

const JWT_SECRET = 'upload-test-secret';
const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, ...new TextEncoder().encode('isom'), ...new Array(200).fill(1)]);

// ── fakes ─────────────────────────────────────────────────────────────────

class FakeR2 {
  objects = new Map<string, Uint8Array>();
  async put(key: string, body: ReadableStream | Uint8Array) {
    const bytes = body instanceof ReadableStream
      ? new Uint8Array(await new Response(body).arrayBuffer())
      : body;
    this.objects.set(key, bytes);
    return { key };
  }
  async get(key: string, opts?: { range?: { offset: number; length: number } }) {
    const b = this.objects.get(key);
    if (!b) return null;
    const slice = opts?.range ? b.slice(opts.range.offset, opts.range.offset + opts.range.length) : b;
    return { body: new ReadableStream({ start: (c) => { c.enqueue(slice); c.close(); } }), arrayBuffer: async () => slice.buffer };
  }
  async head(key: string) { return this.objects.has(key) ? { key } : null; }
  async delete(key: string) { this.objects.delete(key); }
}

function fakeDb(videos: VideoRow[] = [], tv = 0) {
  return {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => ({
        first: async () => {
          if (sql.includes('FROM users')) return { token_version: tv };
          if (sql.includes('sha256')) return videos.find((v) => v.sha256 === args[1]) ?? null;
          if (sql.includes('SUM')) return { total: videos.reduce((s, v) => s + v.size_bytes, 0) };
          return videos.find((v) => v.id === args[0]) ?? null;
        },
        all: async () => ({ results: videos }),
        run: async () => {
          if (sql.includes('INSERT INTO videos')) {
            videos.push({
              id: args[0] as string, user_id: args[1] as string, file_path: args[2] as string,
              sha256: args[3] as string, size_bytes: args[4] as number,
              duration_sec: args[5] as number | null, mime: args[6] as string,
              thumbnail_path: args[7] as string | null,
              width: args[8] as number | null, height: args[9] as number | null,
              created_at: args[10] as number,
            });
          }
          return {};
        },
      }),
    }),
  } as unknown as D1Database;
}

function env(db: D1Database, storage: FakeR2): Env {
  return {
    JWT_SECRET, DB: db, STORAGE_QUOTA_GB: '10', META_API_VERSION: 'v24.0',
    STORAGE: storage as unknown as R2Bucket,
  } as Env;
}

async function upload(e: Env, token: string | null, body: BodyInit, headers: Record<string, string> = {}) {
  const app = new Hono<{ Bindings: Env }>();
  app.route('/api', videoRoutes);
  return app.request('http://x/api/videos?filename=clip.mp4&duration_sec=30&width=1080&height=1920', {
    method: 'POST',
    headers: { 'content-type': 'video/mp4', 'content-length': String((body as Uint8Array).length), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body,
  }, e);
}

// ── tests ─────────────────────────────────────────────────────────────────

describe('POST /api/videos — storage pipeline', () => {
  it('rejects unauthenticated uploads', async () => {
    const res = await upload(env(fakeDb(), new FakeR2()), null, MP4);
    expect(res.status).toBe(401);
  });

  it('rejects non-video content types before touching storage', async () => {
    const token = await signToken('u1', JWT_SECRET, 0);
    const e = env(fakeDb(), new FakeR2());
    const res = await upload(e, token, MP4, { 'content-type': 'application/pdf' });
    expect(res.status).toBe(415);
  });

  it('stores the streamed body in R2 and writes metadata', async () => {
    const r2 = new FakeR2();
    const token = await signToken('u1', JWT_SECRET, 0);
    const res = await upload(env(fakeDb(), r2), token, MP4);
    expect(res.status).toBe(201);
    const j = await res.json() as { video: { id: string; filename: string; mime: string; deduped?: boolean }; deduped: boolean };
    expect(j.video.filename).toBe('clip.mp4');
    expect(j.deduped).toBe(false);
    expect(r2.objects.size).toBe(1);
  });

  it('dedupes on sha256 — no second object stored', async () => {
    const r2 = new FakeR2();
    const existing: VideoRow = {
      id: 'v0', user_id: 'u1', file_path: 'videos/u1/v0/clip.mp4',
      sha256: 'UNUSED', size_bytes: MP4.length, duration_sec: 30, mime: 'video/mp4',
      thumbnail_path: null, width: 1080, height: 1920, created_at: Date.now(),
    };
    // findBySha256 matches on args — patch via custom db
    const db = {
      prepare: (sql: string) => ({
        bind: (...args: unknown[]) => ({
          first: async () => {
            if (sql.includes('FROM users')) return { token_version: 0 };
            if (sql.includes('sha256') || sql.includes('SHA256')) return existing;
            if (sql.includes('SUM')) return { total: existing.size_bytes };
            return existing;
          },
          all: async () => ({ results: [existing] }),
          run: async () => ({}),
        }),
      }),
    } as unknown as D1Database;
    const token = await signToken('u1', JWT_SECRET, 0);
    const res = await upload(env(db, r2), token, MP4);
    expect(res.status).toBe(200);
    const j = await res.json() as { deduped: boolean };
    expect(j.deduped).toBe(true);
    expect(r2.objects.size).toBe(0); // uploaded bytes cleaned up
  });

  it('rejects junk bytes — magic sniff + object cleanup', async () => {
    const r2 = new FakeR2();
    const token = await signToken('u1', JWT_SECRET, 0);
    const res = await upload(env(fakeDb(), r2), token, new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9]));
    expect(res.status).toBe(415);
    expect(r2.objects.size).toBe(0);
  });

  it('503s cleanly when the R2 binding is absent', async () => {
    const token = await signToken('u1', JWT_SECRET, 0);
    const e = env(fakeDb(), new FakeR2());
    delete e.STORAGE;
    const res = await upload(e, token, MP4);
    expect(res.status).toBe(503);
    const j = await res.json() as { error: string };
    expect(j.error).toBe('storage_not_configured');
  });
});
