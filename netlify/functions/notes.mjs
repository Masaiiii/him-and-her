// The note wall on Netlify: one note per visitor, kept in Netlify Blobs.
// GET lists the notes, newest first. POST pins or updates your note. DELETE takes it down.
// Each visitor's browser holds a random id and a secret token; only the token's hash is stored,
// and only the same token can change or remove that note.
import { getStore } from "@netlify/blobs";

export const config = { path: "/api/notes" };

const MAX_NOTES = 500;
const SHOWN = 120;
const ID = /^[a-z0-9]{16,64}$/i;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const hash = async (text) => {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

export default async (req) => {
  const store = getStore({ name: "notes", consistency: "strong" });

  if (req.method === "GET") {
    const { blobs } = await store.list();
    const notes = (
      await Promise.all(
        blobs.map(async ({ key }) => {
          const v = await store.get(key, { type: "json" });
          return v && { id: key, from: v.from, message: v.message, at: v.at };
        }),
      )
    )
      .filter(Boolean)
      .sort((a, b) => b.at - a.at)
      .slice(0, SHOWN);
    return json({ notes });
  }

  if (req.method !== "POST" && req.method !== "DELETE") return json({ error: "method_not_allowed" }, 405);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const id = String(body?.id ?? "");
  const token = body?.token;
  if (!ID.test(id) || typeof token !== "string" || token.length < 16 || token.length > 128) {
    return json({ error: "bad_request" }, 400);
  }

  const prev = await store.get(id, { type: "json" });
  const tokenHash = await hash(token);
  if (prev && prev.token !== tokenHash) return json({ error: "forbidden" }, 403);

  if (req.method === "DELETE") {
    if (prev) await store.delete(id);
    return json({ ok: true });
  }

  const from = String(body.from ?? "").trim().slice(0, 40);
  const message = String(body.message ?? "").trim().slice(0, 400);
  if (!from || !message) return json({ error: "bad_request" }, 400);
  if (!prev) {
    const { blobs } = await store.list();
    if (blobs.length >= MAX_NOTES) return json({ error: "quota_exceeded" }, 429);
  }
  await store.setJSON(id, { from, message, at: Date.now(), token: tokenHash });
  return json({ ok: true });
};
