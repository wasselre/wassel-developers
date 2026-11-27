// The signed-in operator's HQ permissions, read once from hq_me. Only used to hide buttons; the database decides.
import { createContext, useContext } from 'react';

const AccessContext = createContext<readonly string[]>([]);

export const HqAccessProvider = AccessContext.Provider;

export function useCan(key: string): boolean {
  return useContext(AccessContext).includes(key);
}

/** Every permission key the operator holds. */
export function useKeys(): readonly string[] {
  return useContext(AccessContext);
}
