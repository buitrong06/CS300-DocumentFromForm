import { Button } from "@fluentui/react-components";
import { type FormEvent, Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import type {
  AssignmentView, CommentMentionInput, EntityId, MentionType, TaskCommentView,
} from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { useDemoMode } from "../../figma-app/demoMode";
import { TaskDiscussionMock } from "./TaskDiscussion.mock";
import { WorkspaceSignIn } from "./WorkspaceSignIn";
import { createTaskComment, listMentionOptions, listTaskComments, type MentionOption } from "./api";
import { commentSegments, insertMention, mentionsAfterEdit } from "./commentMentions";
import { usePagedList } from "./usePagedList";
import "./workspaces.css";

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
  if (!canViewDiscussion) return <p>Bạn không có quyền xem thảo luận của công việc này.</p>;
  if (assignmentId !== null && (!Number.isSafeInteger(assignmentId) || assignmentId <= 0)) {
    const sharedParams = new URLSearchParams(params);
    sharedParams.delete("assignmentId");
    return <p role="alert">Mã phân công không hợp lệ. <Link to={`?${sharedParams}`}>Về kênh chung</Link></p>;
  }

  const privateChannels = new Map(assignments.map((assignment) => [
    assignment.id, `Riêng · ${assignment.assignee_display_name}`,
  ]));
  if (myAssignmentId !== null && !privateChannels.has(myAssignmentId)) {
    privateChannels.set(myAssignmentId, "Riêng · Phân công của tôi");
  }
  if (assignmentId !== null && !privateChannels.has(assignmentId)) {
    privateChannels.set(assignmentId, "Kênh riêng");
  }

  return (
    <section className="workspace-flow" aria-label="Thảo luận công việc">
      <h2>Thảo luận</h2>
      <label className="workspace-field">
        Kênh thảo luận
        <select value={assignmentId ?? ""} onChange={(event) => {
          const updated = new URLSearchParams(params);
          updated.set("tab", "discussion");
          if (event.target.value) updated.set("assignmentId", event.target.value);
          else updated.delete("assignmentId");
          setParams(updated);
        }}>
          <option value="">Chung</option>
          {[...privateChannels].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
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
    <div className="workspace-flow">
      {list.loading && <p role="status">Đang tải thảo luận…</p>}
      {Boolean(list.error) && (
        <div role="alert">
          <p>{list.error instanceof Error ? list.error.message : "Không thể tải thảo luận."}</p>
          {list.error instanceof ApiError && list.error.status === 404 ? (
            <Link to={assignmentId === null ? "/app/tasks" : `/app/tasks/${taskId}?tab=discussion`}>
              {assignmentId === null ? "Về danh sách công việc" : "Về kênh chung"}
            </Link>
          ) : <Button onClick={list.reload}>Tải lại</Button>}
        </div>
      )}
      {list.page && (
        <>
          {comments.length === 0 && <p>Chưa có bình luận.</p>}
          {comments.length > 0 && (
            <ol className="workspace-list" aria-label="Lịch sử thảo luận">
              {comments.map((comment) => (
                <li key={comment.id}>
                  <strong>{comment.author_display_name}</strong>{" · "}
                  <time dateTime={comment.created_at}>{new Date(comment.created_at).toLocaleString("vi-VN")}</time>
                  <p className="workspace-comment-body">
                    {commentSegments(comment.body, comment.mentions).map(({ text, mention }, index) => {
                      if (mention?.type === "submission" && assignmentId !== null) {
                        return <Link key={index} to={`/app/tasks/${taskId}/submissions/${mention.id}`}>{text}</Link>;
                      }
                      if (mention?.type === "field" && mention.field_key && myDraftId !== null) {
                        return <Link key={index} to={`/app/drafts/${myDraftId}?field=${encodeURIComponent(mention.field_key)}`}>{text}</Link>;
                      }
                      return <Fragment key={index}>{text}</Fragment>;
                    })}
                  </p>
                </li>
              ))}
            </ol>
          )}
          {checkedHistory === null && list.page.next_cursor && (
            <Button disabled={list.loadingMore} onClick={() => void list.loadMore()}>Tải thêm bình luận</Button>
          )}
          {canComment && !readOnly ? (
            <form className="workspace-flow" onSubmit={(event) => void submit(event)}>
              <label className="workspace-field">
                Bình luận
                <textarea ref={textarea} disabled={pending} value={body} onChange={(event) => {
                  const next = event.target.value;
                  setMentions(mentionsAfterEdit(body, next, mentions));
                  setBody(next);
                }} />
              </label>
              {showPicker && !pending && (
                <MentionPicker taskId={taskId} assignmentId={assignmentId} onChoose={chooseMention} />
              )}
              <div className="workspace-actions">
                <Button type="button" disabled={pending} aria-expanded={showPicker} onClick={() => setShowPicker(!showPicker)}>
                  Nhắc đến
                </Button>
                {!mustCheckHistory ? (
                  <Button type="submit" appearance="primary" disabled={pending || !body.trim()}>
                    {pending ? "Đang gửi…" : "Gửi bình luận"}
                  </Button>
                ) : (
                  <Button type="button" disabled={pending} onClick={() => void checkHistory()}>
                    Kiểm tra lịch sử trước khi gửi lại
                  </Button>
                )}
              </div>
            </form>
          ) : <p>Thảo luận chỉ đọc.</p>}
        </>
      )}
      {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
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
    <div className="workspace-panel workspace-flow" aria-label="Gợi ý nhắc đến">
      <div className="workspace-actions">
        {assignmentId !== null && (
          <label className="workspace-field">
            Loại nhắc đến
            <select value={type} onChange={(event) => setType(event.target.value === "submission" ? "submission" : "field")}>
              <option value="field">Trường</option>
              <option value="submission">Bài nộp</option>
            </select>
          </label>
        )}
        <label className="workspace-field">
          Tìm {type === "field" ? "trường" : "bài nộp"}
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
      </div>
      {list.loading && <p role="status">Đang tải gợi ý…</p>}
      {Boolean(list.error) && <p role="alert">Không thể tải gợi ý. <Button onClick={list.reload}>Thử lại</Button></p>}
      {list.page?.items.length === 0 && <p>Không có kết quả.</p>}
      {Boolean(list.page?.items.length) && (
        <ul className="workspace-list">
          {list.page?.items.map((option) => (
            <li key={option.id}><Button type="button" onClick={() => onChoose(option)}>{option.label}</Button></li>
          ))}
        </ul>
      )}
      {list.page?.next_cursor && (
        <Button disabled={list.loadingMore} onClick={() => void list.loadMore()}>Tải thêm gợi ý</Button>
      )}
    </div>
  );
}
