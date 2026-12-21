"use client";

import { Fragment, type ReactNode } from "react";
import { LINK } from "../../lib/onboarding/links";

/** Where a link goes: same-page views (#uploads) open in this tab, at the top like the page's menu. */
const linkProps = (href: string) =>
  href.startsWith("#")
    ? { href, onClick: () => window.scrollTo({ top: 0 }) }
    : { href, target: "_blank", rel: "noopener noreferrer" };

/**
 * Text Ryan writes for the client (notes, plan details, help text), with links
 * made clickable. Everything else stays plain text: no HTML is rendered.
 */
export default function LinkText({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    const start = m.index ?? 0;
    if (start > last) out.push(<Fragment key={`t${last}`}>{text.slice(last, start)}</Fragment>);
    const href = m[2] ?? m[3];
    out.push(
      <a
        key={`a${start}`}
        {...linkProps(href)}
        className="font-medium text-violet-700 underline decoration-violet-300 underline-offset-2 [overflow-wrap:anywhere] hover:text-violet-800"
      >
        {m[1] ?? href}
      </a>
    );
    last = start + m[0].length;
  }
  if (last < text.length) out.push(<Fragment key={`t${last}`}>{text.slice(last)}</Fragment>);
  return <>{out}</>;
}

/** The one link that makes up all of `text` (spaces aside), or null. */
export function soleLink(text: string): { label: string; href: string } | null {
  const t = text.trim();
  const m = [...t.matchAll(LINK)];
  if (m.length !== 1 || m[0][0] !== t) return null;
  const href = m[0][2] ?? m[0][3];
  return { label: m[0][1] ?? href, href };
}

/** A link on its own, made hard to miss: a big button. */
export function LinkButton({ label, href }: { label: string; href: string }) {
  const samePage = href.startsWith("#");
  return (
    <a
      {...linkProps(href)}
      className="inline-flex max-w-full items-center gap-2 rounded-full bg-violet-600 px-5 py-3 font-semibold text-white shadow-lg shadow-violet-600/30 transition hover:bg-violet-700 [overflow-wrap:anywhere]"
    >
      {label}
      <svg viewBox="0 0 20 20" aria-hidden className="h-4 w-4 shrink-0">
        {samePage ? (
          <path d="M4 10h11m-4.5-4.5L15 10l-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d="M7 5h8v8m-.5-7.5L5 15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>
      {!samePage && <span className="sr-only">(opens in a new tab)</span>}
    </a>
  );
}
