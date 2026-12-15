import { describe, expect, it } from 'vitest';
import { WHATSAPP_SECTIONS, whatsappPathForSettings } from './sections';
import { automationsViewOf } from './AutomationsSection';
import { WHATSAPP_PAGE_GRANTS } from '@/lib/whatsapp/pageGrants';

describe('the WhatsApp workspace sections', () => {
  it('names a page grant for every section', () => {
    for (const section of WHATSAPP_SECTIONS) expect(WHATSAPP_PAGE_GRANTS[section.page], section.id).toBeDefined();
  });

  it('opens each old Settings → WhatsApp address in its section, other query values kept', () => {
    expect(whatsappPathForSettings('')).toBe('/whatsapp-workspace');
    expect(whatsappPathForSettings('?tab=lines&section=alerts')).toBe('/whatsapp-workspace/lines?section=alerts');
    expect(whatsappPathForSettings('?tab=lines&view=official')).toBe('/whatsapp-workspace/lines?view=official');
    expect(whatsappPathForSettings('?tab=numbers')).toBe('/whatsapp-workspace/lines?section=numbers');
    expect(whatsappPathForSettings('?tab=official')).toBe('/whatsapp-workspace/lines?section=official');
    expect(whatsappPathForSettings('?tab=messages&section=templates')).toBe('/whatsapp-workspace/templates');
    expect(whatsappPathForSettings('?tab=templates')).toBe('/whatsapp-workspace/templates');
    expect(whatsappPathForSettings('?tab=messages&section=tags')).toBe('/whatsapp-workspace/settings');
    expect(whatsappPathForSettings('?tab=tags')).toBe('/whatsapp-workspace/settings');
    expect(whatsappPathForSettings('?tab=broadcasts&template=launch&lang=ar')).toBe('/whatsapp-workspace/campaigns?template=launch&lang=ar');
    expect(whatsappPathForSettings('?tab=flows')).toBe('/whatsapp-workspace/automations?view=flows');
    expect(whatsappPathForSettings('?tab=ai')).toBe('/whatsapp-workspace/automations?view=assistant');
  });

  it('opens the asked automations page only when this person has it', () => {
    expect(automationsViewOf(new URLSearchParams('view=assistant'), ['flows', 'assistant'])).toBe('assistant');
    expect(automationsViewOf(new URLSearchParams('view=assistant'), ['flows'])).toBe('flows');
    expect(automationsViewOf(new URLSearchParams(''), ['assistant'])).toBe('assistant');
    expect(automationsViewOf(new URLSearchParams(''), [])).toBeNull();
  });
});
