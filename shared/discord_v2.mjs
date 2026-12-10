/**
 * Shared Discord Components V2 Builder & Webhook Dispatcher
 * Converts rich tracker events/embeds into modern Discord Components V2 cards
 * (Container + Section + Real Brand Logo Thumbnail + Separators + Link Buttons + Subtext)
 * with automatic fallback to legacy embeds if Discord rejects a V2 payload.
 */

export const COMPONENTS_V2_FLAG = 32768; // 1 << 15 (IS_COMPONENTS_V2)

export const LAB_LOGOS = {
  qwen: 'https://avatars.githubusercontent.com/u/141221163?s=200&v=4',
  alibaba: 'https://avatars.githubusercontent.com/u/141221163?s=200&v=4',
  openai: 'https://avatars.githubusercontent.com/u/14957082?s=200&v=4',
  chatgpt: 'https://avatars.githubusercontent.com/u/14957082?s=200&v=4',
  anthropic: 'https://avatars.githubusercontent.com/u/76263028?s=200&v=4',
  claude: 'https://avatars.githubusercontent.com/u/76263028?s=200&v=4',
  google: 'https://avatars.githubusercontent.com/u/1342004?s=200&v=4',
  gemini: 'https://avatars.githubusercontent.com/u/1342004?s=200&v=4',
  antigravity: 'https://avatars.githubusercontent.com/u/1342004?s=200&v=4',
  aistudio: 'https://avatars.githubusercontent.com/u/1342004?s=200&v=4',
  vertex: 'https://avatars.githubusercontent.com/u/1342004?s=200&v=4',
  deepseek: 'https://avatars.githubusercontent.com/u/148330874?s=200&v=4',
  kimi: 'https://avatars.githubusercontent.com/u/129152888?s=200&v=4',
  moonshot: 'https://avatars.githubusercontent.com/u/129152888?s=200&v=4',
  zai: 'https://avatars.githubusercontent.com/u/75577952?s=200&v=4',
  zhipu: 'https://avatars.githubusercontent.com/u/75577952?s=200&v=4',
  glm: 'https://avatars.githubusercontent.com/u/75577952?s=200&v=4',
  volcengine: 'https://avatars.githubusercontent.com/u/4158466?s=200&v=4',
  bytedance: 'https://avatars.githubusercontent.com/u/4158466?s=200&v=4',
  perplexity: 'https://avatars.githubusercontent.com/u/110052398?s=200&v=4',
  cursor: 'https://avatars.githubusercontent.com/u/126759922?s=200&v=4',
  devin: 'https://avatars.githubusercontent.com/u/160796030?s=200&v=4',
  cognition: 'https://avatars.githubusercontent.com/u/160796030?s=200&v=4',
  huggingface: 'https://huggingface.co/front/assets/huggingface_logo-noborder.png',
  hf: 'https://huggingface.co/front/assets/huggingface_logo-noborder.png',
  fal: 'https://avatars.githubusercontent.com/u/54621931?s=200&v=4',
  arena: 'https://avatars.githubusercontent.com/u/156603940?s=200&v=4',
  designarena: 'https://avatars.githubusercontent.com/u/156603940?s=200&v=4',
  opencode: 'https://avatars.githubusercontent.com/u/164207394?s=200&v=4',
  higgsfield: 'https://higgsfield.ai/apple-touch-icon.png',
  epoch: 'https://avatars.githubusercontent.com/u/105992599?s=200&v=4',
  azure: 'https://avatars.githubusercontent.com/u/6844498?s=200&v=4',
  aws: 'https://avatars.githubusercontent.com/u/2232217?s=200&v=4',
  bedrock: 'https://avatars.githubusercontent.com/u/2232217?s=200&v=4',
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
  for (const [key, logo] of Object.entries(LAB_LOGOS)) {
    if (hay.includes(key)) return logo;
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

function extractInlineLinks(fields = []) {
  const links = [];
  for (const f of fields) {
    if (/quick\s*links|links/i.test(f?.name || '')) {
      const matches = [...String(f.value || '').matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)];
      for (const m of matches) {
        links.push({ label: m[1].slice(0, 80), url: m[2] });
      }
    }
  }
  return links.slice(0, 5);
}

/**
 * Converts a legacy Discord embed object into a Components V2 Container (type: 17).
 */
export function buildV2ContainerFromEmbed(embed = {}, options = {}) {
  const title = embed.title ? `## ${embed.title}` : '## Update';
  const desc = embed.description ? truncateText(embed.description, 1200) : '';
  const headerText = desc ? `${title}\n${desc}` : title;

  const logoHint = `${embed.title || ''} ${embed.url || ''} ${embed.footer?.text || ''} ${embed.author?.name || ''}`;
  const logoUrl = resolveBrandLogo(
    logoHint,
    embed.thumbnail?.url || embed.author?.icon_url || options.fallbackLogo
  );

  const containerChildren = [];

  // Top Section (Header + Right-Side Brand Logo Thumbnail)
  if (logoUrl) {
    containerChildren.push({
      type: 9, // Section
      components: [{ type: 10, content: truncateText(headerText, 1800) }],
      accessory: {
        type: 11, // Thumbnail
        media: { url: logoUrl },
        description: truncateText(embed.author?.name || embed.title || 'Logo', 100),
      },
    });
  } else {
    containerChildren.push({
      type: 10,
      content: truncateText(headerText, 1800),
    });
  }

  // Body Fields (skip redundant Quick Links field since we render native ActionRow buttons)
  const rawBodyFields = (embed.fields || []).filter((f) => !/^🔗?\s*Quick\s*Links$/i.test(String(f?.name || '').trim()));
  const inlineFields = options.compact ? rawBodyFields.filter((f) => f?.inline) : [];
  const bodyFields = options.compact ? rawBodyFields.filter((f) => !f?.inline) : rawBodyFields;

  if (inlineFields.length > 0) {
    const compactLine = inlineFields
      .map((f) => `${String(f.name || '').replace(/^[^\w]+/, '').trim()}: ${String(f.value || '').trim()}`)
      .join(' • ');
    containerChildren[0].components[0].content = truncateText(
      `${containerChildren[0].components[0].content}\n${compactLine}`,
      1800
    );
  }

  if (bodyFields.length > 0) {
    containerChildren.push({ type: 14, divider: true, spacing: 1 });

    // Combine compact inline fields or render clean markdown sections
    let remainingBudget = 1900;
    const chunks = [];
    let currentChunk = '';

    for (const f of bodyFields) {
      const name = String(f?.name || '').trim();
      const val = String(f?.value || '').trim();
      if (!val) continue;
      const block = name ? `**${name}**\n${val}` : val;
      if (currentChunk && currentChunk.length + block.length + 2 > 950) {
        chunks.push(currentChunk);
        currentChunk = block;
      } else {
        currentChunk = currentChunk ? `${currentChunk}\n\n${block}` : block;
      }
    }
    if (currentChunk) chunks.push(currentChunk);

    for (const chunk of chunks.slice(0, 6)) {
      if (remainingBudget <= 80) break;
      const clipped = truncateText(chunk, remainingBudget);
      containerChildren.push({ type: 10, content: clipped });
      remainingBudget -= clipped.length;
    }
  }

  // Action Row Link Buttons (style: 5)
  const extractedLinks = extractInlineLinks(embed.fields || []);
  const buttons = options.buttons?.length
    ? options.buttons
    : extractedLinks.length
    ? extractedLinks
    : embed.url
    ? [{ label: options.buttonLabel || 'Open Source', url: embed.url }]
    : [];

  const validButtons = buttons
    .filter((b) => b?.url && b.url.startsWith('https://'))
    .slice(0, 5)
    .map((b) => ({
      type: 2,
      style: 5,
      label: truncateText(b.label || 'Open', 80),
      url: b.url,
    }));

  if (validButtons.length > 0) {
    containerChildren.push({ type: 14, divider: false, spacing: 1 });
    containerChildren.push({ type: 1, components: validButtons });
  }

  // Dimmed Subtext Footer + Live Relative Timestamp
  const unixSec = embed.timestamp
    ? Math.floor(new Date(embed.timestamp).getTime() / 1000)
    : Math.floor(Date.now() / 1000);
  const footerBase = embed.footer?.text || 'Early Signal Tracker';
  containerChildren.push({
    type: 10,
    content: `-# ${truncateText(footerBase, 140)} • <t:${unixSec}:R>`,
  });

  return {
    type: 17, // Container
    accent_color: typeof embed.color === 'number' ? embed.color : 0x5865f2,
    spoiler: false,
    components: containerChildren,
  };
}

export function buildV2WebhookPayload(embeds = [], options = {}) {
  const containers = embeds.map((e) => buildV2ContainerFromEmbed(e, options));
  const payload = {
    flags: COMPONENTS_V2_FLAG,
    components: containers,
  };
  if (options.username) payload.username = options.username;
  if (options.avatarUrl && isValidRasterImageUrl(options.avatarUrl)) {
    payload.avatar_url = options.avatarUrl;
  }
  return payload;
}

/**
 * Dispatches embeds as Discord Components V2 (one container per message or compact pairs <= 3800 chars),
 * automatically falling back to legacy `{ embeds }` if Discord rejects Components V2.
 */
export async function sendDiscordV2Embeds(webhookUrl, embeds = [], options = {}) {
  if (!webhookUrl || !Array.isArray(embeds) || embeds.length === 0) {
    return { sent: 0, total: embeds?.length || 0 };
  }

  const v2Url = withComponentsQuery(webhookUrl);
  let sentCount = 0;

  for (const embed of embeds) {
    const v2Payload = buildV2WebhookPayload([embed], options);
    try {
      const res = await fetch(v2Url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(v2Payload),
        signal: AbortSignal.timeout(options.timeoutMs || 10000),
      });

      if (res.ok) {
        sentCount += 1;
      } else {
        const errText = await res.text().catch(() => '');
        console.warn(`[Discord V2] Fallback to legacy embed (${res.status}): ${errText.slice(0, 180)}`);
        const legacyPayload = {
          embeds: [embed],
          ...(options.username ? { username: options.username } : {}),
          ...(options.avatarUrl ? { avatar_url: options.avatarUrl } : {}),
        };
        const legRes = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(legacyPayload),
          signal: AbortSignal.timeout(options.timeoutMs || 10000),
        });
        if (legRes.ok) sentCount += 1;
      }
    } catch (err) {
      console.error(`[Discord V2] Webhook send error: ${err.message}`);
    }

    if (embeds.length > 1) {
      await new Promise((r) => setTimeout(r, 350));
    }
  }

  return { sent: sentCount, total: embeds.length };
}
