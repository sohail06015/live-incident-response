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
  fire: 'M12 21a6 6 0 0 0 6-6c0-4-3-5-3-9-3 1-4 3.5-4 5.5C9.5 11 9 10 9 8.5 7 10 6 12.5 6 15a6 6 0 0 0 6 6Z',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.6-1.9L20 20',
  lock: 'M6 11h12v9H6v-9Zm2.5 0V8a3.5 3.5 0 0 1 7 0v3M12 14.5v2',
  building: 'M5 21V5l7-2v18M12 8l7 3v10M3 21h18M8 8v.01M8 12v.01M8 16v.01M15.5 14v.01M15.5 17.5v.01',
  water: 'M3 9c2-2 4-2 6 0s4 2 6 0 4-2 6 0M3 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0',
  shield: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3Z',
  medical: 'M9 4h6v5h5v6h-5v5H9v-5H4V9h5V4Z',
  person: 'M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-7 9c0-4 3-6 7-6s7 2 7 6',
  helmet: 'M4 16a8 8 0 0 1 16 0M2.5 16h19v3h-19v-3ZM10 8.5V5h4v3.5',
  tool: 'M14 7a4 4 0 0 1 5-3.5L16.5 6l1.5 1.5L20.5 5A4 4 0 0 1 15 10l-8.5 8.5a2 2 0 0 1-3-3L12 7',
  briefcase: 'M4 8h16v11H4V8Zm5 0V5h6v3M4 13h16',
  dots: 'M5 12h1M11.5 12h1M18 12h1',
  stop: 'M8 3h8l5 5v8l-5 5H8l-5-5V8l5-5ZM8 12h8',
  flag: 'M6 21V4h11l-2 4 2 4H6',
  check: 'M4 12.5 9.5 18 20 6.5',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-2.5-11a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7m0 2.5v.01',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0-14v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z',
  plus: 'M12 5v14M5 12h14',
  back: 'M10 5 3 12l7 7M3 12h18',
  walk: 'M14 5 21 12l-7 7M21 12H3',
  sos: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-14v6m0 3.5v.01',
};
/** The same pictures for the map, which is not drawn by React. */
export const iconSvg = (name: string): string => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#12191d" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${PATHS[name] ?? ''}"/></svg>`;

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

/** Pictures for things people choose between, so that nobody has to read every word. */
export const PICTURE: Record<string, string> = {
  Fire: 'fire', Search: 'search', 'Break-in': 'lock', Collapse: 'building', Flood: 'water', Other: 'dots',
  'Drone team': 'drone', Police: 'shield', Medical: 'medical', 'Site staff': 'helmet', 'Utility / hazmat': 'tool', 'Search team': 'search', Management: 'briefcase',
  hazard: 'warn', nogo: 'stop', staging: 'flag', person: 'person', search: 'search', place: 'pin',
};

export function Chips<T extends string>({ label, options, value, onChange, tiles = false }: { label: string; options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (v: T) => void; tiles?: boolean }) {
  return (
    <div className="field" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <div className={tiles ? 'chips tiles' : 'chips'}>
      {options.map(([v, name]) => (
        <button key={v} type="button" role="radio" data-kind={v} aria-checked={v === value} onClick={() => onChange(v)}>
          {PICTURE[v] && <Icon name={PICTURE[v]} size={tiles ? 26 : 18} />}
          {name}
        </button>
      ))}
      </div>
    </div>
  );
}
