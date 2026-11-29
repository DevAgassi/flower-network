import type { ComponentProps, ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import Markdown, { type Components } from 'react-markdown';
import rehypeSlug from 'rehype-slug';
import remarkGfm from 'remark-gfm';
import { resolveDocLink } from '#/docs/links';

interface Props {
  /** Markdown of the document. */
  body: string;
  /** Path of the document (relative to docs/, no `.md`); links resolve against it. */
  path: string;
  /** Documents the user may read: links to others are shown as plain text. */
  readable: ReadonlySet<string>;
}

/**
 * Renders a document: GitHub-flavoured Markdown (tables, task lists), headings
 * with GitHub's anchors. Raw HTML in the Markdown is not rendered.
 */
export function DocMarkdown({ body, path, readable }: Props) {
  const components: Components = {
    a: ({ node: _node, href, children, ...rest }) => (
      <DocAnchor from={path} href={href ?? ''} readable={readable} rest={rest}>
        {children}
      </DocAnchor>
    ),
    // Wide tables scroll inside the page instead of stretching it.
    table: ({ node: _node, ...rest }) => (
      <div className="overflow-x-auto">
        <table {...rest} />
      </div>
    ),
  };

  return (
    <div className="prose prose-zinc dark:prose-invert prose-pre:whitespace-pre-wrap max-w-none">
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSlug]}
        components={components}
      >
        {body}
      </Markdown>
    </div>
  );
}

function DocAnchor({
  from,
  href,
  readable,
  rest,
  children,
}: {
  from: string;
  href: string;
  readable: ReadonlySet<string>;
  rest: Omit<ComponentProps<'a'>, 'href' | 'children'>;
  children: ReactNode;
}) {
  const link = resolveDocLink(from, href);
  switch (link.kind) {
    case 'doc':
      return readable.has(link.path) ? (
        <Link to="/docs/$" params={{ _splat: link.path }} hash={link.hash}>
          {children}
        </Link>
      ) : (
        <span>{children}</span>
      );
    case 'anchor':
      return (
        <a {...rest} href={`#${link.hash}`}>
          {children}
        </a>
      );
    case 'external':
      // A mail link opens the mail client; a new tab would stay empty.
      return link.href.toLowerCase().startsWith('mailto:') ? (
        <a {...rest} href={link.href}>
          {children}
        </a>
      ) : (
        <a {...rest} href={link.href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      );
    case 'text':
      return <span>{children}</span>;
  }
}
