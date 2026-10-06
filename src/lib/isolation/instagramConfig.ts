// Deployment-compatible configuration. audit-isolation checks exact JSON parity.
export const instagramBinding = {
  "application": "alkhoyool-os",
  "provider": "bundle.social",
  "organizationId": "d9b58d2d-22c9-46bd-8899-67b3e32a3f64",
  "teamId": "e8773247-17ee-425b-a131-50fb4e6cbfe2",
  "teamName": "Alkhoyool",
  "subscription": "existing-owner-organization",
  "credentialEnvironmentVariable": "BUNDLE_SOCIAL_API_KEY",
  "teamEnvironmentVariable": "BUNDLE_SOCIAL_TEAM_ID",
  "platforms": [
    "instagram"
  ],
  "accounts": {
    "instagram": {
      "bundleAccountId": "a464979c-70b6-4948-9bb2-99a855a1d73c",
      "externalId": "17841404329715151",
      "handle": "alkhoyool_ar"
    }
  },
  "deferredPlatforms": [
    "tiktok",
    "snapchat"
  ],
  "supabaseProjectRef": "bcarvwvdwybriatohjoz",
  "vercelProjectId": "prj_3JCxT3zGMQ1nKh955sobce5A2HAx",
  "automaticPublishingEnabled": false,
  "pending": [
    "Explicit owner authorization for separate Instagram activation",
    "Verify image rendition service, recheck provider binding, then enable the reviewed runtime flag and cron for activation"
  ]
};
export const instagramCapability = {
  "apiPaths": [
    "/api/instagram",
    "/api/cron/instagram"
  ],
  "wrappedEntryPoints": [
    "api/instagram.ts",
    "api/cron/instagram.ts"
  ],
  "crons": [],
  "activationCron": {
    "path": "/api/cron/instagram",
    "schedule": "*/5 * * * *"
  },
  "enableEnvironmentVariable": "ALKHOYOOL_INSTAGRAM_ENABLED"
};
