import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { Button } from '#/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import {
  type Block,
  BLOCK_TYPES,
  LIMITS,
  moved,
  newBlock,
} from '#/content/blocks';
import type { CategoryTree } from '#/server/taxonomies.functions';
import { BlockFields } from './block-fields';
import { OrderButtons } from './fields';

/** Id of the element of a block, to scroll to it. */
export const blockAnchor = (blockId: string) => `block-${blockId}`;

/** The blocks of one version: add, change, move, copy, delete. */
export function BlockList({
  blocks,
  trees,
  onChange,
}: {
  blocks: readonly Block[];
  trees: readonly CategoryTree[];
  onChange: (change: (blocks: readonly Block[]) => Block[]) => void;
}) {
  const t = useTranslations('content.blocks');
  const types = useTranslations('content.types');
  const hints = useTranslations('content.typeHints');
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());

  const toggle = (id: string) => {
    const next = new Set(closed);
    if (!next.delete(id)) next.add(id);
    setClosed(next);
  };
  const full = blocks.length >= LIMITS.blocks;

  return (
    <>
      <ol className="flex flex-col gap-4">
        {blocks.map((block, index) => {
          const name = t('name', {
            number: index + 1,
            type: types(block.type),
          });
          const open = !closed.has(block.id);
          return (
            <li
              key={block.id}
              id={blockAnchor(block.id)}
              className="scroll-mt-32"
            >
              <Card>
                <CardHeader>
                  <CardTitle>
                    <button
                      type="button"
                      aria-expanded={open}
                      className="underline-offset-4 hover:underline"
                      onClick={() => toggle(block.id)}
                    >
                      {name}
                    </button>
                  </CardTitle>
                  <CardAction className="flex gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={full}
                      onClick={() =>
                        onChange((now) =>
                          now.flatMap((other) =>
                            other.id === block.id
                              ? [other, { ...other, id: crypto.randomUUID() }]
                              : [other],
                          ),
                        )
                      }
                    >
                      {t('copy')}
                    </Button>
                    <OrderButtons
                      name={name}
                      index={index}
                      total={blocks.length}
                      onMove={(delta) =>
                        onChange((now) => moved(now, index, delta))
                      }
                      onRemove={() =>
                        onChange((now) =>
                          now.filter((other) => other.id !== block.id),
                        )
                      }
                    />
                  </CardAction>
                </CardHeader>
                {open && (
                  <CardContent className="flex flex-col gap-4">
                    <BlockFields
                      block={block}
                      trees={trees}
                      onChange={(next) =>
                        onChange((now) =>
                          now.map((other) =>
                            other.id === next.id ? next : other,
                          ),
                        )
                      }
                    />
                  </CardContent>
                )}
              </Card>
            </li>
          );
        })}
      </ol>
      <Card>
        <CardHeader>
          <CardTitle>{full ? t('full') : t('add')}</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-2 sm:grid-cols-2">
            {BLOCK_TYPES.map((type) => (
              <li key={type}>
                <Button
                  type="button"
                  variant="outline"
                  disabled={full}
                  className="h-auto w-full flex-col items-start gap-0.5 text-left whitespace-normal"
                  onClick={() =>
                    onChange((now) => [
                      ...now,
                      newBlock(type, crypto.randomUUID()),
                    ])
                  }
                >
                  {types(type)}
                  <span className="text-muted-foreground text-xs font-normal">
                    {hints(type)}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
