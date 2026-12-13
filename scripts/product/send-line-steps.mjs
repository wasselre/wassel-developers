/*
 * Steps shared by the rendered checks of the windows that send something to a customer on WhatsApp
 * (src/pages/Chats/components/useSendLine.tsx), on the sample lines of src/dev/sendLinePreview.ts: which line each
 * sending leaves from. The preview writes down what it was asked to send (window.__sent); nothing leaves the page.
 */
const WORDS = {
  ar: { second: 'خط المبيعات 2 (تجريبي) · …0122', sales: 'المبيعات · …0110', hint: 'آخر رسالة من العميل وصلت على', choose: 'اختر خط واتساب قبل الإرسال', unknown: 'لا نعرف على أي خط', off: 'متوقف', window: '24 ساعة', officialOld: 'الرسمي (تجريبي) · …0144', officialNew: 'الرسمي (تجريبي) · …0155' },
  en: { second: 'Sales line 2 (sample) · …0122', sales: 'Sales · …0110', hint: 'The customer’s last message came in on', choose: 'Choose a WhatsApp line before sending', unknown: 'We do not know which line', off: 'is off', window: '24 hours', officialOld: 'Official (sample) · …0144', officialNew: 'Official (sample) · …0155' },
};
/** What a person has to see for each kind of customer, and the line they then choose (null: no question). */
const CASES = {
  one: { question: null, sentFrom: 'app_second' },
  two: { question: 'choose', order: ['second', 'sales'], hint: true, pick: 'sales', sentFrom: 'app_sales' },
  unknown: { question: 'unknown', order: ['sales', 'second'], pick: 'second', sentFrom: 'app_second' },
  off: { question: 'off', order: ['sales', 'second'], pick: 'second', sentFrom: 'app_second' },
  left: { question: 'off', order: ['sales'], pick: 'sales', sentFrom: 'app_sales' },
  official: { question: 'choose', order: ['officialNew', 'sales', 'officialOld'], hint: true, blockedPick: 'officialOld', pick: 'officialNew', sentFrom: 'app_official_2' },
};
export const SEND_LINE_CASES = Object.keys(CASES);

// The end of a number is isolated (U+2066 … U+2069); a person does not see those marks.
const plain = (text) => text.replace(/[⁦-⁩]/g, '').replace(/\s+/g, ' ').trim();
const sent = (page) => page.evaluate(() => window.__sent.map((m) => m.deviceId));

/**
 * One window, from opened to sent: `send` is its send button, `scope` the window. Says what it proved. `press` twice in
 * one moment sends once; `fail`: the first send is refused and the second, after `again` opens the window anew, finds
 * the chosen line still chosen. `inView`: the window has a footer, which stays in sight.
 */
export async function checkSendLine(page, { label, lang, kind, scope, send, again, width, inView = true }) {
  const words = WORDS[lang];
  const want = CASES[kind];
  const fail = (message) => { throw new Error(`${label}-${kind}: ${message}`); };
  const question = scope.locator('[data-send-line]');
  if (!want.question) {
    if (await question.count()) fail('a customer with one line is asked which line');
  } else {
    await question.getByRole('radio').first().waitFor({ state: 'visible' });
    const names = (await question.getByRole('radio').allTextContents()).map(plain);
    const expected = want.order.map((key) => words[key]);
    if (names.join(' | ') !== expected.join(' | ')) fail(`the lines are ${names.join(' | ')}, expected ${expected.join(' | ')}`);
    if (await question.locator('[aria-checked="true"]').count()) fail('a line is chosen before the person chose');
    const text = plain(await question.innerText());
    if (!text.includes(words[want.question])) fail(`the reason is missing: «${text}»`);
    if (text.includes(words.hint) !== !!want.hint) fail(`the hint about the customer's last message is ${want.hint ? 'missing' : 'shown without one'}: «${text}»`);
    if (want.hint && !text.includes(`${words.hint} ${expected[0]}`)) fail(`the hint does not name the first line: «${text}»`);
    if (await send.isEnabled()) fail('it can be sent before a line is chosen');
    const bad = await question.evaluate((element, min) => {
      const box = element.getBoundingClientRect();
      return [...element.querySelectorAll('button, p, span')].flatMap((e) => {
        const r = e.getBoundingClientRect();
        const out = r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.right > window.innerWidth + 0.5 || r.left < -0.5 || e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0;
        return out || (e.tagName === 'BUTTON' && r.height < min) ? [`${e.textContent.trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`] : [];
      });
    }, width < 768 ? 44 : 40);
    if (bad.length) fail(`cut or too small: ${bad.slice(0, 4).join(' | ')}`);
    if (want.blockedPick) {
      await question.getByRole('radio').nth(want.order.indexOf(want.blockedPick)).click();
      if (!plain(await question.innerText()).includes(words.window)) fail('an official line after 24 hours does not say why');
      if (await send.isEnabled()) fail('a free message can be sent on an official line after 24 hours');
    }
    await question.getByRole('radio').nth(want.order.indexOf(want.pick)).click();
  }
  if (inView) {
    // Send is seen without scrolling, whatever the window asks: from the top, and whole inside the window and the screen.
    const seen = await send.evaluate((button) => {
      for (let e = button.parentElement; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY !== 'visible') e.scrollTop = 0;
      const r = button.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth && !!at && (at === button || button.contains(at));
    });
    if (!seen) fail('the Send button is out of sight');
  }
  if ((await sent(page)).length) fail('something was sent before Send was pressed');
  await page.waitForFunction((button) => !button.disabled, await send.elementHandle());
  // Two presses in one moment.
  await send.evaluate((button) => { button.click(); button.click(); });
  if (again) {
    const { scope: next, send: nextSend } = await again();
    if ((await sent(page)).length) fail('the refused send was written down as sent');
    const kept = next.locator('[data-send-line] [aria-checked="true"]');
    await kept.waitFor({ state: 'visible' });
    if (plain(await kept.textContent()) !== words[want.pick]) fail('after a failed send the chosen line is gone');
    await nextSend.click();
  }
  await page.waitForFunction(() => window.__sent.length > 0);
  await page.waitForTimeout(400);
  const lines = await sent(page);
  if (lines.join() !== want.sentFrom) fail(`sent from ${lines.join(', ')}, expected ${want.sentFrom} once`);
  return kind;
}
