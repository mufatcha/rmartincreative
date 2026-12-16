import Link from "next/link";
import { Fragment, type ReactNode } from "react";

// Lets plain content strings (FAQ answers, feature lists) carry a link using
// markdown-style syntax: "Local drop-off and [pickup](/service-area) is available".

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

const STRIKE = /~~([^~]+)~~/g;

/** The look of struck text: the same orange-red as article notices. */
export const STRUCK = "text-red-700/75 line-through decoration-red-600 decoration-2 [&_*]:[color:inherit]";

/** Wraps "~~struck~~" segments (text that's no longer true) in <del>, rendering
 *  every segment with `render`. */
export function renderStruck(text: string, render: (part: string) => ReactNode): ReactNode {
  if (!text.includes("~~")) return render(text);
  return text.split(/(~~[^~]+~~)/).map((part, i) =>
    part.startsWith("~~") && part.endsWith("~~") ? (
      <del key={i} className={STRUCK}>
        {render(part.slice(2, -2))}
      </del>
    ) : (
      <Fragment key={i}>{render(part)}</Fragment>
    )
  );
}

/** Renders "[text](href)" segments as links and "~~text~~" as struck through;
 *  everything else stays plain text. */
export function renderInlineLinks(text: string): ReactNode {
  return renderStruck(text, renderLinks);
}

function renderLinks(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const [whole, label, href] = match;
    const at = match.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    parts.push(
      <Link
        key={at}
        href={href}
        className="font-medium text-violet-600 underline decoration-violet-300 underline-offset-2 hover:text-violet-700"
      >
        {label}
      </Link>
    );
    last = at + whole.length;
  }
  if (parts.length === 0) return text;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** The same text with link markup removed — for structured data and meta tags. */
export function stripInlineLinks(text: string): string {
  return stripStruck(text).replace(LINK, "$1");
}

/** Drops "~~struck~~" text, which is no longer true. */
export function stripStruck(text: string): string {
  return text.replace(STRIKE, "").replace(/ {2,}/g, " ").trim();
}
