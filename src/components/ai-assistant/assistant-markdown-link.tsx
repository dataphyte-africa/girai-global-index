"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { classifyHref } from "@/lib/ai/pdf-sources";
import { cn } from "@/lib/utils";

// Streamdown's href for a link whose closing parenthesis has not streamed yet.
const INCOMPLETE_LINK = "streamdown:incomplete-link";

/**
 * Link renderer for assistant markdown. Replaces Streamdown's default, which
 * routes every link (site paths included) through a "leaving the site" dialog
 * and a new tab. Site paths use client routing in the same tab; external
 * links open in a new tab. PDF files and paths that do not resolve to a page
 * render as plain text — the text has already been cleaned by
 * sanitizeAssistantMarkdown, so this is the last line of defence.
 */
export function AssistantMarkdownLink({
  href,
  children,
  className,
}: ComponentProps<"a"> & { node?: unknown }) {
  const decision =
    href && href !== INCOMPLETE_LINK
      ? classifyHref(href)
      : ({ action: "unlink" } as const);
  if (decision.action === "unlink") return <>{children}</>;

  const linkClass = cn(
    "wrap-anywhere font-medium text-primary underline",
    className
  );
  if (decision.href.startsWith("/")) {
    return (
      <Link className={linkClass} href={decision.href}>
        {children}
      </Link>
    );
  }
  return (
    <a
      className={linkClass}
      href={decision.href}
      rel="noopener noreferrer"
      target="_blank"
    >
      {children}
    </a>
  );
}

export const assistantMarkdownComponents = { a: AssistantMarkdownLink };
