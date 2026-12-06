/**
 * AppSidebar.tsx
 *
 * The one navigation from tablet width up, and on any screen too short for a
 * bottom bar.
 *
 * Three shapes, never two at once (the phone's MobileTabBar is the fourth):
 *  - a labelled sidebar from `md`. Below `lg` it also carries Focus and
 *    Habits, because there the planner has no right rail to hold them; from
 *    `lg` they live in that rail and the links go away.
 *  - a 56px icon rail on a short screen (`short:`, a phone held sideways),
 *    whatever its width. A bottom bar there costs 15% of a 390px-tall screen
 *    and the old sidebar-plus-bar cost a third of the width as well.
 * Before this the sidebar and the tab bar both showed between 768 and 1023px.
 */

import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { MaterialIcon } from "../ui/MaterialIcon";
import { useIsAdmin } from "../../hooks/useIsAdmin";
import { useJournalAccess } from "../../hooks/journalGate";
import { activeNavKey } from "../../domain/navActive";

export interface AppSidebarProps {
  showCalendarLink?: boolean;
  trailing?: ReactNode;
}

interface NavItem {
  key: string;
  label: string;
  icon: string;
  to: string;
  /** Shown only below `lg`: from there the planner's rail holds it. */
  compactOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { key: "today", label: "Today", icon: "today", to: "/?tab=today" },
  { key: "focus", label: "Focus", icon: "timer", to: "/?tab=focus", compactOnly: true },
  { key: "habits", label: "Habits", icon: "check", to: "/?tab=habits", compactOnly: true },
  { key: "review", label: "Review", icon: "insights", to: "/review" },
];

const CALENDAR_ITEM: NavItem = {
  key: "calendar",
  label: "Calendar",
  icon: "calendar_month",
  to: "/calendar",
};

const CHALLENGE_ITEM: NavItem = {
  key: "challenge",
  label: "Challenges",
  icon: "handshake",
  to: "/challenge",
};

/** Only for an account the journal is open to; the page and the server refuse everyone else anyway. */
const JOURNAL_ITEM: NavItem = {
  key: "journal",
  label: "Journal",
  icon: "mic",
  to: "/journal",
};

/** Only for the emails in ADMIN_EMAILS; the page refuses everyone else anyway. */
const ADMIN_ITEM: NavItem = {
  key: "admin",
  label: "Admin",
  icon: "admin_panel_settings",
  to: "/admin/challenges",
};

function navItemClass(isActive: boolean) {
  return [
    "flex w-full touch-target-coarse items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors short:justify-center short:px-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-share-onBg",
    isActive
      ? "bg-share-primary/10 text-share-primary font-semibold"
      : "text-share-onSurfaceVariant hover:bg-share-surfaceContainerHigh hover:text-share-onSurface",
  ].join(" ");
}

export function AppSidebar({ showCalendarLink = false, trailing }: AppSidebarProps) {
  const isAdmin = useIsAdmin();
  const journal = useJournalAccess();
  const { pathname, search } = useLocation();
  const activeKey = activeNavKey(pathname, search);
  // Challenges is always here, as it is on the phone's bar: a guest who opens
  // it is told how to take part.
  const items = [
    ...NAV_ITEMS,
    CHALLENGE_ITEM,
    ...(journal.allowed ? [JOURNAL_ITEM] : []),
    ...(showCalendarLink ? [CALENDAR_ITEM] : []),
    ...(isAdmin ? [ADMIN_ITEM] : []),
  ];

  return (
    <aside
      data-testid="app-sidebar"
      className="app-sidebar fixed left-0 top-0 z-40 hidden h-dvh shrink-0 flex-col border-r border-share-outlineVariant/25 bg-[#161a1d] md:flex short:flex"
    >
      {/* Brand */}
      <div className="flex items-center gap-2.5 px-5 py-5 border-b border-share-outlineVariant/15 short:hidden">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-share-primary/15">
          <span className="h-2.5 w-2.5 rounded-full bg-share-primary" />
        </div>
        <span className="font-shareHeadline font-black text-share-onBg tracking-tight text-lg leading-none">
          Deepblock
        </span>
      </div>

      {/* Nav links */}
      <nav aria-label="Sections" className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5 short:px-1.5 short:py-1.5">
        {items.map((item) => (
          <Link
            key={item.key}
            to={item.to}
            aria-current={activeKey === item.key ? "page" : undefined}
            aria-label={item.label}
            title={item.label}
            className={`${navItemClass(activeKey === item.key)} ${item.compactOnly ? "lg:hidden" : ""}`}
          >
            <MaterialIcon name={item.icon} className="shrink-0 text-[1.2rem]" />
            <span className="short:hidden">{item.label}</span>
          </Link>
        ))}
      </nav>

      {trailing && (
        <div className="px-3 pb-4 pt-2 border-t border-share-outlineVariant/15 short:hidden">
          <div className="flex items-center px-1 py-1">{trailing}</div>
        </div>
      )}
    </aside>
  );
}
