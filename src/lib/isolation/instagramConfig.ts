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
  "automaticPublishingEnabled": true,
  "pending": [
    "Switched on for the TEST company on 28 Nov 2026 (owner's request through Saad): binding and reviewed cron on; each deployment still needs APP_INSTAGRAM_ENABLED=true and CRON_SECRET",
    "Before any rollout: confirm no customer project sets APP_INSTAGRAM_ENABLED=true; verify a real image rendition at the first owner-approved post"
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
  "crons": [
    {
      "path": "/api/cron/instagram",
      "schedule": "*/5 * * * *"
    }
  ],
  "activationCron": {
    "path": "/api/cron/instagram",
    "schedule": "*/5 * * * *"
  },
  "enableEnvironmentVariable": "APP_INSTAGRAM_ENABLED"
};
