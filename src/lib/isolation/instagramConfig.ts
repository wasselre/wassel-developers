// Deployment-compatible configuration. audit-isolation checks exact JSON parity.
export const instagramBinding = {
  "application": "wassel-developers",
  "provider": "bundle.social",
  "credentialEnvironmentVariable": "BUNDLE_SOCIAL_API_KEY",
  "teamEnvironmentVariable": "BUNDLE_SOCIAL_TEAM_ID",
  "platforms": [
    "instagram",
    "tiktok",
    "snapchat"
  ],
  "connectionChecksEnabled": true,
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
  "enableEnvironmentVariable": "APP_INSTAGRAM_ENABLED"
};
