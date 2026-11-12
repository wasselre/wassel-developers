# Retired: `infra/file-ai`

This lane now runs in the combined AI worker, `infra/ai-worker` (AI-20). No new `file-ai` Fly app is to be
created. The always-on app `app-file-ai` that already runs for the test company stays until the combined
worker passes there; then the fleet-ops work (build-fleet-ops) destroys it, with the owner's approval, and
removes these files in the same change (`infra/ai-worker/README.md`, "Retiring `app-file-ai`").
