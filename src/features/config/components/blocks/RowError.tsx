import styles from './Blocks.module.scss';

/** Visible message below a row; the field refers to it through `errorId`. */
export function RowError({ id, message }: { id?: string; message?: string }) {
  if (!message) return null;
  return (
    <div id={id} className={`error-box ${styles.payloadParamError}`}>
      {message}
    </div>
  );
}
