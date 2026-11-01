/**
 * Creates or finds one company's Supabase project and keeps its database password
 * in the ignored .fleet folder. Nothing here prints a secret.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { api } from './supabase.mjs';

const FLEET_DIR = '.fleet';
const secretsPath = (slug) => join(FLEET_DIR, `${slug}.json`);

export function readCompanySecrets(slug) {
  const path = secretsPath(slug);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

export function writeCompanySecrets(slug, values) {
  mkdirSync(FLEET_DIR, { recursive: true });
  writeFileSync(secretsPath(slug), JSON.stringify({ ...readCompanySecrets(slug), ...values }, null, 2));
}

export const projectName = (slug) => `wd-${slug}`;

export async function findProject(slug) {
  const projects = await api('/projects');
  return projects.find((project) => project.name === projectName(slug)) ?? null;
}

export async function waitUntilHealthy(ref, { attempts = 60, delayMs = 10_000 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const project = await api(`/projects/${ref}`);
    if (project.status === 'ACTIVE_HEALTHY') return project;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw new Error(`Project ${ref} did not become healthy in time.`);
}

export async function ensureProject({ slug, organizationSlug, region }) {
  const existing = await findProject(slug);
  if (existing) return waitUntilHealthy(existing.ref ?? existing.id);
  const dbPassword = randomBytes(24).toString('base64url');
  const created = await api('/projects', {
    method: 'POST',
    body: { name: projectName(slug), organization_slug: organizationSlug, db_pass: dbPassword, region },
  });
  writeCompanySecrets(slug, { dbPassword, ref: created.ref ?? created.id });
  return waitUntilHealthy(created.ref ?? created.id);
}
