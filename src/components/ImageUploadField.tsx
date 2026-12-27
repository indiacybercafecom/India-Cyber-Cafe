import { useEffect, useId, useRef, useState } from 'react';
import { IconRenderer } from './Icons';
import {
  ImageUploadPhase,
  isOwnedImage,
  uploadFilesBounded,
  uploadImageAsWebP,
  validateImageFile,
} from '../services/uploadService';
import { IMAGE_INPUT_ACCEPT } from '../server/imagePolicy';
import { ImageUploadSession } from '../hooks/useImageUploadSession';
import { secureUrl } from '../utils/secureUrl';

/**
 * Reusable admin image inputs built on the centralized WebP pipeline
 * (uploadImageAsWebP). Upload-only: no image URL text inputs.
 *
 * - ImageUploadField: one image (preview, progress, validation, replace, remove).
 * - ImageGalleryUploadField: an ordered list of images (e.g. product photos).
 *
 * Existing values that are legacy/external URLs still preview and save as-is
 * until the admin replaces or removes them.
 */

const PREVIEW_BG =
  'bg-[linear-gradient(45deg,#f1f5f9_25%,transparent_25%),linear-gradient(-45deg,#f1f5f9_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#f1f5f9_75%),linear-gradient(-45deg,transparent_75%,#f1f5f9_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0px] bg-white';

function phaseLabel(phase: ImageUploadPhase | null, percent: number): string {
  if (phase === 'converting') return 'Converting to WebP…';
  return `Uploading ${percent}%`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ProgressBar({ percent, label }: { percent: number; label: string }) {
  return (
    <div className="w-full space-y-1" role="status" aria-live="polite">
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${Math.max(2, percent)}%` }} />
      </div>
      <p className="text-xs font-medium text-ink-muted">{label}</p>
    </div>
  );
}

function SourceNote({ url }: { url: string }) {
  if (!url) return null;
  if (isOwnedImage(url)) return null;
  return (
    <p className="text-xs text-ink-muted">
      Current image is an existing link. It keeps working; upload a file to replace it.
    </p>
  );
}

export interface ImageUploadFieldProps {
  /** Visible label. */
  label: string;
  /** Current image URL ('' when none). */
  value: string;
  onChange: (url: string) => void;
  /** Storage folder, e.g. "site-images/services". */
  folder: string;
  session: ImageUploadSession;
  hint?: string;
  /** Tailwind aspect class for the preview box. */
  previewAspectClassName?: string;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  quality?: number;
  maxDimension?: number;
  required?: boolean;
}

export function ImageUploadField({
  label,
  value,
  onChange,
  folder,
  session,
  hint,
  previewAspectClassName = 'aspect-[7/4]',
  disabled = false,
  onBusyChange,
  quality,
  maxDimension,
  required = false,
}: ImageUploadFieldProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<ImageUploadPhase | null>(null);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);
  const [lastResult, setLastResult] = useState<{ bytes: number; originalBytes: number; width: number; height: number } | null>(null);

  useEffect(() => { setPreviewFailed(false); }, [value]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const setBusyState = (next: boolean) => {
    setBusy(next);
    onBusyChange?.(next);
  };

  const handleFile = async (file?: File | null) => {
    if (!file || busy) return;
    setError('');
    try {
      validateImageFile(file);
    } catch (err: any) {
      setError(err?.message || 'This image cannot be used.');
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusyState(true);
    setPercent(0);
    setPhase('converting');
    try {
      const uploaded = await uploadImageAsWebP(file, {
        folder,
        quality,
        maxDimension,
        signal: controller.signal,
        onProgress: setPercent,
        onPhase: setPhase,
      });
      if (controller.signal.aborted) {
        session.track(uploaded.url);
        session.discard(uploaded.url);
        return;
      }
      session.track(uploaded.url);
      if (value) session.discard(value);
      setLastResult({ bytes: uploaded.bytes, originalBytes: uploaded.originalBytes, width: uploaded.width, height: uploaded.height });
      onChange(uploaded.url);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || 'Unable to upload image. Please try again.');
      }
    } finally {
      abortRef.current = null;
      setBusyState(false);
      setPhase(null);
      setPercent(0);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleRemove = () => {
    if (!value || busy) return;
    session.discard(value);
    setLastResult(null);
    setError('');
    onChange('');
  };

  const openPicker = () => {
    if (!disabled && !busy) inputRef.current?.click();
  };

  return (
    <div className="space-y-2">
      <label htmlFor={inputId} className="block text-sm font-bold text-navy">
        {label}{required ? ' *' : ''}
      </label>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={IMAGE_INPUT_ACCEPT}
        className="sr-only"
        disabled={disabled || busy}
        onChange={e => void handleFile(e.target.files?.[0])}
      />

      {value ? (
        <div className="space-y-2">
          <div className={`relative w-full ${previewAspectClassName} overflow-hidden rounded-xl border border-line ${PREVIEW_BG} flex items-center justify-center`}>
            {previewFailed ? (
              <div className="flex flex-col items-center gap-1 p-3 text-center">
                <IconRenderer name="alert-triangle" className="h-5 w-5 text-red-600" />
                <p className="text-xs text-red-700">Preview could not load. Replace or remove this image.</p>
              </div>
            ) : (
              <img
                src={secureUrl(value)}
                alt={`${label} preview`}
                className="h-full w-full object-contain"
                onError={() => setPreviewFailed(true)}
              />
            )}
            {busy && (
              <div className="absolute inset-0 flex items-end bg-white/85 p-3">
                <ProgressBar percent={percent} label={phaseLabel(phase, percent)} />
              </div>
            )}
          </div>
          <SourceNote url={value} />
          {lastResult && !busy && (
            <p className="text-xs text-ink-muted">
              Saved as WebP · {lastResult.width} × {lastResult.height} px · {formatBytes(lastResult.bytes)}
              {lastResult.originalBytes > lastResult.bytes ? ` (was ${formatBytes(lastResult.originalBytes)})` : ''}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {busy ? (
              <button type="button" onClick={() => abortRef.current?.abort()} className="btn-outline min-h-9 px-3 py-1.5 text-xs">
                Cancel upload
              </button>
            ) : (
              <>
                <button type="button" onClick={openPicker} disabled={disabled} className="btn-outline min-h-9 px-3 py-1.5 text-xs">
                  <IconRenderer name="refresh" className="h-3.5 w-3.5" /> Replace
                </button>
                <button
                  type="button"
                  onClick={handleRemove}
                  disabled={disabled}
                  className="inline-flex min-h-9 items-center gap-2 rounded-xl border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50"
                >
                  <IconRenderer name="trash" className="h-3.5 w-3.5" /> Remove
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <button
            type="button"
            onClick={openPicker}
            disabled={disabled || busy}
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              void handleFile(e.dataTransfer.files?.[0]);
            }}
            className={`flex w-full ${previewAspectClassName} max-h-56 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-4 text-center transition-colors hover:border-navy disabled:cursor-not-allowed disabled:opacity-60`}
          >
            {busy ? (
              <ProgressBar percent={percent} label={phaseLabel(phase, percent)} />
            ) : (
              <>
                <IconRenderer name="upload" className="h-6 w-6 text-slate-500" />
                <span className="text-sm font-semibold text-navy">Upload image</span>
                <span className="text-xs text-ink-muted">JPG, PNG, WebP, AVIF or BMP · saved as WebP (max 5 MB after conversion)</span>
              </>
            )}
          </button>
          {busy && (
            <button type="button" onClick={() => abortRef.current?.abort()} className="btn-outline min-h-9 px-3 py-1.5 text-xs">
              Cancel upload
            </button>
          )}
        </div>
      )}

      {hint && <p className="text-xs text-ink-muted">{hint}</p>}
      {error && (
        <p role="alert" className="text-xs font-medium text-red-700">{error}</p>
      )}
    </div>
  );
}

export interface ImageGalleryUploadFieldProps {
  label: string;
  values: string[];
  onChange: (urls: string[]) => void;
  folder: string;
  session: ImageUploadSession;
  hint?: string;
  required?: boolean;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  maxImages?: number;
}

export function ImageGalleryUploadField({
  label,
  values,
  onChange,
  folder,
  session,
  hint,
  required = false,
  disabled = false,
  onBusyChange,
  maxImages = Number.POSITIVE_INFINITY,
}: ImageGalleryUploadFieldProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceIndexRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState(0);
  const [phase, setPhase] = useState<ImageUploadPhase | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [failedPreviews, setFailedPreviews] = useState<Record<string, boolean>>({});

  useEffect(() => () => abortRef.current?.abort(), []);

  const setBusyState = (next: boolean) => {
    setBusy(next);
    onBusyChange?.(next);
  };

  const uploadFiles = async (files: File[], replaceIndex: number | null) => {
    if (files.length === 0 || busy) return;
    const problems: string[] = [];
    const valid: File[] = [];
    for (const file of files) {
      try {
        validateImageFile(file);
        valid.push(file);
      } catch (err: any) {
        problems.push(err?.message || `"${file.name}" cannot be used.`);
      }
    }
    const room = replaceIndex === null ? Math.max(0, maxImages - valuesRef.current.length) : 1;
    if (valid.length > room) {
      problems.push(`Only ${maxImages} images are allowed. ${valid.length - room} file(s) were skipped.`);
      valid.splice(room);
    }
    setErrors(problems);
    if (valid.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setBusyState(true);
    setPercent(0);
    setPhase('converting');
    try {
      const uploaded = await uploadFilesBounded(
        valid,
        (file, _idx, reportItemProgress) =>
          uploadImageAsWebP(file, {
            folder,
            signal: controller.signal,
            onProgress: reportItemProgress,
            onPhase: next => { if (next === 'uploading') setPhase('uploading'); },
          }).then(result => {
            session.track(result.url);
            return result.url;
          }),
        { concurrency: 3, signal: controller.signal, onProgress: (_done, _total, pct) => setPercent(pct) }
      );
      const current = valuesRef.current;
      if (replaceIndex !== null && current[replaceIndex] !== undefined) {
        const next = [...current];
        session.discard(next[replaceIndex]);
        next[replaceIndex] = uploaded[0];
        onChange(next);
      } else {
        onChange([...current, ...uploaded]);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setErrors(prev => [...prev, err?.message || 'Unable to upload image. Please try again.']);
      }
      // Any image that finished before the failure/cancel is not added; it is
      // tracked in the session and removed when the editor closes or saves.
    } finally {
      abortRef.current = null;
      setBusyState(false);
      setPhase(null);
      setPercent(0);
      if (inputRef.current) inputRef.current.value = '';
      if (replaceInputRef.current) replaceInputRef.current.value = '';
      replaceIndexRef.current = null;
    }
  };

  const removeAt = (index: number) => {
    if (busy) return;
    const current = valuesRef.current;
    const url = current[index];
    if (url) session.discard(url);
    onChange(current.filter((_, i) => i !== index));
  };

  const startReplace = (index: number) => {
    if (busy || disabled) return;
    replaceIndexRef.current = index;
    replaceInputRef.current?.click();
  };

  const atLimit = values.length >= maxImages;

  return (
    <div className="space-y-3">
      <label htmlFor={inputId} className="block text-sm font-bold text-navy">
        {label}{required ? ' *' : ''}
      </label>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        multiple
        accept={IMAGE_INPUT_ACCEPT}
        className="sr-only"
        disabled={disabled || busy || atLimit}
        onChange={e => void uploadFiles(Array.from(e.target.files || []), null)}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept={IMAGE_INPUT_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) void uploadFiles([file], replaceIndexRef.current);
        }}
      />

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled || busy || atLimit}
        onDragOver={e => e.preventDefault()}
        onDrop={e => {
          e.preventDefault();
          void uploadFiles(Array.from(e.dataTransfer.files || []), null);
        }}
        className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-4 text-center transition-colors hover:border-navy disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? (
          <ProgressBar percent={percent} label={phaseLabel(phase, percent)} />
        ) : (
          <>
            <IconRenderer name="image" className="h-7 w-7 text-slate-500" />
            <span className="text-sm font-semibold text-navy">{atLimit ? `Maximum of ${maxImages} images reached` : 'Upload images'}</span>
            <span className="text-xs text-ink-muted">JPG, PNG, WebP, AVIF or BMP · converted to WebP (max 5 MB each after conversion)</span>
          </>
        )}
      </button>
      {busy && (
        <button type="button" onClick={() => abortRef.current?.abort()} className="btn-outline min-h-9 px-3 py-1.5 text-xs">
          Cancel upload
        </button>
      )}

      {values.length > 0 && (
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {values.map((url, idx) => (
            <li key={`${url}-${idx}`} className="space-y-1.5">
              <div className={`relative h-28 w-full overflow-hidden rounded-xl border border-line ${PREVIEW_BG}`}>
                {failedPreviews[url] ? (
                  <div className="flex h-full flex-col items-center justify-center gap-1 p-2 text-center">
                    <IconRenderer name="alert-triangle" className="h-4 w-4 text-red-600" />
                    <p className="text-[11px] text-red-700">Preview failed</p>
                  </div>
                ) : (
                  <img
                    src={secureUrl(url)}
                    alt={`${label} ${idx + 1}`}
                    className="h-full w-full object-contain"
                    onError={() => setFailedPreviews(prev => ({ ...prev, [url]: true }))}
                  />
                )}
                {idx === 0 && (
                  <span className="badge absolute left-1.5 top-1.5 bg-navy text-white">Main</span>
                )}
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => startReplace(idx)}
                  disabled={busy || disabled}
                  aria-label={`Replace image ${idx + 1}`}
                  className="inline-flex min-h-9 flex-1 items-center justify-center gap-1 rounded-lg border border-navy bg-white px-2 text-xs font-semibold text-navy transition-colors hover:bg-navy hover:text-white disabled:opacity-50"
                >
                  <IconRenderer name="refresh" className="h-3.5 w-3.5" /> Replace
                </button>
                <button
                  type="button"
                  onClick={() => removeAt(idx)}
                  disabled={busy || disabled}
                  aria-label={`Remove image ${idx + 1}`}
                  className="inline-flex min-h-9 items-center justify-center rounded-lg border border-red-200 bg-white px-2.5 text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50"
                >
                  <IconRenderer name="trash" className="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {hint && <p className="text-xs text-ink-muted">{hint}</p>}
      {errors.length > 0 && (
        <ul role="alert" className="space-y-1">
          {errors.map((message, i) => (
            <li key={i} className="text-xs font-medium text-red-700">{message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
