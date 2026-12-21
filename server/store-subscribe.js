// A disconnected browser must not abort the same download for another consumer.
function subscribe(job, signal, release = () => {}) {
  job.users++;
  let cancel;
  const aborted = signal && new Promise((_, reject) => {
    cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });
  return (aborted ? Promise.race([job.promise, aborted]) : job.promise).finally(() => {
    if (cancel) signal.removeEventListener('abort', cancel);
    release();
    if (!--job.users && !job.done) job.controller.abort();
  });
}

module.exports = { subscribe };
