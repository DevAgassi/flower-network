import type { ReactNode } from 'react';
import { type PageLink, SectionLink } from './section-parts';

/** Text inside a paragraph. */
export type RichInline =
  | string
  | { type: 'break' }
  | { type: 'strong' | 'em'; children: RichInline[] }
  | { type: 'link'; link: PageLink; children: RichInline[] };

/** A piece of formatted text: only what is drawn here, never HTML. */
export type RichBlock =
  | { type: 'paragraph'; children: RichInline[] }
  | { type: 'heading'; level: 2 | 3 | 4; children: RichInline[] }
  /** `start` is the first number of a numbered list. */
  | { type: 'list'; start: number | null; items: RichBlock[][] }
  | { type: 'quote'; children: RichBlock[] }
  | { type: 'rule' };

/** Formatted text, with its heading next to it when there is one. */
export function RichText({
  title,
  body,
}: {
  title?: string;
  body: RichBlock[];
}) {
  if (!body.length) return null;
  const text = (
    <div className="flex max-w-[720px] min-w-0 flex-col gap-4 break-words lg:text-[17px]">
      <Blocks blocks={body} />
    </div>
  );
  if (!title) return <section>{text}</section>;
  return (
    <section className="grid gap-3 lg:grid-cols-[360px_minmax(0,1fr)] lg:gap-14">
      <h2 className="section-title min-w-0 break-words">{title}</h2>
      <div className="min-w-0 lg:pt-1.5">{text}</div>
    </section>
  );
}

const HEADINGS = {
  2: 'mt-4 font-serif text-[26px] leading-[1.18] tracking-[-0.015em] first:mt-0',
  3: 'mt-2 font-serif text-[22px] leading-[1.25] tracking-[-0.015em] first:mt-0',
  4: 'mt-1 font-semibold first:mt-0',
} as const;

// The text never changes after it is drawn, so a position is a good key.
function Blocks({ blocks }: { blocks: RichBlock[] }): ReactNode {
  return blocks.map((block, index) => <Block key={index} block={block} />);
}

function Block({ block }: { block: RichBlock }) {
  switch (block.type) {
    case 'paragraph':
      return (
        <p>
          <Inline parts={block.children} />
        </p>
      );
    case 'heading': {
      const Heading = `h${block.level}` as const;
      return (
        <Heading className={HEADINGS[block.level]}>
          <Inline parts={block.children} />
        </Heading>
      );
    }
    case 'list': {
      const items = block.items.map((item, index) => (
        <li key={index} className="pl-1.5">
          <div className="flex flex-col gap-2">
            <Blocks blocks={item} />
          </div>
        </li>
      ));
      const className = 'flex flex-col gap-2 pl-5 marker:text-stone';
      return block.start === null ? (
        <ul className={`list-disc ${className}`}>{items}</ul>
      ) : (
        <ol start={block.start} className={`list-decimal ${className}`}>
          {items}
        </ol>
      );
    }
    case 'quote':
      return (
        <blockquote className="flex flex-col gap-3 border-l-2 border-rose pl-5 text-stone">
          <Blocks blocks={block.children} />
        </blockquote>
      );
    case 'rule':
      return <hr className="my-2 border-line" />;
  }
}

function Inline({ parts }: { parts: RichInline[] }): ReactNode {
  return parts.map((part, index) => {
    if (typeof part === 'string') return part;
    if (part.type === 'break') return <br key={index} />;
    const children = <Inline parts={part.children} />;
    switch (part.type) {
      case 'strong':
        return (
          <strong key={index} className="font-semibold">
            {children}
          </strong>
        );
      case 'em':
        return <em key={index}>{children}</em>;
      case 'link':
        return (
          <SectionLink
            key={index}
            link={part.link}
            className="text-blue underline underline-offset-2"
          >
            {children}
          </SectionLink>
        );
    }
  });
}
