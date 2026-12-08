import { mount } from "svelte";
import Admin from "./Admin.svelte";
import "../app.css";
import "$lib/theme.svelte";

export default mount(Admin, { target: document.getElementById("app")! });
