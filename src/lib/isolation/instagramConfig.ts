// Deployment-compatible configuration. audit-isolation checks exact JSON parity.
export const instagramBinding = {
  "application": "wassel-developers",
  "provider": "bundle.social",
  "credentialEnvironmentVariable": "BUNDLE_SOCIAL_API_KEY",
  "teamEnvironmentVariable": "BUNDLE_SOCIAL_TEAM_ID",
  "platforms": [
    "instagram",
    "tiktok",
    "snapchat",
    "facebook",
    "linkedin",
    "x"
  ],
  "connectionChecksEnabled": true,
  "automaticPublishingEnabled": false,
  "pending": [
    "Verify the dedicated Bundle team, organization and account destinations on TEST",
    "Verify image rendition, then activate reviewed publishing and cron for the intended deployment"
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
