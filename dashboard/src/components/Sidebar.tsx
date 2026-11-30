import { NavLink } from "react-router-dom";
import { SignOutButton } from "./SignOutButton";
import styles from "./Sidebar.module.css";

const NAV = [
  { to: "/", label: "Live activity", end: true },
  { to: "/usage", label: "Usage & engagement", end: false },
  { to: "/hypotheses", label: "Hypotheses (Q1–Q4)", end: false },
  { to: "/errors", label: "Errors & health", end: false },
  { to: "/users", label: "Data & users", end: false },
];

export function Sidebar() {
  return (
    <nav className={styles.sidebar}>
      <p className={styles.brand}>PeachCourt Ops</p>
      <ul className={styles.nav}>
        {NAV.map(({ to, label, end }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              className={({ isActive }) =>
                `${styles.link} ${isActive ? styles.active : ""}`
              }
            >
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
      <SignOutButton className={styles.signOut} />
    </nav>
  );
}
