export type Env = {
  ASSETS: Fetcher
  DB?: D1Database
  APP_ORIGIN?: string
  /**
   * One-time bootstrap code. Required to create the first owner on a hosted
   * origin, so an open deployment cannot be taken over by whoever arrives first.
   */
  SETUP_CODE?: string
  /** The owner's own OpenAI-compatible key; kept in env, never in the browser. */
  OPENAI_API_KEY?: string
  OPENAI_BASE_URL?: string
  OPENAI_MODEL?: string
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Local development only: the setup code is waived on loopback. */
export function isLocalRequest(request: Request): boolean {
  return LOOPBACK.has(new URL(request.url).hostname)
}

export function appOrigin(request: Request, env: Env): string | null {
  return (
    env.APP_ORIGIN ||
    (isLocalRequest(request) ? new URL(request.url).origin : null)
  )
}
