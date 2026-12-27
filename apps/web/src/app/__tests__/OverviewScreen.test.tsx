// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OverviewScreen } from '../screens/OverviewScreen';

vi.mock('../../features/auth/useAuth', () => ({
  useAuth: () => ({
    mode: 'dev',
    user: { display_name: 'Phó ban Chi', email: 'chi@example.test' },
  }),
}));

const mockListMyAssignments = vi.fn();
const mockListNotifications = vi.fn();
const mockListWorkspaces = vi.fn();
const mockListDrafts = vi.fn();

vi.mock('../../features/tasks/api', () => ({
  listMyAssignments: (...args: unknown[]) => mockListMyAssignments(...args),
}));

vi.mock('../../features/apply-inbox/api', () => ({
  listNotifications: (...args: unknown[]) => mockListNotifications(...args),
}));

vi.mock('../../features/workspaces/api', () => ({
  listWorkspaces: (...args: unknown[]) => mockListWorkspaces(...args),
}));

vi.mock('../../features/document-filling/api', () => ({
  listDrafts: (...args: unknown[]) => mockListDrafts(...args),
}));

describe('OverviewScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders prioritized assignments and notifications without personal drafts or workspace lists', async () => {
    mockListMyAssignments.mockResolvedValue({
      items: [
        {
          task: {
            id: 10,
            workspace_id: 1,
            workspace_name: 'Ban Tổ chức',
            template_id: 2,
            template_name: 'Tờ trình',
            title: 'Hoàn thiện tờ trình',
            kind: 'task',
            status: 'active',
            due_at: '2026-12-20T00:00:00Z',
            created_at: '2026-12-10T00:00:00Z',
            assigner_display_name: 'Trưởng ban Bình',
          },
          assignment: {
            id: 1,
            task_id: 10,
            assignee_id: 3,
            assignee_display_name: 'Phó ban Chi',
            status: 'in_progress',
            overdue: true,
            updated_at: '2026-12-12T00:00:00Z',
            draft_id: 42,
            latest_submission_id: null,
          },
        },
      ],
      next_cursor: null,
    });
    mockListNotifications.mockResolvedValue({
      items: [
        {
          id: 9,
          event_type: 'AssignmentCreated',
          task_id: 10,
          submission_id: null,
          title: 'Bạn được giao công việc mới',
          occurred_at: '2026-12-12T09:00:00Z',
          href: '/app/tasks/10',
        },
      ],
      next_cursor: null,
    });
    mockListWorkspaces.mockResolvedValue({
      items: [
        {
          id: 1,
          slug: 'ban-to-chuc',
          name: 'Ban Tổ chức',
          created_at: '2026-12-01T00:00:00Z',
          membership: { role: 'member', can_assign: false },
          capabilities: { can_manage_members: false, can_assign: false },
        },
      ],
      next_cursor: null,
    });
    mockListDrafts.mockResolvedValue([
      {
        id: 77,
        template_id: 2,
        owner_id: 3,
        title: 'Bản nháp cá nhân MHX',
        is_personal: true,
        version: 2,
        updated_at: '2026-12-12T10:00:00Z',
      },
    ]);

    render(
      <MemoryRouter>
        <OverviewScreen />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Xin chào, Phó ban Chi')).toBeTruthy();
      expect(screen.getByText(/1 việc cần xử lý, trong đó 1 việc đã quá hạn/)).toBeTruthy();
    });
    expect(screen.getByRole('link', { name: 'Giao việc mới' }).getAttribute('href')).toBe(
      '/app/tasks/assign',
    );
    expect(screen.getByRole('link', { name: 'Hoàn thiện tờ trình' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Điền biểu mẫu' }).getAttribute('href')).toBe(
      '/app/drafts/42',
    );
    expect(screen.getByRole('link', { name: 'Bạn được giao công việc mới' })).toBeTruthy();

    // The personal drafts and workspaces list panels are gone from the dashboard
    // (the KPI cards that only link to the full pages remain).
    expect(screen.queryByLabelText('Bản nháp cá nhân')).toBeNull();
    expect(screen.queryByLabelText('Không gian làm việc')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Quản lý' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Tất cả' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Bản nháp cá nhân MHX' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Ban Tổ chức' })).toBeNull();
  });

  it('renders an actionable empty state when user has no assignments or notifications', async () => {
    mockListMyAssignments.mockResolvedValue({ items: [], next_cursor: null });
    mockListNotifications.mockResolvedValue({ items: [], next_cursor: null });
    mockListWorkspaces.mockResolvedValue({ items: [], next_cursor: null });
    mockListDrafts.mockResolvedValue([]);

    render(
      <MemoryRouter>
        <OverviewScreen />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Chưa có công việc nào được giao cho bạn.')).toBeTruthy();
    });
    expect(screen.getByText('Chưa có thông báo mới.')).toBeTruthy();
    expect(screen.queryByText('Chưa có bản nháp cá nhân nào.')).toBeNull();
  });

  it('excludes cancelled assignments from the active action queue, separates the due box, and links KPI tiles', async () => {
    mockListMyAssignments.mockResolvedValue({
      items: [
        {
          task: {
            id: 10,
            workspace_id: 1,
            workspace_name: 'Ban Tổ chức',
            template_id: 2,
            template_name: 'Tờ trình',
            title: 'Việc đang cần làm',
            kind: 'subtask',
            status: 'active',
            due_at: '2026-12-25T00:00:00Z',
            created_at: '2026-12-10T00:00:00Z',
            assigner_display_name: 'Trưởng ban Bình',
          },
          assignment: {
            id: 1,
            task_id: 10,
            assignee_id: 3,
            assignee_display_name: 'Phó ban Chi',
            status: 'assigned',
            overdue: false,
            updated_at: '2026-12-12T00:00:00Z',
            draft_id: 42,
            latest_submission_id: null,
          },
        },
        {
          task: {
            id: 11,
            workspace_id: 1,
            workspace_name: 'Ban Tổ chức',
            template_id: 2,
            template_name: 'Tờ trình',
            title: 'Việc cũ đã hủy',
            kind: 'task',
            status: 'cancelled',
            due_at: '2026-12-20T00:00:00Z',
            created_at: '2026-12-09T00:00:00Z',
            assigner_display_name: 'Trưởng ban Bình',
          },
          assignment: {
            id: 2,
            task_id: 11,
            assignee_id: 3,
            assignee_display_name: 'Phó ban Chi',
            status: 'cancelled',
            overdue: false,
            updated_at: '2026-12-11T00:00:00Z',
            draft_id: 43,
            latest_submission_id: null,
          },
        },
      ],
      next_cursor: null,
    });
    mockListNotifications.mockResolvedValue({ items: [], next_cursor: null });
    mockListWorkspaces.mockResolvedValue({ items: [], next_cursor: null });
    mockListDrafts.mockResolvedValue(
      Array.from({ length: 6 }, (_, idx) => ({
        id: 100 + idx,
        template_id: 2,
        template_name: 'Tờ trình',
        title: `Bản nháp #${idx + 1}`,
        version: 1,
        created_at: '2026-12-12T10:00:00Z',
        updated_at: '2026-12-12T10:00:00Z',
      })),
    );

    render(
      <MemoryRouter>
        <OverviewScreen />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Việc đang cần làm' })).toBeTruthy();
    });
    expect(screen.queryByText('Việc cũ đã hủy')).toBeNull();
    expect(screen.getByText(/Đã ẩn 1 việc đã hoàn tất hoặc đã hủy/)).toBeTruthy();
    expect(screen.getByText('Việc con')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Quá hạn \/ Cần sửa/ }).getAttribute('href')).toBe(
      '/app/tasks?overdue=1',
    );
    // Shows full draft count (6) rather than sliced preview count (4)
    expect(screen.getByRole('link', { name: /6.*Bản nháp cá nhân/s })).toBeTruthy();

    // Deadline is plain text directly beneath the submit button, not in the metadata row.
    const dueText = screen.getByText(/^Hạn nộp /);
    expect(dueText.className).toBe('ov-due');
    expect(dueText.tagName).toBe('SPAN');
    const row = dueText.closest('li');
    expect(row).not.toBeNull();
    const submitLink = row?.querySelector('a.app-btn');
    expect(submitLink).not.toBeNull();
    expect(submitLink?.textContent).toBe('Điền biểu mẫu');
    const cta = submitLink?.parentElement?.parentElement;
    expect(cta?.className).toBe('ov-row-cta');
    expect([...(cta?.children ?? [])]).toEqual([submitLink?.parentElement, dueText]);
    expect(row?.querySelector('.ov-row-meta')?.textContent).not.toContain('Hạn');

    // No interpunct separators anywhere on the dashboard.
    expect(row?.textContent).not.toContain('·');
  });
});
