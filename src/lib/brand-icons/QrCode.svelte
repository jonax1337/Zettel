<script lang="ts">
  import BrandIcon from "./BrandIcon.svelte";
  import { QrCodeNode } from "./nodes";
  import type { IconProps } from "./types";

  let props: IconProps = $props();
</script>

<BrandIcon {...props} nodes={QrCodeNode} iconName="QrCode" />
