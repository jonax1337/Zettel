import { mount } from "svelte";
import Setup from "./Setup.svelte";
import "../app.css";
import "$lib/theme.svelte";

export default mount(Setup, { target: document.getElementById("app")! });
