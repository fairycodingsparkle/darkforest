// Talks to the server and remembers seats in this browser. Tokens go in headers, never in addresses.
export class ApiError extends Error {
  constructor(status, e) { super(e.message); this.status = status; this.code = e.code; this.details = e.details; }
}
export async function call(path, { body, token, method = body ? "POST" : "GET" } = {}) {
  const r = await fetch(path, {
    method, body: body && JSON.stringify(body),
    headers: { ...(body && { "content-type": "application/json" }), ...(token && { authorization: `Bearer ${token}` }) },
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, data?.error ?? { code: "http", message: `The server answered ${r.status}.` });
  return data;
}
const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
export const store = {
  seats: () => read("darkforest.seats") ?? {},
  seat: id => store.seats()[id],
  keep(id, seat) { localStorage.setItem("darkforest.seats", JSON.stringify({ ...store.seats(), [id]: { ...store.seat(id), ...seat } })); },
  drop(id) { const all = store.seats(); delete all[id]; localStorage.setItem("darkforest.seats", JSON.stringify(all)); localStorage.removeItem(`darkforest.draft.${id}`); },
  draft: id => read(`darkforest.draft.${id}`),
  keepDraft: (id, d) => localStorage.setItem(`darkforest.draft.${id}`, JSON.stringify(d)),
};
