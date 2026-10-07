import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { SEED_MODELS } from '@/data/seedModels';
import { SEED_PROFILES, SEED_ROLES } from '@/data/seedUsers';
import UsersPage from '@/pages/Settings/UsersPage';
import '@/index.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Team invitation preview is development-only.');
const stamp = new Date().toISOString();
useAppStore.setState({ language: 'ar', models: SEED_MODELS, profiles: SEED_PROFILES, roles: SEED_ROLES,
  users: [{ id: '00000000-0000-4000-8000-000000000001', name_ar: 'شخص تجريبي', name_en: 'Preview Person',
    email: 'person@example.invalid', profile_id: SEED_PROFILES[0]!.id, role_assignments: [],
    is_active: true, created_at: stamp, updated_at: stamp }], currentUserId: null });
const invitationServices = {
  isAuthAvailable: () => true,
  confirmInvitationPerson: async () => null,
  inviteUser: async () => ({ error: null, invitationUrl: 'https://example.invalid/one-use-invitation-preview' }),
};
function Preview() {
  const { language, setLanguage } = useAppStore();
  return <MemoryRouter><div dir={language === 'ar' ? 'rtl' : 'ltr'} className="min-h-screen bg-cream p-5 md:p-10">
    <div className="mb-6 flex items-center justify-between"><span className="text-sm text-charcoal/50">{language === 'ar' ? 'معاينة الدعوات · بيانات تجريبية' : 'Invitation preview · synthetic data'}</span>
      <button onClick={() => { const next = language === 'ar' ? 'en' : 'ar'; setLanguage(next); void i18n.changeLanguage(next); }}>{language === 'ar' ? 'English' : 'العربية'}</button></div>
    <UsersPage invitationServices={invitationServices} />
  </div></MemoryRouter>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
