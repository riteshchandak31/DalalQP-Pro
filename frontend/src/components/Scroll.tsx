import Lenis from "lenis";
import { useEffect, useRef, type ReactNode } from "react";
import { useStore } from "../lib/store";

/** A smoothly scrolling room. Falls back to native scrolling when motion is reduced. */
export function Scroll({ children, className = "" }: { children: ReactNode; className?: string }) {
  const wrapper = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const reduce = useStore((s) => s.prefs.reduceMotion);
  useEffect(() => {
    if (reduce || !wrapper.current || !content.current) return;
    const lenis = new Lenis({ wrapper: wrapper.current, content: content.current, autoRaf: true, lerp: 0.14, allowNestedScroll: true });
    return () => lenis.destroy();
  }, [reduce]);
  return (
    <div ref={wrapper} className="h-full overflow-y-auto">
      <div ref={content} className={className}>{children}</div>
    </div>
  );
}
