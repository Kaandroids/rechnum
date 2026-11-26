import { HttpStatusCode } from '@angular/common/http';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { Organizations } from '../organization/organizations';

/**
 * What a settings section says when a change was not saved. A refusal for want of the right loads
 * the rights again, so the page turns read-only; `refused` says so, for the section to keep the
 * message where it stays. Statuses a section explains itself come with their texts.
 */
export async function saveFailure(
  error: unknown,
  organizations: Organizations,
  explained: Partial<Record<number, string>> = {},
): Promise<{ message: string; refused: boolean }> {
  const failure = apiFailure(error);
  if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
    // Reloading the rights is a courtesy: if it fails, the message below still says why nothing
    // was saved, and the server refuses the next try the same way.
    await organizations.selectAny().catch(() => undefined);
    return {
      message: $localize`You may no longer change the settings of this organization.`,
      refused: true,
    };
  }
  if (failure.kind === 'rate-limited') {
    return { message: apiFailureMessage(failure), refused: false };
  }
  const explanation = failure.kind === 'rejected' ? explained[failure.status] : undefined;
  return {
    message:
      explanation ?? $localize`The settings could not be saved. Please try again in a few minutes.`,
    refused: false,
  };
}
