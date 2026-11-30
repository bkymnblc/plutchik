const BASE = import.meta.env.VITE_API ?? "/api";
let token = null;
export const setToken = (t) => (token = t);
export const imgUrl = (id) => `${BASE}/researcher/drawing/${id}?t=${token}`;

export async function api(path, { json, body, method, blob } = {}) {
  const r = await fetch(BASE + path, {
    method: method ?? (json || body ? "POST" : "GET"),
    headers: { ...(json && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
    body: json ? JSON.stringify(json) : body,
  });
  if (!r.ok) {
    const d = (await r.json().catch(() => ({}))).detail;
    throw new Error(typeof d === "string" ? d : "İstek başarısız oldu");
  }
  return blob ? r.blob() : r.json();
}
