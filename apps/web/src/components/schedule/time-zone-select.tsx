"use client";

import { useSyncExternalStore } from "react";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 md:text-sm dark:bg-input/30 dark:[&>option]:bg-background";

const never = () => () => {};

/** The zones this browser knows, once it has mounted. On the server it's `null`: see TimeZoneSelect. */
function useZoneList(): string[] | null {
  return useSyncExternalStore(never, zoneList, () => null);
}

let cached: string[] | null = null;
function zoneList(): string[] {
  cached ??= ["UTC", ...Intl.supportedValuesOf("timeZone")];
  return cached;
}

/**
 * A time zone picker (IANA names). The list comes from the browser, which can differ from the
 * server's, so the server and the first render only hold the chosen zone, and the whole list is there
 * once it has mounted: hydration never sees a different set of options. `value` is `""` until a zone is
 * chosen or a default is known.
 */
export function TimeZoneSelect({
  id,
  value,
  onChange,
  disabled,
  required,
}: {
  id: string;
  required?: boolean;
  value: string;
  onChange: (zone: string) => void;
  disabled?: boolean;
}) {
  const zones = useZoneList();
  const options = zones ?? (value ? [value] : []);
  // A saved zone can be a spelling this list doesn't have (`Asia/Kolkata` where it says `Asia/Calcutta`),
  // and a select with no option for its value shows the first one instead.
  return (
    <select
      id={id}
      className={selectClass}
      value={value}
      disabled={disabled}
      required={required}
      onChange={(e) => onChange(e.target.value)}
    >
      {value === "" && <option value="">Choose a time zone</option>}
      {value !== "" && !options.includes(value) && (
        <option value={value}>{value.replaceAll("_", " ")}</option>
      )}
      {options.map((zone) => (
        <option key={zone} value={zone}>
          {zone.replaceAll("_", " ")}
        </option>
      ))}
    </select>
  );
}
