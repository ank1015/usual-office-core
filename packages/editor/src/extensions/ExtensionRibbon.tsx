// The extensions' groups on the ribbon: at the end of the tab they name, and on tabs of their
// own after the editor's. Their buttons are ribbon controls like any other: the search finds
// them, and they are commands (`<tab>.<label>`).

import { useContext, useMemo, useSyncExternalStore } from 'react';

import { Button, Group, RibbonTab, TabContext } from '../editor/ribbon/controls.tsx';
import type { RibbonTabSpec } from '../editor/ribbon/DocumentRibbon.tsx';
import { useEditorInstance } from '../host.tsx';
import type { RibbonContribution } from './extension.ts';
import { extensionsOf } from './registry.ts';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The extensions' ribbon groups shown for the editor's tab now. */
function useContributions(): readonly RibbonContribution[] {
  const registry = extensionsOf(useEditorInstance());
  const list = useSyncExternalStore(registry.subscribe, registry.get);
  // Followed too: a ribbon drawn before the editor knew the tab's kind draws again.
  const kind = useSyncExternalStore(registry.subscribe, () => registry.kind);
  return useMemo(
    () =>
      list.flatMap((extension) =>
        (extension.ribbon ?? []).filter(
          (group) => !group.kinds || (kind !== undefined && group.kinds.includes(kind)),
        ),
      ),
    [list, kind],
  );
}

/** The extensions' groups on the ribbon tab this is drawn in. */
export function ExtensionGroups() {
  const tab = useContext(TabContext);
  const contributions = useContributions();
  const registry = extensionsOf(useEditorInstance());
  const groups = contributions.filter((group) => same(group.tab, tab));
  if (groups.length === 0) return null;
  return groups.map((group) => (
    <Group key={`${group.tab}/${group.group}`} name={group.group}>
      {group.items.map((item) => (
        <Button
          key={item.label}
          label={item.label}
          icon={item.icon ?? null}
          text
          onClick={() => {
            if ('command' in item) registry.commands.run(item.command);
            else registry.openPanel(item.panel);
          }}
        />
      ))}
    </Group>
  ));
}

function ExtensionTab() {
  // The tab's groups are drawn by `RibbonTab` itself (`ExtensionGroups`).
  return <RibbonTab>{null}</RibbonTab>;
}

/** The tabs the extensions add, after the editor's own and before its contextual ones (from
 * `contextualFrom`), which move along. */
export function useExtensionTabs(
  tabs: readonly RibbonTabSpec[],
  contextualFrom: number | undefined,
): { tabs: readonly RibbonTabSpec[]; contextualFrom: number | undefined } {
  const contributions = useContributions();
  return useMemo(() => {
    const added: RibbonTabSpec[] = [];
    for (const { tab } of contributions)
      if (!tabs.some((t) => same(t.name, tab)) && !added.some((t) => same(t.name, tab)))
        added.push({ name: tab, Commands: ExtensionTab });
    if (added.length === 0) return { tabs, contextualFrom };
    const at = contextualFrom ?? tabs.length;
    return {
      tabs: [...tabs.slice(0, at), ...added, ...tabs.slice(at)],
      contextualFrom: contextualFrom === undefined ? undefined : at + added.length,
    };
  }, [tabs, contextualFrom, contributions]);
}
