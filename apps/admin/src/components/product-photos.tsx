import { type ChangeEvent, useRef, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import {
  MAX_PHOTOS,
  PHOTO_TYPES,
  moveId,
  photoFileProblem,
} from '#/catalog/photo-files';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { FormError } from '#/components/form-error';
import { Button } from '#/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import type { ApiError } from '#/server/failure';
import {
  deleteProductPhoto,
  type ProductMedia,
  reorderProductPhotos,
  updateProductPhoto,
  uploadProductPhoto,
} from '#/server/product-media.functions';
import type { Product } from '#/server/products.functions';

interface ProductPhotosProps {
  product: Product;
  onChanged: () => Promise<void>;
}

/** Select values cannot be empty: this stands for "the whole product". */
const WHOLE_PRODUCT = '__product__';

type UploadStatus = 'waiting' | 'uploading' | 'done' | 'failed';
interface UploadItem {
  key: number;
  name: string;
  status: UploadStatus;
  error?: ApiError;
}

/**
 * Photos block of the product page (the whole section needs catalog:manage).
 * Every picked file is sent on its own, one after another, with its own
 * status; the API re-encodes it, so the browser only pre-checks type and size.
 */
export function ProductPhotos({ product, onChanged }: ProductPhotosProps) {
  const t = useTranslations('photos');
  const errors = useTranslations('errors');
  const upload = useServerFn(uploadProductPhoto);
  const reorder = useServerFn(reorderProductPhotos);
  const update = useServerFn(updateProductPhoto);
  const remove = useServerFn(deleteProductPhoto);
  const nextKey = useRef(0);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [toDelete, setToDelete] = useState<ProductMedia | null>(null);

  const photos = product.media;
  const busy = uploading || pending;

  function patchItem(key: number, patch: Partial<UploadItem>) {
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
  }

  async function onPick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    // Clear the input so the same file can be picked again after a failure.
    event.target.value = '';
    if (files.length === 0) return;
    setError(null);
    const picked = files.map((file): { file: File; item: UploadItem } => ({
      file,
      item: {
        key: nextKey.current++,
        name: file.name,
        status: 'waiting',
      },
    }));
    setItems(picked.map(({ item }) => item));
    setUploading(true);
    try {
      for (const { file, item } of picked) {
        const problem = photoFileProblem(file);
        if (problem) {
          patchItem(item.key, { status: 'failed', error: problem });
          continue;
        }
        patchItem(item.key, { status: 'uploading' });
        const body = new FormData();
        body.set('productId', product.id);
        body.set('file', file, file.name);
        try {
          const result = await upload({ data: body });
          patchItem(
            item.key,
            result.ok
              ? { status: 'done' }
              : { status: 'failed', error: result.error },
          );
        } catch {
          patchItem(item.key, { status: 'failed', error: 'invalid' });
        }
      }
    } finally {
      setUploading(false);
      await onChanged();
    }
  }

  async function onMove(index: number, delta: -1 | 1) {
    setPending(true);
    setError(null);
    try {
      const result = await reorder({
        data: {
          productId: product.id,
          mediaIds: moveId(
            photos.map((photo) => photo.id),
            index,
            delta,
          ),
        },
      });
      if (result.ok) await onChanged();
      else setError(result.error);
    } finally {
      setPending(false);
    }
  }

  async function onUpdate(
    photo: ProductMedia,
    change: { alt?: string | null; variantId?: string | null },
  ): Promise<boolean> {
    setPending(true);
    setError(null);
    try {
      const result = await update({
        data: { productId: product.id, mediaId: photo.id, ...change },
      });
      if (result.ok) {
        await onChanged();
        return true;
      }
      setError(result.error);
      return false;
    } finally {
      setPending(false);
    }
  }

  async function onDelete() {
    if (!toDelete) return;
    setPending(true);
    setError(null);
    try {
      const result = await remove({
        data: { productId: product.id, mediaId: toDelete.id },
      });
      if (result.ok) {
        setToDelete(null);
        await onChanged();
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  // The master of a product with variants is a placeholder, and a lone master
  // is the whole product, so only the other variants are offered.
  const bindable = product.variants.filter((variant) => !variant.isMaster);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>
          {t('description', { max: MAX_PHOTOS })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <FormError error={toDelete ? null : error} />
        <div className="flex flex-col gap-2">
          <Label htmlFor="photo-files">{t('add')}</Label>
          <Input
            id="photo-files"
            type="file"
            multiple
            accept={PHOTO_TYPES.join(',')}
            disabled={busy || photos.length >= MAX_PHOTOS}
            onChange={(event) => void onPick(event)}
            className="max-w-sm"
          />
          {photos.length >= MAX_PHOTOS && (
            <p className="text-muted-foreground text-sm">{t('limitReached')}</p>
          )}
        </div>
        {items.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm" aria-live="polite">
            {items.map((item) => (
              <li
                key={item.key}
                className={item.status === 'failed' ? 'text-destructive' : ''}
              >
                <span className="font-medium">{item.name}</span>:{' '}
                {item.status === 'failed' && item.error
                  ? errors(item.error)
                  : t(`status.${item.status}`)}
              </li>
            ))}
          </ul>
        )}
        {photos.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('none')}</p>
        ) : (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {photos.map((photo, index) => (
              <PhotoCard
                // The alt text is edited locally: restart when the server's value changes.
                key={`${photo.id}:${photo.alt ?? ''}`}
                photo={photo}
                index={index}
                total={photos.length}
                variants={bindable}
                disabled={busy}
                onMove={onMove}
                onUpdate={onUpdate}
                onDelete={() => {
                  setError(null);
                  setToDelete(photo);
                }}
              />
            ))}
          </ul>
        )}
      </CardContent>
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => {
          if (!open) setToDelete(null);
        }}
        title={t('deleteTitle')}
        description={t('deleteDescription')}
        confirmLabel={t('delete')}
        pending={pending}
        error={error}
        onConfirm={() => void onDelete()}
      />
    </Card>
  );
}

interface PhotoCardProps {
  photo: ProductMedia;
  index: number;
  total: number;
  variants: Product['variants'];
  disabled: boolean;
  onMove: (index: number, delta: -1 | 1) => Promise<void>;
  onUpdate: (
    photo: ProductMedia,
    change: { alt?: string | null; variantId?: string | null },
  ) => Promise<boolean>;
  onDelete: () => void;
}

function PhotoCard({
  photo,
  index,
  total,
  variants,
  disabled,
  onMove,
  onUpdate,
  onDelete,
}: PhotoCardProps) {
  const t = useTranslations('photos');
  const common = useTranslations('common');
  const [alt, setAlt] = useState(photo.alt ?? '');
  const altId = `photo-alt-${photo.id}`;
  const bindingId = `photo-binding-${photo.id}`;

  return (
    <li className="flex flex-col gap-2 rounded-lg border p-3">
      <img
        src={photo.url}
        alt={photo.alt ?? ''}
        width={photo.width}
        height={photo.height}
        loading="lazy"
        className="bg-muted aspect-square w-full rounded-md object-cover"
      />
      <p className="text-muted-foreground text-xs">
        {t('position', { position: index + 1, total })}
      </p>
      <div className="flex flex-col gap-1">
        <Label htmlFor={altId}>{t('alt')}</Label>
        <div className="flex gap-2">
          <Input
            id={altId}
            value={alt}
            maxLength={300}
            disabled={disabled}
            onChange={(event) => setAlt(event.target.value)}
          />
          <Button
            variant="outline"
            disabled={disabled || alt.trim() === (photo.alt ?? '')}
            onClick={() => void onUpdate(photo, { alt: alt.trim() || null })}
          >
            {common('save')}
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={bindingId}>{t('binding')}</Label>
        <Select
          value={photo.variantId ?? WHOLE_PRODUCT}
          disabled={disabled}
          onValueChange={(value) =>
            void onUpdate(photo, {
              variantId: value === WHOLE_PRODUCT ? null : value,
            })
          }
        >
          <SelectTrigger id={bindingId} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={WHOLE_PRODUCT}>{t('wholeProduct')}</SelectItem>
            {variants.map((variant) => (
              <SelectItem key={variant.id} value={variant.id}>
                {variant.sku}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled || index === 0}
          onClick={() => void onMove(index, -1)}
        >
          {t('moveLeft')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled || index === total - 1}
          onClick={() => void onMove(index, 1)}
        >
          {t('moveRight')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={onDelete}
        >
          {t('delete')}
        </Button>
      </div>
    </li>
  );
}
