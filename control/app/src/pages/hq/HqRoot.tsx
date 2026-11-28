// Reads who the operator is (hq_me), asks for the authenticator code when HQ requires it, then shows HQ.
import { ShieldX } from 'lucide-react';
import type { FleetSource } from '../../data/fleet';
import { loadMe, type HqSource } from '../../data/hq';
import { useHqText } from '../../hqI18n';
import { HqAccessProvider } from './access';
import HqShell from './HqShell';
import type { HqRoute } from './routes';
import SecondFactorPage, { type SecondFactorApi } from './SecondFactorPage';
import { Empty, Loaded, quietButton, useLoad } from './ui';

export default function HqRoot({ hqSource, fleetSource, fakeMode, onSignOut, secondFactor, initialRoute }: {
  hqSource: HqSource; fleetSource: FleetSource; fakeMode: boolean; onSignOut?: () => void | Promise<void>;
  secondFactor?: SecondFactorApi; initialRoute?: HqRoute;
}) {
  const { t } = useHqText();
  const [state, reload] = useLoad(() => loadMe(hqSource), [hqSource]);
  if (state.kind !== 'ready') {
    return <main className="mx-auto w-full max-w-3xl px-4 py-10"><Loaded state={state} onRetry={reload}>{() => null}</Loaded></main>;
  }
  const me = state.data;
  if (!fakeMode && !me.operator) {
    return (
      <main className="mx-auto w-full max-w-xl px-4 py-10">
        <Empty
          title={t(me.switchedOff ? 'switchedOff' : 'notOperator')}
          hint={t(me.switchedOff ? 'switchedOffHint' : 'notOperatorHint')}
          icon={<ShieldX aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />}
          action={onSignOut && <button type="button" className={`${quietButton} border border-brand-earth/30`} onClick={onSignOut}>{t('signOut')}</button>}
        />
      </main>
    );
  }
  if (!fakeMode && me.secondFactorRequired && me.aal !== 'aal2' && secondFactor) {
    return <SecondFactorPage api={secondFactor} onDone={reload} onSignOut={onSignOut} />;
  }
  return (
    <HqAccessProvider value={me.keys}>
      <HqShell hqSource={hqSource} fleetSource={fleetSource} fakeMode={fakeMode} onSignOut={onSignOut} initialRoute={initialRoute} />
    </HqAccessProvider>
  );
}
