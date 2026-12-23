/**
 * Social and website links for Marketplace listings. Takes a user name or a
 * pasted link and returns a safe https address.
 */
const PLATFORMS = {
  instagram: { label: 'Instagram', base: 'https://instagram.com/', hosts: ['instagram.com'] },
  facebook: { label: 'Facebook', base: 'https://facebook.com/', hosts: ['facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.com', 'fb.me'] },
  tiktok: { label: 'TikTok', base: 'https://tiktok.com/@', hosts: ['tiktok.com', 'vm.tiktok.com'] },
  x: { label: 'X', base: 'https://x.com/', hosts: ['x.com', 'twitter.com'] },
  telegram: { label: 'Telegram', base: 'https://t.me/', hosts: ['t.me'] },
  website: { label: 'Website', hosts: null }
};

/** null if the input is not acceptable for that platform. */
function toLink(key, input) {
  const { base, hosts } = PLATFORMS[key];
  const value = String(input).trim();
  if (value.length > 200 || /\s/.test(value)) return null;
  // A user name has no slash and is not the site's own domain.
  if (hosts && !value.includes('/') && !hosts.includes(value.toLowerCase())) {
    const name = value.replace(/^@/, '');
    return /^[A-Za-z0-9._-]{1,50}$/.test(name) ? base + name : null;
  }
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    const host = url.hostname.replace(/^www\./, '');
    if (url.username || url.password || !host.includes('.')) return null;
    if (hosts && (!hosts.includes(host) || url.pathname === '/')) return null;
    url.protocol = 'https:';
    return url.href;
  } catch {
    return null;
  }
}

module.exports = { PLATFORMS, toLink };
