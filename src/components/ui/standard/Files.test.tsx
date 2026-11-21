import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileAdder } from './FileAdder';
import { FileList } from './FileList';
import { fileKind, fileSize, progressPercent, type StandardFile } from './files';
import { FilesChecklist, type ChecklistItem } from './FilesChecklist';
import { FilePreview } from './FilePreview';
import { UndoProvider } from './UndoProvider';

const language = vi.hoisted(() => ({ value: 'ar' }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: language.value }),
}));
vi.mock('./PdfView', () => ({
  default: ({ url }: { url: string }) => <div data-pdf-viewer={url} />,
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

type Node = ReactTestRenderer['root'];
const textOf = (node: Node | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(''));
const buttonNamed = (label: string) => renderer!.root.findAll((node) => node.type === 'button' && textOf(node).includes(label))[0]!;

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
    const html = renderToStaticMarkup(<FilesChecklist title="أوراق الحجز" items={papers} onAdd={() => undefined} onRetry={() => undefined} />);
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
    act(() => { renderer = create(<FilesChecklist title="أوراق الحجز" items={papers} onAdd={onAdd} onRetry={() => undefined} />); });
    const input = renderer!.root.findByProps({ 'aria-label': 'إضافة نموذج الحجز موقّع' });
    const picked = fileOf('form.pdf', 'application/pdf');
    const target = { files: [picked], value: 'C:\\fakepath\\form.pdf' };
    act(() => input.props.onChange({ target }));
    expect(onAdd).toHaveBeenCalledWith('form', [picked]);
    expect(target.value).toBe('');
  });

  it('shows progress while a paper uploads and says when everything is in', () => {
    const uploading = renderToStaticMarkup(<FilesChecklist title="أوراق" items={[{ ...papers[2]!, progress: 0.4 }]} onAdd={() => undefined} onRetry={() => undefined} />);
    expect(uploading).toContain('role="progressbar"');
    expect(uploading).toContain('aria-valuenow="40"');
    expect(uploading).not.toContain('type="file"');
    const complete = renderToStaticMarkup(<FilesChecklist title="أوراق" items={[papers[0]!]} onAdd={() => undefined} onRetry={() => undefined} />);
    expect(complete).toContain('اكتملت الأوراق');
  });

  it('shows the files of a paper in its row with the count, progress, retry and preview', async () => {
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('document', { activeElement: null, body: { style: {} }, addEventListener:vi.fn(),removeEventListener:vi.fn() });
    const onRetry = vi.fn();
    const items: ChecklistItem[] = [{
      key: 'bank',
      label: 'كشف حساب 3 أشهر',
      state: 'uploaded',
      multiple: true,
      files: [
        { id: 'p1', name: 'صفحة 1.jpg', type: 'image/jpeg', status: 'done', url: 'blob:p1' },
        { id: 'p2', name: 'صفحة 2.jpg', type: 'image/jpeg', status: 'uploading', progress: 0.5 },
        { id: 'p3', name: 'صفحة 3.jpg', type: 'image/jpeg', status: 'failed' },
      ],
    }];
    await act(async () => { renderer = create(<FilesChecklist title="أوراق" items={items} onAdd={() => undefined} onRetry={onRetry} />); });
    const text = () => JSON.stringify(renderer!.toJSON());
    expect(text()).toContain('3 ملفات');
    expect(renderer!.root.findByProps({ role: 'progressbar', 'aria-valuenow': 50 })).toBeTruthy();
    expect(text()).toContain('لم يُرفع. الملف ما زال هنا.');
    const add = renderer!.root.findByProps({ 'aria-label': 'إضافة كشف حساب 3 أشهر' });
    expect(add.props.multiple).toBe(true);
    act(() => renderer!.root.findByProps({ 'data-tone': 'secondary' }).props.onClick({ preventDefault() {} }));
    expect(onRetry).toHaveBeenCalledWith('bank', 'p3');
    expect(renderer!.root.findAllByProps({ 'aria-label': 'عرض صفحة 3.jpg' })).toHaveLength(0);
    await act(async () => renderer!.root.findByProps({ 'aria-label': 'عرض صفحة 1.jpg' }).props.onClick());
    expect(renderer!.root.findByProps({ role: 'dialog' })).toBeTruthy();
    expect(renderer!.root.findByType('img').props.src).toBe('blob:p1');
  });

  it('removes a wrong page from a paper that takes several files, with undo', async () => {
    const onRemove = vi.fn();
    const onRestore = vi.fn();
    const pages: StandardFile[] = [
      { id: 'p1', name: 'صفحة 1.jpg', type: 'image/jpeg', status: 'done', url: 'blob:p1' },
      { id: 'p2', name: 'صفحة 2.jpg', type: 'image/jpeg', status: 'done', url: 'blob:p2' },
    ];
    const items: ChecklistItem[] = [
      { key: 'bank', label: 'كشف حساب 3 أشهر', state: 'uploaded', multiple: true, files: pages },
      { key: 'id', label: 'صورة الهوية', state: 'uploaded', files: [{ id: 'i1', name: 'الهوية.jpg', status: 'done', url: 'blob:i1' }] },
    ];
    await act(async () => {
      renderer = create(withUndo(<FilesChecklist title="أوراق" items={items} onAdd={() => undefined} onRetry={() => undefined} onRemove={onRemove} onRestore={onRestore} />));
    });
    // A paper that takes one file is replaced instead, so it has no remove button.
    expect(renderer!.root.findAllByProps({ 'aria-label': 'إزالة الهوية.jpg' })).toHaveLength(0);
    await act(async () => { renderer!.root.findByProps({ 'aria-label': 'إزالة صفحة 2.jpg' }).props.onClick({ preventDefault() {} }); });
    expect(onRemove).toHaveBeenCalledWith('bank', 'p2');
    expect(JSON.stringify(renderer!.toJSON())).toContain('أزلنا صفحة 2.jpg');
    await act(async () => { buttonNamed('تراجع').props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    expect(onRestore).toHaveBeenCalledWith('bank', pages[1]);
  });

  it('puts a paper\'s files on their own line after its header and add button', () => {
    const html = renderToStaticMarkup(<FilesChecklist title="أوراق" items={[{ ...papers[2]!, multiple: true, files: [{ id: 'f', name: 'صفحة.jpg', status: 'failed' }] }]} onAdd={() => undefined} onRetry={() => undefined} />);
    const add = html.indexOf('standard-files-checklist__add');
    const list = html.indexOf('standard-files-checklist__files');
    expect(add).toBeGreaterThan(-1);
    expect(list).toBeGreaterThan(add);
    expect(html.slice(html.indexOf('standard-files-checklist__text'), list)).not.toContain('standard-file-row');
  });

  it('follows English', () => {
    language.value = 'en';
    const html = renderToStaticMarkup(<FilesChecklist title="Booking papers" items={papers} onAdd={() => undefined} onRetry={() => undefined} />);
    expect(html).toContain('2 of 4 missing');
    expect(html).toContain('dir="ltr"');
  });
});

describe('FileAdder', () => {
  it('offers three large choices on a phone with real labelled inputs', () => {
    screen(true);
    const html = renderToStaticMarkup(<FileAdder onAdd={() => undefined} onRetry={() => undefined} />);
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

const withUndo = (children: ReactElement) => <UndoProvider>{children}</UndoProvider>;

describe('FileList', () => {
  const files: StandardFile[] = [
    { id: '1', name: 'عرض سعر B-204.pdf', type: 'application/pdf', size: 420 * 1024, url: 'blob:quote', status: 'done' },
    { id: '2', name: 'مخطط B-204.png', type: 'image/png', status: 'uploading', progress: 0.25 },
    { id: '3', name: 'إيصال العربون.jpg', type: 'image/jpeg', status: 'failed' },
  ];

  it('shows progress per file and keeps a failed file with retry', () => {
    const html = renderToStaticMarkup(withUndo(<FileList files={files} onRetry={() => undefined} />));
    expect(html).toContain('aria-valuenow="25"');
    expect(html).toContain('جارٍ الرفع');
    expect(html).toContain('إيصال العربون.jpg');
    expect(html).toContain('لم يُرفع. الملف ما زال هنا.');
    expect(html).not.toContain('انقطع');
    expect(html).toContain('إعادة المحاولة');
    expect(html).toContain('<bdi>PDF</bdi> · <bdi>420 كيلوبايت</bdi>');
  });

  it('retries the failed file through the caller', () => {
    const onRetry = vi.fn();
    act(() => { renderer = create(withUndo(<FileList files={files} onRetry={onRetry} />)); });
    const retry = renderer!.root.findByProps({ 'data-tone': 'secondary' });
    act(() => retry.props.onClick({ preventDefault() {} }));
    expect(onRetry).toHaveBeenCalledWith('3');
  });

  it('opens a finished file in a preview over the page with download', async () => {
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('document', { activeElement: null, body: { style: {} }, addEventListener:vi.fn(),removeEventListener:vi.fn() });
    act(() => { renderer = create(withUndo(<FileList files={files} onRetry={() => undefined} />)); });
    const open = renderer!.root.findByProps({ 'aria-label': 'عرض عرض سعر B-204.pdf' });
    expect(open.type).toBe('button');
    await act(async () => { open.props.onClick(); });
    await act(async () => { await Promise.resolve(); });
    expect(renderer!.root.findByProps({ role: 'dialog' }).props['aria-modal']).toBe('true');
    expect(renderer!.root.findByProps({ 'data-pdf-viewer': 'blob:quote' })).toBeTruthy();
    expect(renderer!.root.findAllByType('iframe')).toHaveLength(0);
    expect(JSON.stringify(renderer!.toJSON())).toContain('تنزيل');
    expect(renderer!.root.findAllByProps({ 'aria-label': 'عرض مخطط B-204.png' })).toHaveLength(0);
  });

  it('does not offer to open a finished file that has no link and no way to make one', () => {
    const html = renderToStaticMarkup(withUndo(<FileList files={[{ id: 'x', name: 'عقد.docx', status: 'done' }]} onRetry={() => undefined} />));
    expect(html).not.toContain('aria-label="عرض عقد.docx"');
    const resolvable = renderToStaticMarkup(withUndo(
      <FileList files={[{ id: 'x', name: 'عقد.docx', status: 'done' }]} onRetry={() => undefined} resolveUrl={async () => 'https://signed'} />,
    ));
    expect(resolvable).toContain('aria-label="عرض عقد.docx"');
  });

  it('removes a file through the app undo bar and brings it back on undo', async () => {
    const onRemove = vi.fn();
    const onRestore = vi.fn();
    await act(async () => {
      renderer = create(withUndo(<FileList files={files} onRetry={() => undefined} onRemove={onRemove} onRestore={onRestore} />));
    });
    await act(async () => { renderer!.root.findByProps({ 'aria-label': 'إزالة عرض سعر B-204.pdf' }).props.onClick({ preventDefault() {} }); });
    expect(onRemove).toHaveBeenCalledWith('1');
    expect(JSON.stringify(renderer!.toJSON())).toContain('أزلنا عرض سعر B-204.pdf');
    const undo = buttonNamed('تراجع');
    await act(async () => { undo.props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    expect(onRestore).toHaveBeenCalledWith(files[0]);
  });
});

describe('FilePreview', () => {
  beforeEach(() => {
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('document', { activeElement: null, body: { style: {} }, addEventListener:vi.fn(),removeEventListener:vi.fn() });
  });

  const contract: StandardFile = { id: 'c', name: 'عقد الحجز.pdf', type: 'application/pdf', status: 'done' };

  it('asks for a link when it opens, shows shapes meanwhile and downloads through the caller', async () => {
    vi.useFakeTimers();
    let give!: (url: string) => void;
    const resolveUrl = vi.fn(() => new Promise<string>((resolve) => { give = resolve; }));
    const download = vi.fn(async () => undefined);
    await act(async () => { renderer = create(<FilePreview file={contract} onClose={() => undefined} resolveUrl={resolveUrl} download={download} />); });
    expect(resolveUrl).toHaveBeenCalledWith(contract);
    act(() => { vi.advanceTimersByTime(300); });
    expect(renderer!.root.findByProps({ 'aria-busy': 'true' })).toBeTruthy();
    await act(async () => { give('https://signed/view'); });
    await act(async () => { await Promise.resolve(); });
    expect(renderer!.root.findByProps({ 'data-pdf-viewer': 'https://signed/view' })).toBeTruthy();
    const save = renderer!.root.findByProps({ 'data-tone': 'main' });
    await act(async () => { save.props.onClick({ preventDefault() {} }); });
    expect(download).toHaveBeenCalledWith(contract);
    vi.useRealTimers();
  });

  it('shows the failed state in the overlay and tries again', async () => {
    const resolveUrl = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('https://signed/again');
    await act(async () => { renderer = create(<FilePreview file={contract} onClose={() => undefined} resolveUrl={resolveUrl} />); });
    await act(async () => { await Promise.resolve(); });
    expect(JSON.stringify(renderer!.toJSON())).toContain('تعذّر فتح الملف');
    const retry = buttonNamed('إعادة المحاولة');
    await act(async () => { retry.props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(resolveUrl).toHaveBeenCalledTimes(2);
    expect(renderer!.root.findByProps({ 'data-pdf-viewer': 'https://signed/again' })).toBeTruthy();
  });

  it('says what to do when a file has no link', () => {
    act(() => { renderer = create(<FilePreview file={contract} onClose={() => undefined} />); });
    expect(JSON.stringify(renderer!.toJSON())).toContain('أعد المحاولة بعد قليل أو اطلبه من صاحبه');
    expect(renderer!.root.findAllByProps({ 'data-tone': 'main' })).toHaveLength(0);
  });
});
