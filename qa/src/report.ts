import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEVEL } from './kit.js';
import type { Area } from './kit.js';
import { byArea } from './run.js';
import type { Finding, Report } from './run.js';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB');

const card = (f: Finding) => `
<article>
  <p class="where">Level ${f.level} · ${f.area} · ${f.req} · situation “${f.scenario}”</p>
  <h3>${esc(f.that)}</h3>
  <dl><dt>Should be</dt><dd>${esc(f.that)}</dd><dt>Was</dt><dd class="was">${esc(f.saw)}</dd><dt>Seen</dt><dd>${clock(f.at)}, ${f.confirmed ? 'and again on a second try with new people' : 'once; it did not happen on the second try'}</dd><dt>Repeat it</dt><dd><code>${esc(f.repeat)}</code></dd></dl>
  <details><summary>Steps that led to it</summary><p>${esc(f.story)}</p><ol>${(f.steps ?? []).map((s) => `<li><time>${clock(s.at)}</time> ${esc(s.who)} ${esc(s.what)}</li>`).join('')}</ol></details>
  <div class="shots">${(f.shots ?? []).map((s) => `<a href="shots/${s}"><img loading="lazy" src="shots/${s}" alt="${esc(s)}"></a>`).join('')}</div>
</article>`;

export function writeHtml(r: Report, out: string): string {
  const areas = [...byArea(r)].sort((a, b) => LEVEL[a[0]] - LEVEL[b[0]]);
  const verdict = r.broken.length ? 'The tester could not finish' : r.healthy ? 'Healthy' : `${r.findings.length} ${r.findings.length === 1 ? 'problem' : 'problems'} found`;
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${verdict}</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;max-width:960px;margin:0 auto;padding:32px 20px;color:#1a2226;background:#fff}
h1{margin:0;font-size:2rem;color:${r.healthy ? '#14683f' : '#a32414'}}h2{margin:2.2em 0 .6em}h3{margin:.2em 0 .6em}
article{border:1px solid #d5dcdf;border-radius:12px;padding:16px 20px;margin:16px 0}.where,small{color:#56666e;margin:0}
dl{display:grid;grid-template-columns:90px 1fr;gap:4px 12px;margin:0 0 10px}dt{color:#56666e}dd{margin:0}.was{color:#a32414;font-weight:600}
.shots{display:flex;gap:10px;overflow-x:auto;margin-top:10px}.shots img{height:240px;border:1px solid #d5dcdf;border-radius:6px}
table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:6px 10px 6px 0;border-bottom:1px solid #e6eaec;vertical-align:top}.bad{color:#a32414;font-weight:600}code{background:#eef2f3;padding:2px 6px;border-radius:4px}time{color:#56666e;font-variant-numeric:tabular-nums}
</style>
<h1>${verdict}</h1><p>${r.checks.length} checks in ${r.scenarios.length} situations, ${(r.tookMs / 1000).toFixed(0)} s, seed ${r.seed}, ${new Date(r.startedAt).toLocaleString('en-GB')}</p>
${r.broken.map((b) => `<p class="bad">${esc(b.scenario)}: ${esc(b.why)}</p>`).join('')}
${r.findings.map(card).join('')}
<h2>What was checked</h2><table><tr><th>Level</th><th>Area</th><th>Held</th><th>Did not</th></tr>${areas.map(([a, n]) => `<tr><td>${LEVEL[a]}</td><td>${a}</td><td>${n.ok}</td><td class="${n.bad ? 'bad' : ''}">${n.bad || ''}</td></tr>`).join('')}</table>
${r.unconfirmed.length ? `<h2>Seen once, not confirmed</h2><p>Failed on the first try and passed on the second. Not counted.</p>${r.unconfirmed.map(card).join('')}` : ''}
<h2>Every check</h2><table>${r.checks.map((c) => `<tr><td class="${c.ok ? '' : 'bad'}">${c.ok ? 'held' : 'did not'}</td><td>${esc(c.that)}<br><small>${esc(c.saw)}</small></td><td>${c.scenario}</td></tr>`).join('')}</table></html>`;
  const file = join(out, 'report.html');
  writeFileSync(file, html);
  return file;
}
