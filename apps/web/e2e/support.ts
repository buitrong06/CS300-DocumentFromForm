import { readFileSync } from "node:fs";

import { type Browser, type Download,
  type Locator, expect, type Page } from "@playwright/test";

/** Helpers shared by the specs whose scenarios create their own data through the API. */
const API = `http://127.0.0.1:${process.env.E2E_API_PORT ?? "8000"}/api`;
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const ASSIGNER = "ws-assigner";
export const ASSIGNEE = "ws-assignee-b"; // also owns the uploads made by docxText()

interface Candidate {
  id: string;
  label: string;
  type: string;
  status: string;
  rules: Record<string, unknown>;
}
export interface Template {
  id: number;
  name: string;
  status: string;
  source_type: string;
  preset_id: number | null;
  review: {
    revision: number;
    blocks: { id: string; text: string }[];
    candidates: Candidate[];
  };
  fields: {
    field_key: string;
    label: string;
    field_type: string;
    choice_options?: { value: string }[];
  }[];
}
export interface Draft {
  id: number;
  title: string;
  version: number;
  field_values: Record<string, string>;
}

export function fixture(name: string): Buffer {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
}

export function send(uid: string, path: string, method = "GET", body?: unknown): Promise<Response> {
  return fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer dev:${uid}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export async function api<T>(uid: string, path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await send(uid, path, method, body);
  expect(response.ok, `${method} ${path} -> ${response.status}`).toBe(true);
  return (await response.json()) as T;
}

export async function uploadByApi(
  uid: string,
  content: Buffer,
  name: string,
  oneOff = false,
): Promise<Template> {
  const response = await fetch(`${API}/templates/uploaded-docx?one_off=${oneOff}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer dev:${uid}`,
      "Content-Type": DOCX_MIME,
      "X-Filename": encodeURIComponent(name),
    },
    body: new Uint8Array(content),
  });
  expect(response.ok, `upload ${name} -> ${response.status}`).toBe(true);
  return (await response.json()) as Template;
}

/** Upload with every Field approved; `rules` adds rules to a Field by its label. */
export async function approvedTemplate(
  uid: string,
  file: string,
  name: string,
  rules: Record<string, Record<string, unknown>> = {},
  oneOff = false,
): Promise<Template> {
  const created = await uploadByApi(uid, fixture(file), name, oneOff);
  const candidates = created.review.candidates.map((candidate) => ({
    ...candidate,
    status: "accepted",
    rules: { ...candidate.rules, ...rules[candidate.label] },
  }));
  return api(uid, `/templates/${created.id}/field-review`, "PUT", {
    revision: created.review.revision,
    candidates,
  });
}

export async function publishedTemplate(
  uid: string,
  name: string,
  rules: Record<string, Record<string, unknown>> = {},
): Promise<Template> {
  const { id } = await approvedTemplate(uid, "vb-02-cong-van-thue.docx", name, rules);
  return api(uid, `/templates/${id}/publish`, "POST");
}

export const PRESET = "Thể thức văn bản hành chính (Nghị định 30/2020/NĐ-CP)";

/** A published "Tờ trình" from the Decree 30 Preset: the Fields carry format rules and AI criteria. */
export function publishedToTrinh(uid: string, name: string): Promise<Template> {
  return publishedFromPreset(uid, "to_trinh", name);
}

/** The same for any document type of that Preset. */
export async function publishedFromPreset(
  uid: string,
  documentType: string,
  name: string,
): Promise<Template> {
  const presets = await api<{ id: number; name: string }[]>(uid, "/presets");
  const created = await api<Template>(uid, "/templates/from-preset", "POST", {
    preset_id: presets.find((preset) => preset.name === PRESET)!.id,
    document_type_key: documentType,
    name,
    org_constants: { issuing_org: "TRƯỜNG KIỂM THỬ", signer_title: "HIỆU TRƯỞNG" },
  });
  await api(uid, `/templates/${created.id}/field-review`, "PUT", {
    revision: created.review.revision,
    candidates: created.review.candidates.map((item) => ({ ...item, status: "accepted" })),
  });
  return api(uid, `/templates/${created.id}/publish`, "POST");
}

export async function draftFrom(
  uid: string,
  template: Template,
  title: string,
  values: Record<string, string> = {},
): Promise<Draft> {
  const { draft } = await api<{ draft: Draft }>(uid, `/templates/${template.id}/drafts`, "POST", {
    title,
  });
  return Object.keys(values).length ? saveDraft(uid, draft, values) : draft;
}

export async function saveDraft(
  uid: string,
  draft: Draft,
  values: Record<string, string>,
): Promise<Draft> {
  const saved = await api<{ draft: Draft }>(uid, `/drafts/${draft.id}`, "PUT", {
    expected_version: draft.version,
    field_values: { ...draft.field_values, ...values },
  });
  return saved.draft;
}

export function keyOf(template: Template, label: string): string {
  const field = template.fields.find((item) => item.label === label);
  expect(field, `Field "${label}"`).toBeDefined();
  return field!.field_key;
}

/** The app's own analyzer reads a downloaded DOCX back, so no zip library is needed. */
async function readBack(download: Download): Promise<Template> {
  return uploadByApi(ASSIGNEE, readFileSync(await download.path()), "tai-ve.docx", true);
}

export async function docxText(download: Download): Promise<string> {
  return (await readBack(download)).review.blocks.map((block) => block.text).join("\n");
}

/** The same with bold, italic and lists. */
export async function docxHtml(download: Download): Promise<string> {
  const { id } = await readBack(download);
  return (await send(ASSIGNEE, `/templates/${id}/source-preview`)).text();
}

/** A new Workspace of ASSIGNER's with these members; returns its id and their user ids. */
export async function workspaceWith(
  name: string,
  emails: string[],
  canAssign = true,
): Promise<{ id: number; memberIds: number[] }> {
  const { id } = await api<{ id: number }>(ASSIGNER, "/workspaces", "POST", { name });
  const memberIds: number[] = [];
  for (const email of emails) {
    const member = await api<{ user_id: number }>(ASSIGNER, `/workspaces/${id}/members`, "POST", {
      email,
      can_assign: canAssign,
    });
    memberIds.push(member.user_id);
  }
  return { id, memberIds };
}

export interface LiveWork {
  workspaceId: number;
  taskId: number;
  assignmentId: number;
  draftId: number;
  companyKey: string;
}
export type AssignedWork = LiveWork & { submissionId: number };

/** Only the assignee is told which Draft belongs to the Assignment. */
export async function myAssignment(
  uid: string,
  taskId: number,
): Promise<{ id: number; draft_id: number; status: string }> {
  const task = await api<{
    my_assignment: { id: number; draft_id: number; status: string };
  }>(uid, `/tasks/${taskId}`);
  return task.my_assignment;
}

/** A Task from ASSIGNER to ASSIGNEE in a Workspace of its own. */
export async function assignedTask(
  title: string,
  options: {
    dueAt?: Date;
    rules?: Record<string, Record<string, unknown>>;
    otherMembers?: string[];
  } = {},
): Promise<LiveWork> {
  const workspace = await workspaceWith(title, [
    "assignee-b@example.test",
    ...(options.otherMembers ?? []),
  ]);
  const template = await publishedTemplate(ASSIGNER, `${title}.docx`, options.rules);
  const { task } = await api<{ task: { id: number } }>(
    ASSIGNER,
    `/workspaces/${workspace.id}/tasks`,
    "POST",
    {
      template_id: template.id,
      title,
      assignee_ids: workspace.memberIds.slice(0, 1),
      due_at: options.dueAt?.toISOString() ?? null,
    },
  );
  const mine = await myAssignment(ASSIGNEE, task.id);
  return {
    workspaceId: workspace.id,
    taskId: task.id,
    assignmentId: mine.id,
    draftId: mine.draft_id,
    companyKey: keyOf(template, "Tên doanh nghiệp"),
  };
}

/** The same Task, submitted once. */
export async function submittedTask(title: string, company: string): Promise<AssignedWork> {
  const work = await assignedTask(title);
  return { ...work, submissionId: await submitCompany(work, company) };
}

/** The assignee edits "Tên doanh nghiệp" in their live Draft. */
export async function saveCompany(work: LiveWork, company: string): Promise<Draft> {
  const { draft } = await api<{ draft: Draft }>(ASSIGNEE, `/drafts/${work.draftId}`);
  return saveDraft(ASSIGNEE, draft, { [work.companyKey]: company });
}

/** The same edit followed by Submit; returns the new Submission id. */
export async function submitCompany(work: LiveWork, company: string): Promise<number> {
  const { version } = await saveCompany(work, company);
  const { submission } = await api<{ submission: { id: number } }>(
    ASSIGNEE,
    "/submissions",
    "POST",
    { assignment_id: work.assignmentId, expected_draft_version: version },
  );
  return submission.id;
}

export async function openAs(browser: Browser, uid: string, path: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  await context.addInitScript((value) => {
    window.localStorage.setItem("docfill.dev_persona_uid", value);
  }, uid);
  // Library thumbnails queue on the renderer and can hold up the next page for seconds.
  await context.route(/\/api\/(templates|drafts)\/\d+\/preview(\?|$)/, (route) => route.abort());
  const page = await context.newPage();
  await page.goto(path);
  return page;
}

export const toast = (page: Page) => page.locator(".app-toast-title-text");
export const button = (page: Page | Locator, name: string) =>
  page.getByRole("button", { name, exact: true });
