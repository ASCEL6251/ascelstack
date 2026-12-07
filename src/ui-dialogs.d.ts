// Globals from src/components/UiDialogs.astro (in-page replacements for alert / confirm / prompt).
type AscDialogOptions = {
  title?: string; ok?: string; cancel?: string; danger?: boolean;
  value?: string; placeholder?: string; match?: string; multiline?: boolean; readonly?: boolean; required?: boolean; hint?: string;
};
declare function ascConfirm(message: string, opts?: AscDialogOptions): Promise<boolean>;
declare function ascPrompt(message: string, opts?: AscDialogOptions): Promise<string | null>;
declare function ascAlert(message: string, opts?: AscDialogOptions): Promise<void>;
