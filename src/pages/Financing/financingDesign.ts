import { createContext } from 'react';
import { loadBanks } from '@/lib/financing/banks';

/** Production always uses the original read/fallback. Local previews substitute only this pure reader. */
export const FinancingBanksContext = createContext(loadBanks);
