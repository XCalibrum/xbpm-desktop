/** PKCE (RFC 7636) with S256 in the browser (Web Crypto, needs https or localhost). */

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export const createVerifier = (): string => base64url(crypto.getRandomValues(new Uint8Array(32)));

export const createState = (): string => base64url(crypto.getRandomValues(new Uint8Array(24)));

export async function challengeFor(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}
