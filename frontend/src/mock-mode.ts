/**
 * Starts mock mode before the app (ADR 0032). This build has none: the mock build replaces this file
 * with `mocks/start.ts`, so nothing of mock mode reaches any other build.
 */
export async function startMockMode(): Promise<void> {
  // Nothing to start outside the mock build.
}
