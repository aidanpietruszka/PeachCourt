import { Navigate, Route, Routes } from "react-router-dom";
import { useAdminAuth } from "./hooks/useAdminAuth";
import { SignInPage } from "./pages/SignInPage";
import { NoAccessPage } from "./pages/NoAccessPage";
import { dashboardError } from "./utils/dashboardError";
import { SignOutButton } from "./components/SignOutButton";
import { ShellPage } from "./pages/ShellPage";

export function App() {
  const status = useAdminAuth();
  if (status === "loading") return <p role="status">Checking dashboard access…</p>;
  if (status === "check-failed") {
    return (
      <main>
        <p role="alert">{dashboardError("check dashboard access")}</p>
        <button onClick={() => window.location.reload()}>Try again</button>
        <SignOutButton />
      </main>
    );
  }
  if (status === "no-access") return <NoAccessPage />;
  return (
    <Routes>
      <Route path="/sign-in" element={status === "admin" ? <Navigate to="/" replace /> : <SignInPage />} />
      <Route path="/*" element={status === "admin" ? <ShellPage /> : <Navigate to="/sign-in" replace />} />
    </Routes>
  );
}
