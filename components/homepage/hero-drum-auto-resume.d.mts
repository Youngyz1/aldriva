export type HeroResumeTimerRef<T> = { current: T | null };
export type HeroResumeTimerApi<T> = {
  setTimeout(callback: () => void, delayMs: number): T;
  clearTimeout(timer: T): void;
};

export function restartHeroResumeTimer<T>(
  timerRef: HeroResumeTimerRef<T>,
  callback: () => void,
  delayMs: number,
  timers: HeroResumeTimerApi<T>,
): void;

export function clearHeroResumeTimer<T>(
  timerRef: HeroResumeTimerRef<T>,
  timers: HeroResumeTimerApi<T>,
): void;
