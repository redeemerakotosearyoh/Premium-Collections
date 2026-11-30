import {
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

export function constantTimeMatches(candidate, expected) {
  const candidateBytes = Buffer.from(candidate);
  const expectedBytes = Buffer.from(expected);
  return (
    candidateBytes.length === expectedBytes.length &&
    timingSafeEqual(candidateBytes, expectedBytes)
  );
}

export function createSignedSession(subject, signingSecret, lifetimeSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: subject,
    issuedAt: now,
    expiresAt: now + lifetimeSeconds,
    sessionId: randomUUID(),
  };
  const encodedClaims = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = createHmac("sha256", signingSecret)
    .update(encodedClaims)
    .digest("base64url");

  return {
    token: `${encodedClaims}.${signature}`,
    expiresAt: claims.expiresAt * 1000,
  };
}

export function verifySignedSession(token, signingSecret, expectedSubject) {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }

  const providedSignature = Buffer.from(parts[1], "base64url");
  const expectedSignature = Buffer.from(
    createHmac("sha256", signingSecret)
      .update(parts[0])
      .digest("base64url"),
    "base64url",
  );
  if (
    providedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(providedSignature, expectedSignature)
  ) {
    return null;
  }

  let claims;
  try {
    claims = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }

  if (
    !claims ||
    claims.sub !== expectedSubject ||
    typeof claims.expiresAt !== "number" ||
    claims.expiresAt <= Math.floor(Date.now() / 1000) ||
    typeof claims.sessionId !== "string"
  ) {
    return null;
  }

  return claims;
}
