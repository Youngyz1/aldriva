/** Server-rendered base mark; the client animates these exact letter nodes. */
export function AldrivaWordmark() {
  return (
    <span
      data-aldriva-wordmark
      className="inline-flex whitespace-nowrap text-[clamp(4rem,12.25vw,15rem)] font-semibold leading-none tracking-[0.15em] text-zinc-950 max-[650px]:text-[clamp(3rem,16.5vw,4.5rem)] max-[650px]:tracking-[0.18em]"
    >
      {Array.from("ALDRIVA").map((letter, index) => (
        <span data-wordmark-letter key={`${letter}-${index}`}>
          {letter}
        </span>
      ))}
    </span>
  );
}
