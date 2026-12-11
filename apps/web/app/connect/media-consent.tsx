"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ScrollLoad } from "@/components/kx/scroll-load";

type Album = { id: string; name: string };
type AlbumPage = { items: Album[]; next_cursor: string | null };
const API = "/api/connected-media";

async function albums(search: string, after: string | null, signal: AbortSignal): Promise<AlbumPage> {
  const query = new URLSearchParams({ q: search });
  if (after) query.set("after", after);
  const response = await fetch(`${API}/albums?${query}`, { cache: "no-store", signal });
  if (response.status === 401) throw new Error("Sign in to SundayRoll to continue.");
  if (response.status === 403) throw new Error("A library administrator must approve this connection.");
  if (!response.ok) throw new Error("Couldn’t load your albums.");
  return response.json();
}

export function MediaConsent() {
  const params = useSearchParams();
  const client = params.get("client_id");
  if (client !== "family-vault" && client !== "mellow") {
    return <><h1>Connect an app</h1><p>Start from Family Vault or Mellow to request an album connection.</p></>;
  }
  return <ConsentForm key={params.toString()} client={client} params={params} />;
}

function ConsentForm({ client, params }: { client: "family-vault" | "mellow"; params: URLSearchParams }) {
  const mellow = client === "mellow";
  const app = mellow ? "Mellow" : "Family Vault";
  const [code, setCode] = useState("");
  const [album, setAlbum] = useState<Album>();
  const [query, setQuery] = useState("");
  const [list, setList] = useState<Album[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [action, setAction] = useState(false);
  const [approved, setApproved] = useState(false);
  const older = useRef<AbortController | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    setList([]);
    setNext(null);
    const timer = setTimeout(() => {
      void albums(query, null, controller.signal).then(page => {
        if (!controller.signal.aborted) {
          setList(page.items);
          setNext(page.next_cursor);
        }
      }).catch(error => {
        if (!controller.signal.aborted) setLoadError(error.message);
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    }, query ? 200 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
      older.current?.abort();
      older.current = null;
    };
  }, [query, retry]);

  const loadNext = useCallback(() => {
    if (!next || loading || older.current) return;
    const controller = new AbortController();
    older.current = controller;
    setLoading(true);
    void albums(query, next, controller.signal).then(page => {
      if (!controller.signal.aborted) {
        setList(items => [...items, ...page.items]);
        setNext(page.next_cursor);
      }
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) {
        setLoading(false);
        older.current = null;
      }
    });
  }, [loading, next, query]);

  async function act(allow: boolean) {
    if (action || (allow && !album)) return;
    setAction(true);
    setActionError("");
    try {
      const response = await fetch(`${API}/consent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: client,
          album_id: allow ? album?.id : undefined,
          user_code: code,
          allow,
          ...Object.fromEntries(["redirect_uri", "response_type", "scope", "state", "code_challenge", "code_challenge_method"]
            .map(key => [key, params.get(key) ?? ""])),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "This connection could not be completed.");
      if (!mellow && typeof result.redirect_to === "string") window.location.replace(result.redirect_to);
      else setApproved(true);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "This connection could not be completed.");
    } finally {
      setAction(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void act(true);
  }

  if (approved) return <><h1>{app} approved</h1><p role="status">Return to Mellow on your Apple TV to finish connecting.</p></>;

  return <>
    <h1>Connect {app}</h1>
    <p>Choose one album. {app} can {mellow ? "read its videos for playback" : "read and copy its photos and videos"}, including items added later. It cannot change your library.</p>
    <p>You can disconnect the app from SundayRoll at any time.</p>
    {loadError && <div role="alert">
      <p>{loadError}</p>
      {loadError.startsWith("Sign in") ? <a href={`/login?return=${encodeURIComponent(`/connect?${params}`)}`}>Sign in</a> :
        loadError.startsWith("Couldn’t") && <button type="button" onClick={() => setRetry(value => value + 1)}>Try again</button>}
    </div>}
    <form onSubmit={submit}>
      {mellow && <>
        <label htmlFor="mellow-code">Code shown in Mellow</label>
        <input id="mellow-code" required maxLength={24} autoCapitalize="characters" autoComplete="off" spellCheck={false}
          placeholder="XXXX-XXXX" value={code} onChange={event => setCode(event.target.value.toUpperCase())} />
      </>}
      <label htmlFor="album-query">Find an album</label>
      <input id="album-query" type="search" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} />
      <div className="album-choices" role="radiogroup" aria-label="Albums">
        {list.map(item => <label key={item.id}>
          <input type="radio" name="album" checked={album?.id === item.id} onChange={() => setAlbum(item)} />
          <span>{item.name}</span>
        </label>)}
        {next && !loading && !loadError && <ScrollLoad onReach={loadNext} scrollWithin=".album-choices" />}
        {loading && <p role="status">Loading albums…</p>}
        {!loading && !loadError && !list.length && <p>No matching albums.</p>}
      </div>
      {album && <p>Selected album <strong>{album.name}</strong></p>}
      {actionError && <p role="alert">{actionError}</p>}
      <button type="submit" disabled={action || !album}>{action ? "Working…" : `Allow ${app}`}</button>
      {!mellow && <button type="button" className="cancel" disabled={action} onClick={() => void act(false)}>Cancel</button>}
    </form>
  </>;
}
