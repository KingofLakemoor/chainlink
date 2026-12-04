import { describe, it, expect } from 'vitest';
import {
  NOTIFICATION_URLS,
  normalizeNotificationUrl,
  resolveNotificationUrl,
} from './notificationUrls';

describe('NOTIFICATION_URLS', () => {
  it('builds contextual routes for ChainLink pages', () => {
    expect(NOTIFICATION_URLS.MAIN_PICKS).toBe('/');
    expect(NOTIFICATION_URLS.LEADERBOARDS).toBe('/leaderboards');
    expect(NOTIFICATION_URLS.GRIDIRON_3X3).toBe('/gridiron-3x3');
    expect(NOTIFICATION_URLS.LINK4).toBe('/link4');
    expect(NOTIFICATION_URLS.TURF).toBe('/turf');
    expect(NOTIFICATION_URLS.ADMIN_ORDERS).toBe('/admin/logs/orders');
    expect(NOTIFICATION_URLS.pickemCampaign('nba-friday-2026')).toBe('/pickem/nba-friday-2026');
    expect(NOTIFICATION_URLS.pickemCampaign('nba-friday-2026', 'leaderboard')).toBe(
      '/pickem/nba-friday-2026?tab=leaderboard'
    );
    expect(NOTIFICATION_URLS.bracket('march-madness-2026')).toBe('/brackets/march-madness-2026');
  });
});

describe('normalizeNotificationUrl', () => {
  it('returns "/" for empty or invalid values', () => {
    expect(normalizeNotificationUrl(undefined)).toBe('/');
    expect(normalizeNotificationUrl(null)).toBe('/');
    expect(normalizeNotificationUrl('')).toBe('/');
    expect(normalizeNotificationUrl('   ')).toBe('/');
    expect(normalizeNotificationUrl(123)).toBe('/');
  });

  it('preserves valid app-relative paths and query params', () => {
    expect(normalizeNotificationUrl('/')).toBe('/');
    expect(normalizeNotificationUrl('/pickem/camp-123')).toBe('/pickem/camp-123');
    expect(normalizeNotificationUrl('/pickem/camp-123?tab=leaderboard')).toBe(
      '/pickem/camp-123?tab=leaderboard'
    );
    expect(normalizeNotificationUrl('pickem/camp-123')).toBe('/pickem/camp-123');
  });

  it('rewrites legacy broken /gridiron path to /gridiron-3x3', () => {
    expect(normalizeNotificationUrl('/gridiron')).toBe('/gridiron-3x3');
    expect(normalizeNotificationUrl('/gridiron?week=5')).toBe('/gridiron-3x3?week=5');
  });

  it('extracts relative path from full http(s) URLs', () => {
    expect(normalizeNotificationUrl('https://chainlink.app/pickem/abc?tab=leaderboard')).toBe(
      '/pickem/abc?tab=leaderboard'
    );
  });

  it('rejects protocol-relative and dangerous URL schemes', () => {
    expect(normalizeNotificationUrl('//evil.com/phish')).toBe('/');
    expect(normalizeNotificationUrl('javascript:alert(1)')).toBe('/');
    expect(normalizeNotificationUrl('data:text/html,hi')).toBe('/');
  });

  it('falls back to "/" for unknown or broken routes', () => {
    expect(normalizeNotificationUrl('/does-not-exist')).toBe('/');
    expect(normalizeNotificationUrl('/pickem/a/b/c')).toBe('/');
    expect(normalizeNotificationUrl('/brackets/a/b')).toBe('/');
    expect(normalizeNotificationUrl('/broken-page?foo=bar')).toBe('/');
  });
});

describe('resolveNotificationUrl', () => {
  it('prefers data.url, then url, then link, then data.link', () => {
    expect(resolveNotificationUrl({ data: { url: '/pickem/c1' }, link: '/other' })).toBe(
      '/pickem/c1'
    );
    expect(resolveNotificationUrl({ url: '/leaderboards', link: '/other' })).toBe('/leaderboards');
    expect(resolveNotificationUrl({ link: '/pickem/c2' })).toBe('/pickem/c2');
    expect(resolveNotificationUrl({ link: '/gridiron' })).toBe('/gridiron-3x3');
    expect(resolveNotificationUrl({ data: { link: '/brackets/b1' } })).toBe('/brackets/b1');
  });

  it('infers contextual URL from structured metadata if url is omitted', () => {
    expect(resolveNotificationUrl({ data: { campaignId: 'camp-9' } })).toBe('/pickem/camp-9');
    expect(resolveNotificationUrl({ data: { bracketId: 'br-4' } })).toBe('/brackets/br-4');
  });

  it('defaults to main picks page "/" when no destination is specified', () => {
    expect(resolveNotificationUrl({})).toBe('/');
    expect(resolveNotificationUrl(null)).toBe('/');
  });
});
