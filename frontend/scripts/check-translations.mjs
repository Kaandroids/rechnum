// Angular builds a locale even when one of its messages has no target: it silently shows the
// English source instead. This check fails for a missing target, and for one that is still
// "initial", which is what the extraction sets when it carries over a translation of changed text.
import { readFileSync } from 'node:fs';

let problems = 0;

for (const file of process.argv.slice(2)) {
  const xliff = readFileSync(file, 'utf8');
  for (const [, id, unit] of xliff.matchAll(/<unit id="([^"]+)">([\s\S]*?)<\/unit>/g)) {
    const source = /<source>([\s\S]*?)<\/source>/.exec(unit)?.[1];
    const state = /<segment[^>]*\bstate="([^"]+)"/.exec(unit)?.[1];
    const problem = !unit.includes('<target')
      ? 'has no translation'
      : state === 'initial'
        ? 'needs review (state="initial"): set state="translated" once the target is right'
        : null;
    if (problem) {
      problems++;
      console.error(`${file}: ${id} "${source}" ${problem}`);
    }
  }
}

process.exit(problems > 0 ? 1 : 0);
