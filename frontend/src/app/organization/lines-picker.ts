import {
  afterNextRender,
  computed,
  ElementRef,
  inject,
  Injector,
  signal,
  WritableSignal,
} from '@angular/core';
import { Line } from '../api';
import { focusOnceDrawn } from '../ui/focus';
import { CODES, key, label, lineName, LineCode, MOST_LINES } from './lines-of-business';

/**
 * The choice of lines of business, with the rules the setup (#516) and the settings (#445) share:
 * listed ones toggled, own words added once (words naming a listed one choose it), at most as many
 * as the server takes, and with several a main one. Each page draws it its own way (chips in the
 * setup, tiles in the settings), with an own field marked `data-field="own"` and remove buttons
 * marked `data-remove`. Created in a component's injection context.
 */
export class LinesPicker {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  readonly ownDraft = signal('');
  readonly ownError = signal<string | null>(null);
  /** Said to a screen reader: an own line of business added or removed shows only as a chip or row. */
  readonly announced = signal<string | null>(null);
  readonly ownLines = computed(() => this.lines().filter((line) => !line.code));
  /** The one named, while it is chosen; else the first, as the server takes it. */
  readonly mainKey = computed(() => {
    const keys = this.lines().map(key);
    const main = this.main();
    return main !== null && keys.includes(main) ? main : (keys[0] ?? null);
  });
  /** The settings pass signals linked to what is saved; the setup starts with none. */
  constructor(
    readonly lines: WritableSignal<Line[]> = signal([]),
    readonly main: WritableSignal<string | null> = signal(null),
  ) {}

  readonly mostSaid = $localize`At most ${MOST_LINES}:most: lines of business.`;

  /** Back to the lines given: what was typed goes, and with it what was said about it. */
  reset(lines: Line[], main: string | null): void {
    this.lines.set(lines);
    this.main.set(main);
    this.ownDraft.set('');
    this.ownError.set(null);
    this.announced.set(null);
  }

  /** Typing in the own field takes back what was said about it. */
  type(draft: string): void {
    this.ownDraft.set(draft);
    this.ownError.set(null);
  }

  chosen(code: LineCode): boolean {
    return this.lines().some((line) => line.code === code);
  }

  /** False when it would choose one more than the server takes: nothing changes then. */
  toggle(code: LineCode): boolean {
    const chosen = this.chosen(code);
    if (!chosen && this.lines().length >= MOST_LINES) {
      return false;
    }
    this.lines.update((lines) =>
      chosen ? lines.filter((line) => line.code !== code) : [...lines, { code }],
    );
    this.announced.set(null);
    return true;
  }

  /** Several ways of writing one line of business are one; words that name a listed one choose it. */
  addOwn(): boolean {
    const own = this.ownDraft().trim().replace(/\s+/g, ' ');
    if (!own) {
      this.sayOwnError($localize`Please describe the line of business.`);
      return false;
    }
    const listed = CODES.find((code) => label(code).toLowerCase() === own.toLowerCase());
    const line: Line = listed ? { code: listed } : { own };
    if (this.lines().some((each) => key(each) === key(line))) {
      this.sayOwnError($localize`This line of business is chosen already.`);
      return false;
    }
    if (this.lines().length >= MOST_LINES) {
      this.sayOwnError(this.mostSaid);
      return false;
    }
    this.lines.update((lines) => [...lines, line]);
    this.ownDraft.set('');
    this.announced.set($localize`${lineName(line)}:line: added.`);
    return true;
  }

  /** Its button goes with it: focus goes to the next own one, else the one before, else the field. */
  remove(line: Line, index: number): void {
    this.lines.update((lines) => lines.filter((each) => key(each) !== key(line)));
    this.announced.set($localize`${line.own ?? ''}:line: removed.`);
    const left = this.ownLines().length;
    focusOnceDrawn(
      this.host,
      left > 0 ? `[data-remove="${Math.min(index, left - 1)}"]` : '[data-field="own"]',
      this.injector,
    );
  }

  removeLabel(own: string): string {
    return $localize`Remove ${own}:line:`;
  }

  /** Emptied first, so the same error said twice is said again; focus goes to the own field. */
  sayOwnError(error: string): void {
    this.ownError.set(null);
    afterNextRender(() => this.ownError.set(error), { injector: this.injector });
    focusOnceDrawn(this.host, '[data-field="own"]', this.injector);
  }
}
