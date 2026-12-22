import { Router } from 'express';
import { BUGS } from '@cockpit/protocol';
import type { BugId } from '@cockpit/protocol';

/** Which injected bugs are on. Empty in normal use. Switched with `npm run bug`. */
const active = new Set<BugId>((process.env.BUGS ?? '').split(',').filter((b): b is BugId => b in BUGS));

export const bug = (id: BugId): boolean => active.has(id);
export const activeBugs = (): BugId[] => [...active];

/** Mounted on the operator port only; the incident app's origin does not proxy it. */
export function labRouter(): Router {
  const r = Router();
  r.get('/bugs', (_req, res) => res.json({ active: activeBugs(), known: BUGS }));
  r.post('/bugs', (req, res) => {
    const wanted = (req.body as { active?: unknown })?.active;
    if (!Array.isArray(wanted) || !wanted.every((b) => typeof b === 'string' && b in BUGS)) {
      return res.status(400).json({ error: `active must be a list of: ${Object.keys(BUGS).join(', ')}` });
    }
    active.clear();
    for (const b of wanted as BugId[]) active.add(b);
    return res.json({ active: activeBugs() });
  });
  return r;
}
