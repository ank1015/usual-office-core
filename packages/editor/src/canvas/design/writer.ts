// How the Design pane writes (CANVAS-EDIT-011): every write is a style gesture on each picked
// unlocked element (the runtime adds `!important` where a rule would win), typed values and
// steppers joined per elements and properties (CANVAS-EDIT-045), scrubs one batch at release.
// While the pane still shows the previous pick's values, writes go to the current pick: a
// write worked out from each element's values reads them first.
import type { EditController } from '../edit/controller.ts';
import type { ElementInfo, GeometryEdit, StyleTarget } from '../runtime/protocol.ts';
import type { Styles } from './cssValues.ts';

export type Shared<T> = T | 'mixed' | undefined;

/** The value the infos share, `'mixed'` when they differ, `undefined` with none. */
export function shared<T>(
  infos: readonly ElementInfo[],
  read: (info: ElementInfo) => T,
): Shared<T> {
  const [first, ...rest] = infos;
  if (!first) return undefined;
  const value = read(first);
  const key = JSON.stringify(value);
  return rest.some((i) => JSON.stringify(read(i)) !== key) ? 'mixed' : value;
}

export type StylesOf = Styles | ((info: ElementInfo) => Styles | null);

export class Writer {
  readonly edit: EditController;
  readonly frame: string;
  /** The picked elements the pane edits: the unlocked ones. */
  readonly ids: readonly string[];
  /** Their infos, in pick order: the previous pick's while the new one is read (`stale`). */
  readonly infos: readonly ElementInfo[];
  readonly disabled: boolean;
  /** Whether `infos` miss some of `ids`. */
  readonly stale: boolean;

  constructor(
    edit: EditController,
    frame: string,
    ids: readonly string[],
    infos: readonly ElementInfo[],
    disabled: boolean,
  ) {
    this.edit = edit;
    this.frame = frame;
    this.ids = ids;
    this.infos = infos;
    this.disabled = disabled;
    this.stale = ids.some((id) => !infos.some((i) => i.id === id));
  }

  targets(styles: StylesOf, infos: readonly ElementInfo[] = this.infos): StyleTarget[] {
    if (typeof styles !== 'function') return this.ids.map((element) => ({ element, styles }));
    return infos.flatMap((info) => {
      const s = this.ids.includes(info.id) ? styles(info) : null;
      return s && Object.keys(s).length > 0 ? [{ element: info.id, styles: s }] : [];
    });
  }

  /** The targets on the current pick, its values read first when the pane shows older ones. */
  async #targetsNow(styles: StylesOf): Promise<StyleTarget[]> {
    if (!this.stale || typeof styles !== 'function') return this.targets(styles);
    const infos = await this.edit
      .bus(this.frame)
      .request('uo:inspect', { elements: [...this.ids] });
    return this.targets(styles, infos ?? []);
  }

  join(properties: readonly string[]): string {
    return `style:${this.frame}:${[...this.ids].toSorted().join(',')}:${[...properties].toSorted().join(',')}`;
  }

  /** One batch; joined with the last one on the same elements and properties. */
  style(styles: StylesOf, properties?: readonly string[]): void {
    if (this.disabled) return;
    void this.#targetsNow(styles).then((targets) => {
      const names = properties ?? [...new Set(targets.flatMap((t) => Object.keys(t.styles ?? {})))];
      return this.edit.style(targets, this.join(names));
    });
  }

  /** One batch, its own undo step (menus and toggles); a colour being previewed is stored. */
  set(styles: StylesOf): void {
    if (this.disabled) return;
    if (this.edit.scrubbing) this.edit.scrubStyle('end', this.targets(styles));
    else void this.#targetsNow(styles).then((targets) => this.edit.style(targets));
  }

  /**
   * A colour previewed while More Colors… is open: shown live, then stored as one batch by `set`
   * on OK, or put back when the dialog closes without it (`null`).
   */
  preview(styles: StylesOf | null): void {
    if (this.disabled) return;
    if (styles) this.edit.scrubStyle('move', this.targets(styles));
    else if (this.edit.scrubbing) this.edit.scrubStyle('cancel', []);
  }

  scrub(phase: 'move' | 'end' | 'cancel', styles: StylesOf): void {
    if (this.disabled) return;
    this.edit.scrubStyle(phase, this.targets(styles));
  }

  geometry(edit: GeometryEdit, properties?: string): void {
    if (this.disabled) return;
    void this.edit.geometry(edit, properties === undefined ? undefined : this.join([properties]));
  }

  scrubGeometry(phase: 'move' | 'end' | 'cancel', edit: GeometryEdit): void {
    if (this.disabled) return;
    this.edit.scrubGeometry(phase, edit);
  }
}
