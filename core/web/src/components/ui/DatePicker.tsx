import { useEffect, useMemo, useRef, useState } from 'react';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const pad = (n: number) => String(n).padStart(2, '0');

interface Day { d: number; cur: boolean }

/** 6×7 grid for the visible month, leading days from the previous month. */
function monthGrid(y: number, m: number): Day[] {
  const first = new Date(y, m, 1).getDay();
  const dim = new Date(y, m + 1, 0).getDate();
  const prev = new Date(y, m, 0).getDate();
  const cells: Day[] = [];
  for (let i = first - 1; i >= 0; i--) cells.push({ d: prev - i, cur: false });
  for (let d = 1; d <= dim; d++) cells.push({ d, cur: true });
  while (cells.length < 42) cells.push({ d: cells.length - dim - first + 1, cur: false });
  return cells;
}

function Calendar({ sel, onPick }: { sel: string | null; onPick: (iso: string) => void }) {
  const today = new Date();
  const base = sel ? new Date(`${sel}T12:00`) : today;
  const [vy, setVy] = useState(base.getFullYear());
  const [vm, setVm] = useState(base.getMonth());
  useEffect(() => { setVy(base.getFullYear()); setVm(base.getMonth()); }, [sel]);
  const cells = useMemo(() => monthGrid(vy, vm), [vy, vm]);
  const todayIso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const nav = (dir: 1 | -1) => {
    const t = new Date(vy, vm + dir, 1);
    setVy(t.getFullYear()); setVm(t.getMonth());
  };
  const navBtn = 'rounded-sm p-1 text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100';
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" className={navBtn} onClick={() => nav(-1)} aria-label="Previous month">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M9 2.5 4.5 7 9 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
        </button>
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ink dark:text-stone-200">
          {MONTHS[vm]} {vy}
        </span>
        <button type="button" className={navBtn} onClick={() => nav(1)} aria-label="Next month">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M5 2.5 9.5 7 5 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
        </button>
      </div>
      <div className="grid grid-cols-7">
        {DOW.map((d) => (
          <span key={d} className="pb-1 text-center font-mono text-[10px] uppercase tracking-wider text-ink-subtle dark:text-stone-500">{d}</span>
        ))}
        {cells.map((c, i) => {
          const iso = c.cur ? `${vy}-${pad(vm + 1)}-${pad(c.d)}` : null;
          const isSel = iso !== null && iso === sel;
          const isToday = iso === todayIso;
          return (
            <button
              key={i}
              type="button"
              disabled={!c.cur}
              onClick={() => iso && onPick(iso)}
              className={[
                'mx-auto flex h-7 w-7 items-center justify-center rounded-sm text-[13px] transition-colors',
                !c.cur ? 'text-ink-subtle/40 dark:text-stone-600' :
                isSel ? 'bg-brand-600 font-medium text-white' :
                'text-ink hover:bg-surface-subtle dark:text-stone-300 dark:hover:bg-stone-800',
                isToday && !isSel ? 'ring-1 ring-inset ring-brand-500/60' : '',
              ].join(' ')}
            >
              {c.d}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function usePopover() {
  const [open, setOpen] = useState(false);
  const [flip, setFlip] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const toggle = () => {
    if (!open && ref.current) {
      // Flip above the trigger when the calendar (~340px) wouldn't fit below.
      const bottom = ref.current.getBoundingClientRect().bottom;
      setFlip(window.innerHeight - bottom < 380 && bottom > 420);
    }
    setOpen(!open);
  };
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', esc); };
  }, [open]);
  return { open, toggle, flip, close: () => setOpen(false), ref };
}

const popBase = 'absolute left-0 z-40 w-[248px] rounded-md border border-stone-200 bg-surface p-3 shadow-lg dark:border-stone-700 dark:bg-[#262019]';
const popCls = (flip: boolean) => `${popBase} ${flip ? 'bottom-full mb-1' : 'mt-1'}`;

function Trigger({ open: o, onClick, children, auto }: { open: boolean; onClick: () => void; children: React.ReactNode; auto?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`input flex ${auto ? '!w-auto' : ''} items-center justify-between gap-3 text-left ${o ? 'border-brand-500 ring-1 ring-brand-500' : ''}`}
    >
      {children}
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="shrink-0 text-ink-subtle dark:text-stone-500">
        <rect x="1.5" y="2.5" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.2"/>
        <path d="M1.5 5.5h11M4.5 1v3M9.5 1v3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
      </svg>
    </button>
  );
}

/** Date-only picker — same `YYYY-MM-DD` string contract as <input type="date">. */
export function DatePicker({ value, onChange, className = '', ariaLabel }: {
  value: string; onChange: (v: string) => void; className?: string; ariaLabel?: string;
}) {
  const { open, toggle, flip, close, ref } = usePopover();
  const label = value ? new Date(`${value}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Pick date';
  return (
    <div ref={ref} className={`relative ${className}`}>
      <Trigger open={open} onClick={toggle} auto>
        <span aria-label={ariaLabel} className={value ? '' : 'text-ink-subtle dark:text-stone-500'}>{label}</span>
      </Trigger>
      {open && (
        <div className={popCls(flip)}>
          <Calendar sel={value || null} onPick={(iso) => { onChange(iso); close(); }} />
          <div className="mt-2 flex justify-between border-t border-stone-200 pt-2 dark:border-stone-700">
            <button type="button" className="btn-ghost !px-2 !py-0.5 text-xs" onClick={() => { onChange(''); close(); }}>Clear</button>
            <button type="button" className="btn-ghost !px-2 !py-0.5 text-xs text-brand-600 dark:text-brand-400" onClick={() => {
              const t = new Date(); onChange(`${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`); close();
            }}>Today</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Date+time picker — same `YYYY-MM-DDTHH:mm` contract as <input type="datetime-local">. */
export function DateTimePicker({ value, onChange, className = '' }: {
  value: string; onChange: (v: string) => void; className?: string;
}) {
  const { open, toggle, flip, close, ref } = usePopover();
  const mmRef = useRef<HTMLInputElement>(null);
  const [date = '', time = ''] = value.split('T');
  const [hh = '', mm = ''] = time.split(':');
  const label = date
    ? `${new Date(`${date}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · ${time || '--:--'}`
    : 'Pick date & time';
  const setPart = (d: string, t: string) => onChange(`${d}T${t || '00:00'}`);
  const setClock = (h: string, m: string) => {
    const h2 = Math.min(23, Math.max(0, Number(h) || 0));
    const m2 = Math.min(59, Math.max(0, Number(m) || 0));
    setPart(date || todayIso(), `${pad(h2)}:${pad(m2)}`);
  };
  const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const presets = useMemo(() => {
    const now = new Date();
    const h1 = new Date(now.getTime() + 3600_000);
    const tonight = new Date(now); tonight.setHours(20, 0, 0, 0);
    const tmr = new Date(now); tmr.setDate(tmr.getDate() + 1); tmr.setHours(9, 0, 0, 0);
    const wk = new Date(now); wk.setDate(wk.getDate() + 7); wk.setHours(9, 0, 0, 0);
    return [
      { l: '+1 hour', d: h1 },
      { l: 'Tonight 20:00', d: tonight },
      { l: 'Tomorrow 09:00', d: tmr },
      { l: 'Next week 09:00', d: wk },
    ];
  }, [open]);
  const chip = 'rounded-sm border border-stone-200 px-1.5 py-0.5 text-[11px] text-ink-muted transition-colors hover:border-brand-400 hover:text-ink dark:border-stone-700 dark:text-stone-400 dark:hover:border-brand-600 dark:hover:text-stone-200';
  const timeInput = 'w-10 rounded-sm border border-stone-300 bg-surface px-1.5 py-1 text-center font-mono text-[13px] focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 dark:border-stone-700 dark:bg-[#211d18]';
  return (
    <div ref={ref} className={`relative ${className}`}>
      <Trigger open={open} onClick={toggle}>
        <span className={date ? '' : 'text-ink-subtle dark:text-stone-500'}>{label}</span>
      </Trigger>
      {open && (
        <div className={popCls(flip)}>
          <div className="mb-2 flex flex-wrap gap-1">
            {presets.map((p) => (
              <button key={p.l} type="button" className={chip} onClick={() => { onChange(toIso(p.d)); close(); }}>
                {p.l}
              </button>
            ))}
          </div>
          <Calendar sel={date || null} onPick={(iso) => { setPart(iso, time || '09:00'); if (time) close(); }} />
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-stone-200 pt-2.5 dark:border-stone-700">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle dark:text-stone-500">Time</span>
            <div className="flex items-center gap-1">
              <input
                className={timeInput} value={hh} inputMode="numeric" maxLength={2} placeholder="HH"
                aria-label="Hour"
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, '').slice(0, 2);
                  setClock(v, mm || '0');
                  if (v.length === 2) mmRef.current?.focus();
                }}
              />
              <span className="font-mono text-ink-subtle">:</span>
              <input
                ref={mmRef}
                className={timeInput} value={mm} inputMode="numeric" maxLength={2} placeholder="MM"
                aria-label="Minute"
                onChange={(e) => setClock(hh || '0', e.target.value.replace(/\D/g, '').slice(0, 2))}
              />
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <div className="flex gap-1">
              {['09:00', '12:00', '18:00', '21:00'].map((t) => (
                <button key={t} type="button" className={`${chip} font-mono`} onClick={() => { setPart(date || todayIso(), t); close(); }}>
                  {t}
                </button>
              ))}
            </div>
            <button type="button" className="btn-ghost !px-2 !py-0.5 text-xs" onClick={() => { onChange(''); close(); }}>Clear</button>
          </div>
        </div>
      )}
    </div>
  );
}

function todayIso() {
  const t = new Date();
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}
