import { useState } from "react";
import { Link } from "react-router-dom";

import { MockBadge, MockError, MockLoading, MockNote } from "../../shared/demo/MockBadge";
import { useMockData, type MockEnvelope } from "../../shared/demo/mockData";

export interface MockWorkspaceCard {
  id: number;
  name: string;
  role: string;
  member_count: number;
}

export interface MockWorkspaces extends MockEnvelope {
  items: MockWorkspaceCard[];
}

const ROLE_CHIP: Record<string, string> = {
  admin: "fapp-chip fapp-chip-violet",
  member: "fapp-chip fapp-chip-gray",
};

/** Demo body for `WorkspacesPage` (Owner: TV1 in the real slice). */
export function WorkspacesPageMock() {
  const { data, loading, error } = useMockData<MockWorkspaces>("/api/workspaces");
  const [localItems, setLocalItems] = useState<MockWorkspaceCard[] | null>(null);
  const [name, setName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const items = localItems ?? data?.items ?? [];

  function create(): void {
    const trimmed = name.trim();
    if (trimmed === "") {
      setFormError("Tên workspace không được để trống.");
      return;
    }
    setLocalItems([
      ...items,
      { id: Date.now(), name: trimmed, role: "admin", member_count: 1 },
    ]);
    setName("");
    setFormError(null);
  }

  return (
    <section aria-label="Không gian làm việc">
      <div className="fapp-toolbar">
        <h2>Không gian làm việc</h2>
        <MockBadge label={data?.mock_label} />
      </div>
      <MockNote>Workspace tạo ở đây chỉ tồn tại trên màn hình minh hoạ.</MockNote>

      {loading && <MockLoading />}
      {error && <MockError message={error} />}

      <div className="fapp-toolbar">
        <input
          className="fapp-input"
          aria-label="Tên workspace mới"
          placeholder="Tên workspace mới"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button type="button" className="fapp-btn fapp-btn-primary" onClick={create}>
          Tạo workspace
        </button>
      </div>
      {formError && <p role="alert">{formError}</p>}

      <ul className="fapp-row-list">
        {items.map((workspace) => (
          <li className="fapp-row-item" key={workspace.id}>
            <div>
              <Link to={`/app/workspaces/${workspace.id}`}>
                <strong>{workspace.name}</strong>
              </Link>
              <p className="fapp-section-help">{workspace.member_count} thành viên</p>
            </div>
            <span className={ROLE_CHIP[workspace.role] ?? ROLE_CHIP.member}>{workspace.role}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
