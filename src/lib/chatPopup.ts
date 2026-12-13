import { create } from 'zustand';

/**
 * The conversation open in the app-wide chat pop-up (hosted once by
 * GlobalChatComposer), so any screen can show a WhatsApp thread without
 * leaving where the person is.
 */
export const useChatPopup = create<{ recordId: string | null; line: string | null }>(() => ({ recordId: null, line: null }));
/** `line`: which of the customer's lines, where the place it is opened from knows it; otherwise lib/pageLine settles it. */
export function openChatPopup(recordId: string, line: string | null = null): void { useChatPopup.setState({ recordId, line }); }
export function closeChatPopup(): void { useChatPopup.setState({ recordId: null, line: null }); }
