/** npm run bug              which are on
 *  npm run bug on <id>...   switch some on
 *  npm run bug off [<id>]   switch some or all off */
import { WORLD } from './env.js';

const url = `${WORLD}/api/lab/bugs`;
const [verb = 'list', ...ids] = process.argv.slice(2);
type Lab = { active: string[]; known: Record<string, { level: number; area: string; what: string }> };
const lab = (await fetch(url).then((r) => r.json(), () => null)) as Lab | null;
if (!lab) {
  console.error(`Nothing answers at ${WORLD}. Start the stack with: docker compose up -d`);
  process.exit(1);
}
const wrong = ids.filter((i) => !(i in lab.known));
if (wrong.length) {
  console.error(`No such bug: ${wrong.join(', ')}. See: npm run bug`);
  process.exit(1);
}
let active = lab.active;
if (verb === 'on' || verb === 'off') {
  active = verb === 'on' ? [...new Set([...active, ...ids])] : ids.length ? active.filter((a) => !ids.includes(a)) : [];
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ active }) });
  if (!r.ok) throw new Error(await r.text());
  console.log(`On now: ${active.join(', ') || 'none'}. Reload open pages of the app to pick it up.`);
} else {
  let level = 0;
  for (const [id, b] of Object.entries(lab.known).sort((a, b) => a[1].level - b[1].level)) {
    if (b.level !== level) console.log(`\nLevel ${(level = b.level)}`);
    console.log(` ${active.includes(id) ? 'ON ' : ' · '} ${id.padEnd(27)} ${b.what}`);
  }
}
