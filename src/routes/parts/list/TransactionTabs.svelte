<script lang="ts">
  import { Tabs } from "$lib/ui";

  type Props = { active: "/transactions" | "/flat-rates" };
  let { active }: Props = $props();

  const items = [
    { href: "/transactions", label: "Vorgänge" },
    { href: "/flat-rates", label: "Pauschalen" },
  ];
</script>

<Tabs {items} {active} ariaLabel="Vorgänge" />
