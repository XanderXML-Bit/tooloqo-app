import { useState, useCallback, useEffect, useId, useLayoutEffect, useRef } from 'react';
import { Layers, Check, RotateCcw, ChevronUp, ChevronDown, X } from 'lucide-react';
import { Layout } from '@/components/layout/Layout';
import { FileDropzone } from '@/components/common/FileDropzone';
import { ProcessingIndicator } from '@/components/common/ProcessingIndicator';
import { FilePreview } from '@/components/common/FilePreview';
import { DownloadButton } from '@/components/common/DownloadButton';
import { ToolHeader } from '@/components/common/ToolHeader';
import { ErrorCard } from '@/components/common/ErrorCard';
import { SuccessCard, SuccessMessage } from '@/components/common/SuccessCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { pdfService } from '@/services/pdfService';
import { feedback } from '@/services/feedbackService';
import { generateId } from '@/lib/utils';
import type { TooloqoFile } from '@/types';

interface MergeRow {
  file: TooloqoFile;
  excerpt?: string | null;
}

const unavailableCue = 'First-page text cannot distinguish these PDFs. Check the originals and select copies with different names.';

export function PdfMerge() {
  const [rows, setRows] = useState<MergeRow[]>([]);
  const [processedFile, setProcessedFile] = useState<TooloqoFile | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickerRef = useRef<HTMLInputElement>(null);
  const nextFocus = useRef<string | null>(null);
  const listId = useId();
  const rowId = (file: TooloqoFile) => `${listId}-${file.id}`;
  const files = rows.map(({ file }) => file);
  const byName = new Map<string, MergeRow[]>();
  for (const row of rows) {
    const name = row.file.originalName;
    const group = byName.get(name) ?? [];
    group.push(row);
    byName.set(name, group);
  }
  const pendingFile = rows.find(({ file, excerpt }) =>
    excerpt === undefined && (byName.get(file.originalName)?.length ?? 0) > 1
  )?.file;

  useEffect(() => {
    if (!pendingFile || isProcessing || processedFile) return;
    const controller = new AbortController();
    void pdfService.firstPageExcerpt(pendingFile.blob, controller.signal).then((excerpt) => {
      if (controller.signal.aborted) return;
      setRows((previous) => previous.map((row) =>
        row.file === pendingFile ? { ...row, excerpt } : row
      ));
    });
    return () => controller.abort();
  }, [pendingFile, isProcessing, processedFile]);

  useLayoutEffect(() => {
    if (!nextFocus.current) return;
    const target = document.getElementById(nextFocus.current);
    nextFocus.current = null;
    if (target instanceof HTMLButtonElement && !target.disabled) target.focus();
    else pickerRef.current?.focus();
  }, [rows]);

  const handleFilesSelected = useCallback((selectedFiles: TooloqoFile[]) => {
    setRows((previous) => selectedFiles.map((file) =>
      previous.find((row) => row.file === file) ?? { file }
    ));
    setProcessedFile(null);
    setError(null);
  }, []);

  const moveFile = (fromIndex: number, toIndex: number) => {
    let direction = toIndex < fromIndex ? 'up' : 'down';
    if (toIndex === 0) direction = 'down';
    if (toIndex === rows.length - 1) direction = 'up';
    nextFocus.current = `${rowId(rows[fromIndex].file)}-${direction}`;
    setRows((previous) => {
      const reordered = [...previous];
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(toIndex, 0, moved);
      return reordered;
    });
  };

  const handleProcess = async () => {
    if (files.length < 2) {
      setError('Please select at least 2 PDF files to merge');
      return;
    }

    feedback.tap();


    setIsProcessing(true);
    setError(null);

    try {
      const blobs = files.map((f) => f.blob);
      const mergedBlob = await pdfService.merge(blobs);

      let thumbnail: string | undefined;
      try {
        thumbnail = await pdfService.generateThumbnail(mergedBlob);
      } catch {
        // Thumbnail generation failed, continue without it
      }

      setProcessedFile({
        id: generateId(),
        originalName: 'merged.pdf',
        mimeType: 'application/pdf',
        size: mergedBlob.size,
        blob: mergedBlob,
        thumbnail,
        createdAt: new Date(),
      });
    feedback.success();

    } catch (err) {
      feedback.error();
      setError(err instanceof Error ? err.message : 'Failed to merge PDFs');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReset = () => {
    setPickerKey((key) => key + 1);
    setRows([]);
    setProcessedFile(null);
    setError(null);
  };

  const removeFile = (index: number) => {
    const remaining = rows.filter((_, i) => i !== index);
    const survivorIndex = Math.min(index, remaining.length - 1);
    nextFocus.current = remaining.length < 2
      ? 'picker'
      : `${rowId(remaining[survivorIndex].file)}-${survivorIndex === 0 ? 'down' : 'up'}`;
    if (!remaining.length) handleReset();
    else setRows((previous) => previous.filter((row) => row.file !== rows[index].file));
  };

  return (
    <Layout title="PDF Merge" showBack>
      <div className="p-4 space-y-4">
        {/* Header */}
        <ToolHeader
          category="pdf"
          icon={Layers}
          title="Merge PDFs"
          description="Combine multiple PDFs into one"
        />

        {/* File Selection */}
        {!isProcessing && !processedFile && (
          <FileDropzone
            key={pickerKey}
            listedFiles={files}
            pickerRef={pickerRef}
            onFilesSelected={handleFilesSelected}
            acceptedMimeTypes={['application/pdf']}
            maxFiles={20}
            category="pdf"
          />
        )}

        {/* File List with Reordering */}
        {files.length > 0 && !isProcessing && !processedFile && (
          <>
            <Card className="animate-card-reveal opacity-0" style={{ animationDelay: '100ms' }}>
              <CardContent className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-text-primary tracking-tight">
                    <span className="font-mono text-tool-pdf">{files.length}</span> {files.length === 1 ? 'PDF' : 'PDFs'} selected
                  </h3>
                  <Button variant="ghost" onClick={() => {
                    nextFocus.current = 'picker';
                    handleReset();
                  }} className="text-text-tertiary">
                    Clear
                  </Button>
                </div>
                <p className="text-xs text-text-tertiary mb-3">
                  Add more PDFs or change the merge order.
                </p>
                <div className="space-y-2">
                  {rows.map(({ file, excerpt }, index) => {
                    const group = byName.get(file.originalName) ?? [];
                    const repeated = group.length > 1;
                    const excerptKeys = group.map((row) => row.excerpt?.normalize('NFKC').toLowerCase());
                    let status: string | null = null;
                    if (repeated) {
                      if (group.some((row) => row.excerpt === undefined)) {
                        status = 'Reading first-page text…';
                      } else if (excerptKeys.includes(undefined) || new Set(excerptKeys).size < group.length) {
                        status = unavailableCue;
                      }
                    }
                    const id = rowId(file);
                    const descriptionId = excerpt || status ? `${id}-cue` : undefined;

                    return (
                      <div
                        key={file.id}
                        className="flex items-center gap-2 p-3 bg-surface-highlight rounded-xl border border-border/30"
                      >
                        <div className="flex flex-col gap-0.5">
                          <Button
                            variant="ghost"
                            size="icon"
                            id={`${id}-up`}
                            disabled={index === 0}
                            onClick={() => moveFile(index, index - 1)}
                            aria-label={`Move ${file.originalName} up`}
                            aria-describedby={descriptionId}
                          >
                            <ChevronUp className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            id={`${id}-down`}
                            disabled={index === files.length - 1}
                            onClick={() => moveFile(index, index + 1)}
                            aria-label={`Move ${file.originalName} down`}
                            aria-describedby={descriptionId}
                          >
                            <ChevronDown className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        </div>
                        <span className="text-sm font-bold text-tool-pdf w-6 shrink-0 font-mono">
                          {index + 1}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-text-primary break-words">
                            {file.originalName}
                          </p>
                          {descriptionId && (
                            <p id={descriptionId} className="mt-1 text-xs text-text-secondary break-words">
                              {excerpt && <>First page: <bdi>{excerpt}</bdi></>}
                              {status && <span className="block">{status}</span>}
                            </p>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="shrink-0 text-text-tertiary hover:text-error"
                          onClick={() => removeFile(index)}
                          aria-label={`Remove ${file.originalName}`}
                          aria-describedby={descriptionId}
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            <Button
              variant="pdf"
              size="xl"
              className="w-full animate-fade-in"
              style={{ animationDelay: '150ms' }}
              onClick={handleProcess}
              disabled={files.length < 2}
            >
              {files.length < 2 ? 'Merge needs at least 2 PDFs' : `Merge ${files.length} PDFs`}
            </Button>
          </>
        )}

        {/* Processing */}
        {isProcessing && <ProcessingIndicator message="Merging PDFs..." category="pdf" />}

        {/* Error */}
        {error && <ErrorCard error={error} onRetry={handleReset} />}

        {/* Result */}
        {processedFile && (
          <>
            {/* Success Header */}
            <SuccessCard icon={Check}>
              <SuccessMessage message="PDFs merged successfully" />
            </SuccessCard>

            <Card className="animate-card-reveal opacity-0" style={{ animationDelay: '100ms' }}>
              <CardContent className="p-4">
                <h3 className="text-sm font-semibold text-text-primary mb-3 tracking-tight">
                  Merged PDF
                </h3>
                <FilePreview file={processedFile} isProcessed />
                <div className="mt-3">
                  <DownloadButton file={processedFile} category="pdf" />
                </div>
              </CardContent>
            </Card>

            <Button variant="secondary" className="w-full" onClick={handleReset}>
              <RotateCcw className="h-4 w-4 mr-2" />
              Merge More PDFs
            </Button>
          </>
        )}
      </div>
    </Layout>
  );
}
