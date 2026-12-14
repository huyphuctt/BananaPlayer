import type { PlaybackRequest } from "../types/music";

export function QueueDialog({ request, onCancel, onStart }: { request: PlaybackRequest | null; onCancel: () => void; onStart: (request: PlaybackRequest, replace: boolean) => Promise<void> }) {
  if (!request) return null;
  return <div className="dialog-backdrop">
    <div className="queue-dialog" role="dialog" aria-modal="true" aria-labelledby="queue-dialog-title" aria-describedby="queue-dialog-description" onKeyDown={(event) => {
      if (event.key === "Escape") onCancel();
      if (event.key === "Tab") {
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const index = buttons.findIndex((button) => button === document.activeElement);
        if (buttons.length && (event.shiftKey ? index <= 0 : index === buttons.length - 1)) {
          event.preventDefault();
          buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
        }
      }
    }}>
      <h2 id="queue-dialog-title">Update playback queue</h2>
      <p id="queue-dialog-description">Add this collection after the existing queue, or replace the queue? Playback starts at the selected track.</p>
      <div className="queue-dialog-actions">
        <button className="secondary-button" onClick={onCancel} autoFocus>Cancel</button>
        <button className="secondary-button" onClick={() => void onStart(request, false)}>Append</button>
        <button className="primary-button" onClick={() => void onStart(request, true)}>Replace</button>
      </div>
    </div>
  </div>;
}
