"use client";
import { useEffect, useState } from "react";

export default function Home() {
  const [docs, setDocs] = useState([]);
  const [filters, setFilters] = useState({ q: "" });

  useEffect(() => {
    fetch("/api/posts?q=" + filters.q)
      .then((r) => r.json())
      .then((data) => setDocs(data));
  }, [docs]);

  return (
    <main>
      <div onClick={() => setFilters({ q: "" })}>Reset filters</div>
      <img src="/hero.png" />
      <input placeholder="Search" />
      <video src="/demo.mp4" autoPlay loop />
      <button tabIndex={3} className="outline-none">Start free trial</button>
      {docs.map((d: any) => (
        <article key={d.id} dangerouslySetInnerHTML={{ __html: d.body }} />
      ))}
    </main>
  );
}
