import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as signRaw, verify as verifyRaw, type JsonWebKey } from "node:crypto";

/**
 * Keys of this computer (Ed25519). Every call to XBPM is signed with them and every answer is checked with the key of
 * the server, so nobody between them, and no other program with the same account, can send a step to this computer.
 */
export const TO_SERVER = "xbpm-tester/1 to-server\n";
export const TO_MACHINE = "xbpm-tester/1 to-machine\n";

export interface KeyPair {
  private: string;
  public: string;
}

export function newKeys(): KeyPair {
  const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  return { private: jwk.d as string, public: jwk.x as string };
}

const jwk = (x: string, d?: string): JsonWebKey => ({ kty: "OKP", crv: "Ed25519", x, ...(d ? { d } : {}) });

export function sign(keys: KeyPair, payload: string): string {
  return signRaw(null, Buffer.from(TO_SERVER + payload), createPrivateKey({ key: jwk(keys.public, keys.private), format: "jwk" })).toString("base64url");
}

export function verify(serverKey: string, payload: string, signature: string): boolean {
  try {
    return verifyRaw(null, Buffer.from(TO_MACHINE + payload), createPublicKey({ key: jwk(serverKey), format: "jwk" }), Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}

/** The same form as in XBPM, the person compares them. */
export function fingerprint(publicKey: string): string {
  const hex = createHash("sha256").update(Buffer.from(publicKey, "base64url")).digest("hex").toUpperCase().slice(0, 24);
  return hex.match(/.{4}/g)!.join(" ");
}
