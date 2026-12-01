import { ErrorsHealthPage } from "./ErrorsHealthPage";
import { HypothesesPage } from "./HypothesesPage";
import { UsagePage } from "./UsagePage";
import { Outlet, Route, Routes } from "react-router-dom";
import { LiveActivityPage } from "./LiveActivityPage";
import { Sidebar } from "../components/Sidebar";
import styles from "./ShellPage.module.css";

function UsersPage() {
  return <main className={styles.main}><h2>Data &amp; users</h2></main>;
}

export function ShellPage() {
  return (
    <div className={styles.shell}>
      <Sidebar />
      <Routes>
        <Route index element={<LiveActivityPage />} />
        <Route path="usage" element={<UsagePage />} />
        <Route path="hypotheses" element={<HypothesesPage />} />
        <Route path="errors" element={<ErrorsHealthPage />} />
        <Route path="users" element={<UsersPage />} />
      </Routes>
      <Outlet />
    </div>
  );
}
