/** Data helpers for the Group B demo screens (Owner: TV2; delete with the mocks). */
import { useEffect, useState } from "react";

import { apiJson } from "../api/http";
import { demoPath } from "../../figma-app/demoMode";

export interface MockEnvelope {
  mock_data: boolean;
  mock_label: string;
}

export const MOCK_LABEL = "MOCK_DATA";

/** Fetch `<path>/mock` while demo mode is on, `<path>` otherwise. */
export async function loadMock<T>(path: string): Promise<T> {
  return apiJson<T>(demoPath(path));
}

export interface MockDataState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

export function useMockData<T>(path: string): MockDataState<T> {
  const [state, setState] = useState<MockDataState<T>>({
    data: null,
    loading: true,
    error: null,
  });

  useEffect(() => {
    let active = true;
    loadMock<T>(path)
      .then((data) => {
        if (active) setState({ data, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setState({
          data: null,
          loading: false,
          error: error instanceof Error ? error.message : "Không tải được dữ liệu minh hoạ.",
        });
      });
    return () => {
      active = false;
    };
  }, [path]);

  return state;
}
