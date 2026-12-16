/**
 * Screen checks that run in groups of pages, and which pages each group checks (coordinator, 14 Dec 2026: "Make the
 * screen map pick property.mjs page groups, so a property change runs only the parts it reaches").
 *
 * property.mjs opens one preview (src/dev/screens/property/preview.tsx), which shows the page its `screen` parameter
 * names. Each group lists its screens, and the page modules those screens show. Three readers:
 *   - property.mjs runs a screen's cases only in that screen's group (PROPERTY_GROUPS; unset: every group), so every
 *     case runs once across the groups;
 *   - scripts/ci/screens.mjs runs each width and language of each group as its own part on GitHub;
 *   - scripts/product/screen-map.mjs runs only the groups a change reaches: a changed file that only a group's pages
 *     import runs that group. Anything the preview imports outside the pages (the preview itself, the fixtures and what
 *     they import, the API and shared code), every file the check loads outside the preview, a database change and any
 *     other reason to run the check run every group, as before.
 * Moving a screen to another group is one edit here; property.mjs and the map follow it.
 */
export const CHECK_GROUPS = {
  'property.mjs': {
    variable: 'PROPERTY_GROUPS',
    preview: 'src/dev/screens/property/preview.tsx',
    groups: {
      work: {
        screens: ['portal', 'today', 'maintenance'],
        pages: ['src/pages/PropertyManagement/PortalPage.tsx', 'src/pages/PropertyManagement/pmPortalDesign.tsx',
          'src/pages/PropertyManagement/TodayPage.tsx', 'src/pages/PropertyManagement/MaintenancePage.tsx'],
      },
      money: {
        // ejar-send: the lease's «إرسال العقد إلى إيجار» step (src/dev/screens/property/ejarSendFixture.tsx).
        screens: ['imports', 'ejar', 'ejar-send', 'finance', 'papers', 'rent'],
        pages: ['src/pages/PropertyManagement/ImportPage.tsx', 'src/pages/PropertyManagement/pmImportDesign.tsx',
          'src/pages/PropertyManagement/EjarPage.tsx', 'src/pages/PropertyManagement/FinancePage.tsx',
          'src/pages/PropertyManagement/PapersPage.tsx', 'src/pages/PropertyManagement/papersDesign.tsx',
          'src/pages/PropertyManagement/RentPage.tsx'],
      },
      leasing: {
        // properties: the preview's default screen (the property list, a record, the forms and states).
        screens: ['leasing', 'lease', 'inspection', 'settings', 'agreements', 'people', 'properties'],
        pages: ['src/pages/PropertyManagement/LeasingPage.tsx', 'src/pages/PropertyManagement/LeaseRecord.tsx',
          'src/pages/PropertyManagement/InspectionPanel.tsx', 'src/pages/PropertyManagement/SettingsPage.tsx',
          'src/pages/PropertyManagement/AgreementsPage.tsx', 'src/pages/PropertyManagement/PeoplePage.tsx',
          'src/pages/PropertyManagement/PropertiesPage.tsx'],
      },
    },
  },
};

/** The group a check's screen belongs to (throws for a screen no group lists, so a new screen is placed on purpose). */
export function groupOfScreen(check, screen, registry = CHECK_GROUPS) {
  const found = Object.entries(registry[check].groups).find(([, group]) => group.screens.includes(screen));
  if (!found) throw new Error(`${screen} is in no group of ${check} (scripts/product/screen-groups.mjs)`);
  return found[0];
}
