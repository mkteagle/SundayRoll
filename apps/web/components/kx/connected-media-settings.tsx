"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KxErrorBanner } from "@/components/kx/states";

type Connection = { id: string; client_id: "family-vault" | "mellow"; album: string; expires_at: string };
const api = "/api/connected-media/connections";
const key = ["connected-media-grants"];

export function ConnectedMediaSettings({ userId }: { userId: string }) {
  const cache = useQueryClient();
  const queryKey = [...key, userId];
  const grants = useQuery({ queryKey, queryFn: async (): Promise<{ connections: Connection[] }> => {
    const response = await fetch(api, { cache: "no-store" });
    if (!response.ok) throw new Error("Connected apps could not be loaded.");
    return response.json();
  } });
  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`${api}/${id}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Couldn’t disconnect this app. Try again.");
    },
    onSuccess: () => cache.invalidateQueries({ queryKey }),
  });

  return <section className="kx-connection-section" id="connected-apps">
    <div className="kx-section-copy">
      <h2>Connected apps</h2>
      <p>Give an app read access to one album at a time. Disconnect an app to stop future access. Copies already imported into another app stay there.</p>
      <Link href="/docs/features/connected-apps">Connected apps setup guide</Link>
    </div>
    <div className="kx-connection-list">
      <div className="kx-connection">
        <span className="kx-provider-icon" aria-hidden="true">TV</span>
        <div><h3>Approve Mellow</h3><p>When Mellow shows a connection code on Apple TV, enter it here to approve an album.</p></div>
        <Link href="/connect?client_id=mellow" className="kx-button">Enter code</Link>
      </div>
      {grants.isPending && <p role="status">Loading connected apps…</p>}
      {grants.error && <KxErrorBanner detail={grants.error.message} onRetry={() => void grants.refetch()} />}
      {revoke.error && <p role="alert">{revoke.error.message}</p>}
      {grants.data?.connections.length === 0 && <p>No apps are connected to your albums yet.</p>}
      {grants.data?.connections.map(connection => {
        const app = connection.client_id === "mellow" ? "Mellow" : "Family Vault";
        return <div className="kx-connection" key={connection.id}>
          <span className="kx-provider-icon" aria-hidden="true">{app === "Mellow" ? "M" : "FV"}</span>
          <div>
            <h3>{app}</h3>
            <p>{connection.album} · Expires {new Date(connection.expires_at).toLocaleDateString()}</p>
          </div>
          <button type="button" className="kx-button" aria-label={`Disconnect ${app} from ${connection.album}`}
            disabled={revoke.isPending} onClick={() => revoke.mutate(connection.id)}>Disconnect</button>
        </div>;
      })}
    </div>
  </section>;
}
