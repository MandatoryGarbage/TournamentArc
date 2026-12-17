import type { EntryRowActions } from "./entry-row";
import {
  checkInAction,
  dropEntryAction,
  editEntryNameAction,
  enterAction,
  myEntriesAction,
  setAllEntryNamesAction,
} from "./registration-actions";

/** The Server Actions behind the entry rows, which the pages pass and tests replace. */
export const entryRowActions: EntryRowActions = {
  enter: enterAction,
  rename: editEntryNameAction,
  drop: dropEntryAction,
  checkIn: checkInAction,
};

export { myEntriesAction, setAllEntryNamesAction };
