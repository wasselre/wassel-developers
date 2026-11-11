// Point-in-time recovery is off until the owner prices it and confirms Supabase's PITR
// requirements. The database also refuses requests until the company's backups.pitr_offered
// setting is on; this switch hides the page and its Settings entry for everyone.

export const backupsAddonCapability = { enabled: false } as const;
