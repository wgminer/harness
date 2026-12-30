import { Modal } from "../ui/Modal";
import { folderName } from "./codeSession";
import type { AwayRow } from "./whileAway";
import "./whileAway.css";

const STATE_LABELS: Record<AwayRow["state"], string> = {
  finished: "Finished",
  failed: "Failed",
  interrupted: "Cut off when Harness quit",
  working: "Still working",
};

interface WhileAwayModalProps {
  rows: AwayRow[];
  onOpen: (id: string) => void;
  onClose: () => void;
}

export function WhileAwayModal({ rows, onOpen, onClose }: WhileAwayModalProps) {
  return (
    <Modal
      open={rows.length > 0}
      onClose={onClose}
      title="While you were away"
      variant="scrollable"
      data-testid="while-away-modal"
    >
      <ul className="while-away">
        {rows.map((row) => (
          <li key={row.id}>
            <button type="button" className="while-away__row" onClick={() => onOpen(row.id)}>
              <span className="while-away__head">
                <span className="while-away__title">{row.title}</span>
                <span className="while-away__state" data-state={row.state}>
                  {STATE_LABELS[row.state]}
                </span>
              </span>
              {row.detail ? <span className="while-away__detail">{row.detail}</span> : null}
              <span className="while-away__meta">
                {[
                  row.folder ? folderName(row.folder) : null,
                  row.filesChanged > 0
                    ? `${row.filesChanged} ${row.filesChanged === 1 ? "file" : "files"} edited`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
