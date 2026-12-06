import { describe, expect, it } from "vitest";
import { UPLOAD_PURPOSES } from "$lib/device/upload";
import hostCommands from "$lib/host-commands.json";
import { HOST_PATH_ORIGINS } from "$lib/host-path-origins";
import { HOST_PATH_ARGS, HOST_STORED_PATH_ARGS } from "./core-host";
import { PURPOSES } from "./desktop-upload";

const named = (entries: [string, string[]][]) => entries.flatMap(([command, args]) => args.map((arg) => `${command}.${arg}`)).sort();

describe("the paths of the host commands", () => {
  it("are each classified by where they come from, exactly those the server treats as paths", () => {
    const paths = named(hostCommands.commands.map(({ name, args }) => [name, args.filter((arg) => HOST_PATH_ARGS.has(arg) || HOST_STORED_PATH_ARGS.has(arg))]));
    const classified = named(Object.entries(HOST_PATH_ORIGINS).map(([command, origins]) => [command, Object.keys(origins)]));

    expect(classified).toEqual(paths);
  });
});

describe("what a connected app uploads", () => {
  it("is what the server has a purpose for", () => {
    expect(Object.keys(PURPOSES).sort()).toEqual([...UPLOAD_PURPOSES].sort());
  });
});
