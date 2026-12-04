"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

export function RecentLoadsRetry() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return <button type="button" disabled={pending}
    onClick={() => startTransition(() => router.refresh())}
    className="button-secondary min-h-11 rounded-md border border-line-strong px-4 py-2 font-medium hover:bg-surface disabled:opacity-50">
    {pending ? "Retrying…" : "Retry recent loads"}
  </button>;
}
