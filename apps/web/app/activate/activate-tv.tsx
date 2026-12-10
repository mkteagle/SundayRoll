"use client";

import { useEffect, useState } from "react";

export function ActivateTV() {
  const [code, setCode] = useState("");
  const [account, setAccount] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const initialCode = new URLSearchParams(window.location.search).get("code");
    if (initialCode) setCode(initialCode.slice(0, 24));
    const controller = new AbortController();
    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(response => response.json())
      .then(user => setAccount(user.loggedIn ? user.display_name || user.username || "your account" : null))
      .catch(() => {
        if (!controller.signal.aborted) setAccount(null);
      });
    return () => controller.abort();
  }, []);

  function signIn() {
    const returnPath = code ? `/activate?code=${encodeURIComponent(code)}` : "/activate";
    window.location.assign(`/login?return=${encodeURIComponent(returnPath)}`);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!account) return signIn();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/tv/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_code: code }),
      });
      if (response.status === 401) {
        setAccount(null);
        signIn();
        return;
      }
      if (!response.ok) {
        const data = await response.json();
        setError(data.detail || "Couldn’t approve Apple TV. Try again.");
        return;
      }
      setApproved(true);
      window.history.replaceState(null, "", window.location.pathname);
    } catch {
      setError("Couldn’t reach your Sunday Roll server.");
    } finally {
      setBusy(false);
    }
  }

  if (approved) return <>
    <h1 id="tv-activate-title">Apple TV approved</h1>
    <p role="status">You can return to your TV to open Sunday Roll.</p>
  </>;

  return <>
    <h1 id="tv-activate-title">Enter TV code</h1>
    <p>Use the code shown on the Apple TV you want to sign in to.</p>
    <form onSubmit={submit}>
      <label htmlFor="tv-user-code">TV code</label>
      <input id="tv-user-code" autoCapitalize="characters" autoComplete="off" spellCheck={false}
        maxLength={24} required placeholder="XXXX-XXXX" value={code}
        onChange={event => setCode(event.target.value.toUpperCase())} />
      {account && <p>Signed in as {account}</p>}
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={account === undefined || busy}>
        {busy ? "Approving…" : account ? "Approve Apple TV" : "Sign in to continue"}
      </button>
    </form>
  </>;
}
