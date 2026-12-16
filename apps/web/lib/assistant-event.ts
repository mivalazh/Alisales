/**
 * Small bridge between the mobile header control and the deferred assistant
 * widget. The header can request the assistant before the lazy widget mounts;
 * the pending flag lets it open on mount instead of dropping the tap.
 */
export const ASSISTANT_OPEN_EVENT = 'alisales:open-assistant';

type AssistantWindow = Window & { __alisalesAssistantOpen?: boolean };

export function requestAssistantOpen(): void {
  if (typeof window === 'undefined') return;
  (window as AssistantWindow).__alisalesAssistantOpen = true;
  window.dispatchEvent(new Event(ASSISTANT_OPEN_EVENT));
}

export function consumeAssistantOpenRequest(): boolean {
  if (typeof window === 'undefined') return false;
  const pending = (window as AssistantWindow).__alisalesAssistantOpen === true;
  (window as AssistantWindow).__alisalesAssistantOpen = false;
  return pending;
}
