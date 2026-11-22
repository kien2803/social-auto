import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import dayjs from 'dayjs';
import { api, type VideoWire } from '../lib/api.js';
import { uploadVideoAsset } from '../lib/videoMeta.js';
import { useAccounts, type AccountInfo } from '../lib/accounts.js';
import { useToast } from '../components/ui/Toast.js';
import { Button } from '../components/ui/Button.js';
import { Field, Select, TextArea } from '../components/ui/Field.js';
import { Skeleton } from '../components/ui/Skeleton.js';
import { IconYouTube, IconTikTok, IconInstagram, IconFacebook } from '../components/icons.js';
import { DateTimePicker } from '../components/ui/DatePicker.js';
import type { ComponentType, SVGProps } from 'react';

const PLATFORM_ICON: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  youtube: IconYouTube,
  tiktok: IconTikTok,
  instagram: IconInstagram,
  facebook: IconFacebook,
};

/** Which per-platform overrides each API actually honors. */
const PARAM_FIELDS: Record<string, { title?: boolean; tags?: boolean; visibility?: boolean }> = {
  youtube: { title: true, tags: true, visibility: true },
  facebook: { title: true },
  tiktok: { tags: true },
  instagram: {},
};

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="border border-stone-200 bg-surface dark:border-stone-800 dark:bg-[#211d18]">
      <header className="flex items-center gap-2.5 border-b border-stone-200 px-4 py-2.5 dark:border-stone-800">
        <span className="font-mono text-[11px] text-brand-600 dark:text-brand-100">{String(n).padStart(2, '0')}</span>
        <h2 className="text-sm font-semibold text-ink dark:text-stone-100">{title}</h2>
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function ComposePage() {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fileInput = useRef<HTMLInputElement>(null);

  const videos = useQuery({ queryKey: ['videos'], queryFn: () => api.listVideos() });
  const accountsQ = useAccounts();
  const accounts = accountsQ.data ?? [];

  const [videoId, setVideoId] = useState(params.get('video') ?? '');
  const [accountIds, setAccountIds] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('omnicast.lastAccounts') ?? '[]'); } catch { return []; }
  });
  const [caption, setCaption] = useState('');
  const [perPlatform, setPerPlatform] = useState(false);
  const [perCaptions, setPerCaptions] = useState<Record<string, string>>({});
  const [perParams, setPerParams] = useState<Record<string, { title?: string; tags?: string; visibility?: string }>>({});
  const [time, setTime] = useState(dayjs().add(1, 'hour').minute(0).format('YYYY-MM-DDTHH:mm'));
  const [visibility, setVisibility] = useState<'public' | 'unlisted' | 'private'>('private');
  const [notes, setNotes] = useState('');
  const [uploading, setUploading] = useState<number | null>(null);

  const video: VideoWire | undefined = videos.data?.videos.find((v) => v.id === videoId);
  const activeAccounts = accounts.filter((a) => a.status === 'active');
  const byPlatform = useMemo(() => {
    const m = new Map<string, AccountInfo[]>();
    for (const a of accounts) { const l = m.get(a.platform) ?? []; l.push(a); m.set(a.platform, l); }
    return m;
  }, [accounts]);
  const selectedAccounts = accounts.filter((a) => accountIds.includes(a.id));

  const toggleAccount = (id: string) =>
    setAccountIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);

  /** platform_params map — built once, shared by submit + preflight so the
   *  checks validate the exact overrides that will ship. */
  const platformParamsMap = useMemo(() => {
    if (!perPlatform) return undefined;
    const map = Object.fromEntries(
      selectedAccounts
        .map((a) => {
          const p = perParams[a.id] ?? {};
          const tags = (p.tags ?? '')
            .split(/[,\s]+/)
            .map((t) => t.replace(/^#/, '').trim())
            .filter(Boolean);
          const out: Record<string, unknown> = {};
          if (p.title?.trim()) out['title'] = p.title.trim();
          if (tags.length) out['tags'] = tags;
          if (p.visibility) out['visibility'] = p.visibility;
          return [a.id, out] as const;
        })
        .filter(([, v]) => Object.keys(v).length > 0),
    );
    return Object.keys(map).length ? map : undefined;
  }, [perPlatform, selectedAccounts, perParams]);

  // Preflight — revalidates whenever video/accounts/captions change.
  // useDeferredValue batches caption keystrokes so we don't fire per char.
  const deferredCaption = useDeferredValue(caption);
  const preflightPayload = useMemo(() => ({
    video_id: videoId,
    account_ids: accountIds,
    caption: deferredCaption,
    per_platform_caption: perPlatform ? perCaptions : undefined,
    platform_params: platformParamsMap,
    visibility,
  }), [videoId, accountIds, deferredCaption, perPlatform, perCaptions, platformParamsMap, visibility]);
  const preflightQ = useQuery({
    queryKey: ['preflight', preflightPayload],
    queryFn: () => api.preflight(preflightPayload),
    enabled: Boolean(videoId && accountIds.length),
    staleTime: 5_000,
    retry: 1,
  });
  const pf = preflightQ.data;
  const pfBlocking =
    (pf?.video?.errors.length ?? 0) +
    (pf?.accounts ?? []).reduce((n, a) => n + a.errors.length, 0);
  const pfWarnings =
    (pf?.video?.warnings.length ?? 0) +
    (pf?.accounts ?? []).reduce((n, a) => n + a.warnings.length, 0);

  const errors: string[] = [];
  if (!videoId) errors.push('Select a video');
  if (!accountIds.length) errors.push('Select at least one account');
  if (!caption.trim()) errors.push('Caption is required');

  const submit = useMutation({
    mutationFn: (draft: boolean) => {
      return api.createSchedule({
        video_id: videoId,
        account_ids: accountIds,
        caption,
        per_platform_caption: perPlatform ? perCaptions : undefined,
        platform_params: platformParamsMap as Record<string, { title?: string; tags?: string[]; visibility?: 'public' | 'unlisted' | 'private' }> | undefined,
        scheduled_at: new Date(time).getTime(),
        visibility,
        draft,
        notes: notes || undefined,
      });
    },
    onSuccess: (_d, draft) => {
      localStorage.setItem('omnicast.lastAccounts', JSON.stringify(accountIds));
      void qc.invalidateQueries({ queryKey: ['schedule'] });
      toast.push({ tone: 'success', title: draft ? 'Draft saved' : 'Post scheduled' });
      navigate(draft ? '/posts/pipeline' : '/posts/calendar');
    },
    onError: (e) => toast.push({ tone: 'error', title: 'Failed', description: e instanceof Error ? e.message : 'unknown_error' }),
  });

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <header>
        <p className="font-mono text-[11px] text-ink-subtle dark:text-stone-500">composer</p>
        <h1 className="font-display text-2xl font-semibold text-ink dark:text-stone-100">Create Post</h1>
      </header>

      {/* 1 — media */}
      <Section n={1} title="Media">
        {video ? (
          <div className="flex items-center gap-3">
            <div className="flex h-14 w-24 items-center justify-center overflow-hidden bg-stone-100 font-mono text-[10px] text-ink-subtle dark:bg-stone-800/60 dark:text-stone-500">
              {video.filename.split('.').pop()?.toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink dark:text-stone-100">{video.filename}</p>
              <p className="font-mono text-[10px] text-ink-subtle dark:text-stone-500">
                {[
                  video.width && video.height ? `${video.width}×${video.height}` : null,
                  video.duration_sec ? `${video.duration_sec}s` : null,
                  `${(video.size_bytes / 1024 ** 2).toFixed(0)} MB`,
                  video.mime,
                ].filter(Boolean).join(' · ')}
              </p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => setVideoId('')}>Replace</Button>
          </div>
        ) : (
          <div className="space-y-3">
            {videos.isLoading ? <Skeleton className="h-20" /> : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(videos.data?.videos ?? []).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setVideoId(v.id)}
                    className={`border p-2 text-left text-xs transition-colors ${videoId === v.id ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/30' : 'border-stone-200 hover:border-stone-400 dark:border-stone-700 dark:hover:border-stone-500'}`}
                  >
                    <span className="block truncate font-medium text-ink dark:text-stone-100">{v.filename}</span>
                    <span className="font-mono text-[10px] text-ink-subtle dark:text-stone-500">{v.mime.split('/')[1]}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2 border-t border-stone-200 pt-3 dark:border-stone-800">
              <Button size="sm" variant="secondary" loading={uploading !== null} onClick={() => fileInput.current?.click()}>
                {uploading !== null ? 'Uploading…' : 'Upload new video'}
              </Button>
              <input ref={fileInput} type="file" accept="video/mp4,video/quicktime,video/webm" className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setUploading(0);
                    void uploadVideoAsset(f, (n) => setUploading(n))
                      .then((r) => {
                        toast.push({ tone: 'success', title: 'Uploaded' });
                        void qc.invalidateQueries({ queryKey: ['videos'] });
                        setVideoId(r.video.id);
                      })
                      .catch((err) => toast.push({ tone: 'error', title: 'Upload failed', description: err instanceof Error ? err.message : 'unknown_error' }))
                      .finally(() => setUploading(null));
                  }
                  e.target.value = '';
                }}
              />
            </div>
          </div>
        )}
      </Section>

      {/* 2 — accounts */}
      <Section n={2} title="Accounts">
        <div className="mb-2 flex justify-end">
          <button type="button" className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-100"
            onClick={() => setAccountIds(activeAccounts.map((a) => a.id))}>
            Select all active
          </button>
        </div>
        {accounts.length === 0 ? (
          <p className="text-sm text-ink-muted dark:text-stone-400">No accounts connected. <a href="/accounts" className="text-brand-600 underline dark:text-brand-100">Connect one first</a>.</p>
        ) : (
          <div className="space-y-3">
            {[...byPlatform.entries()].map(([platform, list]) => {
              const PIcon = PLATFORM_ICON[platform];
              return (
                <div key={platform}>
                  <p className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] uppercase text-ink-subtle dark:text-stone-500">
                    {PIcon && <PIcon className="h-3.5 w-3.5" />} {platform}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {list.map((a) => {
                      const sel = accountIds.includes(a.id);
                      const disabled = a.status !== 'active';
                      return (
                        <button
                          key={a.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => toggleAccount(a.id)}
                          title={disabled ? `Status: ${a.status} — reconnect first` : undefined}
                          className={`rounded-sm border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                            sel ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/30 dark:text-brand-100'
                                : 'border-stone-200 text-ink-muted hover:border-stone-400 dark:border-stone-700 dark:text-stone-400'
                          }`}
                        >
                          {a.display_name}{disabled ? ` (${a.status})` : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {/* 3 — caption */}
      <Section n={3} title="Caption">
        <Field label={perPlatform ? 'Shared caption (fallback)' : 'Caption'} required hint={`${caption.length}/5000`}>
          <TextArea value={caption} onChange={(e) => setCaption(e.target.value)} rows={4} maxLength={5000} placeholder="Write your caption…" />
        </Field>
        <button type="button" className="mt-2 text-xs font-medium text-brand-600 hover:underline dark:text-brand-100"
          onClick={() => setPerPlatform((v) => !v)}>
          {perPlatform ? '− Hide per-platform captions' : '+ Customize per platform'}
        </button>
        {perPlatform && selectedAccounts.length > 0 && (
          <div className="mt-3 space-y-4 border-t border-stone-200 pt-3 dark:border-stone-800">
            {selectedAccounts.map((a) => {
              const fields = PARAM_FIELDS[a.platform] ?? {};
              const pp = perParams[a.id] ?? {};
              const setP = (patch: Partial<typeof pp>) =>
                setPerParams((prev) => ({ ...prev, [a.id]: { ...prev[a.id], ...patch } }));
              return (
                <div key={a.id} className="space-y-2">
                  <Field label={`${a.display_name} (${a.platform})`}>
                    <TextArea
                      value={perCaptions[a.id] ?? ''}
                      onChange={(e) => setPerCaptions((p) => ({ ...p, [a.id]: e.target.value }))}
                      rows={2}
                      maxLength={5000}
                      placeholder={caption || 'Platform-specific caption…'}
                    />
                  </Field>
                  {(fields.title || fields.tags || fields.visibility) && (
                    <div className="grid gap-2 sm:grid-cols-3">
                      {fields.title && (
                        <input
                          type="text"
                          value={pp.title ?? ''}
                          onChange={(e) => setP({ title: e.target.value })}
                          maxLength={150}
                          placeholder="Custom title"
                          className="input"
                          aria-label={`${a.display_name} title`}
                        />
                      )}
                      {fields.tags && (
                        <input
                          type="text"
                          value={pp.tags ?? ''}
                          onChange={(e) => setP({ tags: e.target.value })}
                          placeholder="#hashtags, comma separated"
                          className="input"
                          aria-label={`${a.display_name} hashtags`}
                        />
                      )}
                      {fields.visibility && (
                        <Select
                          value={pp.visibility ?? ''}
                          onChange={(e) => setP({ visibility: e.target.value })}
                          aria-label={`${a.display_name} visibility`}
                        >
                          <option value="">Visibility: default</option>
                          <option value="private">Private</option>
                          <option value="unlisted">Unlisted</option>
                          <option value="public">Public</option>
                        </Select>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {/* 4 — options */}
      <Section n={4} title="Publishing options">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={`Publish at (${tz})`} required>
            <DateTimePicker value={time} onChange={setTime} />
          </Field>
          <Field label="Visibility">
            <Select value={visibility} onChange={(e) => setVisibility(e.target.value as typeof visibility)}>
              <option value="private">Private</option>
              <option value="unlisted">Unlisted</option>
              <option value="public">Public</option>
            </Select>
          </Field>
        </div>
        <Field label="Internal notes (optional)">
          <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="e.g. product launch v2" className="input" />
        </Field>
      </Section>

      {/* 5 — review */}
      <Section n={5} title="Review">
        <dl className="space-y-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-ink-subtle dark:text-stone-500">Video</dt><dd className="truncate font-medium text-ink dark:text-stone-100">{video?.filename ?? '—'}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-subtle dark:text-stone-500">Accounts</dt><dd className="text-ink dark:text-stone-100">{selectedAccounts.map((a) => a.display_name).join(', ') || '—'}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-subtle dark:text-stone-500">Time</dt><dd className="font-mono text-ink dark:text-stone-100">{dayjs(time).format('MMM D, HH:mm')} ({tz})</dd></div>
          <div className="flex justify-between"><dt className="text-ink-subtle dark:text-stone-500">Visibility</dt><dd className="capitalize text-ink dark:text-stone-100">{visibility}</dd></div>
          <div><dt className="text-ink-subtle dark:text-stone-500">Caption</dt><dd className="mt-0.5 whitespace-pre-wrap rounded-sm bg-surface-muted p-2 text-[13px] text-ink dark:bg-stone-800/50 dark:text-stone-200">{caption || '—'}</dd></div>
        </dl>

        {/* pre-flight checks — same rules the publishers enforce */}
        {(videoId && accountIds.length > 0) && (
          <div className="mt-4 border-t border-stone-200 pt-3 dark:border-stone-800">
            <p className="mb-2 font-mono text-[11px] text-ink-subtle dark:text-stone-500">pre-flight checks</p>
            {preflightQ.isLoading ? (
              <Skeleton className="h-16" />
            ) : preflightQ.isError ? (
              <p className="text-xs text-ink-muted dark:text-stone-400">
                Couldn't run checks ({preflightQ.error instanceof Error ? preflightQ.error.message : 'error'}) — scheduling will validate again server-side.
              </p>
            ) : pf ? (
              <div className="space-y-2.5">
                {pf.video && [...pf.video.errors, ...pf.video.warnings].length > 0 && (
                  <ul className="space-y-1">
                    {pf.video.errors.map((i) => (
                      <li key={i.code} className="text-xs text-red-600 dark:text-red-400">✕ {i.message}{i.fix && <span className="text-ink-subtle dark:text-stone-500"> — {i.fix}</span>}</li>
                    ))}
                    {pf.video.warnings.map((i) => (
                      <li key={i.code} className="text-xs text-warn-700 dark:text-amber-400">⚠ {i.message}{i.fix && <span className="text-ink-subtle dark:text-stone-500"> — {i.fix}</span>}</li>
                    ))}
                  </ul>
                )}
                {pf.accounts.map((a) => {
                  const PIcon = PLATFORM_ICON[a.platform];
                  return (
                    <div key={a.account_id} className="rounded-sm border border-stone-200 px-2.5 py-2 dark:border-stone-700">
                      <div className="flex items-center gap-2">
                        {PIcon && <PIcon className="h-3.5 w-3.5 text-ink-subtle dark:text-stone-500" />}
                        <span className="text-xs font-medium text-ink dark:text-stone-200">{a.display_name}</span>
                        <span className={`ml-auto font-mono text-[10px] ${a.ok ? (a.warnings.length ? 'text-warn-700 dark:text-amber-400' : 'text-success-500') : 'text-red-600 dark:text-red-400'}`}>
                          {a.ok ? (a.warnings.length ? `${a.warnings.length} warning${a.warnings.length > 1 ? 's' : ''}` : 'ready') : `${a.errors.length} error${a.errors.length > 1 ? 's' : ''}`}
                        </span>
                      </div>
                      {(a.errors.length > 0 || a.warnings.length > 0) && (
                        <ul className="mt-1.5 space-y-1">
                          {a.errors.map((i) => (
                            <li key={i.code} className="text-xs text-red-600 dark:text-red-400">✕ {i.message}{i.fix && <span className="text-ink-subtle dark:text-stone-500"> — {i.fix}</span>}</li>
                          ))}
                          {a.warnings.map((i) => (
                            <li key={i.code} className="text-xs text-warn-700 dark:text-amber-400">⚠ {i.message}{i.fix && <span className="text-ink-subtle dark:text-stone-500"> — {i.fix}</span>}</li>
                          ))}
                        </ul>
                      )}
                      <details className="mt-1.5">
                        <summary className="cursor-pointer select-none font-mono text-[10px] text-ink-subtle hover:text-ink-muted dark:text-stone-500 dark:hover:text-stone-300">
                          payload preview
                        </summary>
                        <dl className="mt-1.5 space-y-1 rounded-sm bg-surface-muted p-2 font-mono text-[10px] dark:bg-stone-800/50">
                          <div className="flex gap-2"><dt className="w-20 shrink-0 text-ink-subtle dark:text-stone-500">title</dt><dd className="truncate text-ink dark:text-stone-200">{a.preview.title || '—'}</dd></div>
                          <div className="flex gap-2"><dt className="w-20 shrink-0 text-ink-subtle dark:text-stone-500">visibility</dt><dd className="text-ink dark:text-stone-200">{a.preview.visibility}</dd></div>
                          {a.preview.tags.length > 0 && (
                            <div className="flex gap-2"><dt className="w-20 shrink-0 text-ink-subtle dark:text-stone-500">tags</dt><dd className="truncate text-ink dark:text-stone-200">{a.preview.tags.map((t) => `#${t}`).join(' ')}</dd></div>
                          )}
                          <div className="flex gap-2"><dt className="w-20 shrink-0 text-ink-subtle dark:text-stone-500">caption</dt><dd className="line-clamp-2 whitespace-pre-wrap text-ink dark:text-stone-200">{a.preview.caption || '—'}</dd></div>
                        </dl>
                      </details>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        )}

        {errors.length > 0 && (
          <ul className="mt-3 space-y-0.5 text-xs text-red-600 dark:text-red-400" role="alert">
            {errors.map((e) => <li key={e}>• {e}</li>)}
          </ul>
        )}
        <div className="mt-4 flex flex-wrap gap-2 border-t border-stone-200 pt-4 dark:border-stone-800">
          <Button
            loading={submit.isPending}
            disabled={errors.length > 0 || pfBlocking > 0}
            title={pfBlocking > 0 ? 'Resolve the blocking issues above first' : undefined}
            onClick={() => {
              if (pfWarnings > 0 && !window.confirm(`${pfWarnings} pre-flight warning${pfWarnings > 1 ? 's' : ''} — schedule anyway?`)) return;
              submit.mutate(false);
            }}
          >
            Schedule post
          </Button>
          <Button variant="secondary" loading={submit.isPending} disabled={errors.length > 0} onClick={() => submit.mutate(true)}>
            Save as draft
          </Button>
        </div>
      </Section>
    </div>
  );
}
