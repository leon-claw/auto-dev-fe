import { z } from "zod";

export const PageSourceSchema = z.enum(["router", "nuxt-pages", "multi-entry", "monorepo-app"]);
export type PageSource = z.infer<typeof PageSourceSchema>;

export const PageEntrySchema = z.object({
  id: z.string(),
  repo: z.string(),
  app: z.string(),
  fullPath: z.string(),
  name: z.string().optional(),
  titles: z.array(z.string()),
  breadcrumbs: z.array(z.string()),
  component: z.string(),
  childComponents: z.array(z.string()),
  apis: z.array(z.string()),
  permissions: z.array(z.string()).optional(),
  source: PageSourceSchema,
  confidence: z.number().min(0).max(1),
});

export type PageEntry = z.infer<typeof PageEntrySchema>;

export const TermKindSchema = z.enum(["i18n", "template", "script", "route", "api-doc"]);
export type TermKind = z.infer<typeof TermKindSchema>;

export const TermEntrySchema = z.object({
  text: z.string(),
  file: z.string(),
  line: z.number().int().min(1),
  kind: TermKindSchema,
  key: z.string().optional(),
  pageIds: z.array(z.string()),
});

export type TermEntry = z.infer<typeof TermEntrySchema>;

export const SwaggerRefSchema = z.object({
  specFile: z.string(),
  specPath: z.string(),
  method: z.string().optional(),
  matchType: z.enum(["exact", "suffix"]),
  title: z.string().optional(),
  tags: z.array(z.string()).optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
});

export type SwaggerRef = z.infer<typeof SwaggerRefSchema>;

export const ApiEndpointEntrySchema = z.object({
  id: z.string(),
  repo: z.string(),
  app: z.string(),
  file: z.string(),
  line: z.number().int().min(1),
  exportName: z.string(),
  method: z.string().optional(),
  rawUrl: z.string(),
  normalizedPath: z.string(),
  docComment: z.string().optional(),
  sourceComment: z.string().optional(),
  pageIds: z.array(z.string()),
  swaggerRef: SwaggerRefSchema.optional(),
});

export type ApiEndpointEntry = z.infer<typeof ApiEndpointEntrySchema>;

export const ApiSpecMetaSchema = z.object({
  file: z.string(),
  format: z.enum(["swagger2", "openapi3"]),
  title: z.string().optional(),
  version: z.string().optional(),
  basePath: z.string().optional(),
  sourceUrl: z.string().optional(),
  totalPaths: z.number().int().min(0),
  linkedPaths: z.number().int().min(0),
});

export type ApiSpecMeta = z.infer<typeof ApiSpecMetaSchema>;

export const ApiIndexSchema = z.object({
  endpoints: z.array(ApiEndpointEntrySchema),
  specs: z.array(ApiSpecMetaSchema),
});

export type ApiIndex = z.infer<typeof ApiIndexSchema>;

export const FileStampSchema = z.object({
  mtimeMs: z.number(),
  size: z.number(),
  hash: z.string(),
});

export type FileStamp = z.infer<typeof FileStampSchema>;

export const RepoKbMetaSchema = z.object({
  repo: z.string(),
  repoPath: z.string(),
  builtAt: z.string(),
  head: z.string().optional(),
  fileHashes: z.record(z.string(), FileStampSchema),
  stats: z.object({
    pages: z.number().int().min(0),
    pagesWithTitles: z.number().int().min(0),
    terms: z.number().int().min(0),
    termsByKind: z.record(z.string(), z.number().int().min(0)),
    apis: z.number().int().min(0),
    specs: z.number().int().min(0),
    linkedApis: z.number().int().min(0),
  }),
});

export type RepoKbMeta = z.infer<typeof RepoKbMetaSchema>;
