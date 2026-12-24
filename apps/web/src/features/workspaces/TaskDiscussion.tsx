import { type FormEvent, Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import type {
  AssignmentView, CommentMentionInput, EntityId, MentionType, TaskCommentView,
} from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { useDemoMode } from "../../app/demoMode";
import { TaskDiscussionMock } from "./TaskDiscussion.mock";
import { WorkspaceSignIn } from "./WorkspaceSignIn";
import { createTaskComment, listMentionOptions, listTaskComments, type MentionOption } from "./api";
import { commentSegments, insertMention, mentionsAfterEdit } from "./commentMentions";
import { SkeletonList } from "../../shared/ui";
import { usePagedList } from "./usePagedList";
import "./TaskDiscussion.css";

function authorInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export interface TaskDiscussionProps {
  taskId: EntityId;
  myAssignmentId: EntityId | null;
  canViewDiscussion: boolean;
  canComment: boolean;
  /** The Task Assigner's authorized recipient list from Task Progress. */
  assignments?: readonly Pick<AssignmentView, "id" | "assignee_display_name">[];
  /** The viewer's own Draft, when exposed by TaskDetail.my_assignment. */
  myDraftId?: EntityId | null;
}

export function TaskDiscussion({
  taskId, myAssignmentId, canViewDiscussion, canComment, assignments = [], myDraftId = null,
}: TaskDiscussionProps) {
  if (useDemoMode()) {
    return (
      <TaskDiscussionMock
        taskId={taskId}
        myAssignmentId={myAssignmentId}
        canViewDiscussion={canViewDiscussion}
        canComment={canComment}
      />
    );
  }

  return (
    <TaskDiscussionReal
      taskId={taskId}
      myAssignmentId={myAssignmentId}
      canViewDiscussion={canViewDiscussion}
      canComment={canComment}
      assignments={assignments}
      myDraftId={myDraftId}
    />
  );
}

function TaskDiscussionReal({
  taskId, myAssignmentId, canViewDiscussion, canComment, assignments = [], myDraftId = null,
}: TaskDiscussionProps) {
  const [params, setParams] = useSearchParams();
  const selected = params.get("assignmentId");
  const assignmentId = selected === null ? null : Number(selected);
  if (!canViewDiscussion) {
    return (
      <section className="dsc-shell" aria-label="Thảo luận công việc">
        <div className="tsk-empty-card">
          <p>Bạn không có quyền xem thảo luận của công việc này.</p>
        </div>
      </section>
    );
  }
  if (assignmentId !== null && (!Number.isSafeInteger(assignmentId) || assignmentId <= 0)) {
    const sharedParams = new URLSearchParams(params);
    sharedParams.delete("assignmentId");
    return (
      <section className="dsc-shell" aria-label="Thảo luận công việc">
        <div className="dsc-alert-card" role="alert">
          <p>
            Mã phân công không hợp lệ.{" "}
            <Link className="app-back" to={`?${sharedParams}`}>
              Về kênh chung
            </Link>
          </p>
        </div>
      </section>
    );
  }

  const privateChannels = new Map(assignments.map((assignment) => [
    assignment.id, `Riêng: ${assignment.assignee_display_name}`,
  ]));
  if (myAssignmentId !== null && !privateChannels.has(myAssignmentId)) {
    privateChannels.set(myAssignmentId, "Riêng: Phân công của tôi");
  }
  if (assignmentId !== null && !privateChannels.has(assignmentId)) {
    privateChannels.set(assignmentId, "Kênh riêng");
  }
  const activeChannelLabel = assignmentId === null
    ? "Chung"
    : (privateChannels.get(assignmentId) ?? "Kênh riêng");

  return (
    <section className="dsc-shell" aria-label="Thảo luận công việc">
      <header className={`dsc-header${assignmentId !== null ? " is-private" : ""}`}>
        <div className="dsc-header-main">
          <div className="dsc-title-row">
            <h2>Thảo luận</h2>
            <span className={`dsc-scope-badge${assignmentId !== null ? " is-private" : ""}`}>
              {assignmentId === null ? "Kênh chung" : "Kênh riêng"}
            </span>
          </div>
          <p className="dsc-scope-note">
            {assignmentId === null
              ? "Trao đổi chung — mọi thành viên tham gia công việc đều xem được."
              : `Trao đổi riêng 1:1 (${activeChannelLabel}) — thành viên khác không thấy.`}
          </p>
        </div>

        <label className="dsc-channel-control">
          Kênh thảo luận
          <select
            className="app-input dsc-channel-select"
            value={assignmentId ?? ""}
            onChange={(event) => {
              const updated = new URLSearchParams(params);
              updated.set("tab", "discussion");
              if (event.target.value) updated.set("assignmentId", event.target.value);
              else updated.delete("assignmentId");
              setParams(updated);
            }}
          >
            <option value="">Chung</option>
            {[...privateChannels].map(([id, label]) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </select>
        </label>
      </header>
      <DiscussionChannel
        key={`${taskId}/${assignmentId ?? "shared"}`} taskId={taskId} assignmentId={assignmentId}
        canComment={canComment} myDraftId={myDraftId}
      />
    </section>
  );
}

function DiscussionChannel({ taskId, assignmentId, canComment, myDraftId }: {
  taskId: EntityId;
  assignmentId: EntityId | null;
  canComment: boolean;
  myDraftId: EntityId | null;
}) {
  const load = useCallback(
    (cursor: string | null, signal: AbortSignal) => listTaskComments(taskId, assignmentId, cursor, signal),
    [taskId, assignmentId],
  );
  const list = usePagedList(load);
  const [body, setBody] = useState("");
  const [mentions, setMentions] = useState<CommentMentionInput[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const [pending, setPending] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [mustCheckHistory, setMustCheckHistory] = useState(false);
  const [checkedHistory, setCheckedHistory] = useState<TaskCommentView[] | null>(null);
  const [posted, setPosted] = useState<TaskCommentView[]>([]);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const composerId = useId();
  const checkRequest = useRef<AbortController | null>(null);
  useEffect(() => () => checkRequest.current?.abort(), []);

  const currentComments = new Map(
    (checkedHistory ?? list.page?.items ?? []).map((comment) => [comment.id, comment]),
  );
  posted.forEach((comment) => currentComments.set(comment.id, comment));
  const comments = [...currentComments.values()].sort((a, b) => {
    // The API returns UTC ISO timestamps with up to six fractional digits.
    const left = a.created_at.replace(/(?:Z|\+00:00)$/, "");
    const right = b.created_at.replace(/(?:Z|\+00:00)$/, "");
    if (left === right) return a.id - b.id;
    return left < right ? -1 : 1;
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !body.trim() || mustCheckHistory || !canComment || readOnly || !list.page) return;
    setPending(true);
    setMessage(null);
    try {
      const comment = await createTaskComment(taskId, assignmentId, body, mentions);
      setPosted((previous) => [...previous, comment]);
      setBody("");
      setMentions([]);
      setShowPicker(false);
      setMessage({ error: false, text: "Đã gửi bình luận." });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setSignIn(true);
        return;
      }
      setMessage({ error: true, text: error instanceof Error ? error.message : "Không thể gửi bình luận." });
      if (!(error instanceof ApiError) || error.status >= 500) setMustCheckHistory(true);
      if (error instanceof ApiError && [403, 404].includes(error.status)) {
        if (error.status === 403) setReadOnly(true);
        list.reload();
      }
    } finally {
      setPending(false);
    }
  }

  async function checkHistory() {
    if (checkRequest.current) return;
    const request = new AbortController();
    checkRequest.current = request;
    setPending(true);
    try {
      const history: TaskCommentView[] = [];
      let cursor: string | null = null;
      do {
        const page = await load(cursor, request.signal);
        history.push(...page.items);
        cursor = page.next_cursor;
      } while (cursor !== null);
      setCheckedHistory(history);
      setMustCheckHistory(false);
      setMessage({ error: false, text: "Đã tải lại lịch sử. Kiểm tra bình luận trước khi gửi lại." });
    } catch (error) {
      if (!request.signal.aborted) {
        if (error instanceof ApiError && error.status === 401) {
          setSignIn(true);
          return;
        }
        setMessage({ error: true, text: error instanceof Error ? error.message : "Không thể tải lại lịch sử." });
        if (error instanceof ApiError && [403, 404].includes(error.status)) list.reload();
      }
    } finally {
      if (!request.signal.aborted) setPending(false);
      checkRequest.current = null;
    }
  }

  function chooseMention(option: MentionOption) {
    const input = textarea.current;
    if (!input) return;
    const next = insertMention(body, input.selectionStart, input.selectionEnd, mentions, option);
    setBody(next.body);
    setMentions(next.mentions);
    setShowPicker(false);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(next.caret, next.caret);
    });
  }

  if (signIn || (list.error instanceof ApiError && list.error.status === 401)) return <WorkspaceSignIn />;

  return (
    <div className="dsc-shell">
      {list.loading && !list.page && (
        <SkeletonList rows={4} label="Đang tải thảo luận…" />
      )}
      {Boolean(list.error) && (
        <div className="dsc-alert-card" role="alert">
          <p>{list.error instanceof Error ? list.error.message : "Không thể tải thảo luận."}</p>
          {list.error instanceof ApiError && list.error.status === 404 ? (
            <Link className="app-back" to={assignmentId === null ? "/app/tasks" : `/app/tasks/${taskId}?tab=discussion`}>
              {assignmentId === null ? "Về danh sách công việc" : "Về kênh chung"}
            </Link>
          ) : (
            <button type="button" className="app-btn app-btn-secondary app-btn-sm" onClick={list.reload}>
              Tải lại
            </button>
          )}
        </div>
      )}
      {list.page && (
        <>
          <div className="dsc-thread-card">
            {comments.length === 0 && (
              <div className="dsc-empty">
                <p>Chưa có bình luận.</p>
                <span>Bắt đầu trao đổi hoặc dùng nút Nhắc đến để gắn trường và bài nộp liên quan.</span>
              </div>
            )}
            {comments.length > 0 && (
              <ol className="dsc-thread-list" aria-label="Lịch sử thảo luận">
                {comments.map((comment) => (
                  <li key={comment.id} className="dsc-comment">
                    <div className="dsc-avatar" aria-hidden="true">
                      {authorInitials(comment.author_display_name)}
                    </div>
                    <div className="dsc-comment-content">
                      <div className="dsc-comment-meta">
                        <span className="dsc-author-name">{comment.author_display_name}</span>
                        <time className="dsc-comment-time" dateTime={comment.created_at}>
                          {new Date(comment.created_at).toLocaleString("vi-VN")}
                        </time>
                      </div>
                      <p className="dsc-comment-body">
                        {commentSegments(comment.body, comment.mentions).map(({ text, mention }, index) => {
                          if (mention?.type === "submission" && assignmentId !== null) {
                            return (
                              <Link
                                key={index}
                                className="dsc-mention-pill is-submission"
                                to={`/app/tasks/${taskId}/submissions/${mention.id}`}
                              >
                                {text}
                              </Link>
                            );
                          }
                          if (mention?.type === "field" && mention.field_key && myDraftId !== null) {
                            return (
                              <Link
                                key={index}
                                className="dsc-mention-pill is-field"
                                to={`/app/drafts/${myDraftId}?field=${encodeURIComponent(mention.field_key)}`}
                              >
                                {text}
                              </Link>
                            );
                          }
                          return <Fragment key={index}>{text}</Fragment>;
                        })}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {checkedHistory === null && list.page.next_cursor && (
              <div className="dsc-load-more">
                <button
                  type="button"
                  className="app-btn app-btn-secondary app-btn-sm"
                  disabled={list.loadingMore}
                  onClick={() => void list.loadMore()}
                >
                  Tải thêm bình luận
                </button>
              </div>
            )}
          </div>

          {canComment && !readOnly ? (
            <form className="dsc-composer" onSubmit={(event) => void submit(event)}>
              <div className="dsc-composer-label">
                <div className="dsc-composer-top">
                  <label htmlFor={composerId} className="dsc-composer-title">
                    Bình luận
                  </label>
                  <span className="dsc-composer-hint">Gắn trường hoặc bài nộp bằng nút Nhắc đến</span>
                </div>
                <textarea
                  id={composerId}
                  ref={textarea}
                  className="app-input dsc-textarea"
                  disabled={pending}
                  placeholder="Nhập nội dung trao đổi…"
                  value={body}
                  onChange={(event) => {
                    const next = event.target.value;
                    setMentions(mentionsAfterEdit(body, next, mentions));
                    setBody(next);
                  }}
                />
              </div>
              {showPicker && !pending && (
                <MentionPicker taskId={taskId} assignmentId={assignmentId} onChoose={chooseMention} />
              )}
              <div className="dsc-composer-actions">
                <button
                  type="button"
                  className="app-btn app-btn-secondary app-btn-sm"
                  disabled={pending}
                  aria-expanded={showPicker}
                  onClick={() => setShowPicker(!showPicker)}
                >
                  Nhắc đến
                </button>
                <div className="dsc-action-group">
                  {!mustCheckHistory ? (
                    <button
                      type="submit"
                      className="app-btn app-btn-primary app-btn-sm"
                      disabled={pending || !body.trim()}
                    >
                      {pending ? "Đang gửi…" : "Gửi bình luận"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="app-btn app-btn-primary app-btn-sm"
                      disabled={pending}
                      onClick={() => void checkHistory()}
                    >
                      Kiểm tra lịch sử trước khi gửi lại
                    </button>
                  )}
                </div>
              </div>
            </form>
          ) : (
            <p className="dsc-readonly-bar">Thảo luận chỉ đọc.</p>
          )}
        </>
      )}
      {message && (
        <p
          className={`dsc-feedback ${message.error ? "is-error" : "is-success"}`}
          role={message.error ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}

function MentionPicker({ taskId, assignmentId, onChoose }: {
  taskId: EntityId;
  assignmentId: EntityId | null;
  onChoose: (option: MentionOption) => void;
}) {
  const [type, setType] = useState<MentionType>("field");
  const [query, setQuery] = useState("");
  const load = useCallback(
    (cursor: string | null, signal: AbortSignal) =>
      listMentionOptions(taskId, assignmentId, type, query, cursor, signal),
    [taskId, assignmentId, type, query],
  );
  const list = usePagedList(load);
  return (
    <div className="dsc-mention-drawer" aria-label="Gợi ý nhắc đến">
      <div className="dsc-mention-controls">
        {assignmentId !== null && (
          <label className="dsc-mention-field">
            Loại nhắc đến
            <select
              className="app-input"
              value={type}
              onChange={(event) => setType(event.target.value === "submission" ? "submission" : "field")}
            >
              <option value="field">Trường</option>
              <option value="submission">Bài nộp</option>
            </select>
          </label>
        )}
        <label className="dsc-mention-field is-search">
          Tìm {type === "field" ? "trường" : "bài nộp"}
          <input
            type="search"
            className="app-input"
            placeholder={type === "field" ? "Nhập tên trường…" : "Nhập mã bài nộp…"}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      {list.loading && !list.page && (
        <SkeletonList rows={3} label="Đang tải gợi ý…" />
      )}
      {Boolean(list.error) && (
        <p className="dsc-feedback is-error" role="alert">
          Không thể tải gợi ý.{" "}
          <button type="button" className="app-btn app-btn-secondary app-btn-sm" onClick={list.reload}>
            Thử lại
          </button>
        </p>
      )}
      {list.page?.items.length === 0 && <p className="dsc-scope-note">Không có kết quả.</p>}
      {Boolean(list.page?.items.length) && (
        <ul className="dsc-mention-options">
          {list.page?.items.map((option) => (
            <li key={option.id}>
              <button
                type="button"
                className="dsc-mention-option"
                onClick={() => onChoose(option)}
              >
                {option.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.page?.next_cursor && (
        <button
          type="button"
          className="app-btn app-btn-secondary app-btn-sm"
          disabled={list.loadingMore}
          onClick={() => void list.loadMore()}
        >
          Tải thêm gợi ý
        </button>
      )}
    </div>
  );
}
