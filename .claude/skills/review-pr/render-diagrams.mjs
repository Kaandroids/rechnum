// Renders every Mermaid block of the given Markdown files in headless Chrome and exits with 1 if one
// does not render. GitHub shows an error box instead of such a diagram, and nothing else catches it.
// Usage: node .claude/skills/review-pr/render-diagrams.mjs docs/flows/sessions.md [...]
// Chrome comes from CHROME, or the usual place on macOS and Linux.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Pinned, so a result does not change with a new release; 11 is the major version GitHub renders.
const MERMAID = 'https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs';

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('Usage: node render-diagrams.mjs <markdown files>');
  process.exit(2);
}
const blocks = files.flatMap((file) =>
  [...readFileSync(file, 'utf8').matchAll(/```mermaid\n([\s\S]*?)```/g)].map((match, i) => ({
    name: `${file} #${i + 1}`,
    code: match[1],
  })),
);
const chrome =
  process.env.CHROME ??
  ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
    .find((path) => existsSync(path));
if (!chrome) {
  console.error('No Chrome found; set CHROME to its path.');
  process.exit(2);
}

const page = join(mkdtempSync(join(tmpdir(), 'diagrams-')), 'render.html');
writeFileSync(
  page,
  `<!doctype html><body><script type="module">
import mermaid from '${MERMAID}';
mermaid.initialize({ startOnLoad: false });
const results = [];
for (const [i, block] of ${JSON.stringify(blocks)}.entries()) {
  try { await mermaid.render('d' + i, block.code); results.push({ name: block.name }); }
  catch (e) { results.push({ name: block.name, error: String(e.message ?? e) }); }
}
const out = document.createElement('pre');
out.id = 'results';
out.textContent = JSON.stringify(results);
document.body.append(out);
</script></body>`,
);
const dom = execFileSync(
  chrome,
  ['--headless=new', '--disable-gpu', '--virtual-time-budget=20000', '--dump-dom', `file://${page}`],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
);
const json = dom.match(/<pre id="results">([\s\S]*?)<\/pre>/)?.[1];
if (!json) {
  console.error('Mermaid did not run; is the network reachable?');
  process.exit(2);
}
const decode = (text) =>
  text.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const results = JSON.parse(decode(json));
for (const result of results) {
  console.log(result.error ? `FAIL ${result.name}: ${result.error}` : `ok   ${result.name}`);
}
process.exit(results.some((result) => result.error) ? 1 : 0);
