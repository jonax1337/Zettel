<script lang="ts">
  import { Check } from "$lib/brand-icons";
  import { cn } from "$lib/utils";

  type Props = {
    steps: { id: string; label: string }[];
    current: string;
    /** Ids of the steps that are done: they show a check. */
    done: ReadonlySet<string>;
  };
  let { steps, current, done }: Props = $props();

  const index = $derived(steps.findIndex((s) => s.id === current));
</script>

<!-- Wide: every step named, the finished ones checked. Narrow: the current one and how far along. -->
<ol class="mb-7 hidden items-center gap-2 sm:flex" aria-label="Schritte der Einrichtung">
  {#each steps as step, i (step.id)}
    {@const isCurrent = step.id === current}
    {@const isDone = done.has(step.id) && !isCurrent}
    <li class="flex items-center gap-2 text-[13px] font-bold" aria-current={isCurrent ? "step" : undefined}>
      <span
        class={cn(
          "grid size-6 place-items-center rounded-full text-xs",
          isCurrent && "bg-primary text-primary-foreground",
          isDone && "bg-status-ok-bg text-status-ok",
          !isCurrent && !isDone && "border border-line-strong text-muted-foreground",
        )}
      >
        {#if isDone}<Check class="size-3.5" />{:else}{i + 1}{/if}
      </span>
      <span class={isCurrent ? "text-foreground" : "text-muted-foreground"}>{step.label}</span>
      {#if i < steps.length - 1}<span class="mx-1 h-px w-6 bg-border" aria-hidden="true"></span>{/if}
    </li>
  {/each}
</ol>

<div class="mb-6 sm:hidden">
  <p class="mb-2 text-[13px] font-bold">
    Schritt {index + 1} von {steps.length}<span class="font-normal text-muted-foreground">{" "}· {steps[index]?.label}</span>
  </p>
  <div class="flex gap-1.5" role="progressbar" aria-label="Fortschritt" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={index + 1}>
    {#each steps as step, i (step.id)}
      <div class={cn("h-1 flex-1 rounded-full", i <= index ? "bg-primary" : "bg-muted")}></div>
    {/each}
  </div>
</div>
