"use client";

import { useEffect, useRef } from "react";
import { useAnimate } from "motion/react";

type AnimatedAldrivaWordmarkProps = {
  active: boolean;
  reducedMotion: boolean;
  children: React.ReactNode;
  className?: string;
};

/** Animates the server-rendered letters in place; this component adds no text of its own. */
export function AnimatedAldrivaWordmark({
  active,
  reducedMotion,
  children,
  className,
}: AnimatedAldrivaWordmarkProps) {
  const [scope, animate] = useAnimate();
  const didEnter = useRef(false);

  useEffect(() => {
    const letters = scope.current?.querySelectorAll("[data-wordmark-letter]") as NodeListOf<HTMLElement> | undefined;
    if (!letters?.length) return;

    if (reducedMotion) {
      letters.forEach((letter) => {
        void animate(letter, { x: 0, y: 0, opacity: 1 }, { duration: 0 });
      });
      didEnter.current = true;
      return;
    }

    if (active) {
      const middle = (letters.length - 1) / 2;
      letters.forEach((letter, index) => {
        const direction = index < middle ? -1 : 1;
        const distance = window.innerWidth * 0.72 + Math.abs(index - middle) * 34;
        void animate(
          letter,
          { x: direction * distance, y: (index % 2 === 0 ? -1 : 1) * 18, opacity: 0 },
          { duration: 0.46, delay: Math.abs(index - middle) * 0.025, ease: [0.22, 1, 0.36, 1] },
        );
      });
      didEnter.current = true;
      return;
    }

    letters.forEach((letter, index) => {
      if (!didEnter.current) {
        const middle = (letters.length - 1) / 2;
        const direction = index < middle ? -1 : 1;
        void animate(letter, { x: direction * 18, y: 12, opacity: 0 }, { duration: 0 });
      }
      void animate(
        letter,
        { x: 0, y: 0, opacity: 1 },
        { duration: 0.64, delay: index * 0.055, ease: [0.22, 1, 0.36, 1] },
      );
    });
    didEnter.current = true;
  }, [active, animate, reducedMotion, scope]);

  return (
    <span ref={scope} data-wordmark-wrapper className={className} aria-hidden="true">
      {children}
    </span>
  );
}
