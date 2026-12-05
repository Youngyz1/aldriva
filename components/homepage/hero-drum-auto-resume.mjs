export function restartHeroResumeTimer(timerRef, callback, delayMs, timers) {
  if (timerRef.current !== null) timers.clearTimeout(timerRef.current);
  timerRef.current = timers.setTimeout(() => {
    timerRef.current = null;
    callback();
  }, delayMs);
}

export function clearHeroResumeTimer(timerRef, timers) {
  if (timerRef.current !== null) timers.clearTimeout(timerRef.current);
  timerRef.current = null;
}
