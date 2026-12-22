import { toast } from '../components/patterns/notice';

/**
 * Write text to the clipboard, and answer whether it landed: false when the
 * browser refuses, or offers no clipboard (an insecure off-loopback context).
 */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard === undefined) {
      return false;
    }
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copy text and say whether it worked in a toast, which never announces a copy
 * that did not land.
 */
export async function copyText(text: string, messages: { copied: string; failed: string }) {
  if (await writeClipboard(text)) {
    toast.success(messages.copied);
  } else {
    toast.error(messages.failed);
  }
}
