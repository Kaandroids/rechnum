/** Who an access token acts as, and in which organization, as the backend signed it. */
export interface TokenClaims {
  user: string | null;
  organization: string | null;
}

/** Read without checking the signature: the backend does that; the app only tells tokens apart. */
export function tokenClaims(token: string | null): TokenClaims {
  try {
    const payload = token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { sub, org } = JSON.parse(atob(payload)) as { sub?: unknown; org?: unknown };
    return {
      user: typeof sub === 'string' ? sub : null,
      organization: typeof org === 'string' ? org : null,
    };
  } catch {
    return { user: null, organization: null };
  }
}
