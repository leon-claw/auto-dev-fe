import { z } from "zod";

export const VisualEvidenceSchema = z.object({
  urls: z.array(z.string()).default([]),
  pageTitles: z.array(z.string()).default([]),
  uiTexts: z.array(z.string()).default([]),
  annotations: z.array(z.string()).default([]),
  description: z.string().default(""),
});

export type VisualEvidence = z.infer<typeof VisualEvidenceSchema>;

export const MatchWeightsSchema = z.object({
  s1Repo: z.number().default(10),
  s1Page: z.number().default(8),
  s2Alias: z.number().default(5),
  s3Kb: z.number().default(6),
  s4Prior: z.number().default(4),
  s5History: z.number().default(5),
  s6LanhuPid: z.number().default(6),
});

export type MatchWeights = z.infer<typeof MatchWeightsSchema>;

export const DEFAULT_MATCH_WEIGHTS: MatchWeights = {
  s1Repo: 10,
  s1Page: 8,
  s2Alias: 5,
  s3Kb: 6,
  s4Prior: 4,
  s5History: 5,
  s6LanhuPid: 6,
};

export const MatchEvidenceItemSchema = z.object({
  signal: z.enum(["S1", "S2", "S3", "S4", "S5", "S6"]),
  weight: z.number(),
  detail: z.string(),
});

export type MatchEvidenceItem = z.infer<typeof MatchEvidenceItemSchema>;

export const MatchRecordSchema = z.object({
  bugId: z.number().int().positive(),
  title: z.string(),
  product: z.number().optional(),
  productName: z.string().optional(),
  project: z.number().optional(),
  projectName: z.string().optional(),
  module: z.number().optional(),
  moduleName: z.string().optional(),
  lanhuPids: z.array(z.string()).optional(),
  repo: z.string(),
  page: z.string().optional(),
  files: z.array(z.string()),
  confirmedBy: z.enum(["user", "agent-verified"]),
  at: z.string(),
});

export type MatchRecord = z.infer<typeof MatchRecordSchema>;

export const ModulePriorBucketSchema = z.object({
  total: z.number().int().min(0),
  repos: z.record(z.string(), z.number().int().min(0)),
});

export const ModulePriorSchema = z.object({
  updatedAt: z.string(),
  recordCount: z.number().int().min(0),
  byProduct: z.record(z.string(), ModulePriorBucketSchema),
  byProject: z.record(z.string(), ModulePriorBucketSchema),
  byModule: z.record(z.string(), ModulePriorBucketSchema),
});

export type ModulePrior = z.infer<typeof ModulePriorSchema>;

export const LanhuRepoMapSchema = z.record(z.string(), z.string());
export type LanhuRepoMap = z.infer<typeof LanhuRepoMapSchema>;

export interface MatchRepoCandidate {
  repo: string;
  score: number;
  rawScore: number;
  evidence: MatchEvidenceItem[];
}

export interface MatchPageCandidate {
  id: string;
  repo: string;
  app: string;
  fullPath: string;
  titles: string[];
  component: string;
  score: number;
  rawScore: number;
  evidence: MatchEvidenceItem[];
}

export interface MatchFileCandidate {
  repo: string;
  file: string;
  absPath: string;
  score: number;
  rawScore: number;
  lines: number[];
  evidence: MatchEvidenceItem[];
}

export interface MatchResult {
  bugId?: number;
  title: string;
  repos: MatchRepoCandidate[];
  pages: MatchPageCandidate[];
  files: MatchFileCandidate[];
  gaps: string[];
  weightsUsed: MatchWeights;
}
