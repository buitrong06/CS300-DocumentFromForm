// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OverviewScreen } from '../screens/OverviewScreen';
import type { MyAssignmentItem } from '../../features/tasks/types';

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
const mockListTemplates = vi.fn();
const mockListPendingPersonalImports = vi.fn();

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

vi.mock('../../features/template-authoring/api', () => ({
  listTemplates: (...args: unknown[]) => mockListTemplates(...args),
}));

vi.mock('../../features/library/api', () => ({
  listPendingPersonalImports: (...args: unknown[]) => mockListPendingPersonalImports(...args),
}));

function assignmentItem(id: number, status: MyAssignmentItem['assignment']['status'], overdue: boolean): MyAssignmentItem {
  return {
    task: {
      id, title: `Công việc ${id}`, workspace_id: 1, workspace_name: 'Ban Tổ chức',
      template_id: 2, template_name: 'Tờ trình', status: 'active', kind: 'task',
      due_at: null, created_at: '2026-12-10T00:00:00Z',
    },
    assignment: {
      id, status, overdue, task_id: id, assignee_id: 3, assignee_display_name: 'Người thử',
      updated_at: '2026-12-12T00:00:00Z', draft_id: id, latest_submission_id: null,
    },
  };
}

describe('OverviewScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListNotifications.mockResolvedValue({ items: [], next_cursor: null });
    mockListWorkspaces.mockResolvedValue({ items: [], next_cursor: null });
    mockListDrafts.mockResolvedValue([]);
    mockListTemplates.mockResolvedValue([]);
    mockListPendingPersonalImports.mockResolvedValue([]);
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
      expect(screen.getByText(/1 việc quá hạn và 0 việc cần sửa/)).toBeTruthy();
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
    expect(screen.getByRole('link', { name: '0 Bản nháp cá nhân' })).toBeTruthy();
    const starter = await screen.findByRole('navigation', { name: 'Bắt đầu với DocFill' });
    expect(within(starter).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Soạn văn bản cá nhân', 'Tạo Mẫu biểu', 'Lập Không gian làm việc',
    ]);
  });

  it.each([
    ['mẫu biểu', mockListTemplates],
    ['tài liệu đang chuẩn bị', mockListPendingPersonalImports],
  ])('waits for the library and keeps the normal Overview when it contains %s', async (_label, list) => {
    let resolveLibrary!: (items: { id: number }[]) => void;
    list.mockReturnValueOnce(new Promise((resolve) => { resolveLibrary = resolve; }));
    mockListMyAssignments.mockResolvedValue({ items: [], next_cursor: null });
    render(<MemoryRouter><OverviewScreen /></MemoryRouter>);

    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('navigation', { name: 'Bắt đầu với DocFill' })).toBeNull();
    await act(async () => resolveLibrary([{ id: 7 }]));
    expect(screen.getByRole('link', { name: 'Giao việc mới' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Bắt đầu với DocFill' })).toBeNull();
  });

  it('does not verify an empty account from a partial Workspace page', async () => {
    mockListMyAssignments.mockResolvedValue({ items: [], next_cursor: null });
    mockListWorkspaces.mockResolvedValue({ items: [], next_cursor: 'next' });
    render(<MemoryRouter><OverviewScreen /></MemoryRouter>);

    await screen.findByRole('link', { name: '0+ Không gian hoạt động' });
    expect(mockListTemplates).not.toHaveBeenCalled();
    expect(screen.queryByRole('navigation', { name: 'Bắt đầu với DocFill' })).toBeNull();
  });

  it('shows a partial dashboard error and checks the starter state after a retry', async () => {
    mockListMyAssignments.mockResolvedValue({ items: [], next_cursor: null });
    mockListDrafts.mockRejectedValueOnce(new Error('Offline'));
    render(<MemoryRouter><OverviewScreen /></MemoryRouter>);

    const alert = await screen.findByRole('alert');
    expect(screen.getByText('Chưa tải được bản nháp cá nhân.')).toBeTruthy();
    expect(screen.queryByText('Chưa có bản nháp cá nhân nào.')).toBeNull();
    expect(mockListTemplates).not.toHaveBeenCalled();

    fireEvent.click(within(alert).getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('navigation', { name: 'Bắt đầu với DocFill' })).toBeTruthy();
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
    expect(screen.getByRole('link', { name: /Quá hạn/ }).getAttribute('href')).toBe(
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

  it.each([{ cursor: 'more', partial: true }, { cursor: null, partial: false }])(
    'counts overdue and revision assignments separately with cursor $cursor',
    async ({ cursor, partial }) => {
      mockListMyAssignments.mockResolvedValue({
        items: [
          assignmentItem(1, 'revision_needed', false),
          assignmentItem(2, 'assigned', true),
          assignmentItem(3, 'revision_needed', true),
          ...Array.from({ length: 47 }, (_, index) => assignmentItem(index + 4, 'approved', false)),
        ],
        next_cursor: cursor,
      });
      render(<MemoryRouter><OverviewScreen /></MemoryRouter>);

      const overdue = await screen.findByRole('link', { name: '2 Quá hạn' });
      const revision = screen.getByRole('link', { name: '2 Cần sửa' });
      expect(overdue.getAttribute('href')).toBe('/app/tasks?overdue=1');
      expect(revision.getAttribute('href')).toBe('/app/tasks?status=revision_needed');
      expect(Boolean(screen.queryByText(/tính trên 50 mục đã tải/))).toBe(partial);
    },
  );

  it('reports failed assignment loading separately and retries just that source', async () => {
    mockListMyAssignments.mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ items: [assignmentItem(1, 'revision_needed', false)], next_cursor: null });
    render(<MemoryRouter><OverviewScreen /></MemoryRouter>);

    const queue = screen.getByRole('region', { name: 'Hàng chờ xử lý' });
    expect(await within(queue).findByText('Chưa tải được công việc của bạn.')).toBeTruthy();
    expect(screen.queryByText(/Không có việc quá hạn hay tồn đọng/)).toBeNull();
    expect(screen.queryByText('Chưa có công việc nào được giao cho bạn.')).toBeNull();
    expect(await screen.findByText('Chưa có thông báo mới.')).toBeTruthy();

    fireEvent.click(within(queue).getByRole('button', { name: 'Thử lại' }));
    expect(await within(queue).findByRole('link', { name: 'Công việc 1' })).toBeTruthy();
    expect(mockListMyAssignments).toHaveBeenCalledTimes(2);
    expect(mockListNotifications).toHaveBeenCalledTimes(1);
  });

  it('does not show a cleared queue when the first page has only closed items', async () => {
    mockListMyAssignments.mockResolvedValue({ items: [assignmentItem(1, 'approved', false)], next_cursor: 'more' });
    render(<MemoryRouter><OverviewScreen /></MemoryRouter>);

    expect(await screen.findByText('Chưa thấy việc đang mở trong các mục đã tải.')).toBeTruthy();
    expect(screen.queryByText('Bạn đã xử lý xong tất cả công việc đang mở.')).toBeNull();
  });

  it('retries both failed sources from the dashboard alert', async () => {
    mockListMyAssignments.mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ items: [assignmentItem(1, 'revision_needed', false)], next_cursor: null });
    mockListDrafts.mockRejectedValueOnce(new Error('Offline'));
    render(<MemoryRouter><OverviewScreen /></MemoryRouter>);

    const queue = screen.getByRole('region', { name: 'Hàng chờ xử lý' });
    expect(await within(queue).findByRole('alert')).toBeTruthy();
    const dashboardAlert = await screen.findByText('Chưa tải được một phần dữ liệu Tổng quan.');
    fireEvent.click(within(dashboardAlert.closest('[role="alert"]')!).getByRole('button', { name: 'Thử lại' }));

    expect(await within(queue).findByRole('link', { name: 'Công việc 1' })).toBeTruthy();
    expect(await screen.findByRole('link', { name: '0 Bản nháp cá nhân' })).toBeTruthy();
    expect(mockListMyAssignments).toHaveBeenCalledTimes(2);
    expect(mockListDrafts).toHaveBeenCalledTimes(2);
  });

  it('marks a previously loaded page as stale when a dashboard retry fails to refresh it', async () => {
    mockListMyAssignments.mockResolvedValueOnce({ items: [assignmentItem(1, 'revision_needed', false)], next_cursor: 'more' })
      .mockRejectedValueOnce(new Error('Offline'));
    mockListNotifications.mockRejectedValueOnce(new Error('Offline'));
    mockListWorkspaces.mockRejectedValueOnce(new Error('Offline'));
    mockListDrafts.mockRejectedValueOnce(new Error('Offline'));
    render(<MemoryRouter><OverviewScreen /></MemoryRouter>);

    expect(await screen.findByRole('link', { name: 'Công việc 1' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));
    const queue = screen.getByRole('region', { name: 'Hàng chờ xử lý' });
    expect(await within(queue).findByText(/Số liệu đang hiển thị là từ lần tải trước/)).toBeTruthy();
    expect(within(queue).getByRole('link', { name: 'Công việc 1' })).toBeTruthy();
    expect(screen.getByText(/tính trên 1 mục đã tải/)).toBeTruthy();
  });
});
