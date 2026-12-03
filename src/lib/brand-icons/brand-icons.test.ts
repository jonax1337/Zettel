import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import inventory from "../../../branding/buerofreund/ui-icons/app-icon-inventory.json";
import * as icons from "./index";

const pathData = (body: string) => [...body.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]).join(" ");

describe("brand icon replacement contract", () => {
  it("renders every icon imported by the app under the same export name", () => {
    for (const { name } of inventory.icons) {
      const component = icons[name as keyof typeof icons];
      expect(component, name).toBeTypeOf("function");
      const { body } = render(component);
      expect(body, name).toContain('viewBox="0 0 256 256"');
      expect(body, name).toContain('aria-hidden="true"');
      expect(body, name).toMatch(/<path\b/);
    }
  });

  it("preserves existing SVG properties and supports accessible labels", () => {
    const { body } = render(icons.FileText, {
      props: {
        size: 32,
        color: "#F06B53",
        class: "size-5 invoice-icon",
        "aria-label": "Rechnung",
        "data-state": "ready",
        title: "Rechnung öffnen",
      },
    });

    expect(body).toContain('width="32"');
    expect(body).toContain('height="32"');
    expect(body).toContain('fill="#F06B53"');
    expect(body).toContain("invoice-icon");
    expect(body).toContain('aria-label="Rechnung"');
    expect(body).toContain('role="img"');
    expect(body).not.toContain('aria-hidden="true"');
    expect(body).toContain('data-state="ready"');
    expect(body).toContain("Rechnung öffnen");
  });

  it("draws the fill weight for an active state and regular otherwise", () => {
    const regular = render(icons.LayoutDashboard).body;
    expect(regular).not.toContain("data-filled");

    const filled = render(icons.LayoutDashboard, { props: { filled: true } }).body;
    expect(filled).toContain('data-filled=""');
    expect(pathData(filled)).not.toBe(pathData(regular));
  });

  it("gives every icon a fill weight of its own", () => {
    for (const { name } of inventory.icons) {
      const component = icons[name as keyof typeof icons];
      const filled = render(component, { props: { filled: true } }).body;
      expect(pathData(filled), name).not.toBe(pathData(render(component).body));
    }
  });
});
