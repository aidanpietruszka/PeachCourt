import { Outlet, Route, Routes } from "react-router-dom";
import { Sidebar } from "../components/Sidebar";
import styles from "./ShellPage.module.css";

function LiveActivityPage() {
  return <main className={styles.main}><h2>Live activity</h2></main>;
}

function UsagePage() {
  return <main className={styles.main}><h2>Usage &amp; engagement</h2></main>;
}

function HypothesesPage() {
  return <main className={styles.main}><h2>Hypotheses (Q1–Q4)</h2></main>;
}

function ErrorsPage() {
  return <main className={styles.main}><h2>Errors &amp; health</h2></main>;
}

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
        <Route path="errors" element={<ErrorsPage />} />
        <Route path="users" element={<UsersPage />} />
      </Routes>
      <Outlet />
    </div>
  );
}
