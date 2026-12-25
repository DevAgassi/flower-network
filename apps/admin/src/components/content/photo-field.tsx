import { createContext, useContext, useId, useState } from 'react';
import { useTranslations } from 'use-intl';
import { PHOTO_TYPES } from '#/catalog/photo-files';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import type { ContentMedia } from '#/server/content.functions';

export interface PagePhotos {
  media: readonly ContentMedia[];
  /**
   * Uploads a file to the page; null when it was refused (the editor shows
   * why). Nothing can be edited meanwhile, so the photo lands where it was
   * asked for.
   */
  upload: (file: File) => Promise<ContentMedia | null>;
}

/** The photos of the page being edited, for every photo field in it. */
export const PagePhotosContext = createContext<PagePhotos>({
  media: [],
  upload: () => Promise.resolve(null),
});

/** Chooses a photo of the page for a block, or uploads a new one. */
export function PhotoField({
  label,
  mediaId,
  onChange,
}: {
  label: string;
  mediaId: string | null;
  onChange: (mediaId: string | null) => void;
}) {
  const t = useTranslations('content.photo');
  const { media, upload } = useContext(PagePhotosContext);
  const [choosing, setChoosing] = useState(false);
  const id = useId();
  const chosen = media.find((photo) => photo.id === mediaId);

  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      className="flex flex-col gap-2"
    >
      <span id={`${id}-label`} className="text-sm font-medium">
        {label}
      </span>
      {chosen && (
        <img
          src={chosen.url}
          alt={t('chosen')}
          width={chosen.width}
          height={chosen.height}
          className="h-32 w-auto self-start rounded-md object-contain"
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={id} className="sr-only">
          {t('upload')}
        </Label>
        <Input
          id={id}
          type="file"
          accept={PHOTO_TYPES.join(',')}
          className="max-w-xs"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Clear the input so the same file can be picked again after a failure.
            event.target.value = '';
            if (!file) return;
            void upload(file).then((photo) => {
              if (photo) onChange(photo.id);
            });
          }}
        />
        {media.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={choosing}
            onClick={() => setChoosing(!choosing)}
          >
            {t('choose')}
          </Button>
        )}
        {mediaId && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange(null)}
          >
            {t('clear')}
          </Button>
        )}
      </div>
      {choosing && (
        <ul className="flex flex-wrap gap-2">
          {media.map((photo, index) => (
            <li key={photo.id}>
              <button
                type="button"
                aria-pressed={photo.id === mediaId}
                className="aria-pressed:ring-ring block rounded-md aria-pressed:ring-2"
                onClick={() => {
                  onChange(photo.id);
                  setChoosing(false);
                }}
              >
                <img
                  src={photo.url}
                  alt={t('number', { number: index + 1 })}
                  loading="lazy"
                  className="size-20 rounded-md object-cover"
                />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
