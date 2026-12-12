import type { ReactNode } from 'react';

import type { BuiltInName } from './builtIns.ts';
import { useBuiltIn } from './registry.ts';

/** Shows `children`, a part of a built-in feature, while that built-in is the one installed: a
 * host's extension of the same name replaces it (extensions/builtIns.ts). */
export function BuiltIn({ name, children }: { name: BuiltInName; children: ReactNode }) {
  return useBuiltIn(name) ? children : null;
}
