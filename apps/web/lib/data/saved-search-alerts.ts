/** Saved-search alert delivery.

This module is empty by design. Saved searches are save/reopen only for now.

If a saved-search bell is wanted later, it must come as a separate durable
feature first: storage for saved-search alert preferences, a bell path that can
read saved searches, and a user-visible way to turn saved-search alerts on or
off. This empty helper is only a hook for that later work, not a working alert
path.
*/

export async function notifySavedSearchAlerts(_card: unknown): Promise<void> {
  // No-op until a durable saved-search alert path exists.
}
