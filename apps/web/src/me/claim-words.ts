import type { ToolOutput } from '@goodfirsttoken/core';

// The words for Claims in progress that /me and /me.md share.
type WorkingClaim = ToolOutput<'my_work'>['working'][number];

export function claimStateName(claim: WorkingClaim): 'release only' | 'paused' | 'working' {
  return !claim.resumable ? 'release only' : claim.state === 'paused' ? 'paused' : 'working';
}

export const CLAIMS_UNREADABLE = "Your claims can't be read right now. Load the page again in a minute.";
export const RELEASE_REASON_HINT = 'Your reason may appear in the public feed.';
