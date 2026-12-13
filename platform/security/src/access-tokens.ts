// Short-lived access tokens (JWT, HS256) issued by the gateway.
import { jwtVerify, SignJWT } from "jose";
import { isRole, type Role } from "./permissions.js";

const ISSUER = "brokerflow-gateway";
const AUDIENCE = "brokerflow";

export interface TokenUser {
  id: string;
  username: string;
  name: string;
  email: string;
  role: Role;
}

export class AccessTokens {
  private readonly key: Uint8Array;

  constructor(
    secret: string,
    readonly ttlSeconds = 900,
    private readonly now: () => number = () => Date.now(),
  ) {
    if (secret.length < 32) throw new Error("The access-token secret must be at least 32 characters");
    this.key = new TextEncoder().encode(secret);
  }

  sign(user: TokenUser): Promise<string> {
    const issuedAt = Math.floor(this.now() / 1000);
    return new SignJWT({ name: user.name, username: user.username, email: user.email, role: user.role })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + this.ttlSeconds)
      .sign(this.key);
  }

  /** Throws when the token is invalid, expired, for another audience, or carries an unknown role. */
  async verify(token: string): Promise<TokenUser> {
    const { payload } = await jwtVerify(token, this.key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["HS256"],
      currentDate: new Date(this.now()),
    });
    if (!payload.sub || !isRole(payload.role)) throw new Error("invalid claims");
    return {
      id: payload.sub,
      username: String(payload.username),
      name: String(payload.name),
      email: String(payload.email),
      role: payload.role,
    };
  }
}
