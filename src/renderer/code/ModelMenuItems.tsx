import { Fragment } from "react";
import { MenuCheckItem, MenuSeparator } from "../ui/Menu";
import { CODE_MODEL_GROUPS } from "./codeSession";

interface ModelMenuItemsProps {
  model: string;
  onSelect: (model: string) => void;
  onClose?: () => void;
}

export function ModelMenuItems({ model, onSelect, onClose }: ModelMenuItemsProps) {
  return (
    <>
      {CODE_MODEL_GROUPS.map((group, i) => (
        <Fragment key={group.id}>
          {i > 0 ? <MenuSeparator /> : null}
          <div className="code-menu-label" role="presentation">
            {group.label}
          </div>
          {group.models.map((id) => (
            <MenuCheckItem key={id} checked={id === model} onSelect={() => onSelect(id)} onClose={onClose}>
              {id}
            </MenuCheckItem>
          ))}
        </Fragment>
      ))}
    </>
  );
}
