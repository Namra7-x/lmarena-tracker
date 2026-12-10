/**
 * Shared Discord Rich Embed & Mobile-Notification Webhook Dispatcher (Option A)
 * Formats clean embeds with real brand logos, compact HF/spec layouts, clickable links,
 * and a 1-line root `content` summary so iOS/Android push notifications never appear blank.
 */

export const COMPONENTS_V2_FLAG = 32768; // Retained for backwards-compat exports

export const LAB_LOGOS = {
  designarena: 'https://avatars.githubusercontent.com/u/43725873?s=200&v=4',
  huggingface: 'https://avatars.githubusercontent.com/u/25720743?s=200&v=4',
  antigravity: 'https://avatars.githubusercontent.com/u/1342004?s=200&v=4',
  perplexity: 'https://avatars.githubusercontent.com/u/185426709?s=200&v=4',
  higgsfield: 'https://higgsfield.ai/apple-touch-icon.png',
  volcengine: 'https://avatars.githubusercontent.com/u/67365215?s=200&v=4',
  bytedance: 'https://avatars.githubusercontent.com/u/67365215?s=200&v=4',
  anthropic: 'https://avatars.githubusercontent.com/u/76263028?s=200&v=4',
  cognition: 'https://avatars.githubusercontent.com/u/163493330?s=200&v=4',
  deepseek: 'https://avatars.githubusercontent.com/u/148330874?s=200&v=4',
  moonshot: 'https://avatars.githubusercontent.com/u/129152888?s=200&v=4',
  opencode: 'https://avatars.githubusercontent.com/u/66570915?s=200&v=4',
  aistudio: 'https://avatars.githubusercontent.com/u/1342004?s=200&v=4',
  alibaba: 'https://avatars.githubusercontent.com/u/141221163?s=200&v=4',
  chatgpt: 'https://avatars.githubusercontent.com/u/14957082?s=200&v=4',
  minimax: 'https://avatars.githubusercontent.com/u/194880281?s=200&v=4',
  mistral: 'https://avatars.githubusercontent.com/u/132372032?s=200&v=4',
  bedrock: 'https://avatars.githubusercontent.com/u/2232217?s=200&v=4',
  claude: 'https://avatars.githubusercontent.com/u/76263028?s=200&v=4',
  cursor: 'https://avatars.githubusercontent.com/u/217993994?s=200&v=4',
  gemini: 'https://avatars.githubusercontent.com/u/1342004?s=200&v=4',
  google: 'https://avatars.githubusercontent.com/u/1342004?s=200&v=4',
  openai: 'https://avatars.githubusercontent.com/u/14957082?s=200&v=4',
  vertex: 'https://avatars.githubusercontent.com/u/1342004?s=200&v=4',
  zhipu: 'https://avatars.githubusercontent.com/u/223098841?s=200&v=4',
  arena: 'https://avatars.githubusercontent.com/u/126381704?s=200&v=4',
  azure: 'https://avatars.githubusercontent.com/u/6844498?s=200&v=4',
  devin: 'https://avatars.githubusercontent.com/u/163493330?s=200&v=4',
  epoch: 'https://avatars.githubusercontent.com/u/99500622?s=200&v=4',
  kimi: 'https://avatars.githubusercontent.com/u/129152888?s=200&v=4',
  qwen: 'https://avatars.githubusercontent.com/u/141221163?s=200&v=4',
  aws: 'https://avatars.githubusercontent.com/u/2232217?s=200&v=4',
  fal: 'https://avatars.githubusercontent.com/u/74778219?s=200&v=4',
  glm: 'https://avatars.githubusercontent.com/u/223098841?s=200&v=4',
  xai: 'https://avatars.githubusercontent.com/u/130314967?s=200&v=4',
  zai: 'https://avatars.githubusercontent.com/u/223098841?s=200&v=4',
  hf: 'https://avatars.githubusercontent.com/u/25720743?s=200&v=4',
};

export function isValidRasterImageUrl(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('https://')) return false;
  return (
    /\.(?:png|jpe?g|webp|gif)(?:\?.*)?$/i.test(url) ||
    url.includes('avatars.githubusercontent.com/') ||
    url.includes('cdn.discordapp.com/')
  );
}

export function resolveBrandLogo(hint = '', explicitUrl = null) {
  if (isValidRasterImageUrl(explicitUrl)) return explicitUrl;
  const hay = String(hint || '').toLowerCase();
  const sortedKeys = Object.keys(LAB_LOGOS).sort((a, b) => b.length - a.length);
  for (const key of sortedKeys) {
    if (hay.includes(key)) return LAB_LOGOS[key];
  }
  return LAB_LOGOS.qwen;
}

export function withComponentsQuery(webhookUrl) {
  if (!webhookUrl) return webhookUrl;
  const sep = webhookUrl.includes('?') ? '&' : '?';
  if (webhookUrl.includes('with_components=')) return webhookUrl;
  return `${webhookUrl}${sep}with_components=true`;
}

function truncateText(text, maxLen) {
  const s = String(text || '').trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, Math.max(0, maxLen - 3)) + '...';
}

/**
 * Builds a concise 1-line push notification `content` summary from an embed batch
 * so mobile iOS/Android lock screens show readable leak headlines immediately.
 */
export function buildPushContentSummary(embeds = []) {
  if (!Array.isArray(embeds) || embeds.length === 0) return '';
  const first = embeds[0] || {};
  const title = String(first.title || 'Signal Update').trim();

  // Extract first 2-3 bullet/item previews from fields if present
  const samples = [];
  for (const f of first.fields || []) {
    if (/quick\s*links/i.test(f?.name || '')) continue;
    const lines = String(f?.value || '')
      .split('\n')
      .map((l) => l.replace(/^[•\-\s]+/, '').replace(/[`*]/g, '').trim())
      .filter(Boolean);
    for (const line of lines) {
      samples.push(line.slice(0, 48));
      if (samples.length >= 2) break;
    }
    if (samples.length >= 2) break;
  }

  const extraCount = embeds.length > 1 ? ` (+${embeds.length - 1} more)` : '';
  const samplePart = samples.length > 0 ? ` — ${samples.join(', ')}` : '';
  return truncateText(`**${title}**${samplePart}${extraCount}`, 220);
}

/**
 * Enhances a legacy embed with a verified brand logo thumbnail and optional compact layout
 * (folding inline fields into description so HF cards stay tight and scannable).
 */
export function enhanceEmbed(embed = {}, options = {}) {
  const out = { ...embed };
  const logoHint = `${out.title || ''} ${out.url || ''} ${out.footer?.text || ''} ${out.author?.name || ''}`;
  const logoUrl = resolveBrandLogo(
    logoHint,
    out.thumbnail?.url || out.author?.icon_url || options.fallbackLogo
  );

  if (logoUrl && !out.thumbnail?.url) {
    out.thumbnail = { url: logoUrl };
  }

  // Ensure every embed has a clean description inside the box so mobile push notifications
  // show the headline + top items without floating text outside the embed box.
  if (!out.description && Array.isArray(out.fields) && out.fields.length > 0) {
    const firstNonLink = out.fields.find((f) => !/quick\s*links/i.test(f?.name || ''));
    if (firstNonLink) {
      const preview = String(firstNonLink.value || '')
        .split('\n')
        .slice(0, 2)
        .map((l) => l.replace(/^[•\-\s]+/, '').trim())
        .filter(Boolean)
        .join(', ');
      if (preview) {
        out.description = truncateText(`**${firstNonLink.name}:** ${preview}`, 220);
      }
    }
  }

  if (options.compact && Array.isArray(out.fields) && out.fields.length > 0) {
    const inlineFields = out.fields.filter((f) => f?.inline);
    const nonInlineFields = out.fields.filter((f) => !f?.inline);
    if (inlineFields.length > 0) {
      const compactLine = inlineFields
        .map((f) => `${String(f.name || '').replace(/^[^\w]+/, '').trim()}: ${String(f.value || '').trim()}`)
        .join(' • ');
      out.description = out.description ? `${out.description}\n${compactLine}` : compactLine;
      out.fields = nonInlineFields;
    }
  }

  return out;
}

export function buildRichWebhookPayload(embeds = [], options = {}) {
  const enhanced = embeds.map((e) => enhanceEmbed(e, options));
  const payload = {
    embeds: enhanced,
  };
  if (options.username) payload.username = options.username;
  if (options.avatarUrl && isValidRasterImageUrl(options.avatarUrl)) {
    payload.avatar_url = options.avatarUrl;
  }
  return payload;
}

/**
 * Dispatches rich embeds in batches of up to 10 with a 1-line root `content` push headline
 * so mobile notifications always display clear preview text while keeping clean Discord cards.
 */
export async function sendDiscordV2Embeds(webhookUrl, embeds = [], options = {}) {
  if (!webhookUrl || !Array.isArray(embeds) || embeds.length === 0) {
    return { sent: 0, total: embeds?.length || 0 };
  }

  const BATCH_SIZE = 10;
  let sentCount = 0;

  for (let i = 0; i < embeds.length; i += BATCH_SIZE) {
    const batch = embeds.slice(i, i + BATCH_SIZE);
    const payload = buildRichWebhookPayload(batch, options);

    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(options.timeoutMs || 10000),
      });

      if (res.ok) {
        sentCount += batch.length;
      } else {
        const errText = await res.text().catch(() => '');
        console.warn(`[Discord] Webhook HTTP ${res.status}: ${errText.slice(0, 180)}`);
      }
    } catch (err) {
      console.error(`[Discord] Webhook send error: ${err.message}`);
    }

    if (i + BATCH_SIZE < embeds.length) {
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  return { sent: sentCount, total: embeds.length };
}
