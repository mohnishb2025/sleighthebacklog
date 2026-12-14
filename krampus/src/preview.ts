import type { BoardMessage } from '../../head-elf/src/board.ts';
import { extractFencedJson } from '../../head-elf/src/toy.ts';
import { isRecord, str } from '../../head-elf/src/util.ts';

export interface PreviewInfo {
  prUrl: string | null;
  previewUrl: string | null;
  sha: string | null;
  branch: string | null;
  replyId: string;
}

/** The payload of the newest `kind=preview` reply in a build thread (replies arrive oldest first). */
export function latestPreview(replies: BoardMessage[]): PreviewInfo | null {
  for (let i = replies.length - 1; i >= 0; i--) {
    const reply = replies[i];
    if (!reply || reply.labels.kind !== 'preview') continue;
    const payload = extractFencedJson(reply.text);
    if (!isRecord(payload)) continue;
    return {
      prUrl: str(payload.prUrl),
      previewUrl: str(payload.previewUrl),
      sha: str(payload.sha),
      branch: str(payload.branch),
      replyId: reply.id,
    };
  }
  return null;
}

/** `<previewUrl>?test=1`, keeping any path or query the preview URL already has. */
export function testUrl(previewUrl: string): string {
  const url = new URL(previewUrl);
  url.searchParams.set('test', '1');
  return url.toString();
}
