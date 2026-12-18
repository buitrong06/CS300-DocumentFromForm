import type { FluentIcon } from "@fluentui/react-icons";
import {
  Clipboard24Regular,
  Desk24Regular,
  DocumentSettings20Regular,
  Home24Regular,
  MailInbox24Regular,
  TaskListSquareLtr24Regular,
} from "@fluentui/react-icons";

/** URL paths and navigation metadata for the Figma-matched application under /app/*. */
export type FigmaRoutePath =
  | '/app'
  | '/app/overview'
  | '/app/forms'
  | '/app/forms/new'
  | '/app/forms/extract'
  | '/app/forms/config'
  | '/app/forms/checklist'
  | '/app/forms/finalize'
  | '/app/tasks'
  | '/app/tasks/assign'
  | '/app/tasks/fill'
  | '/app/tasks/check'
  | '/app/tasks/export'
  | '/app/presets'
  | '/app/inbox'
  | '/app/workspace'
  | '/app/workspaces'
  | '/app/profile'
  | '/app/login';

export interface SidebarNavItem {
  id: 'overview' | 'workspaces' | 'forms' | 'tasks' | 'inbox' | 'presets';
  label: string;
  icon: FluentIcon;
  path: FigmaRoutePath;
  matchPrefixes: string[];
}

/**
 * Contextual return-navigation metadata passed via React Router `location.state`
 * so cross-route transitions (Overview/Workspace/Inbox -> Task -> Subtask/Draft)
 * preserve where the user came from and keep the Sidebar anchor stable.
 */
export interface NavBackState {
  backTo?: string;
  backLabel?: string;
  navSection?: SidebarNavItem['id'];
}

export function readNavBackState(state: unknown): NavBackState | null {
  if (!state || typeof state !== 'object') return null;
  const candidate = state as Record<string, unknown>;
  const backTo = typeof candidate.backTo === 'string' ? candidate.backTo : undefined;
  const backLabel = typeof candidate.backLabel === 'string' ? candidate.backLabel : undefined;
  const navSection =
    typeof candidate.navSection === 'string'
      ? (candidate.navSection as SidebarNavItem['id'])
      : undefined;
  if (!backTo && !backLabel && !navSection) return null;
  return { backTo, backLabel, navSection };
}

export const SIDEBAR_NAV_ITEMS: SidebarNavItem[] = [
  {
    id: 'overview',
    label: 'Tổng quan',
    icon: Home24Regular,
    path: '/app/overview',
    matchPrefixes: ['/app/overview'],
  },
  {
    id: 'workspaces',
    label: 'Không gian làm việc',
    icon: Desk24Regular,
    path: '/app/workspaces',
    matchPrefixes: ['/app/workspaces'],
  },
  {
    id: 'forms',
    label: 'Biểu mẫu',
    icon: Clipboard24Regular,
    path: '/app/forms',
    matchPrefixes: ['/app/forms', '/app/drafts/'],
  },
  {
    id: 'tasks',
    label: 'Việc của tôi',
    icon: TaskListSquareLtr24Regular,
    path: '/app/tasks',
    matchPrefixes: ['/app/tasks'],
  },
  {
    id: 'inbox',
    label: 'Thông báo',
    icon: MailInbox24Regular,
    path: '/app/inbox',
    matchPrefixes: ['/app/inbox'],
  },
  {
    id: 'presets',
    label: 'Preset',
    icon: DocumentSettings20Regular,
    path: '/app/presets',
    matchPrefixes: ['/app/presets'],
  },
];
