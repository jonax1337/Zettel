import { expect } from "vitest";
import { ADMIN_HEADER, readAdminAccess } from "../admin";
import type { Role } from "../devices";
import { LOOPBACK, type RunningServer } from "../server";

export type CallOptions = { token?: string; body?: unknown; headers?: Record<string, string> };

/** Requests to a running test server (proxy mode, plain HTTP on the loopback address) and its admin listener. */
export function apiClient(server: () => RunningServer, stateDir: () => string) {
  async function call(method: string, path: string, { token, body, headers = {} }: CallOptions = {}) {
    const res = await fetch(`http://${LOOPBACK}:${server().port}${path}`, {
      method,
      headers: {
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    // A downloaded file is no JSON; its bytes are read and dropped, the tests that care fetch it themselves.
    const isJson = res.headers.get("content-type")?.includes("json") ?? false;
    const parsed = isJson ? await res.json() : (await res.arrayBuffer(), {});
    return { status: res.status, headers: res.headers, body: parsed as Record<string, any> };
  }

  async function admin(method: string, path: string, body?: unknown) {
    const { port, key } = readAdminAccess(stateDir());
    const res = await fetch(`http://${LOOPBACK}:${port}${path}`, {
      method,
      headers: { [ADMIN_HEADER]: key, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  }

  async function newCode(role: Role): Promise<string> {
    return (await admin("POST", "/api/codes", { role })).body.code;
  }

  async function pairDevice(role: Role, name = `Gerät ${role}`): Promise<{ id: string; token: string }> {
    const { status, body } = await call("POST", "/api/v1/pair", { body: { code: await newCode(role), deviceName: name, platform: "android" } });
    expect(status).toBe(201);
    return { id: body.deviceId, token: body.token };
  }

  return { call, admin, newCode, pairDevice };
}
