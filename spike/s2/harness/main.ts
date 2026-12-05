// Spike S2: mounts the unchanged time-tracking route; the switch picks local or HTTP.
import { mount } from "svelte";
import TimeTracking from "../../../src/routes/TimeTracking.svelte";
import "../../../src/app.css";
import "../../../src/lib/theme.svelte";

(globalThis as { __ZETTEL_TRANSPORT__?: string }).__ZETTEL_TRANSPORT__ =
  new URLSearchParams(location.search).get("transport") ?? "local";
mount(TimeTracking, { target: document.getElementById("app")! });
