import Link from "next/link";

export default function NotFound() {
  return (
    <main>
      <h1>Page not found</h1>
      <p>That page doesn't exist or has moved.</p>
      <Link href="/">Back to the home page</Link>
    </main>
  );
}
