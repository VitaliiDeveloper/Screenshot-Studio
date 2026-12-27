// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

/** A compact JWS: `signature` receives the encoded header and claims and returns the raw signature bytes. */
export function signedJwt(header: object, claims: object, signature: (unsigned: Buffer) => Buffer): string {
  const unsigned = [base64url(JSON.stringify(header)), base64url(JSON.stringify(claims))].join(".");
  return `${unsigned}.${base64url(signature(Buffer.from(unsigned)))}`;
}
