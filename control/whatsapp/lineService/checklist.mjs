export const ORDER_STATES = [
  'ordered', 'phone_ready', 'number_sent', 'waiting_for_code', 'code_checking',
  'pin_needed', 'registered', 'linking', 'checking_number', 'live', 'wrong_code',
  'code_expired', 'number_banned', 'needs_help', 'cancelled',
];

const steps = [
  ['reserve_phone', 'Reserve a ready cloud phone', 'phone_ready', true],
  ['power_on', 'Power on the phone and confirm it is ready', 'phone_ready', true],
  ['enter_number', 'Enter the customer number in WhatsApp Business', 'number_sent', true],
  ['wait_for_code', 'Wait for the SMS code from the client', 'waiting_for_code', true],
  ['type_code', 'Type the code and confirm registration', 'registered', true],
  ['type_pin', 'Type the two-step PIN if WhatsApp asks for it', 'registered', false],
  ['set_profile', 'Set the company business name and profile picture', 'registered', true],
  ['open_linked_devices', 'Open Linked devices and start pairing', 'linking', true],
  ['type_gateway_pairing_code', 'Type the gateway pairing code', 'checking_number', true],
  ['confirm_number', 'Confirm the gateway reports the customer number', 'live', true],
  ['report_pin_needed', 'Report that WhatsApp needs the two-step PIN', 'pin_needed', false, 'outcome'],
  ['report_wrong_code', 'Report that WhatsApp refused the code', 'wrong_code', false, 'outcome'],
  ['report_code_expired', 'Report that the code expired', 'code_expired', false, 'outcome'],
  ['report_number_banned', 'Report that WhatsApp banned the number', 'number_banned', false, 'outcome'],
  ['report_needs_help', 'Ask another Wassel operator for help', 'needs_help', false, 'outcome'],
  ['retry_code', 'Ask the client for a new code and wait for it', 'waiting_for_code', false, 'outcome'],
];

export function assistedChecklist() {
  return steps.map(([name, title, targetState, required, kind = 'step']) => ({ name, title, targetState, required, kind, status: 'pending' }));
}

export function targetStateForStep(name) {
  const step = steps.find(([stepName]) => stepName === name);
  if (!step) throw new Error('Unknown assisted checklist step');
  return step[2];
}
