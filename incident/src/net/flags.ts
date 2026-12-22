import type { BugId } from '@cockpit/protocol';

/** Injected bugs, for proving the testing system. Empty unless switched on from the operator side. */
const on = new Set<string>();
export const bug = (id: BugId): boolean => on.has(id);
export async function loadFlags(): Promise<void> {
  try {
    const res = await fetch('/api/incident/build', { signal: AbortSignal.timeout(1500) });
    for (const f of ((await res.json()) as { flags: string[] }).flags) on.add(f);
  } catch {
    /* none */
  }
}
