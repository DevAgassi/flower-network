import type { Nodes, Parents, RootContent } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import type { RichBlock, RichInline } from '#/sections/rich-text';
import type { PageLink } from '#/sections/section-parts';

// Server only: the visitor gets the parsed text and no parser (CNT-01).

/**
 * What staff do not write on purpose stays text as it was typed: HTML, code,
 * and link addresses kept apart from their links.
 */
const TEXT_ONLY = {
  disable: {
    null: [
      'htmlFlow',
      'htmlText',
      'codeIndented',
      'codeFenced',
      'codeText',
      'definition',
    ],
  },
};

/** Lists and quotes inside each other; deeper ones are shown as typed, so no text can exhaust the stack. */
const MAX_DEPTH = 10;

interface Options {
  /** Level of the largest heading: the page or the section has the ones above. */
  top: 2 | 3;
  /** Null for an address the page may not lead to: its text stays. */
  link: (address: string) => PageLink | null;
}

/** Markdown as a tree of what the storefront can draw. */
export function parseMarkdown(source: string, options: Options): RichBlock[] {
  const root = fromMarkdown(source, { extensions: [TEXT_ONLY] });
  const levels = root.children.flatMap((node) =>
    node.type === 'heading' ? [node.depth] : [],
  );
  const largest = Math.min(...levels, 6);

  const typed = (node: Nodes) =>
    source.slice(node.position?.start.offset, node.position?.end.offset);

  const inline = (node: Parents, depth: number): RichInline[] =>
    (node.children as RootContent[]).flatMap((child): RichInline[] => {
      if (depth > MAX_DEPTH) return [typed(child)];
      switch (child.type) {
        case 'text':
          return [child.value];
        case 'break':
          return [{ type: 'break' }];
        case 'strong':
          return [{ type: 'strong', children: inline(child, depth + 1) }];
        case 'emphasis':
          return [{ type: 'em', children: inline(child, depth + 1) }];
        case 'link': {
          const children = inline(child, depth + 1);
          const link = options.link(child.url);
          return link ? [{ type: 'link', link, children }] : children;
        }
        // Photos have blocks of their own; the words of this one are kept.
        case 'image':
          return child.alt ? [child.alt] : [];
        default:
          return [typed(child)];
      }
    });

  const blocks = (node: Parents, depth: number): RichBlock[] =>
    (node.children as RootContent[]).map((child): RichBlock => {
      if (depth > MAX_DEPTH) {
        return { type: 'paragraph', children: [typed(child)] };
      }
      switch (child.type) {
        case 'paragraph':
          return { type: 'paragraph', children: inline(child, 0) };
        case 'heading':
          return {
            type: 'heading',
            // The steps between the headings stay, whatever level they start at.
            level: Math.min(
              options.top + Math.max(child.depth - largest, 0),
              4,
            ) as 2 | 3 | 4,
            children: inline(child, 0),
          };
        case 'list':
          return {
            type: 'list',
            start: child.ordered ? (child.start ?? 1) : null,
            items: child.children.map((item) => blocks(item, depth + 1)),
          };
        case 'blockquote':
          return { type: 'quote', children: blocks(child, depth + 1) };
        case 'thematicBreak':
          return { type: 'rule' };
        default:
          return { type: 'paragraph', children: [typed(child)] };
      }
    });

  return blocks(root, 0);
}
