import { useEffect, type RefObject } from 'react';

/**
 * C2: back from a project page puts focus on that project's open button in the list it came from. Runs once, when
 * the list mounts again; `onFocused` clears the name so a later visit does not move focus.
 */
export function useReturnFocus(container: RefObject<HTMLElement | null>, name: string | null | undefined, onFocused?: () => void) {
  useEffect(() => {
    if (!name) return;
    const buttons = container.current?.querySelectorAll<HTMLElement>('.standard-data-list__row-open, .standard-data-list__card-open') ?? [];
    const match = [...buttons].find((button) => (button.getAttribute('aria-label') ?? '').endsWith(` ${name}`));
    match?.focus();
    onFocused?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
