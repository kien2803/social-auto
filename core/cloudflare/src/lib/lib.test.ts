import { describe, it, expect } from 'vitest';
import { categorizePublishError, retryBackoffMs, MAX_PUBLISH_ATTEMPTS, classifyPublishError } from './publishErrors';
import { encrypt, decrypt } from './crypto';
import { sniffVideoFormat } from './fileSniff';
import { hashStream } from './sha256';

// ── error classification — the retry/safety matrix ────────────────────────

describe('categorizePublishError', () => {
  it('maps 429/quota to retryable rate_limited', () => {
    for (const m of ['HTTP 429', 'youtube: quota exceeded', 'rate limit reached', 'userRequest throttled']) {
      expect(categorizePublishError(new Error(m))).toEqual({ category: 'rate_limited', retryable: true });
    }
  });

  it('rate_limited beats missing_permission for 403-quota errors', () => {
    // YouTube quota errors arrive as 403 — must not land in permission.
    expect(categorizePublishError(new Error('403 quotaExceeded daily limit')).category).toBe('rate_limited');
  });

  it('maps 401/revoked to non-retryable token_expired', () => {
    for (const m of ['401 Unauthorized', 'invalid_grant', 'token_refresh_failed: revoked', 'access token expired']) {
      const c = categorizePublishError(new Error(m));
      expect(c.category).toBe('token_expired');
      expect(c.retryable).toBe(false);
    }
  });

  it('maps duplicate signals to non-retryable duplicate', () => {
    expect(categorizePublishError(new Error('duplicate post detected')).category).toBe('duplicate');
    expect(categorizePublishError(new Error('already_published')).category).toBe('duplicate');
  });

  it('maps 403/scope to non-retryable missing_permission', () => {
    expect(categorizePublishError(new Error('403 forbidden')).category).toBe('missing_permission');
    expect(categorizePublishError(new Error('insufficient permission scope')).category).toBe('missing_permission');
  });

  it('maps media rejects to non-retryable invalid_video', () => {
    for (const m of ['video_duration_check_failed', 'invalid_format', 'unsupported media', '400 bad_request']) {
      expect(categorizePublishError(new Error(m)).category).toBe('invalid_video');
    }
  });

  it('falls through to retryable transient', () => {
    expect(categorizePublishError(new Error('ECONNRESET socket hang up'))).toEqual({ category: 'transient', retryable: true });
    expect(categorizePublishError(new Error('502 bad gateway'))).toEqual({ category: 'transient', retryable: true });
  });

  it('legacy classifyPublishError keeps the two-way split', () => {
    expect(classifyPublishError(new Error('401'))).toBe('permanent');
    expect(classifyPublishError(new Error('timeout'))).toBe('retryable');
  });
});

describe('retryBackoffMs', () => {
  it('uses shorter transient schedule, longer rate-limit schedule', () => {
    expect(retryBackoffMs('transient', 0)).toBe(60_000);
    expect(retryBackoffMs('rate_limited', 0)).toBe(15 * 60_000);
  });
  it('caps at the last table entry instead of overflowing', () => {
    expect(retryBackoffMs('transient', 99)).toBe(8 * 3600_000);
    expect(retryBackoffMs('rate_limited', 99)).toBe(12 * 3600_000);
  });
  it('MAX_PUBLISH_ATTEMPTS bounds the loop', () => {
    expect(MAX_PUBLISH_ATTEMPTS).toBeGreaterThan(0);
    expect(MAX_PUBLISH_ATTEMPTS).toBeLessThanOrEqual(10);
  });
});

// ── token crypto — AES-256-GCM wire format ────────────────────────────────

describe('crypto', () => {
  const key = 'a'.repeat(64); // 32-byte hex key

  it('round-trips a plaintext', async () => {
    const secret = 'ya29.access-token-with_unicode_irds🔑';
    expect(await decrypt(await encrypt(secret, key), key)).toBe(secret);
  });

  it('produces iv:tag:ciphertext hex wire format', async () => {
    const out = await encrypt('x', key);
    const parts = out.split(':');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toMatch(/^[0-9a-f]{24}$/); // 12-byte iv
    expect(parts[1]).toMatch(/^[0-9a-f]{32}$/); // 16-byte tag
  });

  it('rejects a wrong key', async () => {
    const other = 'b'.repeat(64);
    await expect(decrypt(await encrypt('x', key), other)).rejects.toThrow();
  });

  it('rejects a malformed payload', async () => {
    await expect(decrypt('not:valid:hex', key)).rejects.toThrow();
  });
});

// ── magic-byte container sniffing ─────────────────────────────────────────

describe('sniffVideoFormat', () => {
  const mp4 = (brand: string) => new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, ...new TextEncoder().encode(brand), 0, 0, 0, 0]);

  it('detects mp4/mov via ftyp brands', () => {
    expect(sniffVideoFormat(mp4('isom'))).toBe('mp4');
    expect(sniffVideoFormat(mp4('qt  '))).toBe('mov');
  });

  it('detects webm via EBML magic', () => {
    expect(sniffVideoFormat(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]))).toBe('webm');
  });

  it('rejects junk bytes', () => {
    expect(sniffVideoFormat(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    expect(sniffVideoFormat(new TextEncoder().encode('not a video at all'))).toBeNull();
  });

  it('rejects truncated headers', () => {
    expect(sniffVideoFormat(new Uint8Array([0, 0, 0]))).toBeNull();
    expect(sniffVideoFormat(new Uint8Array(0))).toBeNull();
  });
});

// ── stream hashing — dedupe identity ──────────────────────────────────────

describe('hashStream', () => {
  it('hashes a stream incrementally and captures the head bytes', async () => {
    const bytes = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, ...new Array(100).fill(7)]);
    const stream = new ReadableStream({
      start(c) { c.enqueue(bytes.slice(0, 50)); c.enqueue(bytes.slice(50)); c.close(); },
    });
    const { sha256, size, head } = await hashStream(stream);
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(size).toBe(bytes.length);
    expect(head.length).toBeGreaterThanOrEqual(12);
    expect(Array.from(head.slice(4, 8))).toEqual([0x66, 0x74, 0x79, 0x70]);
  });
});
