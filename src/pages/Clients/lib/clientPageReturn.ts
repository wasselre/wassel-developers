/**
 * A page opened from the client's page (its advanced view, its projects) returns to it by going back, never by opening it
 * again: a second client entry would make the client's back return to that page instead of the list (UI-BK-1, F5).
 */
export const FROM_CLIENT_PAGE = { fromClientPage: true } as const;
export const fromClientPage = (state: unknown): boolean =>
  Boolean(state && typeof state === 'object' && (state as { fromClientPage?: unknown }).fromClientPage === true);
