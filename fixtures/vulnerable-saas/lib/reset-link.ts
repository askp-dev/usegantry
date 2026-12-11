// SEC-30: the reset link's host comes from the request header, which an attacker controls.
export function resetUrl(req: Request, token: string): string {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  return `https://${host}/reset-password?token=${token}`;
}
