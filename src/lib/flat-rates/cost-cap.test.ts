import { describe, expect, it } from "vitest";
import { capCarFlatValues } from "./cost-cap";

describe("capCarFlatValues", () => {
  it("leaves the flat values when the costs are higher", () => {
    expect(capCarFlatValues({ privateUseCent: 480_000, commuteReductionCent: 100_000 }, 900_000)).toEqual({
      privateUseCent: 480_000,
      commuteReductionCent: 100_000,
    });
  });

  it("gives the private use what the reduction leaves of the costs (Anleitung zu Zeile 20)", () => {
    expect(capCarFlatValues({ privateUseCent: 480_000, commuteReductionCent: 100_000 }, 400_000)).toEqual({
      privateUseCent: 300_000,
      commuteReductionCent: 100_000,
    });
  });

  it("caps the reduction too when it alone exceeds the costs", () => {
    expect(capCarFlatValues({ privateUseCent: 480_000, commuteReductionCent: 100_000 }, 60_000)).toEqual({
      privateUseCent: 0,
      commuteReductionCent: 60_000,
    });
  });
});
