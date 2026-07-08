import { Plus, Settings2 } from "lucide-react";
import React, { useCallback } from "react";

import { DROPDOWN_CLASSES } from "@src/components/Dropdown/tokens";
import Select, { type SelectOption } from "@src/components/Select";
import Tooltip from "@src/components/Tooltip";

interface SidebarOrgSelectorProps {
  value: string;
  options: SelectOption[];
  addOrgLabel: string;
  manageLabel: string;
  onChange: (orgId: string) => void;
  onAddOrg: () => void;
  /**
   * Explicit entry into the selected org's management panel. Selecting an org
   * in the dropdown only switches scope; the panel opens via this button,
   * which is rendered only when the handler is provided (collab orgs only).
   */
  onManageOrg?: () => void;
}

const SidebarOrgSelector: React.FC<SidebarOrgSelectorProps> = React.memo(
  ({
    value,
    options,
    addOrgLabel,
    manageLabel,
    onChange,
    onAddOrg,
    onManageOrg,
  }) => {
    const handleChange = useCallback(
      (nextValue: string | number | (string | number)[]) => {
        if (Array.isArray(nextValue)) return;
        onChange(String(nextValue));
      },
      [onChange]
    );

    const renderDropdown = useCallback(
      (menu: React.ReactNode) => (
        <>
          {menu}
          <div className="border-0 border-t border-solid border-border-2 p-1">
            <button
              type="button"
              className={`${DROPDOWN_CLASSES.item} ${DROPDOWN_CLASSES.itemHover} w-full border-none bg-transparent text-text-1`}
              onClick={onAddOrg}
              data-testid="sidebar-add-org"
            >
              <Plus size={13} strokeWidth={2} className="shrink-0" />
              <span className="min-w-0 truncate">{addOrgLabel}</span>
            </button>
          </div>
        </>
      ),
      [addOrgLabel, onAddOrg]
    );

    return (
      <div className="mb-1 flex items-center gap-1 px-3">
        <div className="min-w-0 flex-1">
          <Select
            value={value}
            options={options}
            onChange={handleChange}
            dropdownRender={renderDropdown}
            variant="ghost"
            size="small"
            radius="lg"
            dropdownWidthMode="match"
            dropdownAlign="left"
            className="h-7"
            selectorClassName="h-7 !px-2 text-[12px] font-normal [&_.select-suffix]:ml-1 [&_.select-value]:text-[12px]"
            dataTestId="sidebar-org-selector"
          />
        </div>
        {onManageOrg ? (
          <Tooltip content={manageLabel} position="bottom" showArrow={false}>
            <button
              type="button"
              className="flex h-[28px] w-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[100px] border-none bg-transparent p-0 transition-colors duration-150 hover:bg-fill-2"
              onClick={onManageOrg}
              aria-label={manageLabel}
              data-testid="sidebar-org-manage"
            >
              <Settings2 size={14} strokeWidth={2} className="text-text-2" />
            </button>
          </Tooltip>
        ) : null}
      </div>
    );
  }
);

SidebarOrgSelector.displayName = "SidebarOrgSelector";

export default SidebarOrgSelector;
