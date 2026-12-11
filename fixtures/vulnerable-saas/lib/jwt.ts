import jwt from "jsonwebtoken";

// SEC-24: verifies the signature but pins no audience/issuer, so a token minted for another service is accepted.
export const readToken = (token: string, secret: string) => jwt.verify(token, secret);
