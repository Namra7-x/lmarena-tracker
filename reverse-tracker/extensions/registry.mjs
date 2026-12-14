// Pinned Chrome Web Store identities. Do not discover extensions by name.
function chrome(id, family, scanPrefix, name, slug, storeId) {
  const listing = 'https://chromewebstore.google.com/detail/' + slug + '/' + storeId;
  return { id, family, scanPrefix, name, storeId, listing, type: 'extension', primaryTargets: ['chrome'] };
}

export const EXTENSIONS = {
  'chatgpt-search': chrome('chatgpt-search', 'openai', 'OS', 'ChatGPT Search',
    'chatgpt-search', 'ejcfepkfckglbgocfkanmcdngdijcgld'),
  'claude-chrome': chrome('claude-chrome', 'anthropic', 'CH', 'Claude',
    'claude', 'fcoeoabgfenejglbffodgkkbkcdhcgfn'),
  'antigravity-browser': chrome('antigravity-browser', 'google', 'AB', 'Antigravity Browser Extension',
    'antigravity-browser-exten', 'eeijfnjmjelapkebgockoeaadonbchdd'),
};
