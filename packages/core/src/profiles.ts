import type { ProfileId } from "./schema.js";

export interface ProfileDefinition {
  id: ProfileId;
  label: string;
  description: string;
  targetPromptTokens: number;
  maxOutputTokens: number;
  defaultRepeats: number;
  timeoutMs: number;
}

export const PROFILES: Record<ProfileId, ProfileDefinition> = {
  "short-chat": {
    id: "short-chat",
    label: "Short chat",
    description:
      "~256-token prompt with up to 128 output tokens. Answers: does everyday chat feel smooth?",
    targetPromptTokens: 256,
    maxOutputTokens: 128,
    defaultRepeats: 3,
    timeoutMs: 180_000,
  },
  "long-context": {
    id: "long-context",
    label: "Long context (8k)",
    description:
      "~8,192-token prompt with up to 64 output tokens. Answers: is long-context RAG or coding-agent use viable, or does prefill collapse?",
    targetPromptTokens: 8192,
    maxOutputTokens: 64,
    defaultRepeats: 1,
    timeoutMs: 600_000,
  },
};

export const DEFAULT_PROFILE_IDS: ProfileId[] = ["short-chat", "long-context"];

export function isProfileId(value: string): value is ProfileId {
  return (DEFAULT_PROFILE_IDS as string[]).includes(value);
}
