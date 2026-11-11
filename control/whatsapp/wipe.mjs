export function planWipe(phone, fromState = phone?.state) {
  if (!phone?.id && !phone?.duoplus_id) throw new Error('A phone is required');
  if (fromState && !['in_use', 'wiping'].includes(fromState)) throw new Error('Wipe planning starts from in_use');
  const finalState = phone.banned_at ? 'retired' : 'stock';
  return {
    phone: phone.id ?? null,
    duoplus_id: phone.duoplus_id ?? null,
    statePath: ['in_use', 'wiping', finalState],
    steps: [
      { type: 'state', from: 'in_use', to: 'wiping' },
      {
        type: 'adb_logout',
        readCommand: 'uiautomator dump /sdcard/wassel-wipe.xml',
        expectedElement: 'Log out',
        blindTap: false,
      },
      { type: 'adb', command: 'pm clear com.whatsapp.w4b' },
      {
        type: 'reinstall',
        provider: 'duoplus',
        appIdSetting: 'whatsapp_business_app_id',
        appVersionIdSetting: 'whatsapp_business_app_version_id',
      },
      { type: 'reset_proxy_login', provider: 'dataimpulse', subuser_id: phone.proxy_subuser_id ?? null, passwordStorage: 'vault-only' },
      { type: 'state', from: 'wiping', to: finalState, clearCompany: true, clearLineOrder: true },
    ],
  };
}

export async function movePhoneForWipe(db, phone, target) {
  const plan = planWipe(phone);
  if (!['wiping', plan.statePath[2]].includes(target)) throw new Error('Wipe target must be wiping or the planned final state');
  const from = target === 'wiping' ? 'in_use' : 'wiping';
  const result = await db.query('SELECT * FROM control_private.wa_phone_move($1, $2, $3)', [phone.id, from, target]);
  return result.rows[0];
}
