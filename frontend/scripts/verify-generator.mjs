// openapi-generator-cli downloads the generator JAR from Maven Central and runs it with Java during
// every build. This downloads it ahead of the build and refuses to go on unless it is exactly the
// file we checked (#81).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

// SHA-256 of each generator version, checked against the SHA-1 Maven Central publishes for it.
// A new version in openapitools.json needs its checksum here.
const CHECKSUMS = {
  '7.26.0': '1760050094997b9cc790cc1350be095f15da8c08a996b184d3eadc4ccda5e35e',
};

const version = JSON.parse(readFileSync('openapitools.json', 'utf8'))['generator-cli'].version;
const expected = CHECKSUMS[version];
if (!expected) {
  console.error(`No checksum for openapi-generator ${version} in scripts/verify-generator.mjs.`);
  process.exit(1);
}

const jar = `node_modules/@openapitools/openapi-generator-cli/versions/${version}.jar`;
if (!existsSync(jar)) {
  execFileSync('npx', ['openapi-generator-cli', 'version-manager', 'set', version], {
    stdio: 'inherit',
  });
}

const actual = createHash('sha256').update(readFileSync(jar)).digest('hex');
if (actual !== expected) {
  console.error(`${jar} has SHA-256 ${actual}, expected ${expected}. Not running it.`);
  process.exit(1);
}
