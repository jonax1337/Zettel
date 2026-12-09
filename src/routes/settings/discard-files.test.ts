import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  discardPdfPreviews: vi.fn<() => Promise<void>>(),
  discardServerFiles: vi.fn<() => Promise<void>>(),
}));
vi.mock("$lib/sidecar/pdf-preview", () => ({ discardPdfPreviews: mocks.discardPdfPreviews }));
vi.mock("$lib/device/download", () => ({ discardServerFiles: mocks.discardServerFiles }));

import { discardCachedFiles } from "./discard-files";

beforeEach(() => {
  mocks.discardPdfPreviews.mockReset().mockResolvedValue();
  mocks.discardServerFiles.mockReset().mockResolvedValue();
});

describe("discardCachedFiles", () => {
  it("removes the previews and the downloads", async () => {
    await discardCachedFiles();

    expect(mocks.discardPdfPreviews).toHaveBeenCalledTimes(1);
    expect(mocks.discardServerFiles).toHaveBeenCalledTimes(1);
  });

  it("removes the downloads although the previews could not be removed, and says why", async () => {
    mocks.discardPdfPreviews.mockRejectedValue("Vorschau gesperrt");

    await expect(discardCachedFiles()).rejects.toThrow("Vorschau gesperrt");
    expect(mocks.discardServerFiles).toHaveBeenCalledTimes(1);
  });

  it("removes the previews although the downloads could not be removed", async () => {
    mocks.discardServerFiles.mockRejectedValue("Download gesperrt");

    await expect(discardCachedFiles()).rejects.toThrow("Download gesperrt");
    expect(mocks.discardPdfPreviews).toHaveBeenCalledTimes(1);
  });

  it("reports both failures", async () => {
    mocks.discardPdfPreviews.mockRejectedValue("a");
    mocks.discardServerFiles.mockRejectedValue("b");

    await expect(discardCachedFiles()).rejects.toThrow("a b");
  });
});
