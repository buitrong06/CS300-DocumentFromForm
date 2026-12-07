import { Navigate, useLocation } from "react-router-dom";

export function WorkspaceSignIn() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to="/app/login" state={{ returnTo: `${pathname}${search}${hash}` }} replace />;
}
