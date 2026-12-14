/**
 * Sent on `window` when the signed-in User sets or removes their avatar, so the header (which fetched
 * the session when the page loaded and stays mounted across navigations) looks it up again.
 */
export const AVATAR_CHANGED_EVENT = "tournamentarc:avatar-changed";
