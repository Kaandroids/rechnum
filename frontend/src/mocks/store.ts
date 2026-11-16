import { MockData, Scenario, SCENARIOS, seed } from './data';

// The mock app's own tab storage: a reload keeps the fake data, another tab starts afresh (ADR 0032).
const KEY = 'rechnum-mock';

let data: MockData | null = null;

/** The fake data as it is now; changes are kept with `save`. */
export function current(): MockData {
  data ??= load() ?? seed('filled');
  return data;
}

export function save(): void {
  sessionStorage.setItem(KEY, JSON.stringify(current()));
}

/** Starts over with the scenario's data, signed out. */
export function start(scenario: Scenario): void {
  data = seed(scenario);
  save();
}

export function isScenario(value: string | null): value is Scenario {
  return SCENARIOS.some((scenario) => scenario === value);
}

function load(): MockData | null {
  const stored = sessionStorage.getItem(KEY);
  return stored ? (JSON.parse(stored) as MockData) : null;
}
