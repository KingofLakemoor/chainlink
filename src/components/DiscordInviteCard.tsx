import React, { useEffect, useState } from 'react';

interface DiscordInviteData {
  guildName: string;
  iconUrl: string | null;
  onlineCount: number | null;
  memberCount: number | null;
}

const inviteCache = new Map<string, DiscordInviteData>();

function extractInviteCode(inviteUrl: string): string | null {
  const match = inviteUrl.match(/(?:discord\.gg|discord\.com\/invite)\/([a-zA-Z0-9-]+)/i);
  return match ? match[1] : null;
}

interface DiscordInviteCardProps {
  inviteUrl: string;
  fallbackName?: string;
  className?: string;
}

export const DiscordInviteCard: React.FC<DiscordInviteCardProps> = ({
  inviteUrl,
  fallbackName = 'Discord Server',
  className = '',
}) => {
  const code = extractInviteCode(inviteUrl);
  const [data, setData] = useState<DiscordInviteData | null>(() =>
    code ? inviteCache.get(code) ?? null : null
  );

  useEffect(() => {
    if (!code) return;
    if (inviteCache.has(code)) {
      setData(inviteCache.get(code)!);
      return;
    }

    let cancelled = false;
    fetch(`https://discord.com/api/v9/invites/${code}?with_counts=true`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json?.guild) return;
        const guild = json.guild;
        const parsed: DiscordInviteData = {
          guildName: guild.name || fallbackName,
          iconUrl: guild.icon
            ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=128`
            : null,
          onlineCount: typeof json.approximate_presence_count === 'number' ? json.approximate_presence_count : null,
          memberCount: typeof json.approximate_member_count === 'number' ? json.approximate_member_count : null,
        };
        inviteCache.set(code, parsed);
        setData(parsed);
      })
      .catch(() => {
        // Silently fall back to static invite card
      });

    return () => {
      cancelled = true;
    };
  }, [code, fallbackName]);

  const serverName = data?.guildName || fallbackName;

  return (
    <a
      href={inviteUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={`block rounded-xl bg-[#1e1f22] border border-[#2b2d31] hover:border-[#5865F2]/60 p-2.5 transition-all group ${className}`}
    >
      <div className="flex items-center gap-2.5 mb-2">
        {data?.iconUrl ? (
          <img
            src={data.iconUrl}
            alt={serverName}
            className="w-9 h-9 rounded-xl object-cover shrink-0 bg-[#2b2d31]"
          />
        ) : (
          <div className="w-9 h-9 rounded-xl bg-[#5865F2] flex items-center justify-center shrink-0 text-white">
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
            </svg>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-white truncate leading-tight">
            {serverName}
          </div>
          {data?.onlineCount !== null && data?.memberCount !== null && data ? (
            <div className="flex items-center gap-2 mt-1 text-[10px] text-[#b5bac1]">
              <span className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#23a55a] inline-block shrink-0" />
                {data.onlineCount.toLocaleString()} Online
              </span>
              <span className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#80848e] inline-block shrink-0" />
                {data.memberCount.toLocaleString()} Members
              </span>
            </div>
          ) : (
            <div className="text-[10px] text-[#b5bac1] mt-0.5 truncate">
              Join our Discord community
            </div>
          )}
        </div>
      </div>
      <div className="w-full py-1.5 rounded-lg bg-[#5865F2] group-hover:bg-[#4752C4] text-white text-[11px] font-semibold text-center transition-colors">
        Accept Invite
      </div>
    </a>
  );
};
