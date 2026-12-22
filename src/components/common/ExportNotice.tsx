import { Info } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ExportNoticeProps {
  /** Add the sentence about saving a JPG again as a JPG */
  sameFormatJpeg?: boolean;
  className?: string;
}

/**
 * Says what an image download made from a canvas does not carry over.
 * Shown only on tools whose downloads were checked byte by byte (Resize, Crop,
 * Convert, Rotate, Compress). A tool that copies any source metadata into its
 * output must not use this notice.
 */
export function ExportNotice({ sameFormatJpeg = false, className }: ExportNoticeProps) {
  return (
    <p
      data-testid="export-metadata-notice"
      className={cn('flex gap-2 text-xs text-text-tertiary leading-relaxed', className)}
    >
      <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
      <span>
        This download is a new image. It doesn&apos;t keep the original photo&apos;s details, like
        location, camera or date. If your camera marked the photo as rotated, that rotation is now
        built into the image.
        {sameFormatJpeg && (
          <>
            {' '}
            Converting a JPG to JPG saves it again at the quality you chose.
          </>
        )}
      </span>
    </p>
  );
}
