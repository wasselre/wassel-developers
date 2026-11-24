/**
 * Property attachment shelf uses the shared list and in-page preview. «Attach a paper» puts a paper on a unit, a lease
 * or a person (EjarDetailsPapers.tsx); it shows to whoever holds a key that edits one of those rows, and the database
 * decides each attach. No file permissions are changed.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useHas } from '@/lib/access/useAccess';
import { PmPapersList } from './PmPapersList';
import { AttachAnywhereSheet } from './EjarDetailsPapers';
import { useT } from './parts';

export default function PapersPage() {
  const t = useT();
  const phone = useNarrowScreen();
  const [attaching, setAttaching] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const mayAttach = [useHas('property', 'pm.properties.manage'), useHas('property', 'pm.leasing.manage'), useHas('property', 'pm.parties.manage')].some(Boolean);
  const action = mayAttach
    ? <Button fullWidth={phone} aria-haspopup="dialog" onClick={() => setAttaching(true)}>{t('إرفاق ورقة', 'Attach a paper')}</Button>
    : undefined;
  return <>
    <PmPapersList action={action} reloadKey={reloadKey} />
    {attaching && <AttachAnywhereSheet onClose={() => setAttaching(false)} onAttached={() => { setAttaching(false); setReloadKey((k) => k + 1); }} />}
  </>;
}
