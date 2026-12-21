export {
  ASSERTION_LEVELS,
  type Assertion,
  type AssertionLevel,
  AssertionLevelSchema,
  type AssertionResult,
  AssertionSchema,
  type AssertionStatus,
  type CaseFile,
  CaseFileSchema,
  type CaseRepo,
  CaseRepoSchema,
  type ChoiceOption,
  ChoiceOptionSchema,
  type ExpectFile,
  ExpectFileSchema,
  type GradeReport,
  MATCH_MODES,
  type MatchMode,
  MatchModeSchema,
  type ProbeKind,
  type RepoGradeInfo,
  ScopeSchema,
  type Verdict,
} from "./schemas.js";
export { globToRegExp, matchAny } from "./glob.js";
export { commitExists, revSource, type TreeSource, worktreeSource } from "./source.js";
export { gradeCase, type GradeTarget, normalizeText, stripComments } from "./grader.js";
export { type CaseSummary, listCases, loadCase, type LoadedCase, resolveCaseDir } from "./loader.js";
export {
  gradeCaseTargets,
  type GradeCaseOptions,
  type GradeCaseOutput,
  verifyCase,
  type VerifyCaseOptions,
  type VerifyCaseResult,
} from "./runner.js";
export {
  formatCaseDetailMarkdown,
  formatCaseListMarkdown,
  formatGradeOutputMarkdown,
  formatGradeReportMarkdown,
  formatVerifyResultMarkdown,
} from "./format.js";
