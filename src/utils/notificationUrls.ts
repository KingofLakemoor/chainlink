/**
 * Contextual destination URL builders and normalizers for ChainLink notifications.
 * Ensures every push notification and in-app toast navigates to the right page.
 */

export const NOTIFICATION_URLS = {
  MAIN_PICKS: '/',
  LEADERBOARDS: '/leaderboards',
  PICKEM_HOME: '/pickem',
  pickemCampaign: (campaignId: string, tab?: 'matchups' | 'leaderboard') =>
    tab === 'leaderboard'
      ? `/pickem/${encodeURIComponent(campaignId)}?tab=leaderboard`
      : `/pickem/${encodeURIComponent(campaignId)}`,
  GRIDIRON_3X3: '/gridiron-3x3',
  LINK4: '/link4',
  TURF: '/turf',
  BRACKETS_HOME: '/brackets',
  bracket: (bracketId: string) => `/brackets/${encodeURIComponent(bracketId)}`,
  DASHBOARD: '/dashboard',
  SHOP: '/shop',
  ADMIN_ORDERS: '/admin/logs/orders',
} as const;

const LEGACY_PATH_REWRITES: Record<string, string> = {
  '/gridiron': '/gridiron-3x3',
};

const VALID_APP_ROUTE_PATTERNS: RegExp[] = [
  /^\/$/,
  /^\/dashboard$/,
  /^\/pickem(?:\/[^/]+)?$/,
  /^\/gridiron-3x3$/,
  /^\/brackets(?:\/[^/]+)?$/,
  /^\/link4$/,
  /^\/turf$/,
  /^\/mypicks$/,
  /^\/advanced-metrics$/,
  /^\/leaderboards$/,
  /^\/hall-of-fame$/,
  /^\/shop$/,
  /^\/sponsor$/,
  /^\/help$/,
  /^\/admin(?:\/.*)?$/,
];

export function isValidNotificationRoute(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return VALID_APP_ROUTE_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Normalizes a notification destination URL into a safe app-relative path.
 * - Rejects protocol-relative URLs (//evil.com) and non-http(s) schemes (javascript:, data:, etc.)
 * - Extracts pathname + search + hash from full http(s) URLs
 * - Rewrites legacy paths (e.g. /gridiron -> /gridiron-3x3)
 * - Validates against known ChainLink routes and falls back to '/' on any unknown/broken path
 */
export function normalizeNotificationUrl(rawUrl?: unknown): string {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '/';

  // Reject protocol-relative URLs
  if (trimmed.startsWith('//')) return '/';

  let path: string;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return '/';
    }
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    // Disallow javascript:, data:, vbscript:, etc.
    return '/';
  } else {
    path = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  }

  // Separate pathname from query/hash to check legacy rewrites & route validity
  const queryOrHashIdx = path.search(/[?#]/);
  const rawPathname = queryOrHashIdx === -1 ? path : path.slice(0, queryOrHashIdx);
  const suffix = queryOrHashIdx === -1 ? '' : path.slice(queryOrHashIdx);

  const cleanPathname = rawPathname.length > 1 ? rawPathname.replace(/\/+$/, '') : rawPathname;
  const rewrittenPathname = LEGACY_PATH_REWRITES[cleanPathname] || cleanPathname || '/';

  if (!isValidNotificationRoute(rewrittenPathname)) {
    return '/';
  }

  return `${rewrittenPathname}${suffix}`;
}

/**
 * Resolves the contextual destination URL from a Firestore notification document
 * or FCM payload object.
 */
export function resolveNotificationUrl(notifData: any): string {
  if (!notifData || typeof notifData !== 'object') return '/';

  const explicitUrl =
    notifData.data?.url ||
    notifData.url ||
    notifData.link ||
    notifData.data?.link;

  if (typeof explicitUrl === 'string' && explicitUrl.trim()) {
    return normalizeNotificationUrl(explicitUrl);
  }

  // Fallback inference from structured metadata if present
  const data = notifData.data || {};
  if (typeof data.campaignId === 'string' && data.campaignId.trim()) {
    return NOTIFICATION_URLS.pickemCampaign(data.campaignId.trim());
  }
  if (typeof data.bracketId === 'string' && data.bracketId.trim()) {
    return NOTIFICATION_URLS.bracket(data.bracketId.trim());
  }

  return '/';
}
