// Generates the API client from backend/openapi.yaml (ADR 0002), as openapitools.json configures it,
// into a folder of its own first, then brings src/app/api in step file by file: a dev server that
// runs meanwhile never finds the client gone ("Could not resolve ./api"), files that did not change
// are not written, and each file is replaced whole, never seen half written.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';

// In frontend/tmp, which git ignores, one folder per run: runs at the same time (npm test beside npm
// run build) do not share it. Those of runs stopped halfway, older than an hour, are cleared.
const ROOT = 'tmp';
mkdirSync(ROOT, { recursive: true });
for (const old of readdirSync(ROOT).filter((name) => name.startsWith('generate-api-'))) {
  if (Date.now() - statSync(join(ROOT, old)).mtimeMs > 60 * 60 * 1000) {
    rmSync(join(ROOT, old), { recursive: true, force: true });
  }
}
const STAGING = mkdtempSync(join(ROOT, 'generate-api-'));
const NEXT = join(STAGING, 'api');

const config = JSON.parse(readFileSync('openapitools.json', 'utf8'));
const target = config['generator-cli'].generators.api.output;
// The CLI's own handling of every key of the config, its output alone pointed at the staging folder.
config['generator-cli'].generators.api.output = NEXT;
writeFileSync(join(STAGING, 'openapitools.json'), JSON.stringify(config, null, 2));
execFileSync(
  'npx',
  [
    'openapi-generator-cli',
    '--openapitools',
    join(STAGING, 'openapitools.json'),
    'generate',
    '--generator-key',
    'api',
  ],
  { stdio: 'inherit' },
);

const files = (root) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)));

mkdirSync(target, { recursive: true });
const generated = files(NEXT);
const kept = new Set(generated);
const present = files(target);

// A name changed in case only would, on a file system that ignores case, keep the old name and then
// be removed as stale: it goes first, and the new name is written below.
const keptIgnoringCase = new Set(generated.map((file) => file.toLowerCase()));
for (const file of present) {
  if (!kept.has(file) && keptIgnoringCase.has(file.toLowerCase())) {
    rmSync(join(target, file), { force: true });
  }
}

// New files before changed ones, so what a changed file imports is there when it is read; each
// written beside its place and renamed onto it, so it is replaced whole.
const changed = generated.filter((file) => {
  const path = join(target, file);
  return !existsSync(path) || !readFileSync(path).equals(readFileSync(join(NEXT, file)));
});
changed.sort((a, b) => Number(existsSync(join(target, a))) - Number(existsSync(join(target, b))));
for (const file of changed) {
  const path = join(target, file);
  mkdirSync(dirname(path), { recursive: true });
  const beside = `${path}.${process.pid}.next`;
  writeFileSync(beside, readFileSync(join(NEXT, file)));
  renameSync(beside, path);
}

// What the spec no longer has goes, and the folders it leaves empty with it. Forced: another run at
// the same time may have removed it already.
for (const file of files(target)) {
  // Not a file another run is writing beside its place.
  if (!kept.has(file) && !file.endsWith('.next')) {
    rmSync(join(target, file), { force: true });
  }
}
const folders = readdirSync(target, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join(entry.parentPath, entry.name))
  .sort((a, b) => b.length - a.length);
for (const folder of folders) {
  if (existsSync(folder) && readdirSync(folder).length === 0) {
    rmSync(folder, { recursive: true, force: true });
  }
}
rmSync(STAGING, { recursive: true, force: true });
