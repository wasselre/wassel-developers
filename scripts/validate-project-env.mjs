export function validateProjectEnv(env, projectRef) {
  for (const name of ['SUPABASE_URL', 'VITE_SUPABASE_URL']) {
    const value = env[name];
    if (!value) continue;
    const url = new URL(value);
    if (!projectRef || url.origin !== `https://${projectRef}.supabase.co` || url.username || url.password || !['', '/'].includes(url.pathname) || url.search || url.hash) {
      throw new Error(`${name} does not match the bound Alkhoyool project.`);
    }
  }
}
