import { createBrowserRouter, RouterProvider } from "react-router-dom";

import { AuthProvider } from "../features/auth/AuthProvider";
import { AppToastProvider } from "../shared/ui";
import { AppRoutes } from "./routes";

const router = createBrowserRouter([{ path: "*", element: <AppRoutes /> }]);

export function App() {
  return (
    <AuthProvider>
      <AppToastProvider>
        <RouterProvider router={router} />
      </AppToastProvider>
    </AuthProvider>
  );
}
