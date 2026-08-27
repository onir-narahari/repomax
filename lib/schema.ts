import { z } from 'zod'

const CategoryScoreSchema = z
  .object({
    score: z.number().int().min(0),
    max: z.number().int().min(1),
    reason: z.string(),
  })
  .refine((c) => c.score <= c.max, {
    message: 'Category score cannot exceed max',
  })

const RepoScoreCategoriesSchema = z.object({
  first_impression_clarity: CategoryScoreSchema,
  runnable_setup_dx: CategoryScoreSchema,
  technical_depth_system_design: CategoryScoreSchema,
  proof_of_shipping: CategoryScoreSchema,
  testing_reliability_quality: CategoryScoreSchema,
  documentation_depth: CategoryScoreSchema,
})

export const RepoScoreSchema = z.object({
  total: z.number().int().min(0).max(100),
  label: z.string(),
  summary: z.string(),
  categories: RepoScoreCategoriesSchema,
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  fixes: z.array(z.string()),
})

export const AnalyzeRequestSchema = z.object({
  repoUrl: z
    .string()
    .regex(
      /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/,
      'Must be a valid GitHub repo URL (e.g. https://github.com/owner/repo)'
    ),
  targetRole: z.string().max(100).optional(),
})

const GENERIC_PHRASES = [
  'various technologies',
  'cutting-edge',
  'leveraged',
  'utilizing',
  'several',
  'multiple technologies',
  'tech stack',
]

const resumeBulletSchema = z
  .string()
  .min(80)
  .refine(
    (bullet) => {
      const lower = bullet.toLowerCase()
      return !GENERIC_PHRASES.some((phrase) => lower.includes(phrase))
    },
    {
      message:
        'Resume bullet contains a generic phrase (e.g. "various technologies", "cutting-edge", "leveraged", "utilizing", "several", "multiple technologies", "tech stack"). Rewrite using specific technical language.',
    }
  )

export const ProofClaimSchema = z.object({
  claim: z.string().min(1),
  status: z.enum(['found', 'missing']),
  evidence: z.string().min(1),
  interviewNote: z.string().min(1),
})

export const MissingProofDetectionSchema = z.object({
  claims: z.array(ProofClaimSchema).min(1).max(8),
  readinessNote: z.string().min(1),
})

export const InterviewQuestionSchema = z.object({
  question: z.string().min(1),
  groundedIn: z.string().min(1),
  whatToCover: z.string().min(1),
})

export const RepoScoreWithProofSchema = RepoScoreSchema.extend({
  missingProof: MissingProofDetectionSchema.optional(),
  interviewQuestions: z.array(InterviewQuestionSchema).length(3).optional(),
})

export const AnalyzeResponseSchema = z.object({
  resumeBullets: z.array(resumeBulletSchema).min(3).max(4),
  warnings: z.array(z.string()).optional().default([]),
  repoScore: RepoScoreWithProofSchema.optional(),
})

export type AnalyzeResponseOutput = z.infer<typeof AnalyzeResponseSchema>
export type ProofClaimOutput = z.infer<typeof ProofClaimSchema>
export type MissingProofDetectionOutput = z.infer<typeof MissingProofDetectionSchema>
export type InterviewQuestionOutput = z.infer<typeof InterviewQuestionSchema>

