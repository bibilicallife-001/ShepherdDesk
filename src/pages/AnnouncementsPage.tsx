import React, { useMemo, useState } from 'react';
import { Megaphone, Pin, Plus } from 'lucide-react';
import { QuickActionModals, QuickActionType } from '../components/modals/QuickActionModals';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { canEditAnnouncementInScope, formatShortDate } from '../utils/permissions';

export const AnnouncementsPage: React.FC = () => {
  const {
    activeChurch,
    announcements,
    delegations,
    capabilities,
    actorUid,
    currentDemoLeader,
    effectivePermanentPosition,
    getLeaderById,
    getGroupById,
    toggleAnnouncementPin,
  } = useShepherdDesk();

  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Published' | 'Scheduled'>('ALL');
  const [audienceFilter, setAudienceFilter] = useState<string>('ALL');
  const [quickAction, setQuickAction] = useState<QuickActionType>(null);

  const sortedAndFiltered = useMemo(() => {
    return [...announcements]
      .filter((a) => {
        const mStatus = statusFilter === 'ALL' || a.status === statusFilter;
        const mAud = audienceFilter === 'ALL' || a.audience === audienceFilter;
        return mStatus && mAud;
      })
      .sort((a, b) => Number(b.isPinned) - Number(a.isPinned));
  }, [announcements, statusFilter, audienceFilter]);

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Internal Communications`}
        title="Leadership Announcements"
        description="Publish directives, schedule notices for specific ministry groups or leadership tiers, and pin priority updates."
        actions={
          capabilities.canPublishAnnouncements ? (
            <button
              type="button"
              onClick={() => setQuickAction('publish-announcement')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#245BDB] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#1D4BB8] whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Create Announcement
            </button>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#EAF2FF] dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D]">
          {(['ALL', 'Published', 'Scheduled'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                statusFilter === s
                  ? 'bg-white dark:bg-[#245BDB] text-[#245BDB] dark:text-white shadow-sm'
                  : 'text-[#64748B] dark:text-[#94A3B8]'
              }`}
            >
              {s === 'ALL' ? 'All' : s}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter announcements by audience"
          value={audienceFilter}
          onChange={(e) => setAudienceFilter(e.target.value)}
          className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235] px-3 py-2 text-xs font-medium text-[#26364A] dark:text-[#F1F5F9]"
        >
          <option value="ALL">All Audiences</option>
          <option value="All Church Leadership">All Church Leadership</option>
          <option value="Assistant Pastors">Assistant Pastors</option>
          <option value="Ministers">Ministers</option>
          <option value="Selected Groups">Selected Groups</option>
          <option value="Specific Service Teams">Specific Service Teams</option>
        </select>
      </div>

      {sortedAndFiltered.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title={announcements.length === 0 ? 'No announcements have been published.' : 'No announcements matched your filter'}
          description="Publish an announcement to keep church leaders and ministry teams aligned."
          actionLabel={capabilities.canPublishAnnouncements ? 'Create Announcement' : undefined}
          onAction={
            capabilities.canPublishAnnouncements
              ? () => setQuickAction('publish-announcement')
              : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {sortedAndFiltered.map((ann) => {
            const author = getLeaderById(ann.authorId);
            const targetGroups = (ann.targetGroupIds || [])
              .map((gid) => getGroupById(gid)?.name)
              .filter(Boolean);

            return (
              <article
                key={ann.id}
                className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                      {ann.isPinned && (
                        <span className="inline-flex items-center gap-1 font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                          <Pin className="w-3.5 h-3.5" />
                          Pinned
                        </span>
                      )}
                      {ann.isPinned && <span aria-hidden="true">·</span>}
                      <span className="font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                        {ann.audience}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {ann.status === 'Scheduled'
                          ? `Scheduled for ${formatShortDate(ann.publishDate)}`
                          : `Published ${formatShortDate(ann.publishDate)}`}
                      </span>
                      {ann.expirationDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Expires {formatShortDate(ann.expirationDate)}</span>
                        </>
                      )}
                    </div>
                    <h2 className="font-heading text-lg font-bold text-[#26364A] dark:text-[#F1F5F9]">
                      {ann.title}
                    </h2>
                  </div>

                  {canEditAnnouncementInScope({
                    permanentPosition: effectivePermanentPosition,
                    uid: actorUid || undefined,
                    leaderId: currentDemoLeader?.id,
                    announcement: ann,
                    delegations,
                  }) && (
                    <button
                      type="button"
                      onClick={() => toggleAnnouncementPin(ann.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        ann.isPinned
                          ? 'border-[#245BDB] text-[#245BDB] dark:text-[#60A5FA] bg-[#EAF2FF] dark:bg-[#245BDB]/20'
                          : 'border-[#DCE6F5] dark:border-[#27354D] hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" />
                      {ann.isPinned ? 'Unpin' : 'Pin'}
                    </button>
                  )}
                </div>

                <p className="text-sm leading-relaxed text-[#26364A] dark:text-[#CBD5E1]">
                  {ann.body}
                </p>

                <div className="pt-3 border-t border-[#DCE6F5] dark:border-[#27354D] flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2">
                    {author && <Avatar name={author.fullName} src={author.avatarUrl} size="xs" />}
                    <span className="font-medium text-[#64748B] dark:text-[#94A3B8]">
                      Issued by {author?.fullName || 'Church Leadership'}
                    </span>
                  </div>
                  {targetGroups.length > 0 && (
                    <span className="text-[#64748B] dark:text-[#94A3B8]">
                      Teams: {targetGroups.join(', ')}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <QuickActionModals
        activeAction={quickAction}
        onClose={() => setQuickAction(null)}
        onSwitchAction={setQuickAction}
      />
    </div>
  );
};
