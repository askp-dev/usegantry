import jwt from "jsonwebtoken";

export const readToken = (token: string, secret: string) => jwt.verify(token, secret, { audience: "api.example.com", issuer: "auth.example.com" });
