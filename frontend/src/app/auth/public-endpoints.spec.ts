import { readFileSync } from 'node:fs';
import { PUBLIC_ENDPOINTS } from './access-token.interceptor';

// The paths whose operations have `security: []` in the committed spec. Its layout is fixed by the
// backend's OpenAPI writer, so a line-based read is enough and needs no YAML library.
function publicPathsInTheSpec(): string[] {
  const lines = readFileSync('../backend/openapi.yaml', 'utf8').split('\n');
  const paths = new Set<string>();
  let path: string | undefined;
  for (const line of lines) {
    path = /^ {2}(\/\S+):$/.exec(line)?.[1] ?? path;
    if (path && /^ {6}security: \[\]$/.test(line)) {
      paths.add(path);
    }
  }
  return [...paths].sort();
}

describe('public endpoints', () => {
  it('are the operations the API spec marks as public', () => {
    expect([...PUBLIC_ENDPOINTS].sort()).toEqual(publicPathsInTheSpec());
  });

  it('are found in the spec', () => {
    expect(publicPathsInTheSpec()).toContain('/api/auth/login');
  });
});
