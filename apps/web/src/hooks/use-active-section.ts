import { useEffect, useState } from 'react';

export function useActiveSection<T extends string>(
  sectionIds: readonly T[],
  initial: T,
): readonly [T, (id: T) => void] {
  const [activeId, setActiveId] = useState<T>(initial);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    const idSet = new Set<string>(sectionIds);
    const elements = sectionIds
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;

    const intersecting = new Set<T>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.id;
          if (!idSet.has(id)) continue;
          if (entry.isIntersecting) {
            intersecting.add(id as T);
          } else {
            intersecting.delete(id as T);
          }
        }
        const nextActive = [...sectionIds].reverse().find((id) => intersecting.has(id));
        if (nextActive) {
          setActiveId(nextActive);
        }
      },
      { rootMargin: '-15% 0px -65% 0px', threshold: 0 },
    );

    for (const el of elements) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [sectionIds]);

  return [activeId, setActiveId] as const;
}
