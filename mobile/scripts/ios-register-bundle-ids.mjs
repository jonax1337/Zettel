// Registers the bundle IDs of the phone app and its extensions in the Apple Developer account, where
// one is missing. Automatic signing with the App Store Connect API key creates the profiles on export,
// but it cannot register a new bundle ID there ("Automatic signing cannot register bundle
// identifier"). The IDs are the ones the Xcode template gives its targets (mobile/src-tauri/ios/
// project.yml). Takes APPLE_API_KEY, APPLE_API_ISSUER and APPLE_API_KEY_P8 (docs/mobile-release.md);
// ASC_API_URL points it at another server for a trial run.
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const API = process.env.ASC_API_URL ?? "https://api.appstoreconnect.apple.com";
/** Apple accepts tokens that expire at most 20 minutes after they were issued. */
const TOKEN_LIFETIME_SECONDS = 10 * 60;
const BUNDLE_ID_SETTING = /PRODUCT_BUNDLE_IDENTIFIER: \{\{app\.identifier\}\}(\S*)/g;

const tauriDir = new URL("../src-tauri/", import.meta.url);
const appId = JSON.parse(readFileSync(new URL("tauri.conf.json", tauriDir), "utf8")).identifier;
const template = readFileSync(new URL("ios/project.yml", tauriDir), "utf8");
const bundleIds = [...new Set([...template.matchAll(BUNDLE_ID_SETTING)].map(([, suffix]) => appId + suffix))];

const token = appStoreConnectToken({
  keyId: required("APPLE_API_KEY"),
  issuer: required("APPLE_API_ISSUER"),
  privateKey: required("APPLE_API_KEY_P8"),
});

for (const identifier of bundleIds) {
  if (await isRegistered(identifier)) {
    console.log(`Bundle-ID ${identifier} ist registriert.`);
  } else {
    await register(identifier);
    console.log(`Bundle-ID ${identifier} angelegt.`);
  }
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} fehlt (docs/mobile-release.md).`);
  return value;
}

/** An ES256 JSON Web Token for the App Store Connect API. */
function appStoreConnectToken({ keyId, issuer, privateKey }) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = { alg: "ES256", kid: keyId, typ: "JWT" };
  const payload = { iss: issuer, iat: issuedAt, exp: issuedAt + TOKEN_LIFETIME_SECONDS, aud: "appstoreconnect-v1" };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signature = sign("sha256", Buffer.from(signingInput), {
    key: createPrivateKey(privateKey),
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${base64url(signature)}`;
}

function base64url(data) {
  return Buffer.from(data).toString("base64url");
}

/** The filter also matches IDs that start with `identifier`, so the answer is checked exactly. */
async function isRegistered(identifier) {
  const query = new URLSearchParams({ "filter[identifier]": identifier, limit: "200" });
  const { data } = await request("GET", `/v1/bundleIds?${query}`);
  return data.some((bundleId) => bundleId.attributes.identifier === identifier);
}

async function register(identifier) {
  await request("POST", "/v1/bundleIds", {
    data: {
      type: "bundleIds",
      attributes: { identifier, name: displayName(identifier), platform: "IOS" },
    },
  });
}

/** "Zettel TimerActivity": the portal's name field takes letters, digits and spaces. */
function displayName(identifier) {
  const suffix = identifier.slice(appId.length).replace(/[^A-Za-z0-9]+/g, " ").trim();
  return suffix ? `Zettel ${suffix}` : "Zettel";
}

async function request(method, path, body) {
  const response = await fetch(API + path, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reasons = (answer.errors ?? []).map((error) => `${error.title}: ${error.detail}`).join("; ");
    throw new Error(`App Store Connect: ${method} ${path} -> ${response.status} ${reasons}`);
  }
  return answer;
}
