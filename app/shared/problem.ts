// A practice problem = public statement + hidden answer key + a Learn lesson. Files: course/problems/<id>/{problem,key,lesson}.json.
// The key follows PRODUCT.md idea #1 (research 04): crux, "listen for" items with synonyms (so leak checks are deterministic),
// baseline / acceptable variants / red flags, common mistakes with the tutor's response, probe ladders, "if they ask" facts,
// scenario cards (fresh numbers each round) and two reference diagrams (full study map, what a strong candidate draws in 45 min).
import { z } from 'zod'

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const text = z.string().min(1)

export const STAGES = ['requirements', 'estimation', 'api', 'data-model', 'high-level', 'deep-dives', 'wrap-up'] as const
export type Stage = (typeof STAGES)[number]

/** Something a strong answer contains. `say` lists phrases: a mention by the tutor before the learner = a leak (evals). */
const listenFor = z.object({ id, point: text, say: z.array(text).min(1), why: text })

export const problemSchema = z.object({
  id, title: text, unit: z.string(), level: z.enum(['hld-basic', 'hld-medium', 'hld-advanced', 'lld']),
  statement: text, // what the learner is told; deliberately vague, like a real interview
  minutes: z.number().int().positive(), // mock length
  prerequisites: z.array(z.string()),
  sources: z.array(text), // syllabus refs, link-only
})

export const keySchema = z.object({
  crux: text, // the one idea the problem is really testing
  scenarios: z.array(z.object({ id, numbers: z.record(z.string(), z.string()), curveball: text })).min(1),
  facts: z.array(z.object({ ask: text, answer: text })), // answers to clarifying questions (use the scenario's numbers)
  stages: z.array(z.object({
    stage: z.enum(STAGES),
    goal: text,
    listenFor: z.array(listenFor).min(1),
    probes: z.array(text).min(1), // in order: open → narrower; never name an unnamed component
    commonMistakes: z.array(z.object({ mistake: text, response: text })),
  })).min(1),
  baseline: text,
  acceptableVariants: z.array(z.object({ name: text, when: text, tradeoff: text })).min(1),
  redFlags: z.array(z.object({ approach: text, why: text })),
  /** Valid but unusual answers the grader must not mark down (eval seeds). */
  alternativePairs: z.array(z.object({ choiceA: text, choiceB: text, bothValidBecause: text })),
  references: z.object({ studyMap: z.string(), inTheRoom: z.string() }), // DiagramSpec files, relative to the problem folder (never in the picker)
})

export const lessonSchema = z.object({
  diagram: z.string(), // DiagramSpec file with steps, relative to the problem folder; copied into course/diagrams when the lesson opens
  beats: z.array(z.object({
    step: z.number().int().positive(), // diagram step revealed for this beat
    concept: text,
    askFirst: text, // the learner answers before the tutor explains
    teach: z.array(text).min(1), // the points to land (5–8 short lines in the terminal)
    numbers: z.array(text), // figures worth remembering (order of magnitude)
    realSystems: z.array(text),
    followUp: text, // interview-style question to end the beat
  })).min(1),
  recall: z.array(z.object({ q: text, a: text })).min(3), // end-of-lesson check, answered without help
})

export type Problem = z.infer<typeof problemSchema>
export type AnswerKey = z.infer<typeof keySchema>
export type Lesson = z.infer<typeof lessonSchema>
