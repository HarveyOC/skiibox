/** One uploadable image: a title, what it's used for, a preview, and Upload/Replace and Remove buttons. */
export function ImageSlot({
  title,
  help,
  url,
  empty,
  busy,
  onUpload,
  onRemove,
}: {
  title: string;
  help: string;
  url: string | null | undefined;
  /** Shown in the preview when nothing is uploaded. */
  empty: string;
  busy: boolean;
  onUpload: (file?: File) => void;
  onRemove: () => void;
}) {
  return (
    <div className="image-slot">
      <strong>{title}</strong>
      <span className="muted">{help}</span>
      <div className="image-slot-preview">{url ? <img src={url} alt={title} /> : <span className="muted">{empty}</span>}</div>
      <div className="row" style={{ gap: '0.5rem' }}>
        <label className={'button' + (busy ? ' disabled' : '')}>
          {url ? 'Replace' : 'Upload'}
          <input
            type="file"
            accept="image/*"
            disabled={busy}
            hidden
            onChange={(e) => {
              onUpload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        {url && (
          <button type="button" className="secondary" disabled={busy} onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
}
