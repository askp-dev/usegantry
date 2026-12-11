// The base URL is a trusted server-side constant, never the request host.
const BASE_URL = "https://vibe.example";

export function resetUrl(token: string): string {
  return `${BASE_URL}/reset-password?token=${token}`;
}
