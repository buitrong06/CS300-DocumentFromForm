import { BrowserRouter } from "react-router-dom";

import { AuthProvider } from "../features/auth/AuthProvider";
import { AppToastProvider } from "../shared/ui";
import { AppRoutes } from "./routes";

export { AppRoutes } from "./routes";

export function App() {
  return (
    <AuthProvider>
      <AppToastProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AppToastProvider>
    </AuthProvider>
  );
}
