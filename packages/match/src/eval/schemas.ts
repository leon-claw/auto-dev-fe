import { z } from "zod";

export const AuthorMappingEntrySchema = z.object({
  realname: z.string().optional(),
  gitAuthors: z.array(z.string()).default([]),
  gitEmails: z.array(z.string()).default([]),
  confirmed: z.boolean().default(false),
  note: z.string().optional(),
});

export type AuthorMappingEntry = z.infer<typeof AuthorMappingEntrySchema>;

export const AuthorsMapFileSchema = z.object({
  confirmed: z.boolean().default(false),
  updatedAt: z.string(),
  note: z.string().optional(),
  mappings: z.record(z.string(), AuthorMappingEntrySchema).default({}),
});

export type AuthorsMapFile = z.infer<typeof AuthorsMapFileSchema>;

export const EvalCandidateCommitSchema = z.object({
  repo: z.string(),
  sha: z.string(),
  shortSha: z.string(),
  date: z.string(),
  authorName: z.string(),
  authorEmail: z.string(),
  subject: z.string(),
  files: z.array(z.string()),
  matchReasons: z.array(z.enum(["bug-id-ref", "author-window"])),
  hoursDelta: z.number().nullable(),
});

export type EvalCandidateCommit = z.infer<typeof EvalCandidateCommitSchema>;

export const EvalCandidateBugSchema = z.object({
  bugId: z.number(),
  title: z.string(),
  status: z.string(),
  resolution: z.string().optional(),
  product: z.number().optional(),
  productName: z.string().optional(),
  project: z.number().optional(),
  projectName: z.string().optional(),
  module: z.number().optional(),
  moduleName: z.string().optional(),
  resolvedBy: z
    .object({
      account: z.string(),
      realname: z.string(),
    })
    .nullable()
    .optional(),
  resolvedDate: z.string().optional(),
  candidates: z.array(EvalCandidateCommitSchema),
  verdict: z
    .object({
      matched: z.boolean(),
      repo: z.string().optional(),
      sha: z.string().optional(),
      page: z.string().optional(),
      files: z.array(z.string()).optional(),
      reason: z.string().optional(),
      reviewedBy: z.enum(["agent", "user"]).optional(),
    })
    .nullable()
    .default(null),
});

export type EvalCandidateBug = z.infer<typeof EvalCandidateBugSchema>;

export const EvalGoldRecordSchema = z.object({
  bugId: z.number(),
  title: z.string(),
  stepsText: z.string().optional(),
  product: z.number().optional(),
  productName: z.string().optional(),
  project: z.number().optional(),
  projectName: z.string().optional(),
  module: z.number().optional(),
  moduleName: z.string().optional(),
  urls: z.array(z.string()).optional(),
  repo: z.string(),
  page: z.string().optional(),
  pages: z.array(z.string()).optional(),
  files: z.array(z.string()).default([]),
});

export type EvalGoldRecord = z.infer<typeof EvalGoldRecordSchema>;

export const EvalMetricSummarySchema = z.object({
  hits: z.number(),
  total: z.number(),
  rate: z.number(),
});

export type EvalMetricSummary = z.infer<typeof EvalMetricSummarySchema>;

export const EvalCaseResultSchema = z.object({
  bugId: z.number(),
  title: z.string(),
  expectedRepo: z.string(),
  predictedTop1Repo: z.string().nullable(),
  repoTop1Hit: z.boolean(),
  expectedPages: z.array(z.string()),
  predictedTop3Pages: z.array(z.string()),
  pageTop3Hit: z.boolean().nullable(),
  expectedFiles: z.array(z.string()),
  predictedTop5Files: z.array(z.string()),
  fileTop5Hit: z.boolean().nullable(),
});

export type EvalCaseResult = z.infer<typeof EvalCaseResultSchema>;

export const EvalMatchReportSchema = z.object({
  timestamp: z.string(),
  goldFile: z.string(),
  totalCases: z.number(),
  metrics: z.object({
    repoTop1: EvalMetricSummarySchema,
    pageTop3: EvalMetricSummarySchema,
    fileTop5: EvalMetricSummarySchema,
  }),
  cases: z.array(EvalCaseResultSchema),
});

export type EvalMatchReport = z.infer<typeof EvalMatchReportSchema>;
