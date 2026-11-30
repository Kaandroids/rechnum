// Generates the API client from backend/openapi.yaml (ADR 0002) as openapitools.json configures it,
// into a folder of its own first, then brings src/app/api in step file by file: a dev server that
// runs meanwhile never finds the client gone ("Could not resolve ./api"), and files that did not
// change are not written, so it does not rebuild for them.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

const config = JSON.parse(readFileSync('openapitools.json', 'utf8'))['generator-cli'].generators
  .api;
const target = config.output;
const properties = Object.entries(config.additionalProperties ?? {})
  .map(([name, value]) => `${name}=${value}`)
  .join(',');

const next = mkdtempSync(join(tmpdir(), 'rechnum-api-'));
try {
  execFileSync(
    'npx',
    [
      'openapi-generator-cli',
      'generate',
      '-g',
      config.generatorName,
      '-i',
      config.inputSpec,
      '-o',
      next,
      ...(properties ? ['--additional-properties', properties] : []),
    ],
    { stdio: 'inherit' },
  );

  const files = (root) =>
    existsSync(root)
      ? readdirSync(root, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => relative(root, join(entry.parentPath, entry.name)))
      : [];

  const generated = files(next);
  for (const file of generated) {
    const content = readFileSync(join(next, file));
    const path = join(target, file);
    if (!existsSync(path) || !readFileSync(path).equals(content)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
  }
  // What the spec no longer has goes, and the folders it leaves empty with it.
  const kept = new Set(generated);
  for (const file of files(target)) {
    if (!kept.has(file)) {
      rmSync(join(target, file));
    }
  }
  const folders = readdirSync(target, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort((a, b) => b.length - a.length);
  for (const folder of folders) {
    if (readdirSync(folder).length === 0) {
      rmdirSync(folder);
    }
  }
} finally {
  rmSync(next, { recursive: true, force: true });
}
