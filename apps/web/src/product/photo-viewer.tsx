import { type ReactNode, useEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';
import { NextIcon, PreviousIcon, SmallCloseIcon } from '#/components/icons';
import { type GalleryPhoto, PhotoThumbs } from './photo-thumbs';
import { swipeStep, wrapIndex } from './product-content';

/**
 * The photos on the full screen. A native modal dialog: the browser keeps the
 * focus inside, closes it on Escape and gives the focus back to the button
 * that opened it. Rendered only while it is open.
 */
export function PhotoViewer({
  photos,
  name,
  index,
  onChoose,
  onClose,
}: {
  photos: GalleryPhoto[];
  name: string;
  index: number;
  onChoose: (index: number) => void;
  onClose: () => void;
}) {
  const t = useTranslations('product.gallery');
  const dialog = useRef<HTMLDialogElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const many = photos.length > 1;
  const photo = photos[index];

  useEffect(() => {
    const element = dialog.current;
    if (!element || element.open) return;
    element.showModal();
    // Not on the first button: nothing is chosen yet, the arrow keys work here.
    element.focus();
  }, []);

  const step = (by: number) => {
    if (many && by) onChoose(wrapIndex(index + by, photos.length));
  };

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-label={t('viewer', { name })}
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') step(-1);
        if (event.key === 'ArrowRight') step(1);
      }}
      onTouchStart={(event) => {
        // Two fingers zoom the photo, they do not turn it.
        const first = event.touches[0];
        touch.current =
          first && event.touches.length === 1
            ? { x: first.clientX, y: first.clientY }
            : null;
      }}
      onTouchEnd={(event) => {
        const from = touch.current;
        const to = event.changedTouches[0];
        touch.current = null;
        if (!from || !to || (window.visualViewport?.scale ?? 1) > 1.01) return;
        step(swipeStep(to.clientX - from.x, to.clientY - from.y));
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col overflow-hidden bg-[#211a1c] text-white outline-none open:flex"
    >
      <div className="flex h-[72px] flex-none items-center gap-2.5 px-4 md:contents">
        {many && (
          <p
            aria-live="polite"
            className="mr-auto md:absolute md:bottom-6 md:left-1/2 md:z-10 md:-translate-x-1/2 md:rounded-full md:bg-[#211a1c]/70 md:px-4 md:py-2"
          >
            {t('counter', { number: index + 1, total: photos.length })}
          </p>
        )}
        {many && (
          <>
            <RoundButton
              label={t('previous')}
              onClick={() => step(-1)}
              className="md:absolute md:top-1/2 md:left-[124px] md:-translate-y-1/2"
            >
              <PreviousIcon />
            </RoundButton>
            <RoundButton
              label={t('next')}
              onClick={() => step(1)}
              className="md:absolute md:top-1/2 md:right-6 md:-translate-y-1/2"
            >
              <NextIcon />
            </RoundButton>
          </>
        )}
        <RoundButton
          label={t('close')}
          onClick={() => dialog.current?.close()}
          className="ml-auto md:absolute md:top-6 md:right-6"
        >
          <SmallCloseIcon />
        </RoundButton>
      </div>
      {photo && (
        <div
          className={`min-h-0 flex-1 md:py-6 ${many ? 'md:pr-[84px] md:pl-[184px]' : 'md:px-[84px]'}`}
        >
          <img
            key={photo.id}
            src={photo.url}
            alt={photo.alt ?? name}
            width={photo.width}
            height={photo.height}
            className="block size-full object-contain"
          />
        </div>
      )}
      {many && (
        <PhotoThumbs
          photos={photos}
          name={name}
          index={index}
          onChoose={onChoose}
          className="grid flex-none grid-cols-6 gap-2 p-4 md:absolute md:inset-y-6 md:left-6 md:flex md:w-[76px] md:flex-col md:justify-center-safe md:gap-2.5 md:overflow-y-auto md:p-0.5"
          thumbClassName="rounded-[9px] opacity-60 aria-pressed:opacity-100 aria-pressed:ring-2 aria-pressed:ring-white"
        />
      )}
    </dialog>
  );
}

function RoundButton({
  label,
  onClick,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  className: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`z-10 flex size-11 flex-none items-center justify-center rounded-full bg-white/16 outline-white hover:bg-white/25 ${className}`}
    >
      {children}
    </button>
  );
}
