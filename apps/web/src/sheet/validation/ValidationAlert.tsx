// Excel's data validation alert, shown when typed input fails a cell's rule: the rule's title
// and message (or Excel's own), its style's icon, and its buttons — Stop: Retry, Cancel;
// Warning: "Continue?" Yes, No, Cancel; Information: OK, Cancel.

import type { ValidationAlertState } from '../formula/useCellEditing.tsx';
import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';

const DEFAULT_TEXT =
  "This value doesn't match the data validation restrictions defined for this cell.";

export function ValidationAlert({
  alert,
  done,
}: {
  alert: ValidationAlertState;
  /** Closes it, giving the keyboard back to the cells. */
  done: () => void;
}) {
  const { style } = alert;
  const icon =
    style === 'blocking'
      ? 'data:alert-stop'
      : style === 'warning'
        ? 'data:alert-warning'
        : 'data:alert-information';
  return (
    <RibbonDialog
      title={alert.title || 'Data Validation'}
      className="validation-alert"
      action={style === 'blocking' ? 'Retry' : style === 'warning' ? 'Yes' : 'OK'}
      close={() => {
        alert.cancel();
        done();
      }}
      submit={() => {
        if (style === 'blocking') alert.retry();
        else alert.proceed();
        done();
      }}
      buttons={
        style === 'warning' ? (
          <button
            type="button"
            onClick={() => {
              alert.retry();
              done();
            }}
          >
            No
          </button>
        ) : undefined
      }
    >
      <div className="validation-alert-body">
        <Icon icon={icon} size={32} />
        <div>
          <p role="alert">{alert.text || DEFAULT_TEXT}</p>
          {style === 'warning' ? <p>Continue?</p> : null}
        </div>
      </div>
    </RibbonDialog>
  );
}
