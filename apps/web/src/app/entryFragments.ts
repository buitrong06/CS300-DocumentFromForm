import { useEffect } from "react";
import { useLocation } from "react-router-dom";

export const PERSONAL_DOCUMENT_ENTRY = "them-tai-lieu-ca-nhan";
export const WORKSPACE_CREATE_ENTRY = "tao-khong-gian-lam-viec";

/** Focus the destination after its lazy route has mounted. */
export function useFocusFragment(id: string) {
  const { hash, key } = useLocation();
  useEffect(() => {
    if (hash === `#${id}`) document.getElementById(id)?.focus();
  }, [hash, id, key]);
}
