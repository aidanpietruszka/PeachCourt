import { useEffect, useRef } from "react";
import { divIcon, latLngBounds, map, marker, tileLayer } from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Court } from "../../../src/types/types";
import { liveRange, type LiveReport } from "../utils/liveActivity";
import styles from "../pages/LiveActivityPage.module.css";

export function LiveCourtMap({ courts, reports, selected, select }: {
  courts: Court[];
  reports: Array<LiveReport & { age: number }>;
  selected: string | null;
  select: (id: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    const points = courts.filter((court) => Number.isFinite(court.latitude) && Number.isFinite(court.longitude));
    if (!container.current) return;
    const view = map(container.current, { scrollWheelZoom: false }).setView([33.749, -84.388], 12);
    tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(view);
    if (points.length) view.fitBounds(latLngBounds(points.map((court) => [court.latitude, court.longitude])), { padding: [24, 24], maxZoom: 14 });

    const pins = new Map<string, HTMLButtonElement>();
    for (const court of points) {
      const button = document.createElement("button");
      button.type = "button";
      button.onclick = (event) => {
        event.stopPropagation();
        select(court.id);
      };
      marker([court.latitude, court.longitude], {
        keyboard: false,
        icon: divIcon({ html: button, className: styles.pin, iconSize: [0, 0] }),
      }).addTo(view);
      pins.set(court.id, button);
    }
    buttons.current = pins;
    return () => {
      buttons.current.clear();
      view.remove();
    };
  }, [courts, select]);

  useEffect(() => {
    const byCourt = new Map(reports.map((report) => [report.id, report]));
    for (const court of courts) {
      const button = buttons.current.get(court.id);
      if (!button) continue;
      const report = byCourt.get(court.id);
      button.textContent = report ? liveRange(report.playerCount) : "—";
      button.title = report ? `${court.name} · ${report.age} min since last report` : `${court.name} · No live report`;
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-pressed", String(selected === court.id));
    }
  }, [courts, reports, selected]);

  return <div className={styles.map} ref={container} aria-label="Atlanta court map" />;
}
