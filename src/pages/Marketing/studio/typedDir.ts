/**
 * The direction of a box a person writes in: the words' own once there are some, the page's while it is empty. `dir="auto"`
 * alone starts an empty box from the left on an Arabic page too.
 */
export const typedDir = (value: string | null | undefined): 'auto' | undefined => (value?.trim() ? 'auto' : undefined);
