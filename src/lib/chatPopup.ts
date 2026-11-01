import { create } from 'zustand';

/**
 * The conversation open in the app-wide chat pop-up (hosted once by
 * GlobalChatComposer), so any screen can show a WhatsApp thread without
 * leaving where the person is.
 */
export const useChatPopup = create<{ recordId: string | null }>(() => ({ recordId: null }));
export function openChatPopup(recordId: string): void { useChatPopup.setState({ recordId }); }
export function closeChatPopup(): void { useChatPopup.setState({ recordId: null }); }
