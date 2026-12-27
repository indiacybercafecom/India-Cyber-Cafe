import { useCallback, useEffect, useMemo, useRef } from 'react';
import { deleteOwnedImage, isOwnedImage } from '../services/uploadService';

/**
 * Tracks image uploads made while an editor (modal/form) is open so Storage
 * never ends up with orphaned objects or records pointing at deleted files:
 *
 * - `track(url)`       an image uploaded during this session (not saved yet).
 * - `discard(url)`     an image removed/replaced in the editor. If it was uploaded
 *                      in this session it is deleted right away; if it belongs to
 *                      the saved record, deletion waits until the save succeeds.
 * - `commit(urls, previous)` call after a successful save with every image URL the
 *                      saved record still references (and, optionally, every image
 *                      URL the record referenced before the edit). Deferred
 *                      deletions run now, and previously saved site-owned images
 *                      that are no longer referenced are removed.
 * - `rollback()`       call when the editor is cancelled: deletes this session's
 *                      unsaved uploads and forgets deferred deletions (the saved
 *                      record is untouched). Also runs automatically on unmount
 *                      when neither commit nor rollback was called.
 *
 * Only site-owned Storage images are ever deleted; external/legacy URLs are left alone.
 */
export interface ImageUploadSession {
  track: (url: string) => void;
  discard: (url: string) => void;
  commit: (referencedUrls: Array<string | undefined | null>, previouslySavedUrls?: Array<string | undefined | null>) => void;
  rollback: () => void;
  /**
   * Runs a save and commits on success. Safe when the editor unmounts while the
   * save is in flight: uploads are kept if the save succeeds and removed if it fails.
   */
  saveWith: <T>(
    save: () => Promise<T>,
    referencedUrls: Array<string | undefined | null>,
    previouslySavedUrls?: Array<string | undefined | null>
  ) => Promise<T>;
  hasPendingUploads: () => boolean;
}

export function useImageUploadSession(): ImageUploadSession {
  const pendingUploadsRef = useRef(new Set<string>());
  const deferredDeletesRef = useRef(new Set<string>());
  const savingRef = useRef(false);
  const unmountedRef = useRef(false);

  const deleteAll = (urls: Iterable<string>) => {
    for (const url of urls) {
      void deleteOwnedImage(url);
    }
  };

  const track = useCallback((url: string) => {
    if (!url) return;
    pendingUploadsRef.current.add(url);
    deferredDeletesRef.current.delete(url);
  }, []);

  const discard = useCallback((url: string) => {
    if (!url || !isOwnedImage(url)) return;
    if (pendingUploadsRef.current.has(url)) {
      pendingUploadsRef.current.delete(url);
      void deleteOwnedImage(url);
      return;
    }
    deferredDeletesRef.current.add(url);
  }, []);

  const commit = useCallback((
    referencedUrls: Array<string | undefined | null>,
    previouslySavedUrls: Array<string | undefined | null> = []
  ) => {
    const keep = new Set(referencedUrls.filter((u): u is string => Boolean(u)));
    const toDelete = new Set([
      ...[...deferredDeletesRef.current].filter(url => !keep.has(url)),
      ...[...pendingUploadsRef.current].filter(url => !keep.has(url)),
      ...previouslySavedUrls.filter((url): url is string => Boolean(url) && !keep.has(url as string) && isOwnedImage(url as string)),
    ]);
    pendingUploadsRef.current = new Set();
    deferredDeletesRef.current = new Set();
    deleteAll(toDelete);
  }, []);

  const rollback = useCallback(() => {
    const toDelete = [...pendingUploadsRef.current];
    pendingUploadsRef.current = new Set();
    deferredDeletesRef.current = new Set();
    deleteAll(toDelete);
  }, []);

  const saveWith = useCallback(async <T,>(
    save: () => Promise<T>,
    referencedUrls: Array<string | undefined | null>,
    previouslySavedUrls: Array<string | undefined | null> = []
  ): Promise<T> => {
    savingRef.current = true;
    try {
      const result = await save();
      commit(referencedUrls, previouslySavedUrls);
      return result;
    } catch (error) {
      if (unmountedRef.current) rollback();
      throw error;
    } finally {
      savingRef.current = false;
    }
  }, [commit, rollback]);

  const hasPendingUploads = useCallback(() => pendingUploadsRef.current.size > 0, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      // A save in flight decides the outcome (commit or rollback) when it settles.
      if (savingRef.current) return;
      // Editor closed without an explicit save/cancel: drop unsaved uploads.
      const toDelete = [...pendingUploadsRef.current];
      pendingUploadsRef.current = new Set();
      deferredDeletesRef.current = new Set();
      deleteAll(toDelete);
    };
  }, []);

  return useMemo(
    () => ({ track, discard, commit, rollback, saveWith, hasPendingUploads }),
    [track, discard, commit, rollback, saveWith, hasPendingUploads]
  );
}
