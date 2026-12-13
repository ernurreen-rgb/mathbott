import type { CSSProperties } from "react";

import type { ConfettiPiece } from "@/lib/celebrate";

/** One burst of CSS confetti from the centre of its positioned parent; plays once, hidden for reduced motion. */
export default function ConfettiBurst({ pieces }: { pieces: ConfettiPiece[] }) {
  return (
    <span aria-hidden="true" className="qmu-confetti">
      {pieces.map((piece, index) => (
        <span
          key={index}
          data-shape={piece.shape}
          style={
            {
              "--dx": `${piece.dx}px`,
              "--dy": `${piece.dy}px`,
              "--rot": `${piece.rotate}deg`,
              "--delay": `${piece.delay}s`,
              "--c": piece.color,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}
