import { createApp, runAiChecks } from './app'
import type { Env } from './auth'

const app = createApp()
export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    try {
      return await app.fetch(request, env, ctx)
    } catch {
      return Response.json(
        { error: 'خطای سرور. دوباره تلاش کنید.' },
        {
          status: 500,
          headers: { 'Cache-Control': 'private, no-store' },
        },
      )
    }
  },
  /** The hourly trigger in `wrangler.jsonc` checks the AI provider. */
  async scheduled(
    _event: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(runAiChecks(env))
  },
}
