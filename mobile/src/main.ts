import { mount } from "svelte";
import App from "./App.svelte";
import "./app.css";
import "$lib/theme.svelte";
import { followSystemInsets } from "./system-bars";

followSystemInsets();

const app = mount(App, {
  target: document.getElementById("app")!,
});

export default app;
