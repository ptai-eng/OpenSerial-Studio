import { useMemo } from 'react';
import { useStudioStore } from '../store/useStudioStore';
import { readCanvasPalette, type CanvasPalette } from '../lib/theme/canvasPalette';

export function useCanvasPalette(): CanvasPalette {
  const themeVersion = useStudioStore((s) => s.themeVersion);
  const resolvedTheme = useStudioStore((s) => s.resolvedTheme);
  return useMemo(() => {
    void resolvedTheme;
    return readCanvasPalette(themeVersion);
  }, [themeVersion, resolvedTheme]);
}
