import { jwtVerify, SignJWT } from "jose";
import { ROLES, type Role, type User } from "./users.js";

const ISSUER = "brokerflow-gateway";
const AUDIENCE = "brokerflow";

export class TokenService {
  private readonly key: Uint8Array;

  constructor(
    secret: string,
    readonly ttlSeconds: number,
  ) {
    this.key = new TextEncoder().encode(secret);
  }

  sign(user: User): Promise<string> {
    return new SignJWT({ name: user.name, role: user.role, username: user.username })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.ttlSeconds}s`)
      .sign(this.key);
  }

  /** Throws when the token is invalid, expired or carries an unknown role. */
  async verify(token: string): Promise<User> {
    const { payload } = await jwtVerify(token, this.key, { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"] });
    const role = payload.role as Role;
    if (!payload.sub || !ROLES.includes(role)) throw new Error("invalid claims");
    return { id: payload.sub, name: String(payload.name), username: String(payload.username), role };
  }
}
