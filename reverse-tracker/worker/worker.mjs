// Cloudflare supplies the clock. All release decisions belong to GitHub.
const dispatchUrl = 'https://api.github.com/repos/Namra7-x/lmarena-tracker/dispatches';

export async function dispatchTick(env, send = fetch) {
  if (!env.GITHUB_TOKEN) throw new Error('Missing GITHUB_TOKEN');
  const response = await send(dispatchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'reverse-signal-tracker',
    },
    body: JSON.stringify({ event_type: 'reverse_tracker' }),
    signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 204) throw new Error(`GitHub dispatch failed (HTTP ${response.status})`);
}

export default {
  scheduled(_event, env, ctx) {
    ctx.waitUntil(dispatchTick(env));
  },
  fetch() {
    return new Response('Reverse tracker scheduler. Dispatch is cron-only.');
  },
};
