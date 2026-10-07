// DOM only: never reads cookies, React internals, storage or undocumented APIs.
// This function is serialized into a Browserbase page by Playwright.
export function readHistoryDom(root) {
  const viewport = root.firstElementChild;
  const blocks = Array.from(root.querySelectorAll('[data-chat-message="block"]'));
  return {
    scroll: { top: viewport.scrollTop, height: viewport.scrollHeight, client: viewport.clientHeight },
    loading: Boolean(root.querySelector('[role="progressbar"], [aria-busy="true"]')),
    blocks: blocks.map((block, ordinal) => {
      const wrapper = block.closest('[data-title]') || block.parentElement;
      const classes = wrapper?.className || '';
      const sourceId = block.getAttribute('data-mid');
      return {
        sourceId, ordinal, direction: classes.includes('_typeIn_') ? 'in' : classes.includes('_typeOut_') ? 'out' : 'unknown',
        bot: classes.includes('_botMessage_'), authorLabel: wrapper?.querySelector('[data-chat-message="avatar"] img[alt]')?.getAttribute('alt') || null,
        timestampRaw: wrapper?.getAttribute('data-title') || null,
        text: block.innerText || block.textContent || '', html: block.outerHTML,
        kind: !sourceId ? 'unidentified' : 'message',
        links: Array.from(block.querySelectorAll('a[href]')).map(e => ({ href: e.href, text: e.textContent })),
        controls: Array.from(block.querySelectorAll('button,[role="button"]')).map(e => e.textContent),
        media: Array.from(block.querySelectorAll('img,video,audio,source')).map(e => ({
          tag: e.tagName.toLowerCase(), url: e.currentSrc || e.src || null,
          mime: e.getAttribute('type'), alt: e.getAttribute('alt'), poster: e.getAttribute('poster'),
        })),
      };
    }),
  };
}

export function readConversationLinks({ accountId }) {
  const pattern = new RegExp(`^/fb${accountId}/chat/(\\d+)$`);
  return Array.from(document.querySelectorAll('a[href]')).flatMap(e => {
    const url = new URL(e.href, location.href);
    const match = url.origin === 'https://app.manychat.com' && url.pathname.match(pattern);
    return match ? [{ id: match[1], preview: e.innerText, href: url.href }] : [];
  });
}
