/** Fetch JSON. When the API says OpenF1 is busy (503/502), wait and retry instead of failing. */
export async function getJSON<T>(url: string, onWait?: (msg: string) => void): Promise<T> {
  const RETRIES = 4;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url);
    const body = await r.json().catch(() => ({}));
    if (r.ok) return body as T;
    if ((r.status === 503 || r.status === 502) && attempt < RETRIES) {
      for (let s = 20; s > 0; s--) {
        onWait?.(`F1 data service is busy (free tier: 30 requests/min). Retrying in ${s}s…`);
        await new Promise((res) => setTimeout(res, 1000));
      }
      continue;
    }
    throw new Error(body.detail ?? `${r.status} ${r.statusText}`);
  }
}
