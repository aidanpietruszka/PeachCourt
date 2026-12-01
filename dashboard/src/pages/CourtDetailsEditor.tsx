import { useEffect, useState, type FormEvent } from "react";
import { collection, doc, getDocsFromServer, runTransaction, serverTimestamp, Timestamp } from "firebase/firestore";
import type { Court, OpeningHours } from "../../../src/types/types";
import { courtSurfaces, editableCourtHours, maxHoursRows, mergeCourtHours, missingCourtDetails, parseCourtCount, validateCourtHours } from "../../../src/utils/courtEditor";
import { auth, db } from "../firebase";
import { dashboardError } from "../utils/dashboardError";
import { logDashboardFailure } from "../utils/logDashboardFailure";
import common from "./UsagePage.module.css";
import styles from "./CourtDetailsEditor.module.css";

type CourtRecord = Court & { editedBy?: string; editedAt?: Timestamp };
const date = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium" });

function CourtForm({ court, editor, onSave }: { court: CourtRecord; editor?: string; onSave: (court: CourtRecord) => void }) {
  const [hours, setHours] = useState<OpeningHours[]>(editableCourtHours(court.openingHours));
  const [walkOnRules, setWalkOn] = useState(court.walkOnRules ?? "");
  const [reservationInfo, setReservation] = useState(court.reservationInfo ?? "");
  const [surface, setSurface] = useState(court.surfaces?.join(", ") ?? "");
  const [tennis, setTennis] = useState(String(court.tennisCourts ?? ""));
  const [pickleball, setPickleball] = useState(String(court.pickleballCourts ?? ""));
  const [hasLights, setLights] = useState(court.hasLights ?? null);
  const [pickleballLines, setLines] = useState(court.pickleballLines ?? null);
  const [failure, setFailure] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  function resetDraft(value: CourtRecord) {
    setHours(editableCourtHours(value.openingHours));
    setWalkOn(value.walkOnRules ?? "");
    setReservation(value.reservationInfo ?? "");
    setSurface(value.surfaces?.join(", ") ?? "");
    setTennis(String(value.tennisCourts ?? ""));
    setPickleball(String(value.pickleballCourts ?? ""));
    setLights(value.hasLights ?? null);
    setLines(value.pickleballLines ?? null);
  }

  function cancel() {
    resetDraft(court);
    setFailure("");
    setSaved(false);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setFailure("");
    setSaved(false);
    const tennisCourts = parseCourtCount(tennis);
    const pickleballCourts = parseCourtCount(pickleball);
    if (tennisCourts === undefined || pickleballCourts === undefined) {
      setFailure("Enter whole court counts of zero or more, or leave unknown counts blank.");
      return;
    }
    const openingHours = hours.map((row) => ({ ...row, days: row.days.trim() }));
    const changedHours = JSON.stringify(hours) !== JSON.stringify(editableCourtHours(court.openingHours));
    if (changedHours && !validateCourtHours(openingHours)) {
      setFailure("Use valid days and times. Closing time must be later than opening time.");
      return;
    }
    const surfaces = surface.split(",").map((item) => item.trim()).filter(Boolean);
    if (surface !== (court.surfaces?.join(", ") ?? "") && surfaces.some((item) => !courtSurfaces.some((value) => value === item))) {
      setFailure("Choose surfaces from Hard, Clay, Asphalt, Concrete, Paved, and Acrylic.");
      return;
    }
    const changes = {
      tennisCourts, pickleballCourts,
      ...(changedHours ? { openingHours: openingHours.length ? openingHours : null } : {}),
      walkOnRules: walkOnRules.trim() || null, reservationInfo: reservationInfo.trim() || null,
      surfaces: surfaces.length ? surfaces : null, hasLights, pickleballLines,
    };
    const editedBy = auth.currentUser?.uid;
    setBusy(true);
    try {
      if (!editedBy) throw new Error("Signed out");
      if (!navigator.onLine) throw new Error("Offline");
      const courtRef = doc(db, "courts", court.id);
      const patch = Object.fromEntries(Object.entries(changes).filter(([key, value]) =>
        JSON.stringify(value) !== JSON.stringify(court[key as keyof typeof changes] ?? null)));
      const updated = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(courtRef);
        if (!snapshot.exists()) throw new Error("Court missing");
        const current = { ...snapshot.data(), id: snapshot.id } as CourtRecord;
        const update = { ...patch };
        if (changedHours) {
          const merged = mergeCourtHours(editableCourtHours(court.openingHours), openingHours, editableCourtHours(current.openingHours));
          if (!merged) throw new Error("Hours changed since editing began");
          update.openingHours = merged.length ? merged : null;
        }
        transaction.update(courtRef, { ...update, editedBy, editedAt: serverTimestamp() });
        return { ...current, ...update, editedBy, editedAt: Timestamp.now() };
      });
      resetDraft(updated);
      onSave(updated);
      setSaved(true);
    } catch (error) {
      setFailure(dashboardError("save the court"));
      void logDashboardFailure("save_failed", "court-details", error);
    } finally {
      setBusy(false);
    }
  }

  function changeHours(index: number, key: keyof OpeningHours, value: string) {
    setHours((rows) => rows.map((row, position) => position === index ? { ...row, [key]: value } : row));
  }

  return <section className={common.card}>
    <h3>{court.name}</h3>
    <p>{court.address}{court.editedAt && ` · Last edited${editor ? ` by ${editor}` : ""} on ${date.format(court.editedAt.toDate())}`}</p>
    <form onSubmit={(event) => void save(event)}>
      <fieldset disabled={busy} className={styles.fields}>
        <div className={styles.hours}>
          <h4>Hours</h4>
          {!hours.length && <p>Missing — add hours (e.g. Daily 7 AM – 11 PM)</p>}
          {hours.map((row, index) => <div className={styles.hour} key={index}>
            <label>Days <input value={row.days} placeholder="Daily or Mon–Fri" onChange={(event) => changeHours(index, "days", event.target.value)} /></label>
            <label>Open <input type="time" value={row.open} onChange={(event) => changeHours(index, "open", event.target.value)} /></label>
            <label>Close <input type="time" value={row.close} onChange={(event) => changeHours(index, "close", event.target.value)} /></label>
            <button type="button" aria-label={`Remove hours row ${index + 1}`} onClick={() => setHours((rows) => rows.filter((_, position) => index !== position))}>Remove</button>
          </div>)}
          <button type="button" disabled={hours.length >= maxHoursRows} onClick={() => setHours((rows) => [...rows, { days: "Daily", open: "", close: "" }])}>Add hours</button>
        </div>
        <label>Walk-on rules <input value={walkOnRules} onChange={(event) => setWalkOn(event.target.value)} /></label>
        <label>Reservation info <input value={reservationInfo} onChange={(event) => setReservation(event.target.value)} /></label>
        <label>Surface <input value={surface} onChange={(event) => setSurface(event.target.value)} /></label>
        <label>Tennis courts <input inputMode="numeric" value={tennis} onChange={(event) => setTennis(event.target.value)} /></label>
        <label>Pickleball courts <input inputMode="numeric" value={pickleball} onChange={(event) => setPickleball(event.target.value)} /></label>
        {([
          ["Lights", hasLights, setLights], ["Pickleball lines", pickleballLines, setLines],
        ] as const).map(([label, value, change]) => <fieldset key={label} className={styles.options}>
          <legend>{label}</legend>
          {([[true, "Yes"], [false, "No"], [null, "Unknown"]] as const).map(([option, name]) => (
            <button key={name} type="button" aria-pressed={option === value} onClick={() => change(option)}>{name}</button>
          ))}
        </fieldset>)}
      </fieldset>
      {failure && <p role="alert">{failure}</p>}
      {saved && <p role="status">Court saved.</p>}
      <div className={styles.actions}>
        <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
        <p>Saved changes show in the app right away.</p>
      </div>
    </form>
  </section>;
}

export function CourtDetailsEditor({ editorNames }: { editorNames: Record<string, string> }) {
  const [courts, setCourts] = useState<CourtRecord[]>();
  const [query, setQuery] = useState("");
  const [missingOnly, setMissingOnly] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void getDocsFromServer(collection(db, "courts")).then((snapshot) => {
      if (!active) return;
      setCourts(snapshot.docs.map((item) => ({ ...item.data(), id: item.id }) as CourtRecord).sort((a, b) => a.name.localeCompare(b.name)));
    }).catch((error: unknown) => {
      if (!active) return;
      setFailed(true);
      void logDashboardFailure("listener_failed", "court-details", error);
    });
    return () => { active = false; };
  }, [attempt]);

  if (failed) return <section className={common.card} role="alert"><p>{dashboardError("load courts")}</p>
    <button type="button" onClick={() => { setFailed(false); setAttempt((count) => count + 1); }}>Try again</button></section>;
  if (!courts) return <p role="status">Loading courts…</p>;

  const rows = courts.map((court) => ({ court, missing: missingCourtDetails(court) }))
    .sort((a, b) => Number(Boolean(b.missing.length)) - Number(Boolean(a.missing.length)));
  const missingCount = rows.filter((row) => row.missing.length).length;
  const term = query.trim().toLowerCase();
  const filtered = rows.filter(({ court, missing }) =>
    (!missingOnly || missing.length) && `${court.name} ${court.address}`.toLowerCase().includes(term));
  const editing = courts.find((court) => court.id === selected) ?? filtered[0]?.court;

  return <div className={styles.layout}>
    <section className={common.card} aria-label="Court list">
      <h3>{courts.length} {courts.length === 1 ? "court" : "courts"}</h3>
      <label>Search courts <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <div className={styles.options}>
        <button type="button" aria-pressed={!missingOnly} onClick={() => setMissingOnly(false)}>All</button>
        <button type="button" aria-pressed={missingOnly} onClick={() => setMissingOnly(true)}>Missing details {missingCount}</button>
      </div>
      {filtered.length === 0 && <p>No courts match.</p>}
      <ul className={styles.list}>{filtered.map(({ court, missing }) => <li key={court.id}>
        <button type="button" aria-pressed={editing?.id === court.id} onClick={() => setSelected(court.id)}>
          {court.name}{missing.length > 0 && <small>{missing.join(", ")} missing</small>}
        </button>
      </li>)}</ul>
    </section>
    {editing && <CourtForm key={editing.id} court={editing} editor={editing.editedBy ? editorNames[editing.editedBy] : undefined} onSave={(saved) => {
      setSelected((current) => current ?? saved.id);
      setCourts((current) => current?.map((court) => court.id === saved.id ? saved : court));
    }} />}
  </div>;
}
