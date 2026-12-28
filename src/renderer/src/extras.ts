import type { ComponentType } from "react";
import type { ChannelProcess, RunStatus } from "@shared/types";
import type { Attached } from "./Attachments";

/**
 * Places in the windows that the surroundings may fill. The desktop app and the browser app leave them empty, the
 * VS Code extension puts there what only an editor has (text from the open file, a result next to the code).
 */

export interface TextToolsProps {
  id: string;
  value: string;
  onChange(value: string): void;
  /** The command of the panel or the message to an agent: a text or files sent here from outside go to this field. */
  main?: "command" | "message";
  /** Adds files to the attachments. Missing when files are turned off or the field has none. */
  attach?(files: File[]): void;
}

export interface SummaryProps {
  /** The texts on their way: the label of a field and its value. */
  texts: { label: string; text: string }[];
  files: Attached[];
}

export interface ExtraTab {
  id: string;
  label(lang: string): string;
  /** Path of a line icon (24 x 24). */
  icon: string;
  Body: ComponentType;
}

export interface Extras {
  /** Under a text field. */
  TextTools?: ComponentType<TextToolsProps>;
  /** Above the button that starts a run: what leaves this computer. */
  Summary?: ComponentType<SummaryProps>;
  /** Whether the form page (all fields, attachments, the summary) comes before the run of a process with no required fields. */
  review?(what: { process: ChannelProcess; text: string; files: number }): boolean;
  /** Buttons next to "Copy" of a result. */
  RunTools?: ComponentType<{ runId: string; name: string; result: string }>;
  /** Below a result. */
  RunDetails?: ComponentType<{ runId: string; status: RunStatus }>;
  /** More tabs of the settings, after signing in. */
  tabs?: ExtraTab[];
}

let current: Extras = {};

/** Called once, before the windows are drawn. */
export function setExtras(next: Extras): void {
  current = next;
}

export const extras = (): Extras => current;
