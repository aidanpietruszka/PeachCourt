import { useEffect, useState } from "react";

interface ViewportRect {
  height: number;
  offsetTop: number;
}

function currentRect(): ViewportRect {
  return {
    height: window.visualViewport?.height ?? window.innerHeight,
    offsetTop: window.visualViewport?.offsetTop ?? 0,
  };
}

export function useVisualViewportHeight(): ViewportRect {
  const [rect, setRect] = useState(currentRect);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return;
    }
    const update = () => setRect(currentRect());
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);

  return rect;
}
