import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http';

/** Why an API call failed, as far as every page handles it the same way. */
export type ApiFailure =
  | { kind: 'rate-limited'; retryAfterMinutes: number }
  | { kind: 'rejected'; status: number }
  | { kind: 'unavailable' };

// TODO(#39): use the stable error codes once the API returns them, instead of status codes.
export function apiFailure(error: unknown): ApiFailure {
  if (!(error instanceof HttpErrorResponse) || error.status === 0 || error.status >= 500) {
    return { kind: 'unavailable' };
  }
  if (error.status === HttpStatusCode.TooManyRequests) {
    const seconds = Number(error.headers.get('Retry-After'));
    return {
      kind: 'rate-limited',
      retryAfterMinutes: Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 60) : 1,
    };
  }
  return { kind: 'rejected', status: error.status };
}

/** The message for failures that no page handles on its own. */
export function apiFailureMessage(failure: ApiFailure): string {
  switch (failure.kind) {
    case 'rate-limited':
      return failure.retryAfterMinutes === 1
        ? $localize`Too many attempts. Please try again in a minute.`
        : $localize`Too many attempts. Please try again in ${failure.retryAfterMinutes}:minutes: minutes.`;
    default:
      return $localize`Something went wrong on our side. Please try again in a few minutes.`;
  }
}
