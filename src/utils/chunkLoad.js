/**
 * Route chunks (React.lazy pages) can fail to load: the device is offline, or
 * an old tab asks for chunk files that a newer deploy replaced. That is not
 * damaged saved data, so RouteErrorBoundary must not offer to reset data for
 * it. Wrap each lazy importer's promise with markChunkLoadError so the
 * boundary can tell the two apart.
 *
 * @param {Promise} promise - the import() promise
 * @returns {Promise} the same module, or a rejection marked as a load failure
 */
export function markChunkLoadError(promise) {
  return promise.catch((error) => {
    const marked = error instanceof Error ? error : new Error(String(error));
    marked.isChunkLoadError = true;
    throw marked;
  });
}

/** True for an error that markChunkLoadError marked. */
export function isChunkLoadError(error) {
  return Boolean(error && error.isChunkLoadError);
}
