"use client";

import { useEffect, useState } from "react";

/** Loading message with an elapsed-time counter, so a slow load never looks frozen. */
export default function StatusBanner({ text }: { text: string }) {
  const [since, setSince] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());

  // Restart the clock when the step changes (e.g. "Loading season…" -> "Loading session…").
  const step = text.startsWith("Loading") ? text : "retry";
  useEffect(() => {
    setSince(Date.now());
  }, [step]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const secs = Math.max(0, Math.floor((now - since) / 1000));
  const loading = text.startsWith("Loading");
  return (
    <p className="muted banner" role="status">
      <span className="spinner" aria-hidden /> {text}
      {loading && secs > 0 && ` ${secs}s`}
      {loading && secs >= 8 && (
        <span className="small">
          {" "}
          · Waiting for the free OpenF1 data service (30 requests/minute). Sessions you have opened before load instantly.
        </span>
      )}
    </p>
  );
}
