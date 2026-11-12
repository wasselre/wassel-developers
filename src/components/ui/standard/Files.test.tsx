import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileAdder } from './FileAdder';
import { FileList } from './FileList';
import { fileKind, fileSize, progressPercent, type StandardFile } from './files';
import { FilesChecklist, type ChecklistItem } from './FilesChecklist';

const language = vi.hoisted(() => ({ value: 'ar' }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: language.value }),
}));
vi.mock('react-dom', async (original) => ({
  ...await original<typeof import('react-dom')>(),
  createPortal: (children: unknown) => children,
}));

let renderer: ReactTestRenderer | null = null;

function screen(narrow: boolean) {
  vi.stubGlobal('window', Object.assign(globalThis, {
    matchMedia: () => ({ matches: narrow, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  }));
}

beforeEach(() => {
  language.value = 'ar';
  screen(false);
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

const papers: ChecklistItem[] = [
  { key: 'id', label: 'صورة الهوية', state: 'accepted', note: 'قبلها عبدالله · 6 نوفمبر' },
  { key: 'salary', label: 'تعريف بالراتب', state: 'uploaded', note: 'بانتظار المراجعة' },
  { key: 'bank', label: 'كشف حساب 3 أشهر', state: 'missing', note: 'مطلوب لإكمال الحجز' },
  { key: 'form', label: 'نموذج الحجز موقّع', state: 'missing' },
];

const fileOf = (name: string, type: string) => ({ name, type }) as unknown as File;

describe('file helpers', () => {
  it('names kinds and sizes with Latin digits', () => {
    expect(fileKind({ name: 'a.PDF' })).toBe('pdf');
    expect(fileKind({ name: 'scan', type: 'image/heic' })).toBe('image');
    expect(fileKind({ name: 'contract.docx' })).toBe('other');
    expect(fileSize(420 * 1024)).toBe('420 كيلوبايت');
    expect(fileSize(1.1 * 1024 * 1024)).toBe('1.1 ميجابايت');
    expect(fileSize(2048, 'en')).toBe('2 KB');
    expect(progressPercent(0.456)).toBe(46);
    expect(progressPercent(4)).toBe(100);
  });
});

describe('FilesChecklist', () => {
  it('shows each paper with its state and the summary of what is missing', () => {
    const html = renderToStaticMarkup(<FilesChecklist title="أوراق الحجز" items={papers} onAdd={() => undefined} />);
    expect(html).toContain('ناقص 2 من 4');
    expect(html).toContain('مقبول');
    expect(html).toContain('تم الرفع');
    expect(html.match(/>ناقص</g)).toHaveLength(2);
    expect(html).toContain('aria-label="إضافة كشف حساب 3 أشهر"');
    expect(html).toContain('aria-label="استبدال تعريف بالراتب"');
    expect(html).not.toContain('aria-label="إضافة صورة الهوية"');
    expect(html.match(/type="file"/g)).toHaveLength(3);
  });

  it('gives each row its own add button that reports the paper and the chosen files', () => {
    const onAdd = vi.fn();
    act(() => { renderer = create(<FilesChecklist title="أوراق الحجز" items={papers} onAdd={onAdd} />); });
    const input = renderer!.root.findByProps({ 'aria-label': 'إضافة نموذج الحجز موقّع' });
    const picked = fileOf('form.pdf', 'application/pdf');
    const target = { files: [picked], value: 'C:\\fakepath\\form.pdf' };
    act(() => input.props.onChange({ target }));
    expect(onAdd).toHaveBeenCalledWith('form', [picked]);
    expect(target.value).toBe('');
  });

  it('shows progress while a paper uploads and says when everything is in', () => {
    const uploading = renderToStaticMarkup(<FilesChecklist title="أوراق" items={[{ ...papers[2]!, progress: 0.4 }]} onAdd={() => undefined} />);
    expect(uploading).toContain('role="progressbar"');
    expect(uploading).toContain('aria-valuenow="40"');
    expect(uploading).not.toContain('type="file"');
    const complete = renderToStaticMarkup(<FilesChecklist title="أوراق" items={[papers[0]!]} onAdd={() => undefined} />);
    expect(complete).toContain('اكتملت الأوراق');
  });

  it('follows English', () => {
    language.value = 'en';
    const html = renderToStaticMarkup(<FilesChecklist title="Booking papers" items={papers} onAdd={() => undefined} />);
    expect(html).toContain('2 of 4 missing');
    expect(html).toContain('dir="ltr"');
  });
});

describe('FileAdder', () => {
  it('offers three large choices on a phone with real labelled inputs', () => {
    screen(true);
    const html = renderToStaticMarkup(<FileAdder onAdd={() => undefined} />);
    expect(html).toContain('تصوير');
    expect(html).toContain('من الصور');
    expect(html).toContain('>ملف<');
    expect(html).toContain('capture="environment"');
    expect(html.match(/accept="image\/\*"/g)).toHaveLength(2);
    expect(html.match(/<label[^>]*><input type="file"/g)).toHaveLength(3);
    expect(html).not.toContain('اسحب الملفات');
  });

  it('offers drag and drop plus a button on a computer', () => {
    const onAdd = vi.fn();
    act(() => { renderer = create(<FileAdder onAdd={onAdd} />); });
    expect(JSON.stringify(renderer!.toJSON())).toContain('اسحب الملفات إلى هنا أو');
    expect(renderer!.root.findAllByProps({ type: 'file' })).toHaveLength(1);
    const zone = renderer!.root.findByProps({ className: 'standard-file-adder__drop' });
    const dropped = fileOf('plan.png', 'image/png');
    act(() => zone.props.onDragEnter({ preventDefault() {} }));
    expect(renderer!.root.findAllByProps({ 'data-dragging': true }).length).toBeGreaterThan(0);
    act(() => zone.props.onDrop({ preventDefault() {}, dataTransfer: { files: [dropped] } }));
    expect(onAdd).toHaveBeenCalledWith([dropped]);
  });

  it('writes the reason when adding is not possible', () => {
    const html = renderToStaticMarkup(<FileAdder onAdd={() => undefined} disabledReason="اختر العميل أولاً" />);
    expect(html).toContain('اختر العميل أولاً');
    expect(html).toContain('disabled=""');
  });
});

describe('FileList', () => {
  const files: StandardFile[] = [
    { id: '1', name: 'عرض سعر B-204.pdf', type: 'application/pdf', size: 420 * 1024, url: 'blob:quote', status: 'done' },
    { id: '2', name: 'مخطط B-204.png', type: 'image/png', status: 'uploading', progress: 0.25 },
    { id: '3', name: 'إيصال العربون.jpg', type: 'image/jpeg', status: 'failed' },
  ];

  it('shows progress per file and keeps a failed file with retry', () => {
    const html = renderToStaticMarkup(<FileList files={files} onRetry={() => undefined} />);
    expect(html).toContain('aria-valuenow="25"');
    expect(html).toContain('جارٍ الرفع');
    expect(html).toContain('إيصال العربون.jpg');
    expect(html).toContain('لم يُرفع');
    expect(html).toContain('إعادة المحاولة');
    expect(html).toContain('<bdi>PDF</bdi> · <bdi>420 كيلوبايت</bdi>');
  });

  it('retries the failed file through the caller', () => {
    const onRetry = vi.fn();
    act(() => { renderer = create(<FileList files={files} onRetry={onRetry} />); });
    const retry = renderer!.root.findByProps({ 'data-tone': 'secondary' });
    act(() => retry.props.onClick({ preventDefault() {} }));
    expect(onRetry).toHaveBeenCalledWith('3');
  });

  it('opens a finished file in a preview over the page with download', () => {
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('document', { activeElement: null, body: { style: {} } });
    act(() => { renderer = create(<FileList files={files} onRetry={() => undefined} />); });
    const open = renderer!.root.findByProps({ 'aria-label': 'عرض عرض سعر B-204.pdf' });
    expect(open.type).toBe('button');
    act(() => open.props.onClick());
    expect(renderer!.root.findByProps({ role: 'dialog' }).props['aria-modal']).toBe('true');
    expect(renderer!.root.findAllByType('iframe')).toHaveLength(1);
    expect(JSON.stringify(renderer!.toJSON())).toContain('تنزيل');
    expect(renderer!.root.findAllByProps({ 'aria-label': 'عرض مخطط B-204.png' })).toHaveLength(0);
  });
});
