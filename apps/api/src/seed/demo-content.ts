import type { INestApplicationContext } from '@nestjs/common';
import { NetworkLanguages } from '../content/ready-texts.js';
import {
  type AuthenticatedUser,
  toAuthenticatedUser,
} from '../identity/authenticated-user.js';
import type { ContentKind } from '../content/content.schema.js';
import { contentSlugs, type ContentSeedContext } from './content-writer.js';
import { createArticles } from './master-articles.js';
import { createContentPages } from './master-content.js';
import { createNews } from './master-news.js';
import { placeholderPhoto } from './placeholder-photo.js';
import { SEED_STAFF_DOMAIN } from './reset.js';
import { resolveServices, type SeedServices } from './services.js';

const KINDS: readonly ContentKind[] = ['page', 'article', 'news'];

/** Taxons the pages and articles point at, by taxonomy; `prefix` is that of the seed's own paths. */
const TAXONS = [
  {
    taxonomy: 'categories',
    prefix: '',
    paths: ['flowers', 'flowers.roses', 'bouquets'],
  },
  {
    taxonomy: 'occasions',
    prefix: 'occasion.',
    paths: ['birthday', 'love'],
  },
];

/** A stored solid-colour placeholder takes about 1 KB, a real photo tens of them. */
const MIN_REAL_PHOTO_BYTES = 10_000;

/**
 * Adds the demo pages, articles and news to a network that already has a
 * catalog (`pnpm db:seed:content`). Only what is missing is written: an
 * existing page, whoever wrote it, stays as it is, so a second run changes
 * nothing. Returns the addresses of what was added, by kind.
 */
export async function addDemoContent(
  app: INestApplicationContext,
): Promise<Record<ContentKind, string[]>> {
  const services = resolveServices(app);
  const taxons = await findTaxons(services);
  const catalog = await readProducts(services, taxons);
  const context: ContentSeedContext = {
    author: await findAuthor(services),
    languages: await app.get(NetworkLanguages, { strict: false }).read(),
    taxons,
    ...catalog,
  };
  const before = await slugsByKind(services);
  await createContentPages(services, context);
  await createArticles(services, context);
  await createNews(services, context);
  const after = await slugsByKind(services);
  const added = (kind: ContentKind) =>
    after[kind].filter((slug) => !before[kind].includes(slug)).sort();
  return {
    page: added('page'),
    article: added('article'),
    news: added('news'),
  };
}

async function slugsByKind(
  services: SeedServices,
): Promise<Record<ContentKind, string[]>> {
  const slugs = await Promise.all(
    KINDS.map(async (kind) => [
      kind,
      [...(await contentSlugs(services, kind)).keys()],
    ]),
  );
  return Object.fromEntries(slugs) as Record<ContentKind, string[]>;
}

/** The first owner of the network, else an administrator; a real account before a seeded one. */
async function findAuthor({ users }: SeedServices): Promise<AuthenticatedUser> {
  const rank = ({ role, email }: { role: string; email: string }) =>
    (email.endsWith(`@${SEED_STAFF_DOMAIN}`) ? 2 : 0) +
    (role === 'owner' ? 0 : 1);
  const [author] = (await users.listMembers())
    .filter(
      ({ role, status }) =>
        status === 'active' && (role === 'owner' || role === 'admin'),
    )
    .sort(
      (a, b) =>
        rank(a) - rank(b) || a.createdAt.getTime() - b.createdAt.getTime(),
    );
  if (!author) {
    throw new Error('The network has no owner or administrator to write as');
  }
  return toAuthenticatedUser(author, author.locationIds);
}

async function findTaxons({
  taxonomy,
}: SeedServices): Promise<Map<string, string>> {
  const taxonomies = await taxonomy.listTaxonomies();
  const found = new Map<string, string>();
  const missing: string[] = [];
  for (const { taxonomy: slug, prefix, paths } of TAXONS) {
    const id = taxonomies.find((item) => item.slug === slug)?.id;
    const tree = id ? await taxonomy.tree(id) : [];
    for (const path of paths) {
      const taxon = tree.find((node) => node.path === path);
      if (taxon) found.set(`${prefix}${path}`, taxon.id);
      else missing.push(`${slug}/${path}`);
    }
  }
  if (missing.length) {
    throw new Error(
      `The demo content needs the categories of the seeded catalog; missing: ${missing.join(', ')}. Run \`pnpm db:seed\` on an empty database: it writes the content too.`,
    );
  }
  return found;
}

/**
 * Active products of the taxons, those with a real photo first, and covers
 * taken from these photos: each photo once, a placeholder when there is none left.
 */
async function readProducts(
  { catalog, media }: SeedServices,
  taxons: ReadonlyMap<string, string>,
): Promise<Pick<ContentSeedContext, 'products' | 'photo'>> {
  const products = new Map<string, string[]>();
  const photos = new Map<string, Buffer[]>();
  const known = new Map<string, Buffer | null>();
  for (const [path, taxonId] of taxons) {
    const { items } = await catalog.list({
      taxonId,
      status: 'active',
      limit: 100,
    });
    const ids = items.map(({ id }) => id);
    const gallery = await media.forProducts(ids);
    for (const id of ids) {
      if (known.has(id)) continue;
      const url = gallery.get(id)?.[0]?.url;
      known.set(id, url ? await realPhoto(url) : null);
    }
    products.set(path, [
      ...ids.filter((id) => known.get(id)),
      ...ids.filter((id) => !known.get(id)),
    ]);
    photos.set(
      path,
      ids.flatMap((id) => known.get(id) ?? []),
    );
  }
  const used = new Set<Buffer>();
  return {
    products,
    photo: async (slug, taxon) => {
      const free = [
        ...(photos.get(taxon) ?? []),
        ...[...photos.values()].flat(),
      ].find((photo) => !used.has(photo));
      if (!free) return placeholderPhoto(slug);
      used.add(free);
      return free;
    },
  };
}

async function realPhoto(url: string): Promise<Buffer | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  const photo = Buffer.from(await response.arrayBuffer());
  return photo.length < MIN_REAL_PHOTO_BYTES ? null : photo;
}
