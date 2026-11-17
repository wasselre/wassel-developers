import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { LevelEmpty, levelEmptyKind } from './LocationCascadeField';

describe('location picker empty level', () => {
  it('tells an empty company apart from an empty search', () => {
    expect(levelEmptyKind({ pending: false, totalRows: 0, underParent: 0, query: '' })).toBe('no-data');
    expect(levelEmptyKind({ pending: false, totalRows: 0, underParent: 0, query: 'رياض' })).toBe('no-data');
    expect(levelEmptyKind({ pending: true, totalRows: 0, underParent: 0, query: '' })).toBe('loading');
    expect(levelEmptyKind({ pending: false, totalRows: 40, underParent: 0, query: '' })).toBe('no-children');
    expect(levelEmptyKind({ pending: false, totalRows: 40, underParent: 12, query: 'zz' })).toBe('no-match');
    expect(levelEmptyKind({ pending: false, totalRows: 0, underParent: 0, query: '', canView: false })).toBe('no-access');
    expect(levelEmptyKind({ pending: false, totalRows: 0, underParent: 0, query: '', canView: undefined })).toBe('no-data');
  });

  it('names the missing permission and who gives it', () => {
    const html = renderToStaticMarkup(
      <LevelEmpty kind="no-access" isAr levelLabel="الدولة" levelPlural="دول" parentText="" manageHref={null} inRouter={false} />,
    );
    expect(html).toContain('لا تملك صلاحية «عرض المدن والأحياء»');
    expect(html).toContain('إعدادات الأدوار');
    expect(html).not.toContain('لا توجد بيانات جغرافية بعد');
  });

  it('says there is no geography yet and points managers to the page that adds it', () => {
    const managers = renderToStaticMarkup(
      <MemoryRouter>
        <LevelEmpty kind="no-data" isAr levelLabel="الدولة" levelPlural="دول" parentText="" manageHref="/model/countries" inRouter />
      </MemoryRouter>,
    );
    expect(managers).toContain('لا توجد بيانات جغرافية بعد');
    expect(managers).toContain('href="/model/countries"');
    expect(managers).not.toContain('لا توجد نتائج');

    const agents = renderToStaticMarkup(
      <LevelEmpty kind="no-data" isAr levelLabel="الدولة" levelPlural="دول" parentText="" manageHref={null} inRouter={false} />,
    );
    expect(agents).toContain('لا توجد بيانات جغرافية بعد');
    expect(agents).toContain('يضيفها من يملك صلاحية «المدن والأحياء والمناطق وعناصر الخريطة»');
    expect(agents).not.toContain('href=');
  });

  it('names the parent when a level has rows elsewhere but none under the choice', () => {
    const html = renderToStaticMarkup(
      <LevelEmpty kind="no-children" isAr levelLabel="الحي" levelPlural="أحياء" parentText="الرياض" manageHref={null} inRouter={false} />,
    );
    expect(html).toContain('لا توجد أحياء مسجلة في الرياض بعد');
  });

  it('keeps «no results» for a search that matches nothing', () => {
    const html = renderToStaticMarkup(
      <LevelEmpty kind="no-match" isAr levelLabel="المدينة" levelPlural="مدن" parentText="" manageHref="/model/cities" inRouter={false} />,
    );
    expect(html).toContain('لا توجد نتائج');
    expect(html).not.toContain('href=');
  });
});
