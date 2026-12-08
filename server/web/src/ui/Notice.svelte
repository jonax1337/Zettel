<script lang="ts">
  import type { Snippet } from "svelte";
  import { AlertTriangle, CheckCircle2, Info, XCircle } from "$lib/brand-icons";
  import { cn } from "$lib/utils";

  type Props = {
    tone?: "info" | "ok" | "warning" | "bad";
    children: Snippet;
    class?: string;
  };
  let { tone = "info", children, class: klass }: Props = $props();

  const icons = { info: Info, ok: CheckCircle2, warning: AlertTriangle, bad: XCircle };
  const tones = {
    info: "bg-surface text-foreground",
    ok: "bg-status-ok-bg text-status-ok",
    warning: "bg-status-warn-bg text-status-warn",
    bad: "bg-status-bad-bg text-status-bad",
  };
  const Icon = $derived(icons[tone]);
</script>

<div role={tone === "bad" ? "alert" : "note"} class={cn("flex gap-2.5 rounded-lg px-3.5 py-3 text-[13px] leading-relaxed", tones[tone], klass)}>
  <Icon class="mt-0.5 size-4 shrink-0" />
  <div class="min-w-0">{@render children()}</div>
</div>
