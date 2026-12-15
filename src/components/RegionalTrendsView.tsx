import React from 'react';
import { timeAgoLabel } from '../utils/postTime';
import {
  ArrowUpRight,
  ExternalLink,
  Eye,
  Globe,
  Heart,
  MessageCircle,
  RefreshCw,
  Repeat2,
  TrendingUp,
} from 'lucide-react';
import { RegionCode, RegionalTrend, TweetPost } from '../types';
import { formatCompactNumber } from '../utils/replyHelpers';

interface RegionalTrendsViewProps {
  region: RegionCode;
  onChangeRegion: (r: RegionCode) => void;
  trends: RegionalTrend[];
  posts: TweetPost[];
  selectedTrend: string;
  onSelectTrend: (trendName: string) => void;
  onRefresh: () => void;
  loading: boolean;
  onOpenPost: (postId: number) => void;
}

const REGIONS: { code: RegionCode; label: string; flag: string }[] = [
  { code: 'US', label: 'United States', flag: '🇺🇸' },
  { code: 'IN', label: 'India', flag: '🇮🇳' },
  { code: 'GB', label: 'United Kingdom', flag: '🇬🇧' },
  { code: 'GLOBAL', label: 'Worldwide', flag: '🌍' },
];

export const RegionalTrendsView: React.FC<RegionalTrendsViewProps> = ({
  region,
  onChangeRegion,
  trends,
  posts,
  selectedTrend,
  onSelectTrend,
  onRefresh,
  loading,
  onOpenPost,
}) => {
  const activeRegion = REGIONS.find((r) => r.code === region) || REGIONS[0];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Region Selector Toolbar */}
      <div className="action-toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="toolbar-left" style={{ flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13 }}>
            <Globe size={15} style={{ color: 'var(--coral)' }} />
            Explore Region:
          </span>
          {REGIONS.map((r) => (
            <button
              key={r.code}
              type="button"
              className={`btn ${region === r.code ? 'dark' : ''}`}
              onClick={() => onChangeRegion(r.code)}
            >
              <span>{r.flag}</span> {r.label}
            </button>
          ))}
        </div>

        <div className="toolbar-right">
          <button
            type="button"
            className="btn dark"
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? 'spin-icon' : ''} />
            {loading ? `Fetching ${activeRegion.code} Data...` : `Fetch ${activeRegion.code} Regional Data`}
          </button>
        </div>
      </div>

      {/* Split Layout: Left = Live Regional Trends List | Right = Top Posts for Regional Trends */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(260px, 340px) minmax(0, 1fr)',
          gap: 16,
          alignItems: 'start',
        }}
      >
        {/* Trending Topics List */}
        <section className="atlas-card" style={{ padding: 16 }} aria-label="Regional trending topics">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <div style={{ fontWeight: 750, fontSize: 15 }}>
                {activeRegion.flag} {activeRegion.label} Trends
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                Click any trend to fetch its top viral X posts
              </div>
            </div>
            {selectedTrend && (
              <button
                type="button"
                className="atlas-link-btn"
                style={{ fontSize: 11.5 }}
                onClick={() => onSelectTrend('')}
              >
                All top
              </button>
            )}
          </div>

          {trends.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--muted)', padding: '14px 4px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span>
                {loading
                  ? `Fetching live ${activeRegion.label} trends from X...`
                  : `Select a region above and click "Fetch ${activeRegion.code} Regional Data" to run the X API fetch.`}
              </span>
              {!loading && (
                <button type="button" className="btn dark" onClick={onRefresh} style={{ alignSelf: 'flex-start' }}>
                  <RefreshCw size={13} /> Fetch {activeRegion.code} Regional Data
                </button>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 620, overflowY: 'auto' }}>
              {trends.map((t) => {
                const isSelected = selectedTrend === t.name;
                return (
                  <button
                    key={`${t.rank}-${t.name}`}
                    type="button"
                    onClick={() => onSelectTrend(t.name)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '9px 11px',
                      borderRadius: 12,
                      border: `1px solid ${isSelected ? 'var(--coral)' : 'var(--line)'}`,
                      background: isSelected ? 'rgba(255, 90, 38, 0.08)' : 'var(--surface-subtle)',
                      color: 'var(--ink)',
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600 }}>
                        #{t.rank} · Trending in {activeRegion.label}
                      </div>
                      <div style={{ fontWeight: 700, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {t.name}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      {t.tweetCount !== null ? (
                        <span className="cat-pill" style={{ fontSize: 11 }}>
                          {formatCompactNumber(t.tweetCount)} posts
                        </span>
                      ) : (
                        <TrendingUp size={14} style={{ color: 'var(--coral)' }} />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Regional Trending Posts */}
        <section className="atlas-card" style={{ padding: 18 }} aria-label="Regional trending posts">
          <div className="atlas-card-head" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 750, fontSize: 16 }}>
                {selectedTrend
                  ? `Top Posts for "${selectedTrend}" (${activeRegion.label})`
                  : `Top Viral Posts in ${activeRegion.label} (${posts.length})`}
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Separated from your main AI feed · Click any post to draft &amp; reply
              </div>
            </div>
          </div>

          {posts.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--muted)', padding: '20px 4px' }}>
              {loading ? 'Fetching viral posts for these trends...' : 'No regional posts loaded yet.'}
            </div>
          ) : (
            <div className="cards-grid" style={{ padding: 0 }}>
              {posts.map((post) => (
                <article
                  key={post.id}
                  className="x-card"
                  onClick={() => onOpenPost(post.id)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span className="status-pill new">{post.status}</span>
                    <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--coral)' }}>
                      ▲ {post.momentum}/m
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 10 }}>
                    <div className="actor-avatar" style={{ background: '#14161a' }}>
                      {post.initials}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13.5 }}>{post.authorName}</div>
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                        {post.handle} · {timeAgoLabel(post)}
                      </div>
                    </div>
                  </div>

                  <p style={{ margin: '0 0 12px', fontSize: 13.2, lineHeight: 1.48 }}>
                    {post.text}
                  </p>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      color: 'var(--muted)',
                      borderTop: '1px solid var(--line)',
                      paddingTop: 10,
                    }}
                  >
                    <div style={{ display: 'flex', gap: 10 }}>
                      <span><MessageCircle size={12} style={{ verticalAlign: '-2px' }} /> {post.replies}</span>
                      <span><Repeat2 size={12} style={{ verticalAlign: '-2px' }} /> {post.reposts}</span>
                      <span><Heart size={12} style={{ verticalAlign: '-2px' }} /> {formatCompactNumber(post.likes)}</span>
                      <span><Eye size={12} style={{ verticalAlign: '-2px' }} /> {formatCompactNumber(post.views)}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
                      <a
                        href={post.tweetUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn"
                        style={{ padding: '3px 8px', fontSize: 11 }}
                      >
                        𝕏 <ExternalLink size={10} />
                      </a>
                      <button
                        type="button"
                        className="btn dark"
                        style={{ padding: '3px 9px', fontSize: 11 }}
                        onClick={() => onOpenPost(post.id)}
                      >
                        Reply <ArrowUpRight size={11} />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
