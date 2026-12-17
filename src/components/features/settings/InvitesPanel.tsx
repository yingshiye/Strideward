"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Ban, Check, Copy, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatAgo } from "@/lib/format/relative";
import { formatCode, inviteLink, readCreate, readInviteList, type InviteList } from "@/lib/invites/code";
import { cn } from "@/lib/utils";

/** Your invite codes: how many you have, who joined with each, and copy or revoke the unused ones. */
export function InvitesPanel({ initial }: { initial: InviteList }) {
  const router = useRouter();
  const [list, setList] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const joined = list.codes.filter((c) => c.usedAt).length;
  const left = Math.max(0, list.quota - list.codes.length);

  async function refresh() {
    const { data, error: e } = await getSupabaseBrowserClient().rpc("list_my_invites");
    if (!e) setList(readInviteList(data));
    router.refresh();
  }

  async function create() {
    setBusy(true);
    setError(null);
    const { data, error: e } = await getSupabaseBrowserClient().rpc("create_invite_code");
    const r = readCreate(e ? null : data);
    if (!r.ok) setError(r.reason === "quota" ? "You've used all your invites. Revoke an unused code to free a slot." : "Couldn't make a code. Try again.");
    await refresh();
    setBusy(false);
  }

  async function revoke(id: string) {
    setBusy(true);
    setError(null);
    const { error: e } = await getSupabaseBrowserClient().rpc("revoke_invite_code", { p_id: id });
    if (e) setError("Couldn't revoke that code. Try again.");
    await refresh();
    setBusy(false);
  }

  async function copyLink(code: string) {
    try {
      await navigator.clipboard.writeText(inviteLink(window.location.origin, code));
      setCopied(code);
      setTimeout(() => setCopied((c) => (c === code ? null : c)), 1800);
    } catch {
      setError("Couldn't copy. Select the code and copy it by hand.");
    }
  }

  return (
    <div className="rounded-lg border border-border bg-card px-4">
      <div className="flex items-center justify-between gap-3 border-b border-border py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex gap-1" role="img" aria-label={`${joined} of ${list.quota} invites used`}>
            {Array.from({ length: Math.min(list.quota, 12) }, (_, i) => (
              <span key={i} className={cn("size-2 rounded-full", i < joined ? "bg-success" : "bg-muted-foreground/30")} />
            ))}
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {joined} of {list.quota} used
          </span>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={create} disabled={busy || left === 0}>
          <Plus aria-hidden="true" /> New code
        </Button>
      </div>

      {list.codes.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">
          {list.quota === 0 ? "You don't have any invites yet." : "No codes yet. Make one and send the link to a friend."}
        </p>
      ) : (
        <table className="w-full table-fixed text-sm">
          <caption className="sr-only">Your invite codes</caption>
          <colgroup>
            <col className="w-[44%] sm:w-[34%]" />
            <col className="hidden sm:table-column sm:w-[30%]" />
            <col className="w-[34%] sm:w-[22%]" />
            <col className="w-[22%] sm:w-[14%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th scope="col" className="py-2 font-normal">Code</th>
              <th scope="col" className="hidden py-2 font-normal sm:table-cell">Joined</th>
              <th scope="col" className="py-2 font-normal">Status</th>
              <th scope="col" className="py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {list.codes.map((c) => (
              <tr key={c.id} className="border-b border-border last:border-b-0">
                <td className="py-2.5 pr-2 align-middle">
                  <span className="font-mono text-[13px] tracking-[0.06em]">{formatCode(c.code)}</span>
                  {c.usedByLabel && <span className="block truncate text-xs text-muted-foreground sm:hidden">{c.usedByLabel}</span>}
                </td>
                <td className="hidden py-2.5 pr-2 align-middle sm:table-cell">
                  {c.usedByLabel ? <span className="block truncate">{c.usedByLabel}</span> : <span className="text-muted-foreground">—</span>}
                </td>
                <td className="py-2.5 pr-2 align-middle">
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", c.usedAt ? "bg-success" : "bg-muted-foreground/40")} />
                    <span className="truncate">{c.usedAt ? `Used · ${formatAgo(new Date(c.usedAt))}` : "Unused"}</span>
                  </span>
                </td>
                <td className="py-2.5 text-right align-middle">
                  {!c.usedAt && (
                    <span className="inline-flex gap-0.5">
                      <Tooltip label={copied === c.code ? "Copied" : "Copy invite link"}>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Copy invite link for ${formatCode(c.code)}`} onClick={() => copyLink(c.code)}>
                          {copied === c.code ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                        </Button>
                      </Tooltip>
                      <Tooltip label="Revoke code">
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Revoke ${formatCode(c.code)}`} onClick={() => revoke(c.id)} disabled={busy}>
                          <Ban aria-hidden="true" />
                        </Button>
                      </Tooltip>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {error && (
        <p role="alert" className="border-t border-border py-3 text-sm text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
}
