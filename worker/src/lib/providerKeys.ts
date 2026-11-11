export function anthropicApiKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.APP_ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_API_KEY?.trim() || undefined;
}
