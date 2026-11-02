/// <reference types="vite/client" />

// Injected at build time by vite.config.ts via `define`. Holds the short
// commit SHA on Vercel builds, or a `dev-<timestamp>` fallback locally.
// Compared against /api/version at runtime to trigger a "new version
// available, reload" banner so users never have to clear cache manually.
declare const __BUILD_VERSION__: string;

// Injected by vite.config.ts: what this build expects of its company's database, for the health
// page. Migrations as [file, first 16 hex of its sha256]; reviewed differences as
// [project ref, file, first 16 hex of the applied hash]; config/*.json switches by dotted path.
declare const __RELEASE_FACTS__: {
  migrations: Array<[string, string]>;
  accepted: Array<[string, string, string]>;
  switches: Record<string, boolean>;
};
