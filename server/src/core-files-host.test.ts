import { describe, expect, it } from "vitest";
import { coreFile } from "./core-files";
import { useHostProcess } from "./core-host";
import { HttpError } from "./reply";

describe("downloading a file without zettel-host", () => {
  it("answers that the server cannot, not that the path lies outside its data", async () => {
    useHostProcess(null);

    const refusal = await coreFile({ path: "/daten/documents/RE-1.pdf" }).catch((e: unknown) => e);

    expect(refusal).toBeInstanceOf(HttpError);
    expect((refusal as HttpError).reply).toMatchObject({ status: 503, body: { error: { code: "HOST_UNAVAILABLE" } } });
  });
});
