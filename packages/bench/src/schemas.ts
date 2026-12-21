import { z } from "zod";

export const ASSERTION_LEVELS = ["must", "must_not", "prefer", "nice", "info"] as const;
export const AssertionLevelSchema = z.enum(ASSERTION_LEVELS);
export type AssertionLevel = z.infer<typeof AssertionLevelSchema>;

export const MATCH_MODES = ["exact", "normalized", "absent", "choice", "rubric", "regex"] as const;
export const MatchModeSchema = z.enum(MATCH_MODES);
export type MatchMode = z.infer<typeof MatchModeSchema>;

export const ChoiceOptionSchema = z
  .object({
    equals: z.string().optional(),
    contains: z.string().optional(),
    sha256: z.string().optional(),
    score: z.number().min(0).max(1),
    label: z.string().optional(),
  })
  .refine((o) => [o.equals, o.contains, o.sha256].filter((v) => v !== undefined).length === 1, {
    message: "choice 选项必须且只能包含 equals / contains / sha256 之一",
  });
export type ChoiceOption = z.infer<typeof ChoiceOptionSchema>;

export const AssertionSchema = z.object({
  id: z.string().min(1),
  level: AssertionLevelSchema,
  source: z.string().optional(),
  match: MatchModeSchema.optional(),
  weight: z.number().positive().default(1),
  /** 要求该断言在基线上不成立，防止「本来就有」造成误判 */
  new: z.boolean().default(false),
  expect: z.string().optional(),
  expect_all: z.array(z.string()).optional(),
  expect_none: z.array(z.string()).optional(),
  // 取值位置（至多一个）
  in: z.array(z.string()).optional(),
  html_title: z.string().optional(),
  json: z.string().optional(),
  menu: z.string().optional(),
  asset: z.object({ referencedFrom: z.array(z.string()).min(1) }).optional(),
  options: z.array(ChoiceOptionSchema).optional(),
  otherwise: z.number().min(0).max(1).default(0),
  rubric: z.string().optional(),
});
export type Assertion = z.infer<typeof AssertionSchema>;

export const ScopeSchema = z
  .object({
    must_not_touch: z.array(z.string()).default([]),
    out_of_scope_warn: z.array(z.string()).default([]),
  })
  .default({});

export const ExpectFileSchema = z.object({
  version: z.literal(1),
  repos: z.record(z.string(), z.array(AssertionSchema)),
  scope: ScopeSchema,
});
export type ExpectFile = z.infer<typeof ExpectFileSchema>;

export const CaseRepoSchema = z.object({
  name: z.string().min(1),
  base: z.string().regex(/^[0-9a-f]{40}$/, "base 必须是完整 40 位提交 SHA"),
  reference: z.string().regex(/^[0-9a-f]{40}$/).optional(),
  referencePatch: z.string().optional(),
});
export type CaseRepo = z.infer<typeof CaseRepoSchema>;

export const CaseFileSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^[a-zA-Z0-9._-]+$/),
  title: z.string(),
  kind: z.string().default("requirement"),
  source: z.record(z.string(), z.unknown()).optional(),
  repos: z.array(CaseRepoSchema).min(1),
  requirement: z.string().optional(),
  assets: z.array(z.string()).default([]),
  conversation: z
    .array(z.object({ id: z.string(), when: z.string().optional(), text: z.string() }))
    .default([]),
});
export type CaseFile = z.infer<typeof CaseFileSchema>;

export type AssertionStatus = "pass" | "fail" | "unverified" | "info";
export type ProbeKind = "text" | "html_title" | "json" | "menu" | "asset" | "rubric" | "scope";

export interface AssertionResult {
  id: string;
  repo: string;
  level: AssertionLevel;
  source?: string;
  status: AssertionStatus;
  /** prefer / nice 的得分（0–1） */
  score?: number;
  weight: number;
  probe: ProbeKind;
  detail: string;
  observed?: unknown;
}

export type Verdict = "PASS" | "PASS_PENDING" | "FAIL";

export interface RepoGradeInfo {
  repo: string;
  base: string;
  target: string;
  changedFiles: string[];
}

export interface GradeReport {
  caseId: string;
  verdict: Verdict;
  score: number | null;
  gradedAt: string;
  repos: RepoGradeInfo[];
  summary: Record<AssertionLevel, { pass: number; fail: number; unverified: number }>;
  results: AssertionResult[];
}
