import { ExternalLink } from 'lucide-react';
import { useLocale, useTranslations } from 'use-intl';
import { storefrontVisibility } from '#/catalog/storefront-visibility';
import { Button } from '#/components/ui/button';
import type { Product } from '#/server/products.functions';

interface StorefrontLinkProps {
  product: Product;
  /** Address of the storefront; null = not set on the server. */
  storefrontUrl: string | null;
}

/** Opens the page of the product on the site, or says why there is none. */
export function StorefrontLink({
  product,
  storefrontUrl,
}: StorefrontLinkProps) {
  const t = useTranslations('products.storefront');
  const locale = useLocale();
  const visibility = storefrontVisibility(product);

  if (visibility !== 'visible') {
    return <p className="text-muted-foreground text-sm">{t(visibility)}</p>;
  }
  if (storefrontUrl === null) return null;
  return (
    <Button asChild variant="outline" size="sm">
      <a
        href={`${storefrontUrl}/${locale}/p/${encodeURIComponent(product.slug)}`}
        target="_blank"
        rel="noreferrer"
      >
        <ExternalLink aria-hidden />
        {t('open')}
      </a>
    </Button>
  );
}
