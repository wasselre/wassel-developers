# Alkhoyool engineering map

Read AGENTS.md, config/isolation.json and docs/session-process.md first.
React routes/pages use the shared app store and app-specific RPC clients.
Vercel API functions authenticate users and authorize privileged operations;
SQL migrations define RLS and public/private RPC contracts. Workers and external
capabilities have separate reviewed gates. Inspect those layers together.

Use engineering-preflight.mjs for read-only setup and verify.mjs --full for
schema/dependency releases. Development uses synthetic fixtures; see
development-environments.md. Claims and release locks are local cooperative
controls, not remote enforcement. The current GitHub plan cannot protect this
private repository server-side. Never claim that local hooks solve that limit.

Code, live configuration/schema, and test/deployment evidence are separate facts.
Keep dated engineering decisions in this directory and behavior in the existing
product documentation; private agent memory is context only.
