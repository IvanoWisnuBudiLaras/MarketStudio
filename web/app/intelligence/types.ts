export type WorkspaceLayoutMode =
  | "chat-only"
  | "horizontal-split"
  | "vertical-split"
  | "fullscreen-workspace";

export type ToolExecutionStatus =
  | "waiting"
  | "processing"
  | "confirmation_required"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface ToolActivity {
  id: string;
  label: string;
  detail?: string;
  status: ToolExecutionStatus;
}

export type ArtifactType = "spreadsheet" | "table" | "chart" | "diagram" | "form";

export interface WorkspaceTab {
  id: string;
  type: ArtifactType;
  title: string;
  data: Record<string, unknown>;
  origin?: "assistant";
}

export interface SavedArtifact {
  id: string;
  accountKey: string;
  type: ArtifactType;
  title: string;
  data: Record<string, unknown>;
  origin?: "assistant";
  updatedAt: string;
}

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  attachments?: { name: string; size: number }[];
  activities?: ToolActivity[];
  workspaceTabId?: string;
  error?: string;
}

export type AIHarnessEventType =
  | "open_workspace"
  | "close_workspace"
  | "split_workspace"
  | "add_component"
  | "update_component"
  | "remove_component"
  | "focus_component"
  | "show_table"
  | "show_chart"
  | "show_spreadsheet"
  | "request_confirmation";

export interface AIHarnessEvent {
  type: AIHarnessEventType;
  payload: Record<string, unknown>;
}
