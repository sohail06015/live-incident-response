import { useEffect, useRef, type ReactNode } from 'react';
import { FRESHNESS_LABEL, ageText, freshness } from '@cockpit/protocol';
import type { Freshness, Sample } from '@cockpit/protocol';
import { bug } from '../net/flags';
import { serverNow, useRoom, viewerUp } from '../net/room';

const PATHS: Record<string, string> = {
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14',
  talk: 'M4 5h16v11H9l-5 4V5Z',
  drone: 'M9 9h6v6H9zM9 9 5 5m10 4 4-4M9 15l-4 4m10-4 4 4M3 5h4M17 5h4M3 19h4M17 19h4',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-7 9c0-4 3-6 7-6s7 2 7 6M16 4.5a3.5 3.5 0 0 1 0 6.5m2 3.5c2.5.8 4 2.7 4 5.5',
  brief: 'M6 3h9l4 4v14H6V3Zm3 8h7M9 15h7M9 7h3',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-14v5l3 2',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4V8Zm8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  pin: 'M12 21s7-6.5 7-12a7 7 0 1 0-14 0c0 5.5 7 12 7 12Zm0-9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  line: 'M5 19 19 5M3 19a2 2 0 1 0 4 0 2 2 0 0 0-4 0ZM17 5a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z',
  area: 'M5 8 14 4l6 8-5 8H6L5 8Z',
  eye: 'M2 12s4-6.5 10-6.500S22 12 22 12s-4 6.5-10 6.500S2 12 2 12Zm10 2.500a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  invite: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-7 9c0-4 3-6 7-6 2 0 3.7.5 5 1.500M18 14v6m-3-3h6',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  close: 'M5 5l14 14M19 5 5 19',
  warn: 'M12 3 2 20h20L12 3Zm0 6v5m0 3v.5',
  me: 'M12 2v4m0 12v4M2 12h4m12 0h4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z',
};
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}

/** Says in words whether something is live, and how old it is when it is not. */
export function FreshChip({ state, age, of }: { state: Freshness; age?: number; of?: string }) {
  if (bug('state-by-colour-only')) return <span className={`fresh fresh-${state} fresh-dot`} />;
  const old = state !== 'live' && state !== 'unavailable' && age !== undefined;
  return (
    <span className={`fresh fresh-${state}`} title={of}>
      <i aria-hidden="true" />
      {FRESHNESS_LABEL[state]}
      {old && <span className="age">{ageText(age)} old</span>}
    </span>
  );
}

/** Freshness of one sample as this viewer may trust it. */
export function useFresh() {
  const s = useRoom();
  const up = viewerUp(s);
  const now = serverNow(s);
  return {
    up,
    now,
    of(sample: Pick<Sample, 'at' | 'rx'> | undefined, opts: { sourceUp?: boolean; exists?: boolean; continuous?: boolean } = {}) {
      return {
        state: freshness({ now, sample, viewerUp: up, sourceUp: opts.sourceUp ?? true, exists: opts.exists, continuous: opts.continuous }),
        age: sample ? now - sample.at : undefined,
      };
    },
  };
}

export const clockTime = (ms: number, seconds = false): string =>
  new Date(ms).toLocaleTimeString([], { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined });

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('[data-autofocus], input, textarea, button:not(.icon-btn)');
    (first ?? ref.current)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab' || !ref.current) return;
      const all = [...ref.current.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href]')].filter((n) => !n.hasAttribute('disabled'));
      const edge = e.shiftKey ? all[0] : all.at(-1);
      if (document.activeElement === edge) {
        e.preventDefault();
        (e.shiftKey ? all.at(-1) : all[0])?.focus();
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      before?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function Chips<T extends string>({ label, options, value, onChange }: { label: string; options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="field" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <div className="chips">
      {options.map(([v, name]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}>
          {name}
        </button>
      ))}
      </div>
    </div>
  );
}
