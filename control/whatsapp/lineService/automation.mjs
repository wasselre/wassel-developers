function decode(value) {
  return value.replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
}

function nodes(xml) {
  if (typeof xml !== 'string') return [];
  return [...xml.matchAll(/<node\b([^>]*)>/g)].map(match => {
    const attributes = {};
    for (const attribute of match[1].matchAll(/([:\w-]+)="([^"]*)"/g)) attributes[attribute[1]] = decode(attribute[2]);
    return attributes;
  });
}

export function expectedNode(xml, expected) {
  const match = typeof expected === 'string' ? { text: expected } : expected;
  return nodes(xml).find(node =>
    (match.text === undefined || node.text === match.text)
    && (match.resourceId === undefined || node['resource-id'] === match.resourceId)
    && (match.contentDesc === undefined || node['content-desc'] === match.contentDesc)
    && (match.className === undefined || node.class === match.className)
  ) ?? null;
}

export function planScreenTap(xml, expected) {
  const node = expectedNode(xml, expected);
  if (!node) return { status: 'needs_help', reason: 'unexpected_screen', tapped: false };
  const bounds = /^\[(\d+),(\d+)]\[(\d+),(\d+)]$/.exec(node.bounds ?? '');
  if (!bounds) return { status: 'needs_help', reason: 'missing_bounds', tapped: false };
  const x = Math.floor((Number(bounds[1]) + Number(bounds[3])) / 2);
  const y = Math.floor((Number(bounds[2]) + Number(bounds[4])) / 2);
  if (node.clickable === 'false') return { status: 'needs_help', reason: 'element_not_clickable', tapped: false };
  return { status: 'ready', command: `input tap ${x} ${y}`, tapped: false };
}

export async function runScreenTap({ duoplus, phoneId, expected, settings = {}, apply = false }) {
  if (settings.automation_enabled !== true) return { status: 'disabled', tapped: false };
  if (apply !== true) return { status: 'dry_run', tapped: false };
  const dump = await duoplus.command({
    image_id: phoneId,
    command: 'uiautomator dump /sdcard/wassel-screen.xml && cat /sdcard/wassel-screen.xml',
  }, { apply: true });
  if (dump?.success !== true || typeof dump.content !== 'string') return { status: 'needs_help', reason: 'screen_unreadable', tapped: false };
  const plan = planScreenTap(dump.content, expected);
  if (plan.status !== 'ready') return plan;
  const tap = await duoplus.command({ image_id: phoneId, command: plan.command }, { apply: true });
  if (tap?.success !== true) return { status: 'needs_help', reason: 'tap_failed', tapped: false };
  return { status: 'done', tapped: true };
}
