import { useId, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { ProductPicker } from '#/components/promotion-product-picker';
import { TaxonPicker } from '#/components/promotion-rule-pickers';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import { Checkbox } from '#/components/ui/checkbox';
import { Label } from '#/components/ui/label';
import { LIMITS } from '#/content/blocks';
import type { ArticleLinks } from '#/content/links';
import type { ContentPage } from '#/server/content.functions';
import type { ContentTopic } from '#/server/content-topics.functions';
import type { CategoryTree } from '#/server/taxonomies.functions';
import { ChoiceField } from './fields';

/** Where an article is found: its rubric and tags, and the categories and products it is about. */
export function LinksCard({
  links,
  topics,
  trees,
  products,
  onChange,
}: {
  links: ArticleLinks;
  topics: readonly ContentTopic[];
  trees: readonly CategoryTree[];
  /** Names of the products the article already has. */
  products: NonNullable<ContentPage['links']>['products'];
  onChange: (links: ArticleLinks) => void;
}) {
  const t = useTranslations('content.links');
  const id = useId();
  const [found, setFound] = useState<Record<string, string>>({});
  const names = {
    ...found,
    ...Object.fromEntries(
      products.map((product) => [product.id, product.name]),
    ),
  };
  const tags = topics.filter(({ kind }) => kind === 'tag');
  const full = links.tagIds.length >= LIMITS.links;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('hint')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <ChoiceField
          label={t('rubric')}
          value={links.rubricId}
          options={topics
            .filter(({ kind }) => kind === 'rubric')
            .map(({ id: value, name }) => ({ value, label: name }))}
          onChange={(rubricId) => onChange({ ...links, rubricId })}
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{t('tags')}</legend>
          {tags.length === 0 && (
            <p className="text-muted-foreground text-sm">{t('noTags')}</p>
          )}
          {tags.map((tag) => {
            const chosen = links.tagIds.includes(tag.id);
            return (
              <div key={tag.id} className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-${tag.id}`}
                  checked={chosen}
                  disabled={full && !chosen}
                  onCheckedChange={(checked) =>
                    onChange({
                      ...links,
                      tagIds:
                        checked === true
                          ? [...links.tagIds, tag.id]
                          : links.tagIds.filter((other) => other !== tag.id),
                    })
                  }
                />
                <Label htmlFor={`${id}-${tag.id}`}>{tag.name}</Label>
              </div>
            );
          })}
          <Link to="/articles/topics" className="text-sm underline">
            {t('manage')}
          </Link>
        </fieldset>
        <div role="group" aria-label={t('categories')}>
          <p className="mb-2 text-sm font-medium">{t('categories')}</p>
          <TaxonPicker
            ids={links.taxonIds}
            trees={trees}
            max={LIMITS.links}
            onChange={(taxonIds) => onChange({ ...links, taxonIds })}
          />
        </div>
        <div role="group" aria-label={t('products')}>
          <p className="mb-2 text-sm font-medium">{t('products')}</p>
          <ProductPicker
            ids={links.productIds}
            names={names}
            max={LIMITS.links}
            onNamesFound={(more) =>
              setFound((now) => ({
                ...now,
                ...Object.fromEntries(
                  more.map(({ id: key, name }) => [key, name]),
                ),
              }))
            }
            onChange={(productIds) => onChange({ ...links, productIds })}
          />
        </div>
      </CardContent>
    </Card>
  );
}
