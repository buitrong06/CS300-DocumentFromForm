import { Outlet, useMatch } from "react-router-dom";

import { DevProfileSwitcher } from "../features/workspaces/DevProfileSwitcher";
import { Sidebar } from "./components/Sidebar";
import "./styles.css";
import "./live.css";

export function FigmaApp() {
  const isWorkspaceList = useMatch("/app/workspace");

  return (
    <div className="fapp-shell" lang="vi">
      <Sidebar />
      <main className="fapp-main fapp-live">
        {isWorkspaceList && <DevProfileSwitcher />}
        <div className="fapp-page-body"><Outlet /></div>
      </main>
    </div>
  );
}
